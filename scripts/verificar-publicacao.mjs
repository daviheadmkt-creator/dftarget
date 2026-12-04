/**
 * Verificação antes de publicar (roda depois do build):
 *  - nenhum segredo do servidor dentro do pacote do navegador (dist/)
 *  - nada de <script> inline (a política de segurança CSP só permite scripts do próprio site)
 *  - cabeçalhos de segurança presentes no vercel.json
 *  - migrações com nomes únicos e em ordem
 * Uso: npm run verificar
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const raiz = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const erros = []
const ok = (m) => console.log(`  ✓ ${m}`)

// ------------------------------------------------------------------ dist
const dist = join(raiz, 'dist')
if (!existsSync(dist)) {
  console.error('dist/ não existe: rode o build antes.')
  process.exit(1)
}
const arquivos = []
const andar = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? andar(join(d, f)) : arquivos.push(join(d, f))))
andar(dist)
const textos = arquivos.filter((f) => /\.(js|html|css|json|txt|map)$/.test(f))

// os NOMES das variáveis podem aparecer em textos de ajuda; o que não pode é valor de chave nem código do servidor
const proibidos = ['sk-ant-api', '@anthropic-ai/sdk', 'asaas_credentials', 'wa_credentials', 'api_token_auth', 'postgresql://']
// valores reais das variáveis de servidor do .env.local (se existir) também não podem aparecer
for (const nome of ['.env.local', '.env']) {
  const p = join(raiz, nome)
  if (!existsSync(p)) continue
  for (const linha of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/.exec(linha)
    if (m && !m[1].startsWith('VITE_') && m[2].replace(/^["']|["']$/g, '').length >= 12) proibidos.push(m[2].replace(/^["']|["']$/g, ''))
  }
}
let vazou = false
for (const f of textos) {
  const t = readFileSync(f, 'utf8')
  for (const p of proibidos) {
    if (t.includes(p)) {
      vazou = true
      erros.push(`segredo/servidor dentro do pacote do navegador: "${p.length > 20 ? `${p.slice(0, 6)}…` : p}" em ${f.slice(raiz.length)}`)
    }
  }
}
if (!vazou) ok(`nenhum segredo do servidor em ${textos.length} arquivos do pacote`)

const html = readFileSync(join(dist, 'index.html'), 'utf8')
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim())
if (inline.length) erros.push('index.html tem <script> inline (bloqueado pela CSP)')
else ok('sem scripts inline no index.html')

// ------------------------------------------------------------------ cabeçalhos
const vercel = JSON.parse(readFileSync(join(raiz, 'vercel.json'), 'utf8'))
const cab = new Map((vercel.headers?.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]))
for (const k of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy']) {
  if (!cab.has(k)) erros.push(`vercel.json sem o cabeçalho ${k}`)
}
const csp = cab.get('Content-Security-Policy') ?? ''
if (/script-src[^;]*'unsafe-(inline|eval)'/.test(csp)) erros.push("CSP permite 'unsafe-inline'/'unsafe-eval' em scripts")
if (!/frame-ancestors 'none'/.test(csp)) erros.push("CSP sem frame-ancestors 'none'")
if (!erros.some((e) => e.includes('vercel') || e.includes('CSP'))) ok('cabeçalhos de segurança configurados')

// ------------------------------------------------------------------ migrações
const migs = readdirSync(join(raiz, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'))
const versoes = migs.map((f) => f.split('_')[0])
if (new Set(versoes).size !== versoes.length) erros.push('migrações com o mesmo número de versão')
else if (versoes.join() !== [...versoes].sort().join()) erros.push('migrações fora de ordem')
else ok(`${migs.length} migrações com versões únicas`)

if (erros.length) {
  console.error('\n✗ Problemas encontrados:')
  for (const e of erros) console.error(`  - ${e}`)
  process.exit(1)
}
console.log('\nPronto para publicar.')
