import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Eraser, Loader2, SendHorizontal, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { cn } from '@/lib/utils'
import { perguntar, useCotaIA } from './api'
import { AcoesIA, TextoIA } from './Componentes'
import { historicoParaEnvio, SUGESTOES, type MsgChat } from './regras'

const chave = (org: string) => `dftarget.assistente.${org}`
function lerConversa(org: string): MsgChat[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(chave(org)) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/**
 * Assistente DFTARGET: botão flutuante e painel de conversa. A conversa fica só nesta aba do
 * navegador (sessionStorage); o servidor não guarda o histórico.
 */
export function AssistentePainel() {
  const { org, pode, conta } = useAuth()
  const qc = useQueryClient()
  const cota = useCotaIA()
  const [aberto, setAberto] = useState(false)
  const [msgs, setMsgs] = useState<MsgChat[]>(() => lerConversa(org))
  const [texto, setTexto] = useState('')
  const [pensando, setPensando] = useState(false)
  const fim = useRef<HTMLDivElement>(null)

  useEffect(() => setMsgs(lerConversa(org)), [org])
  useEffect(() => {
    try {
      sessionStorage.setItem(chave(org), JSON.stringify(msgs.slice(-40)))
    } catch { /* armazenamento cheio ou bloqueado */ }
    fim.current?.scrollIntoView({ block: 'end' })
  }, [msgs, org, pensando])

  // desligado em Configurações: o botão some
  if (!pode.interno || !org || cota.data?.ativo === false) return null

  const enviar = async (pergunta: string) => {
    const t = pergunta.trim()
    if (!t || pensando) return
    const novas: MsgChat[] = [...msgs, { papel: 'usuario', texto: t }]
    setMsgs(novas)
    setTexto('')
    setPensando(true)
    try {
      const r = await perguntar(org, historicoParaEnvio(novas))
      setMsgs((m) => [...m, { papel: 'assistente', texto: r.texto, acoes: r.acoes }])
      if (r.acoes.length) void qc.invalidateQueries() // dados mudaram: atualiza as telas
      else void qc.invalidateQueries({ queryKey: ['ia-cota', org] })
    } catch (e) {
      setMsgs((m) => [...m, { papel: 'assistente', texto: (e as Error).message, erro: true }])
    } finally {
      setPensando(false)
    }
  }
  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void enviar(texto)
    }
  }
  const primeiroNome = (conta?.nome ?? '').split(' ')[0]

  return (
    <>
      <button
        onClick={() => setAberto((a) => !a)}
        aria-label={aberto ? 'Fechar assistente' : 'Abrir assistente de IA'}
        aria-expanded={aberto}
        className="fixed bottom-4 right-4 z-30 grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-card transition-transform hover:scale-105 print:hidden"
      >
        {aberto ? <X className="size-5" /> : <Sparkles className="size-5" />}
      </button>

      {aberto && (
        <section
          aria-label="Assistente DFTARGET"
          className="fixed bottom-20 right-4 z-30 flex h-[min(620px,calc(100vh-7rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border bg-card shadow-card print:hidden"
        >
          <header className="flex items-center gap-2 border-b bg-topbar px-4 py-3 text-white">
            <Sparkles className="size-4" />
            <div className="flex-1 leading-tight">
              <p className="text-sm font-semibold">Assistente DFTARGET</p>
              <p className="text-xs text-white/70">Consulta e age com as suas permissões</p>
            </div>
            {msgs.length > 0 && (
              <button onClick={() => setMsgs([])} className="rounded-md p-1.5 hover:bg-white/10" aria-label="Limpar conversa" title="Limpar conversa"><Eraser className="size-4" /></button>
            )}
            <button onClick={() => setAberto(false)} className="rounded-md p-1.5 hover:bg-white/10" aria-label="Fechar"><X className="size-4" /></button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            {msgs.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm">Olá{primeiroNome ? `, ${primeiroNome}` : ''}! Pergunte sobre tarefas, clientes, funil, relatórios e gargalos, ou peça para criar e atualizar tarefas e avisar a equipe.</p>
                <div className="flex flex-col gap-2">
                  {SUGESTOES.map((s) => (
                    <button key={s} onClick={() => void enviar(s)} disabled={pensando}
                      className="rounded-lg border bg-background px-3 py-2 text-left text-sm hover:border-primary hover:text-primary disabled:opacity-50">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={cn('flex', m.papel === 'usuario' ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[88%] rounded-2xl px-3 py-2',
                  m.papel === 'usuario' ? 'rounded-br-sm bg-primary text-primary-foreground' : m.erro ? 'rounded-bl-sm border border-destructive/40 bg-destructive/10' : 'rounded-bl-sm bg-muted')}>
                  {m.papel === 'usuario' ? <p className="whitespace-pre-wrap text-sm">{m.texto}</p> : <TextoIA texto={m.texto} />}
                  {m.acoes && <AcoesIA acoes={m.acoes} onAbrir={() => setAberto(false)} />}
                </div>
              </div>
            ))}
            {pensando && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Consultando o sistema…</div>
            )}
            <div ref={fim} />
          </div>

          <form className="border-t p-3" onSubmit={(e) => { e.preventDefault(); void enviar(texto) }}>
            <div className="flex items-end gap-2">
              <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclas} rows={2} maxLength={4000}
                placeholder="Pergunte ou peça algo…" aria-label="Mensagem para o assistente" className="min-h-0 resize-none" />
              <Button type="submit" size="icon" disabled={pensando || !texto.trim()} aria-label="Enviar"><SendHorizontal /></Button>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">A IA pode errar. Confira números importantes antes de decidir.</p>
          </form>
        </section>
      )}
    </>
  )
}
