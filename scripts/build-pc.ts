import { mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const outDir = join(root, 'docs', 'download')
const outFile = join(outDir, 'lichtbruecke.exe')

mkdirSync(outDir, { recursive: true })

// Eine einzelne Windows-Datei mit Bun-Laufzeit und dem ganzen Terminal-Programm.
const result = Bun.spawnSync(
  [process.execPath, 'build', '--compile', '--target=bun-windows-x64', 'src/index.ts', '--outfile', outFile],
  { cwd: root, stdout: 'inherit', stderr: 'inherit' },
)

if (result.exitCode !== 0) {
  console.error('Das PC-Programm konnte nicht gebaut werden.')
  process.exit(1)
}

const size = statSync(outFile).size
console.log(`PC-Programm gebaut: docs/download/lichtbruecke.exe (${(size / 1024 / 1024).toFixed(1)} MB)`)
