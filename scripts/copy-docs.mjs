import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const docs = resolve(root, 'docs')

if (!existsSync(dist)) {
  console.error('No existe dist/. Ejecuta primero "npm run build".')
  process.exit(1)
}

rmSync(docs, { recursive: true, force: true })
mkdirSync(docs, { recursive: true })
cpSync(dist, docs, { recursive: true })
writeFileSync(resolve(docs, '.nojekyll'), '')
console.log('Sitio copiado a docs/ para GitHub Pages.')
