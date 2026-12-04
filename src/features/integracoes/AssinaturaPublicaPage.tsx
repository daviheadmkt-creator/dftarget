import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, PenLine, Printer, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Marca } from '@/features/auth/AuthLayout'
import { tokenDaUrl } from '@/features/criativos/regras'
import { brl, data, dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { abrirAssinatura, assinar, type AberturaAssinatura } from './api'
import { formatarDocumento, nomePapelAssinatura } from './regras'

const DEMO: AberturaAssinatura = {
  documento: {
    contrato: 'demo', titulo: 'Gestão de redes sociais (exemplo)', tipo: 'mensal', valor_centavos: 200000, inicio: '2026-12-01', fim: null,
    clausulas: '1. OBJETO — A CONTRATADA fará o planejamento, a criação e a publicação de 12 posts por mês.\n\n2. PRAZO — Prazo indeterminado, com aviso prévio de 30 dias para encerrar.',
    contratada: { nome: 'DFTARGET', documento: '' }, contratante: { nome: 'Padaria Sol', documento: '12345678000190', contato: 'Ana Souza' },
    signatarios: [{ nome: 'Ana Souza', papel: 'contratante', documento: '' }, { nome: 'Davi Silva', papel: 'contratada', documento: '' }],
  },
  hash: '0'.repeat(64),
  voce: { nome: 'Ana Souza', papel: 'contratante', pede_documento: false, assinado_em: null, expira_em: '2026-12-31T00:00:00Z' },
  assinaturas: [{ nome: 'Ana Souza', papel: 'contratante', assinado_em: null }, { nome: 'Davi Silva', papel: 'contratada', assinado_em: null }],
}

/** Página pública de assinatura do contrato (link exclusivo de cada signatário). */
export function AssinaturaPublicaPage() {
  const [token, setToken] = useState(() => tokenDaUrl(window.location.hash))
  useEffect(() => {
    const f = () => setToken(tokenDaUrl(window.location.hash))
    window.addEventListener('hashchange', f)
    document.title = 'Assinatura de contrato'
    return () => window.removeEventListener('hashchange', f)
  }, [])
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['assinatura', token], queryFn: () => (modoVisualizacao ? Promise.resolve(DEMO) : abrirAssinatura(token!)), enabled: modoVisualizacao || !!token, retry: false, refetchOnWindowFocus: false })
  const [nome, setNome] = useState('')
  const [doc, setDoc] = useState('')
  const [li, setLi] = useState(false)
  const ok = useMutation({
    mutationFn: () => (modoVisualizacao ? Promise.resolve({ hash: DEMO.hash, faltam: 1 }) : assinar(token!, nome.trim(), doc)),
    onSuccess: (r) => {
      toast.success(r.faltam ? 'Assinatura registrada. Falta(m) outra(s) assinatura(s).' : 'Contrato assinado por todos!')
      void qc.invalidateQueries({ queryKey: ['assinatura', token] })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const a = q.data
  const d = a?.documento

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card print:border-0">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3"><Marca />{a && <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}><Printer /> Imprimir / PDF</Button>}</div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        {!modoVisualizacao && !token ? <Aviso t="Link incompleto" d="Abra o endereço completo que você recebeu." /> : q.isLoading ? (
          <div className="flex justify-center py-20"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
        ) : q.error || !a || !d ? <Aviso t="Link inválido ou expirado" d="Peça um novo link a quem enviou o contrato." /> : (
          <>
            <div>
              <p className="text-sm text-muted-foreground">Contrato para assinatura eletrônica</p>
              <h1 className="font-display text-2xl font-bold">{d.titulo}</h1>
            </div>
            <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">Contratada</dt><dd>{d.contratada.nome}{d.contratada.documento ? ` · ${formatarDocumento(d.contratada.documento)}` : ''}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Contratante</dt><dd>{d.contratante.nome}{d.contratante.documento ? ` · ${formatarDocumento(d.contratante.documento)}` : ''}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Valor</dt><dd>{brl(d.valor_centavos)} {d.tipo === 'mensal' ? 'por mês' : '(pagamento único)'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{d.tipo === 'mensal' ? 'Início' : 'Vencimento'}</dt><dd>{data(d.inicio)}{d.fim ? ` até ${data(d.fim)}` : d.tipo === 'mensal' ? ' · prazo indeterminado' : ''}</dd></div>
            </dl>
            <section className="rounded-lg border bg-card p-5">
              <h2 className="mb-3 font-semibold">Cláusulas</h2>
              <div className="whitespace-pre-wrap text-sm leading-relaxed">{d.clausulas || 'Este contrato não tem cláusulas adicionais.'}</div>
            </section>
            <section className="space-y-2">
              <h2 className="font-semibold">Assinaturas</h2>
              <ul className="space-y-1.5">
                {a.assinaturas.map((s, i) => (
                  <li key={i} className="flex items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                    {s.assinado_em ? <CheckCircle2 className="size-4 text-success" /> : <PenLine className="size-4 text-muted-foreground" />}
                    <span className="flex-1">{s.nome} <span className="text-xs text-muted-foreground">· {nomePapelAssinatura(s.papel)}</span></span>
                    <span className="text-xs text-muted-foreground">{s.assinado_em ? `assinou em ${dataHora(s.assinado_em)}` : 'pendente'}</span>
                  </li>
                ))}
              </ul>
            </section>

            {a.voce.assinado_em ? (
              <div className="rounded-lg border border-success/40 bg-success/10 p-4 text-sm">
                <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 text-success" /> Você assinou em {dataHora(a.voce.assinado_em)}.</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">Código de verificação do documento (SHA-256): {a.hash}</p>
              </div>
            ) : (
              <form className="space-y-3 rounded-lg border bg-card p-5 print:hidden" onSubmit={(e) => {
                e.preventDefault()
                if (nome.trim().length < 3) return toast.error('Digite seu nome completo.')
                if (!li) return toast.error('Confirme que leu e concorda.')
                ok.mutate()
              }}>
                <h2 className="font-semibold">Assinar como {a.voce.nome} ({nomePapelAssinatura(a.voce.papel)})</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Seu nome completo" htmlFor="as-nome" obrigatorio><Input id="as-nome" autoComplete="name" maxLength={150} value={nome} onChange={(e) => setNome(e.target.value)} /></Field>
                  <Field label="CPF/CNPJ" htmlFor="as-doc" obrigatorio={a.voce.pede_documento}><Input id="as-doc" inputMode="numeric" maxLength={18} value={doc} onChange={(e) => setDoc(e.target.value)} /></Field>
                </div>
                <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={li} onCheckedChange={(v) => setLi(!!v)} />
                  <span>Li o contrato e concordo com seus termos. Entendo que esta assinatura eletrônica tem validade jurídica e que serão registrados data, hora, IP e navegador.</span></label>
                <Button type="submit" disabled={ok.isPending}>{ok.isPending ? <Loader2 className="animate-spin" /> : <PenLine />} Assinar contrato</Button>
                <p className="break-all text-[11px] text-muted-foreground">Código de verificação do documento (SHA-256): {a.hash} · link válido até {dataHora(a.voce.expira_em)}</p>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function Aviso({ t, d }: { t: string; d: string }) {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <div className="rounded-full bg-muted p-4 text-muted-foreground"><ShieldAlert className="size-8" /></div>
      <h1 className="text-xl font-semibold">{t}</h1>
      <p className="text-sm text-muted-foreground">{d}</p>
    </div>
  )
}
