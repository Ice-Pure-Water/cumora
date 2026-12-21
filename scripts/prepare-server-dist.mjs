import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const output = resolve('server-dist')
await mkdir(output, { recursive: true })
await writeFile(join(output, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`, { mode: 0o644 })
