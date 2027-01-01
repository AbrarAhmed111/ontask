// npm run test:db [part of a file name]
// Rebuilds the database from the migrations, then runs every file in ../tests
// against its own copy, in a few processes at once.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TESTS, buildSnapshot, openSnapshot, testFiles } from './pglite.mjs'

async function runFiles() {
  const snapshot = new Blob([readFileSync(process.env.ONTASK_DB_SNAPSHOT)])
  let failed = 0
  for (const file of process.argv.slice(2)) {
    const db = await openSnapshot(snapshot)
    try {
      await db.exec(readFileSync(join(TESTS, file), 'utf8'))
      console.log(`ok    ${file}`)
    } catch (error) {
      failed = 1
      console.log(`FAIL  ${file}\n      ${error.message}`)
    }
    await db.close()
  }
  // Not exit(): on Windows that crashes while the database is still closing.
  process.exitCode = failed
}

async function runAll() {
  const wanted = process.argv[2] ?? ''
  const files = testFiles().filter(file => file.includes(wanted))
  if (!files.length) {
    console.error(`no test file matches "${wanted}"`)
    process.exit(1)
  }
  const folder = mkdtempSync(join(tmpdir(), 'ontask-db-'))
  const path = join(folder, 'snapshot.tar')
  try {
    const snapshot = await buildSnapshot()
    writeFileSync(path, Buffer.from(await snapshot.arrayBuffer()))
    console.log('migrations: ok')
    const workers = Math.min(4, availableParallelism(), files.length)
    const codes = await Promise.all(
      Array.from(
        { length: workers },
        (_, n) =>
          new Promise(done =>
            spawn(
              process.execPath,
              [
                fileURLToPath(import.meta.url),
                ...files.filter((_, i) => i % workers === n),
              ],
              {
                stdio: 'inherit',
                env: { ...process.env, ONTASK_DB_SNAPSHOT: path },
              },
            ).on('exit', done),
          ),
      ),
    )
    process.exitCode = codes.some(code => code !== 0) ? 1 : 0
    console.log(
      process.exitCode ? 'database tests failed' : 'database tests ok',
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

await (process.env.ONTASK_DB_SNAPSHOT ? runFiles() : runAll())
