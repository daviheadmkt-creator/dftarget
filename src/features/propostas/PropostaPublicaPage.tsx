import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, Printer, ShieldAlert, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input, Textarea } from '@/components/ui/input'
import { Marca } from '@/features/auth/AuthLayout'
import { tokenDaUrl } from '@/features/criativos/regras'
import { brl, data, dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { abrirProposta, aceitarProposta, recusarProposta, type DocumentoProposta } from './api'
import { numeroProposta, valorPrimeiroAno } from './regras'

const DEMO: DocumentoProposta = {
  numero: 12, titulo: 'Gestão de marketing digital (exemplo)', introducao: 'Proposta para aumentar a geração de pedidos pelo Instagram e Google.', termos: '• Valores mensais por prazo indeterminado, cancelamento com 30 dias de aviso.',
  desconto: 0, validade: null, primeiro_vencimento: null, total_pontual: 450000, total_mensal: 315000, agencia: 'DFTARGET', cliente: 'Padaria Sol', contato: 'Ana',
  itens: [
    { descricao: 'Social media (12 posts/mês)', detalhes: 'Planejamento, criação e publicação', quantidade: 1, valor_unitario: 200000, cobranca: 'mensal', total: 200000 },
    { descricao: 'Gestão de tráfego pago', detalhes: 'Meta Ads e Google Ads', quantidade: 1, valor_unitario: 115000, cobranca: 'mensal', total: 115000 },
    { descricao: 'Site institucional', detalhes: '5 páginas + blog', quantidade: 1, valor_unitario: 450000, cobranca: 'pontual', total: 450000 },
  ],
  situacao: 'aberta', aceite: null, recusa: null,
}

export function PropostaPublicaPage() {
  const [token, setToken] = useState(() => tokenDaUrl(window.location.hash))
  useEffect(() => {
    const f = () => setToken(tokenDaUrl(window.location.hash))
    window.addEventListener('hashchange', f)
    document.title = 'Proposta comercial'
    return () => window.removeEventListener('hashchange', f)
  }, [])
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['proposta-publica', token], queryFn: () => (modoVisualizacao ? Promise.resolve(DEMO) : abrirProposta(token!)), enabled: modoVisualizacao || !!token, retry: false, refetchOnWindowFocus: false })
  const [nome, setNome] = useState('')
  const [doc, setDoc] = useState('')
  const [li, setLi] = useState(false)
  const [recusar, setRecusar] = useState(false)
  const [motivo, setMotivo] = useState('')
  const demo = () => { toast.info('Modo visualização: nada foi gravado.'); return Promise.resolve() }
  const aceitar = useMutation({
    mutationFn: () => (modoVisualizacao ? demo() : aceitarProposta(token!, nome.trim(), doc.trim())),
    onSuccess: () => { toast.success('Proposta aceita! A agência foi avisada.'); void qc.invalidateQueries({ queryKey: ['proposta-publica', token] }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const recusa = useMutation({
    mutationFn: () => (modoVisualizacao ? demo() : recusarProposta(token!, motivo.trim())),
    onSuccess: () => { toast.success('Resposta enviada à agência.'); void qc.invalidateQueries({ queryKey: ['proposta-publica', token] }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const p = q.data
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card print:border-0">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3"><Marca />{p && <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}><Printer /> Imprimir / PDF</Button>}</div>
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        {!modoVisualizacao && !token ? <Aviso t="Link incompleto" d="Abra o endereço completo que a agência enviou." /> : q.isLoading ? (
          <div className="flex justify-center py-20 text-muted-foreground"><Loader2 className="animate-spin" /></div>
        ) : q.error ? <Aviso t="Não foi possível abrir" d={mensagemErro(q.error)} /> : !p ? <Aviso t="Link inválido" d="Esta proposta foi substituída ou cancelada. Peça um novo link à agência." /> : (
          <>
            {modoVisualizacao && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm print:hidden">Modo visualização: exemplo de como o cliente vê a proposta. Nada é gravado.</p>}
            <div>
              <p className="text-sm text-muted-foreground">Proposta {numeroProposta(p.numero)} · {p.agencia} para {p.cliente}</p>
              <h1 className="font-display text-3xl font-bold">{p.titulo}</h1>
              {p.validade && <p className="text-sm text-muted-foreground">Válida até {data(p.validade)}</p>}
            </div>
            {p.introducao && <p className="whitespace-pre-wrap leading-relaxed">{p.introducao}</p>}
            <section className="overflow-hidden rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="p-3">Serviço</th><th className="p-3 text-right">Qtd.</th><th className="p-3 text-right">Valor</th><th className="p-3 text-right">Total</th></tr></thead>
                <tbody>
                  {p.itens.map((i, k) => (
                    <tr key={k} className="border-t align-top">
                      <td className="p-3"><p className="font-medium">{i.descricao}</p>{i.detalhes && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{i.detalhes}</p>}</td>
                      <td className="p-3 text-right tabular-nums">{Number(i.quantidade).toLocaleString('pt-BR')}</td>
                      <td className="p-3 text-right tabular-nums">{brl(i.valor_unitario)}</td>
                      <td className="p-3 text-right tabular-nums">{brl(i.total)}{i.cobranca === 'mensal' && <span className="text-xs text-muted-foreground">/mês</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-1 border-t bg-muted/30 p-4 text-right text-sm">
                {Number(p.desconto) > 0 && <p className="text-muted-foreground">Desconto de {Number(p.desconto).toLocaleString('pt-BR')}% aplicado</p>}
                {p.total_mensal > 0 && <p>Investimento mensal: <b className="text-lg">{brl(p.total_mensal)}</b></p>}
                {p.total_pontual > 0 && <p>Investimento único: <b className="text-lg">{brl(p.total_pontual)}</b></p>}
                {p.total_mensal > 0 && <p className="text-xs text-muted-foreground">Total do 1º ano: {brl(valorPrimeiroAno({ pontual: p.total_pontual, mensal: p.total_mensal }))}</p>}
                {p.primeiro_vencimento && <p className="text-xs text-muted-foreground">1º vencimento: {data(p.primeiro_vencimento)}</p>}
              </div>
            </section>
            {p.termos && <section><h2 className="mb-1 font-medium">Condições</h2><p className="whitespace-pre-wrap text-sm text-muted-foreground">{p.termos}</p></section>}

            {p.situacao === 'aceita' && p.aceite ? (
              <p className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/5 p-4"><CheckCircle2 className="text-success" /> Aceita por <b>{p.aceite.nome}</b> em {dataHora(p.aceite.em)}. Obrigado!</p>
            ) : p.situacao === 'recusada' ? (
              <p className="flex items-center gap-2 rounded-lg border p-4"><XCircle className="text-destructive" /> Proposta recusada em {dataHora(p.recusa?.em)}.</p>
            ) : p.situacao === 'expirada' ? (
              <p className="rounded-lg border border-warning/40 bg-warning/10 p-4">Esta proposta expirou. Fale com a agência para receber uma atualizada.</p>
            ) : (
              <section className="space-y-3 rounded-lg border bg-card p-5 print:hidden">
                {!recusar ? (
                  <>
                    <h2 className="font-display text-lg font-semibold">Aceitar a proposta</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Nome completo" htmlFor="ac-n" obrigatorio><Input id="ac-n" maxLength={150} value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" /></Field>
                      <Field label="CPF ou CNPJ" htmlFor="ac-d" ajuda="Opcional"><Input id="ac-d" maxLength={30} value={doc} onChange={(e) => setDoc(e.target.value)} /></Field>
                    </div>
                    <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={li} onCheckedChange={(x) => setLi(!!x)} /> Li e aceito os serviços, valores e condições desta proposta. O aceite fica registrado com data, hora e IP.</label>
                    <div className="flex flex-wrap gap-2">
                      <Button className="bg-success text-white hover:bg-success/90" disabled={!li || nome.trim().length < 3 || aceitar.isPending} onClick={() => aceitar.mutate()}>{aceitar.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Aceitar proposta</Button>
                      <Button variant="ghost" onClick={() => setRecusar(true)}>Recusar</Button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 className="font-display text-lg font-semibold">Recusar a proposta</h2>
                    <Textarea rows={3} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Conte o motivo (preço, escopo, prazo…) para a agência poder ajustar." />
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setRecusar(false)}>Voltar</Button>
                      <Button variant="destructive" disabled={motivo.trim().length < 3 || recusa.isPending} onClick={() => recusa.mutate()}>{recusa.isPending && <Loader2 className="animate-spin" />} Enviar recusa</Button>
                    </div>
                  </>
                )}
              </section>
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
