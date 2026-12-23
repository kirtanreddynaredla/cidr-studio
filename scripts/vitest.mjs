// Runs vitest from the canonical (correctly cased) project path.
// On Windows, a shell whose cwd has a lowercase drive letter ("c:\...") makes vitest load itself twice
// and every test file fails with "Cannot read properties of undefined (reading 'config')".
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const bin = path.join(root, 'node_modules', 'vitest', 'vitest.mjs')
const res = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' })
process.exit(res.status ?? 1)
