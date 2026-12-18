import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const webDir = join(root, 'web')
const outDir = join(root, 'docs')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const result = await Bun.build({
  entrypoints: [join(webDir, 'app.ts')],
  outdir: outDir,
  target: 'browser',
  format: 'esm',
  minify: false,
  sourcemap: 'none',
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

for (const file of ['index.html', 'styles.css', 'morse.css', 'touch.css', 'manifest.json', 'sw.js']) {
  cpSync(join(webDir, file), join(outDir, file))
}

// Schriften kommen aus den npm-Paketen. So müssen keine Binärdateien im Repo liegen.
const fonts: Array<[string, string]> = [
  ['node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2', 'bricolage-grotesque.woff2'],
  ['node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2', 'instrument-sans.woff2'],
  ['node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2', 'ibm-plex-mono-400.woff2'],
  ['node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2', 'ibm-plex-mono-500.woff2'],
]
mkdirSync(join(outDir, 'fonts'), { recursive: true })
for (const [source, target] of fonts) {
  const full = join(root, source)
  if (!existsSync(full)) {
    console.error(`Schrift fehlt: ${source}. Zuerst bun install ausführen.`)
    process.exit(1)
  }
  cpSync(full, join(outDir, 'fonts', target))
}

if (!existsSync(join(webDir, 'icons', 'icon-192.png'))) {
  console.error('Icons fehlen. Zuerst bun scripts/make-icons.ts ausführen.')
  process.exit(1)
}
cpSync(join(webDir, 'icons'), join(outDir, 'icons'), { recursive: true })
writeFileSync(join(outDir, '.nojekyll'), '')

const outputs = result.outputs.map((output) => output.path.replace(root + '/', '')).join(', ')
console.log(`Web-App gebaut: ${outputs}`)
console.log('Statische Dateien, Schriften und Icons nach docs/ kopiert.')
if (!existsSync(join(outDir, 'app.js'))) {
  console.error('app.js fehlt im Build-Ergebnis.')
  process.exit(1)
}
