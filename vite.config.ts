import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'

/** Em desenvolvimento, atende /api/* com as mesmas funções que rodam na Vercel. */
function apiLocal(): Plugin {
  return {
    name: 'api-local',
    configureServer(server) {
      Object.assign(process.env, loadEnv(server.config.mode, process.cwd(), ''))
      // mesmas funções da pasta api/ da Vercel (pastas com "_" não são rotas)
      for (const rota of ['revisao-arquivos', 'assistente', 'asaas-cobranca', 'asaas-webhook', 'entrada-lead', 'mcp', 'whatsapp-webhook', 'whatsapp-enviar', 'whatsapp-midia']) {
        server.middlewares.use(`/api/${rota}`, async (req, res) => {
          const partes: Buffer[] = []
          for await (const p of req) partes.push(p as Buffer)
          const mod = (await server.ssrLoadModule(`/api/${rota}.ts`)) as Record<string, (r: Request) => Promise<Response> | Response>
          const metodo = req.method ?? 'GET'
          const fn = mod[metodo]
          const headers = new Headers()
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k)) headers.set(k, v)
          const consulta = (req.originalUrl ?? req.url ?? '').split('?')[1]
          const semCorpo = metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS'
          const resposta = fn
            ? await fn(new Request(`http://localhost/api/${rota}${consulta ? `?${consulta}` : ''}`, { method: metodo, headers, body: semCorpo ? undefined : Buffer.concat(partes) }))
            : new Response('{}', { status: 405 })
          res.statusCode = resposta.status
          resposta.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(Buffer.from(await resposta.arrayBuffer()))
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), apiLocal()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // `npm run preview` usa os mesmos cabeçalhos de segurança da Vercel (para testar a CSP localmente)
  preview: {
    headers: Object.fromEntries(
      (JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] })
        .headers.find((h) => h.source === '/(.*)')!.headers.filter((h) => h.key !== 'Strict-Transport-Security').map((h) => [h.key, h.value]),
    ),
  },
  build: {
    rollupOptions: {
      output: {
        // bibliotecas em pacotes próprios: mudam pouco e ficam em cache entre versões
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return 'react'
          if (id.includes('@supabase')) return 'supabase'
          if (id.includes('@radix-ui')) return 'radix'
          if (/recharts|d3-/.test(id)) return 'graficos'
          return undefined
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
})
