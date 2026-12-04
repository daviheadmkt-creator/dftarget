/**
 * Aplica as migrações pendentes de supabase/migrations no banco do Supabase.
 *   npm run db:apply              → aplica (cada arquivo em uma transação) e registra a versão
 *   npm run db:apply -- --simular → executa tudo e desfaz no final (confere se roda sem erro)
 * Lê POSTGRES_URL_NON_POOLING de .env.local (conexão direta, nunca vai para o front-end).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const raiz = fileURLToPath(new URL('..', import.meta.url))
const simular = process.argv.includes('--simular')

function lerEnv() {
  const arquivo = `${raiz}.env.local`
  if (!existsSync(arquivo)) throw new Error('Crie o arquivo .env.local (veja .env.example).')
  const env = {}
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return env
}

const url = process.env.POSTGRES_URL_NON_POOLING ?? lerEnv().POSTGRES_URL_NON_POOLING
if (!url || url.includes('SEU-PROJETO')) throw new Error('POSTGRES_URL_NON_POOLING não configurada em .env.local.')

const cliente = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await cliente.connect()
try {
  await cliente.query(`CREATE SCHEMA IF NOT EXISTS supabase_migrations;
    CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text)`)
  const aplicadas = new Set((await cliente.query('SELECT version FROM supabase_migrations.schema_migrations')).rows.map((r) => r.version))
  const dir = `${raiz}supabase/migrations/`
  const pendentes = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().filter((f) => !aplicadas.has(f.split('_')[0]))
  if (!pendentes.length) {
    console.log('Nenhuma migração pendente.')
  } else if (simular) {
    await cliente.query('BEGIN')
    for (const f of pendentes) {
      await cliente.query(readFileSync(dir + f, 'utf8'))
      console.log(`  ok (simulado) ${f}`)
    }
    await cliente.query('ROLLBACK')
    console.log(`Simulação concluída: ${pendentes.length} migração(ões) rodariam sem erro. Nada foi gravado.`)
  } else {
    for (const f of pendentes) {
      const [versao, ...nome] = f.replace(/\.sql$/, '').split('_')
      await cliente.query('BEGIN')
      try {
        await cliente.query(readFileSync(dir + f, 'utf8'))
        await cliente.query('INSERT INTO supabase_migrations.schema_migrations(version, name) VALUES ($1, $2)', [versao, nome.join('_')])
        await cliente.query('COMMIT')
        console.log(`  aplicada ${f}`)
      } catch (e) {
        await cliente.query('ROLLBACK')
        throw new Error(`Falha em ${f}: ${e.message}`)
      }
    }
  }
} finally {
  await cliente.end()
}
