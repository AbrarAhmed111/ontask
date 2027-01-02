// What Supabase does for the app, for the browser tests: the real database,
// rebuilt from the migrations (../supabase/testing/pglite.mjs), with a small
// REST, sign-in, storage and live-updates service in front of it. Everything is
// in memory and gone when it stops. It knows what the app asks for, no more.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import http from 'node:http'
import { createRequire } from 'node:module'
import { buildSnapshot, openSnapshot } from '../supabase/testing/pglite.mjs'
import { API_PORT, PASSWORD, PEOPLE } from './settings.mjs'

const { WebSocketServer } = createRequire(import.meta.url)(
  'next/dist/compiled/ws',
)
const EC = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const JWK = {
  ...EC.publicKey.export({ format: 'jwk' }),
  kid: 'k1',
  alg: 'ES256',
  use: 'sig',
  key_ops: ['verify'],
}
const jwt = c => {
  const h = [{ alg: 'ES256', typ: 'JWT', kid: 'k1' }, c]
    .map(o => Buffer.from(JSON.stringify(o)).toString('base64url'))
    .join('.')
  return (
    h +
    '.' +
    sign('sha256', Buffer.from(h), {
      key: EC.privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url')
  )
}

const db = await openSnapshot(await buildSnapshot())
// Every change to a table the app follows live, for the sockets further down.
await db.exec(`
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
create schema e2e;
create table e2e.changes (seq bigserial, type text, tbl text, rec jsonb, old jsonb);
create function e2e.log() returns trigger language plpgsql security definer as $$
begin
  insert into e2e.changes(type, tbl, rec, old) values (tg_op, tg_table_name,
    case when tg_op <> 'DELETE' then to_jsonb(new) end, case when tg_op <> 'INSERT' then to_jsonb(old) end);
  return null;
end $$;
do $$ declare t text; begin
  for t in select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' loop
    execute format('create trigger zz_e2e after insert or update or delete on public.%I for each row execute function e2e.log()', t);
  end loop; end $$;`)

const users = new Map(),
  refresh = new Map()
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const session = user => {
  const exp = Math.floor(Date.now() / 1000) + 36000,
    r = randomUUID()
  refresh.set(r, user)
  return {
    access_token: jwt({
      sub: user.id,
      exp,
      iat: exp - 36000,
      role: 'authenticated',
      aud: 'authenticated',
      email: user.email,
      session_id: randomUUID(),
    }),
    token_type: 'bearer',
    expires_in: 36000,
    expires_at: exp,
    refresh_token: r,
    user,
  }
}
const claims = auth => {
  try {
    const c = JSON.parse(
      Buffer.from((auth ?? '').split('.')[1], 'base64url').toString(),
    )
    return c.sub ? c : null
  } catch {
    return null
  }
}
const q = s => `"${s.replace(/"/g, '')}"`

// ---- one connection: requests take turns
let turn = Promise.resolve()
const alone = fn => (turn = turn.then(fn, fn))
const as = (who, fn) =>
  alone(async () => {
    try {
      const out = await db.transaction(async tx => {
        if (who === 'service')
          (await tx.query(
            `select set_config('request.jwt.claims','{"role":"service_role"}',true)`,
          ),
            await tx.exec('set local role service_role'))
        else
          (await tx.query(`select set_config('request.jwt.claims',$1,true)`, [
            JSON.stringify(
              who
                ? {
                    sub: who,
                    role: 'authenticated',
                    email: [...users.values()].find(u => u.id === who)?.email,
                  }
                : { role: 'anon' },
            ),
          ]),
            await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}`))
        return await fn(tx)
      })
      return out
    } finally {
      setTimeout(flush, 30)
    }
  })

// ---- REST
const EMBEDS = {
  projects: ['project_id', 'id', true],
  ideas: ['idea_id', 'id', true],
  workspace_tasks: ['task_id', 'id', true],
  workspaces: ['workspace_id', 'id', true],
  profiles: ['user_id', 'id', true],
  workspace_members: ['id', 'workspace_id', false],
}
const IDEA_EMBEDS = {
  idea_credits: ['id', 'idea_id', false],
  workspace_tasks: ['id', 'idea_id', false],
  goals: ['id', 'idea_id', false],
}
const split = s => {
  const out = []
  let d = 0,
    cur = ''
  for (const c of s) {
    if (c === '(') d++
    if (c === ')') d--
    if (c === ',' && !d) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  if (cur) out.push(cur)
  return out.map(x => x.trim())
}
function condition(col, raw, params, alias = 't') {
  let not = false
  if (raw.startsWith('not.')) {
    not = true
    raw = raw.slice(4)
  }
  const i = raw.indexOf('.'),
    op = raw.slice(0, i),
    v = raw.slice(i + 1),
    c = `${alias}.${q(col)}`
  const p = x => {
    params.push(x)
    return `$${params.length}`
  }
  const sql =
    op === 'eq'
      ? `${c}::text = ${p(v)}`
      : op === 'neq'
        ? `${c}::text <> ${p(v)}`
        : op === 'is'
          ? `${c} is ${v}`
          : op === 'in'
            ? `${c}::text = any(${p(
                v
                  .slice(1, -1)
                  .match(/"(?:[^"\\]|\\.)*"|[^,]+/g)
                  ?.map(x => x.replace(/^"|"$/g, '')) ?? [],
              )}::text[])`
            : { gt: 1, gte: 1, lt: 1, lte: 1 }[op]
              ? `${c} ${{ gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]} (${p(v)}::text)::${'timestamptz'}`
              : op === 'cs'
                ? `${c}::text[] @> (${p(v)}::text)::text[]`
                : (() => {
                    throw new Error('op ' + op)
                  })()
  return not ? `not (${sql})` : sql
}
function selection(select, alias, table) {
  if (!select || select === '*')
    return { cols: `to_jsonb(${alias})`, inner: [] }
  const inner = []
  let cols = split(select)
    .map(part => {
      const m = part.match(/^(\w+)(!\w+)?\((.*)\)$/s)
      if (!m)
        return part === '*'
          ? `to_jsonb(${alias})`
          : `jsonb_build_object('${part}', ${alias}.${q(part)})`
      const [mine, theirs, one] = (table === 'ideas' ? IDEA_EMBEDS : EMBEDS)[
        m[1]
      ]
      if (m[2] === '!inner') inner.push(m[1])
      const e = alias === 't' ? 'e' : alias + 'e',
        sub = selection(m[3], e).cols
      return `jsonb_build_object('${m[1]}', (select ${one ? sub : `coalesce(jsonb_agg(${sub}), '[]')`} from public.${m[1]} ${e} where ${e}.${theirs} = ${alias}.${mine}))`
    })
    .join(' || ')
  return { cols, inner }
}
const RESERVED = new Set([
  'select',
  'order',
  'limit',
  'offset',
  'on_conflict',
  'columns',
])
async function rest(req, url, body, who) {
  const path = url.pathname.slice('/rest/v1/'.length),
    params = [],
    prefer = req.headers.prefer ?? '',
    single = /pgrst\.object/.test(req.headers.accept ?? '')
  const done = rows =>
    single
      ? rows.length === 1
        ? [200, rows[0]]
        : [
            406,
            {
              code: 'PGRST116',
              message: 'JSON object requested, multiple (or no) rows returned',
              details: `The result contains ${rows.length} rows`,
              hint: null,
            },
          ]
      : [200, rows]
  if (path.startsWith('rpc/')) {
    const name = path.slice(4),
      args = Object.keys(body ?? {})
    return as(who, async tx => {
      const {
        rows: [fn],
      } = await tx.query(
        `select p.oid, p.proretset, t.typtype, t.typname, p.proargnames, (select array_agg(format_type(x, null) order by o) from unnest(p.proargtypes) with ordinality a(x,o)) types from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1 and $2::text[] <@ coalesce(p.proargnames, '{}') order by p.pronargs limit 1`,
        [name, args],
      )
      if (!fn)
        return [
          404,
          {
            code: 'PGRST202',
            message: `Could not find the function public.${name}(${args})`,
            details: null,
            hint: null,
          },
        ]
      const typed = args.map(
        a => `${q(a)} ${fn.types[fn.proargnames.indexOf(a)]}`,
      )
      const call = `public.${q(name)}(${args.map(a => `${q(a)} := (select ${q(a)} from args)`).join(', ')})`
      const head = args.length
        ? `with args as (select * from json_to_record($1::json) as _(${typed.join(', ')}))`
        : ''
      const table = fn.typtype === 'c' || fn.typname === 'record'
      const p = args.length ? [JSON.stringify(body)] : []
      if (fn.typname === 'void') {
        await tx.query(`${head} select ${call}`, p)
        return [204, null]
      }
      const { rows } = await tx.query(
        `${head} select ${table ? 'to_jsonb(r)' : 'to_jsonb(r.r)'} v from ${call} r${table ? '' : '(r)'}`,
        p,
      )
      return fn.proretset ? done(rows.map(r => r.v)) : [200, rows[0]?.v ?? null]
    })
  }
  const filters = [...url.searchParams].filter(([k]) => !RESERVED.has(k))
  const { cols, inner } = selection(url.searchParams.get('select'), 't', path)
  const where = () => {
    const own = [],
      embedded = {}
    for (const [k, v] of filters)
      k.includes('.')
        ? (embedded[k.split('.')[0]] ??= []).push([k.split('.')[1], v])
        : own.push(condition(k, v, params))
    for (const e of inner)
      own.push(
        `exists (select 1 from public.${e} e where e.${EMBEDS[e][1]} = t.${EMBEDS[e][0]} ${(embedded[e] ?? []).map(([k, v]) => `and ${condition(k, v, params, 'e')}`).join(' ')})`,
      )
    return own.length ? ` where ${own.join(' and ')}` : ''
  }
  const back = /return=representation/.test(prefer)
  return as(who, async tx => {
    if (req.method === 'GET') {
      const w = where()
      const order = (url.searchParams.get('order') ?? '')
        .split(',')
        .filter(Boolean)
        .map(o => {
          const [c, ...m] = o.split('.')
          return `t.${q(c)} ${m.includes('desc') ? 'desc' : 'asc'}${m.includes('nullsfirst') ? ' nulls first' : m.includes('nullslast') ? ' nulls last' : ''}`
        })
        .join(', ')
      const { rows } = await tx.query(
        `select ${cols} v from public.${q(path)} t${w}${order ? ` order by ${order}` : ''}${` limit ${Math.min(1000, +(url.searchParams.get('limit') ?? 1000))}`}${url.searchParams.has('offset') ? ` offset ${+url.searchParams.get('offset')}` : ''}`,
        params,
      )
      return done(rows.map(r => r.v))
    }
    let sql
    if (req.method === 'POST') {
      const list = Array.isArray(body) ? body : [body],
        keys = [...new Set(list.flatMap(Object.keys))]
      params.push(JSON.stringify(list))
      sql = `insert into public.${q(path)} as t (${keys.map(q).join(',')}) select ${keys.map(q).join(',')} from json_populate_recordset(null::public.${q(path)}, $1::json)`
      if (/resolution=/.test(prefer)) {
        const on = url.searchParams.get('on_conflict')
        const set = keys.filter(k => !on?.split(',').includes(k))
        sql += ` on conflict ${on ? `(${on})` : ''} ${/ignore/.test(prefer) || !set.length ? 'do nothing' : `do update set ${set.map(k => `${q(k)} = excluded.${q(k)}`).join(',')}`}`
      }
    } else if (req.method === 'PATCH') {
      params.push(JSON.stringify(body))
      const keys = Object.keys(body)
      sql = `update public.${q(path)} t set ${keys.map(k => `${q(k)} = b.${q(k)}`).join(', ')} from json_populate_record(null::public.${q(path)}, $1::json) b${where()}`
    } else sql = `delete from public.${q(path)} t${where()}`
    const { rows } = await tx.query(
      sql + (back ? ` returning ${cols} v` : ''),
      params,
    )
    return back
      ? done(rows.map(r => r.v))
      : [req.method === 'POST' ? 201 : 204, null]
  })
}

const server = http.createServer((req, res) => {
  const parts = []
  req.on('data', d => parts.push(d))
  req.on('end', async () => {
    const bytes = Buffer.concat(parts),
      raw =
        req.url.startsWith('/storage/') &&
        !/json/.test(req.headers['content-type'] ?? '')
          ? ''
          : bytes.toString()
    const url = new URL(req.url, 'http://x')
    let body
    try {
      body = raw ? JSON.parse(raw) : undefined
    } catch {
      body = raw
    }
    const send = (status, json) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-headers':
          req.headers['access-control-request-headers'] ?? '*',
        'access-control-allow-methods': '*',
        'access-control-expose-headers': '*',
      })
      res.end(
        status === 204 || json === undefined ? undefined : JSON.stringify(json),
      )
    }
    if (req.method === 'OPTIONS') return send(200, {})
    const p = url.pathname,
      me = claims(req.headers.authorization),
      user = me && [...users.values()].find(u => u.id === me.sub)
    try {
      if (p === '/auth/v1/.well-known/jwks.json')
        return send(200, { keys: [JWK] })
      if (p === '/auth/v1/signup') {
        const u = await alone(() =>
          addUser(body.email, body.data?.full_name, body.password),
        )
        return send(200, u)
      }
      if (p === '/auth/v1/token') {
        const u =
          url.searchParams.get('grant_type') === 'password'
            ? users.get(body.email)?.password === body.password
              ? users.get(body.email)
              : null
            : refresh.get(body.refresh_token)
        return u
          ? send(200, session(u))
          : send(400, {
              code: 400,
              error_code: 'invalid_credentials',
              msg: 'Invalid login credentials',
            })
      }
      if (p === '/auth/v1/user' && req.method === 'PUT' && user) {
        user.user_metadata = { ...user.user_metadata, ...body.data }
        return send(200, user)
      }
      if (p === '/auth/v1/user')
        return user
          ? send(200, user)
          : send(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' })
      if (p === '/auth/v1/logout') return send(204)
      if (p.startsWith('/rest/v1/')) {
        const service = req.headers.apikey === 'fake-service' && !user
        const [status, json] = await rest(
          req,
          url,
          body,
          service ? 'service' : (user?.id ?? null),
        )
        return send(status, json)
      }
      if (p.startsWith('/storage/v1/object'))
        return await storage(req, res, url, body, bytes, user?.id, send)
      send(200, [])
    } catch (e) {
      const out = {
        code: e.code ?? 'XX000',
        message: e.message,
        details: e.detail ?? null,
        hint: e.hint ?? null,
      }
      console.log('SQL', req.method, p, out.code, out.message)
      send(e.code === '42501' ? 403 : e.code === '23505' ? 409 : 400, out)
    }
  })
})

// ---- storage: rows in storage.objects as the person who asks, the bytes in memory
const blobs = new Map()
async function storage(req, res, url, body, bytes, who, send) {
  const rest = decodeURIComponent(
    url.pathname.slice('/storage/v1/object/'.length),
  )
  const refuse = () =>
    send(400, {
      statusCode: '403',
      error: 'Unauthorized',
      message: 'new row violates row-level security policy',
    })
  const put = (bucket, name, meta) =>
    as(who, tx =>
      tx.query(
        'insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ($1,$2,$3::uuid,$3::uuid::text,$4)',
        [bucket, name, who, JSON.stringify(meta)],
      ),
    )
  const seen = async (bucket, name) =>
    (
      await as(who, tx =>
        tx.query(
          'select 1 from storage.objects where bucket_id = $1 and name = $2',
          [bucket, name],
        ),
      )
    ).rows.length
  if (rest === 'copy') {
    if (!(await seen(body.bucketId, body.sourceKey)))
      return send(400, {
        statusCode: '404',
        error: 'not_found',
        message: 'Object not found',
      })
    const from = blobs.get(body.sourceKey)
    try {
      await put(body.bucketId, body.destinationKey, {
        size: from.bytes.length,
        mimetype: from.type,
      })
    } catch (e) {
      console.log('STORAGE', e.message)
      return refuse()
    }
    blobs.set(body.destinationKey, from)
    return send(200, { Key: body.destinationKey })
  }
  if (rest.startsWith('sign/')) {
    const [bucket, ...n] = rest.slice(5).split('/'),
      name = n.join('/')
    if (req.method === 'POST')
      return (await seen(bucket, name))
        ? send(200, {
            signedURL: `/object/sign/${bucket}/${n.map(encodeURIComponent).join('/')}?token=${b64({ name })}`,
          })
        : send(400, {
            statusCode: '404',
            error: 'not_found',
            message: 'Object not found',
          })
    const blob = blobs.get(name)
    if (!blob || url.searchParams.get('token') !== b64({ name }))
      return send(400, { message: 'invalid' })
    res.writeHead(200, {
      'content-type': blob.type,
      'content-length': blob.bytes.length,
      'access-control-allow-origin': '*',
      ...(url.searchParams.has('download')
        ? {
            'content-disposition': `attachment; filename="${url.searchParams.get('download')}"`,
          }
        : {}),
    })
    return res.end(blob.bytes)
  }
  if (rest.startsWith('list/')) {
    const { rows } = await as(who, tx =>
      tx.query(
        'select name from storage.objects where bucket_id = $1 and starts_with(name, $2)',
        [rest.slice(5), `${body.prefix}/`],
      ),
    )
    return send(
      200,
      rows.map(({ name }) => ({ name: name.slice(body.prefix.length + 1) })),
    )
  }
  if (rest.startsWith('public/')) {
    const [bucket, ...n] = rest.slice(7).split('/')
    const blob = blobs.get(n.join('/'))
    const { rows } = await db.query(
      'select 1 from storage.buckets where id = $1 and public',
      [bucket],
    )
    if (!blob || !rows.length) return send(400, { message: 'not found' })
    res.writeHead(200, { 'content-type': blob.type })
    return res.end(blob.bytes)
  }
  if (req.method === 'DELETE') {
    const { rows } = await as(who, tx =>
      tx.query(
        'delete from storage.objects where bucket_id = $1 and name = any($2) returning name',
        [rest, body.prefixes],
      ),
    )
    return send(200, rows)
  }
  if (req.method === 'POST') {
    const [bucket, ...n] = rest.split('/'),
      name = n.join('/')
    let type = req.headers['content-type'] ?? '',
      data = bytes
    if (type.startsWith('multipart/')) {
      const f = [
        ...(
          await new Response(bytes, {
            headers: { 'content-type': type },
          }).formData()
        ).values(),
      ].find(v => typeof v !== 'string')
      data = Buffer.from(await f.arrayBuffer())
      type = f.type
    }
    if (blobs.has(name))
      return send(400, {
        statusCode: '409',
        error: 'Duplicate',
        message: 'The resource already exists',
      })
    try {
      await put(bucket, name, { size: data.length, mimetype: type })
    } catch (e) {
      console.log('STORAGE', e.message)
      return refuse()
    }
    blobs.set(name, { bytes: data, type })
    return send(200, { Key: `${bucket}/${name}` })
  }
  send(400, { message: 'invalid' })
}

// ---- realtime: joins, Postgres changes the subscriber may see, broadcast and presence as no-ops
const sockets = new Set()
const tell = (topic, event, payload, but) => {
  for (const w of sockets) {
    const ch = w.channels.get(topic)
    if (ch && w !== but)
      w.send(JSON.stringify([ch.join, null, topic, event, payload]))
  }
}
const here = topic => {
  const out = {}
  for (const w of sockets) {
    const ch = w.channels.get(topic)
    if (ch?.meta) (out[ch.key] ??= { metas: [] }).metas.push(ch.meta)
  }
  return out
}
function track(ws, topic, meta) {
  const ch = ws.channels.get(topic)
  if (!ch) return
  const old = ch.meta
  ch.meta = meta ? { ...meta, phx_ref: randomUUID() } : null
  if (old || ch.meta)
    tell(topic, 'presence_diff', {
      joins: ch.meta ? { [ch.key]: { metas: [ch.meta] } } : {},
      leaves: old ? { [ch.key]: { metas: [old] } } : {},
    })
}
new WebSocketServer({ server }).on('connection', ws => {
  ws.channels = new Map()
  ws.user = null
  sockets.add(ws)
  ws.on('close', () => {
    for (const t of ws.channels.keys()) track(ws, t, null)
    sockets.delete(ws)
  })
  ws.on('error', () => {})
  ws.on('message', async (data, binary) => {
    if (binary) return
    const [join, ref, topic, event, payload] = JSON.parse(data.toString())
    const reply = response =>
      ws.send(
        JSON.stringify([
          join,
          ref,
          topic,
          'phx_reply',
          { status: 'ok', response },
        ]),
      )
    if (payload?.access_token)
      ws.user = claims(payload.access_token)?.sub ?? ws.user
    if (event === 'phx_join' && payload.config?.private) {
      const name = topic.replace(/^realtime:/, '')
      const allowed =
        ws.user &&
        (await alone(() =>
          db.transaction(async tx => {
            const {
              rows: [m],
            } = await tx.query(
              `insert into realtime.messages (topic, extension) values ($1, 'presence') returning id`,
              [name],
            )
            await tx.query(
              `select set_config('request.jwt.claims',$1,true), set_config('realtime.topic',$2,true)`,
              [JSON.stringify({ sub: ws.user, role: 'authenticated' }), name],
            )
            await tx.exec('set local role authenticated')
            const n = (
              await tx.query('select 1 from realtime.messages where id = $1', [
                m.id,
              ])
            ).rows.length
            await tx.exec('reset role')
            await tx.query('delete from realtime.messages where id = $1', [
              m.id,
            ])
            return n
          }),
        ).catch(e => (console.log('JOIN', name, e.message), 0)))
      if (!allowed) {
        console.log('REFUSED', name)
        return ws.send(
          JSON.stringify([
            join,
            ref,
            topic,
            'phx_reply',
            {
              status: 'error',
              response: {
                reason:
                  'Unauthorized: You do not have permissions to read from this Channel topic: ' +
                  name,
              },
            },
          ]),
        )
      }
    }
    if (event === 'phx_join') {
      const subs = (payload.config?.postgres_changes ?? []).map((c, i) => ({
        ...c,
        id: i + 1 + ws.channels.size * 1000,
      }))
      ws.channels.set(topic, {
        join,
        subs,
        key: payload.config?.presence?.key || randomUUID(),
      })
      reply({ postgres_changes: subs })
      ws.send(
        JSON.stringify([
          join,
          null,
          topic,
          'system',
          {
            status: 'ok',
            extension: 'postgres_changes',
            channel: topic,
            message: 'Subscribed to PostgreSQL',
          },
        ]),
      )
      ws.send(
        JSON.stringify([join, null, topic, 'presence_state', here(topic)]),
      )
    } else {
      if (event === 'presence')
        track(ws, topic, payload.event === 'track' ? payload.payload : null)
      if (event === 'broadcast') tell(topic, 'broadcast', payload, ws)
      if (event === 'phx_leave') {
        track(ws, topic, null)
        ws.channels.delete(topic)
      }
      reply({})
    }
  })
})
const KEYS = {
  conversation_members: ['conversation_id', 'user_id'],
  chat_presence: ['user_id'],
}
const keyOf = (t, row) =>
  Object.fromEntries(
    (KEYS[t] ?? ('id' in row ? ['id'] : Object.keys(row))).map(k => [
      k,
      row[k],
    ]),
  )
async function flush() {
  const { rows } = await alone(() =>
    db.query(
      'with d as (delete from e2e.changes returning *) select * from d order by seq',
    ),
  )
  for (const c of rows)
    for (const ws of sockets) {
      if (!ws.user) continue
      const row = c.rec ?? c.old
      const matches = s =>
        (s.event === '*' || s.event === c.type) &&
        s.table === c.tbl &&
        (!s.filter ||
          (([k, v]) => String(row[k]) === v)(s.filter.split('=eq.')))
      const targets = [...ws.channels]
        .map(([topic, ch]) => [topic, ch, ch.subs.filter(matches)])
        .filter(t => t[2].length)
      if (!targets.length) continue
      if (c.type !== 'DELETE') {
        const seen = await as(
          ws.user,
          async tx =>
            (
              await tx.query(
                `select 1 from public.${q(c.tbl)} t where to_jsonb(t) @> $1`,
                [JSON.stringify(keyOf(c.tbl, row))],
              )
            ).rows.length,
        ).catch(() => 0)
        if (!seen) continue
      }
      for (const [topic, ch, subs] of targets)
        ws.send(
          JSON.stringify([
            ch.join,
            null,
            topic,
            'postgres_changes',
            {
              ids: subs.map(s => s.id),
              data: {
                schema: 'public',
                table: c.tbl,
                type: c.type,
                commit_timestamp: new Date().toISOString(),
                errors: null,
                columns: Object.keys(row).map(name => ({ name, type: 'text' })),
                ...(c.rec ? { record: c.rec } : {}),
                ...(c.old ? { old_record: keyOf(c.tbl, c.old) } : {}),
              },
            },
          ]),
        )
    }
}

// ---- people, and a team with a project that has a client
const addUser = async (email, name, password) => {
  const h = createHash('md5').update(email).digest('hex')
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`
  const user = {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email,
    password,
    app_metadata: {},
    user_metadata: { full_name: name },
    created_at: new Date().toISOString(),
  }
  users.set(email, user)
  await db.query(
    'insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)',
    [id, email, JSON.stringify({ full_name: name })],
  )
  return user
}
const [maya, daniel, grace] = await Promise.all(
  Object.values(PEOPLE).map(({ email, name }) =>
    addUser(email, name, PASSWORD),
  ),
)
const [team] = await as(
  maya.id,
  async tx =>
    (
      await tx.query(
        `select id from public.create_workspace(p_name => 'Brightside')`,
      )
    ).rows,
)
await db.query(
  `insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')`,
  [team.id, daniel.id],
)
const [project] = (
  await db.query(
    `insert into public.projects (workspace_id, name, created_by) values ($1, 'Coffee app', $2) returning id`,
    [team.id, maya.id],
  )
).rows
await db.query(
  'insert into public.project_clients (project_id, workspace_id, user_id) values ($1, $2, $3)',
  [project.id, team.id, grace.id],
)
await db.exec('delete from e2e.changes')
server.listen(API_PORT, '127.0.0.1', () => console.log('backend ready'))
