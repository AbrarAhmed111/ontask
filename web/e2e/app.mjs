// Builds the app and serves it for the browser tests, in a folder of its own so
// that a running `npm run dev` is left alone.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { API_PORT, APP_PORT } from './settings.mjs'

// Every setting the app knows is switched off first: one that is missing would
// be read from this computer's own .env, and reach a real service.
const env = { ...process.env }
for (const file of ['.env.example', '.env', '.env.local', '.env.production'])
  if (existsSync(file))
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/^(\w+)=/gm))
      env[name] = ''
Object.assign(env, {
  NEXT_DIST_DIR: '.next-e2e',
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_BASE_URL: `http://localhost:${APP_PORT}`,
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${API_PORT}`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-publishable',
  SUPABASE_SERVICE_ROLE_KEY: 'fake-service',
})

const next = args =>
  spawnSync(process.execPath, ['node_modules/next/dist/bin/next', ...args], {
    env,
    stdio: 'inherit',
  }).status ?? 1

const built = next(['build'])
process.exit(built || next(['start', '-p', String(APP_PORT)]))
