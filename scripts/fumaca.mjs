/**
 * Teste de fumaça do site publicado (não precisa de login nem altera dados).
 * Uso: node scripts/fumaca.mjs https://seu-dominio.com.br
 * Confere páginas, cabeçalhos de segurança e se as funções do servidor estão no ar e recusam
 * pedidos sem autorização (nenhuma deve responder 200 sem credenciais).
 */
const base = (process.argv[2] ?? '').replace(/\/$/, '')
if (!/^https?:\/\//.test(base)) {
  console.error('Informe o endereço: node scripts/fumaca.mjs https://seu-dominio.com.br')
  process.exit(1)
}
const falhas = []
const ok = (m) => console.log(`  ✓ ${m}`)
const checar = (cond, msg) => (cond ? ok(msg) : falhas.push(msg))

async function pedir(caminho, init) {
  try {
    return await fetch(base + caminho, { redirect: 'manual', ...init })
  } catch (e) {
    falhas.push(`${caminho}: sem resposta (${e.message})`)
    return null
  }
}

// páginas (SPA) e cabeçalhos
for (const p of ['/', '/login', '/portal', '/aprovacao', '/proposta', '/formulario', '/assinatura', '/tarefas']) {
  const r = await pedir(p)
  if (!r) continue
  checar(r.status === 200, `${p} responde 200`)
  if (p === '/') {
    const h = r.headers
    checar(/frame-ancestors 'none'/.test(h.get('content-security-policy') ?? ''), 'CSP com frame-ancestors')
    checar(!!h.get('strict-transport-security') || base.startsWith('http://'), 'HSTS')
    checar(h.get('x-content-type-options') === 'nosniff', 'nosniff')
    const html = await r.text()
    checar(html.includes('<div id="root">'), 'index.html do app')
  }
}

// funções do servidor: no ar, mas fechadas sem credenciais
const api = [
  ['/api/assistente', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/asaas-cobranca', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/asaas-webhook?org=00000000-0000-4000-8000-000000000000', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/entrada-lead', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/mcp', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/whatsapp-webhook?org=00000000-0000-4000-8000-000000000000', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/whatsapp-enviar', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/whatsapp-midia', { method: 'POST', body: '{}' }, [401, 503]],
  ['/api/revisao-arquivos', { method: 'POST', body: '{"token":"x"}' }, [400, 503]],
]
for (const [caminho, init, esperados] of api) {
  const r = await pedir(caminho, { ...init, headers: { 'Content-Type': 'application/json' } })
  if (!r) continue
  checar(esperados.includes(r.status), `${caminho.split('?')[0]} fechada sem credenciais (${r.status})`)
  if (r.status === 503) falhas.push(`${caminho.split('?')[0]}: variáveis de ambiente do servidor faltando (503)`)
}
const wa = await pedir('/api/whatsapp-webhook?org=00000000-0000-4000-8000-000000000000&hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1')
if (wa) checar(wa.status === 403, `verificação do webhook do WhatsApp recusa token errado (${wa.status})`)

if (falhas.length) {
  console.error('\n✗ Atenção:')
  for (const f of falhas) console.error(`  - ${f}`)
  process.exit(1)
}
console.log('\nSite publicado respondendo como esperado.')
