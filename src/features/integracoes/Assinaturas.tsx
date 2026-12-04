import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, FileCheck2, Loader2, PenLine, Plus, Printer, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { RAIZ_FIN, type Contrato } from '@/features/financeiro/api'
import { dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { adicionarSignatario, chavesInt, listarSignatarios, revogarSignatario, type Signatario } from './api'
import { Copiavel } from './Copiavel'
import { documentoValido, formatarDocumento, nomePapelAssinatura, PAPEIS_ASSINATURA, soDigitos, type PapelAssinatura } from './regras'

const situacao = (s: Signatario) =>
  s.signed_at ? { t: 'Assinado', v: 'success' as const } : s.revoked_at ? { t: 'Revogado', v: 'neutral' as const }
    : new Date(s.expires_at) < new Date() ? { t: 'Expirado', v: 'danger' as const } : s.viewed_at ? { t: 'Visualizou', v: 'info' as const } : { t: 'Aguardando', v: 'default' as const }

/** Assinatura eletrônica do contrato: signatários, links e evidências. */
export function AssinaturasContrato({ contrato, contatoCliente }: { contrato: Contrato; contatoCliente?: string }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesInt.assinaturas(contrato.id), queryFn: () => listarSignatarios(contrato.id) })
  const [novo, setNovo] = useState(false)
  const [f, setF] = useState({ nome: contatoCliente ?? '', email: '', documento: '', papel: 'contratante' as PapelAssinatura, dias: 15 })
  const [link, setLink] = useState<{ nome: string; url: string } | null>(null)
  const [evidencias, setEvidencias] = useState(false)
  const recarregar = () => { void qc.invalidateQueries({ queryKey: chavesInt.assinaturas(contrato.id) }); void qc.invalidateQueries({ queryKey: RAIZ_FIN }) }
  const adicionar = useMutation({
    mutationFn: () => adicionarSignatario(contrato.id, { ...f, nome: f.nome.trim(), documento: soDigitos(f.documento) }),
    onSuccess: (token) => {
      setLink({ nome: f.nome.trim(), url: `${window.location.origin}/assinatura#${token}` })
      setNovo(false)
      setF({ nome: '', email: '', documento: '', papel: 'contratada', dias: 15 })
      recarregar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const revogar = useMutation({ mutationFn: revogarSignatario, onSuccess: recarregar, onError: (e) => toast.error(mensagemErro(e)) })
  const lista = q.data ?? []
  const ativos = lista.filter((s) => !s.revoked_at)
  const algumAssinou = ativos.some((s) => s.signed_at)
  const podeIncluir = !contrato.cancelled_at && !contrato.signed_at && !algumAssinou

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-medium">Assinatura eletrônica</p>
        {contrato.signed_at && <Badge variant="success"><FileCheck2 className="mr-1 size-3" /> Assinado em {dataHora(contrato.signed_at)}</Badge>}
      </div>
      {!contrato.terms?.trim() && !ativos.length && <p className="text-xs text-muted-foreground">Escreva as cláusulas em “Editar” antes de enviar para assinatura: o texto fica travado depois do envio.</p>}
      {link && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm">Link de assinatura de <b>{link.nome}</b> (envie por e-mail ou WhatsApp; ele não aparece de novo):</p>
          <Copiavel texto={link.url} bloco />
          <Button size="sm" variant="outline" onClick={() => setLink(null)}>Fechar</Button>
        </div>
      )}
      {!!lista.length && (
        <ul className="space-y-1.5">
          {lista.map((s) => {
            const st = situacao(s)
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                <PenLine className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{s.name}</span> <span className="text-xs text-muted-foreground">· {nomePapelAssinatura(s.role)}{s.document ? ` · ${formatarDocumento(s.document)}` : ''}</span>
                  {s.signed_at && <span className="block text-[11px] text-muted-foreground">assinou em {dataHora(s.signed_at)}</span>}
                </span>
                <Badge variant={st.v}>{st.t}</Badge>
                {!s.signed_at && !s.revoked_at && (
                  <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={revogar.isPending} onClick={() => window.confirm(`Revogar o link de ${s.name}?`) && revogar.mutate(s.id)}><XCircle /> Revogar</Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {podeIncluir && !novo && <Button size="sm" variant="outline" onClick={() => setNovo(true)}><Plus /> Adicionar signatário</Button>}
        {algumAssinou && <Button size="sm" variant="outline" onClick={() => setEvidencias(true)}><Eye /> Evidências</Button>}
      </div>
      {novo && (
        <form className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault()
          if (f.nome.trim().length < 3) return toast.error('Informe o nome completo.')
          if (!documentoValido(f.documento)) return toast.error('CPF/CNPJ inválido.')
          adicionar.mutate()
        }}>
          <Field label="Nome completo" htmlFor="sg-nome" obrigatorio><Input id="sg-nome" maxLength={150} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
          <Field label="Papel" htmlFor="sg-papel">
            <NativeSelect id="sg-papel" value={f.papel} onChange={(e) => setF({ ...f, papel: e.target.value as PapelAssinatura })}>
              {PAPEIS_ASSINATURA.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="CPF/CNPJ" htmlFor="sg-doc" ajuda="Se informado, a pessoa precisa digitar o mesmo número para assinar.">
            <Input id="sg-doc" inputMode="numeric" maxLength={18} value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} />
          </Field>
          <Field label="E-mail" htmlFor="sg-email"><Input id="sg-email" type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Link válido por (dias)" htmlFor="sg-dias">
            <Input id="sg-dias" type="number" min={1} max={60} value={f.dias} onChange={(e) => setF({ ...f, dias: Math.min(60, Math.max(1, Number(e.target.value) || 1)) })} />
          </Field>
          <div className="flex items-end gap-2">
            <Button type="button" variant="outline" onClick={() => setNovo(false)}>Cancelar</Button>
            <Button type="submit" disabled={adicionar.isPending}>{adicionar.isPending && <Loader2 className="animate-spin" />} Gerar link</Button>
          </div>
        </form>
      )}
      {evidencias && <Evidencias contrato={contrato} signatarios={ativos} onFechar={() => setEvidencias(false)} />}
    </div>
  )
}

/** relatório de evidências (para imprimir/guardar junto do contrato) */
function Evidencias({ contrato, signatarios, onFechar }: { contrato: Contrato; signatarios: Signatario[]; onFechar: () => void }) {
  return (
    <div className="space-y-3 rounded-lg border p-4 text-sm print:border-0">
      <div className="flex items-center gap-2">
        <p className="flex-1 font-semibold">Evidências de assinatura · {contrato.title}</p>
        <Button size="sm" variant="outline" className="print:hidden" onClick={() => window.print()}><Printer /> Imprimir</Button>
        <Button size="sm" variant="ghost" className="print:hidden" onClick={onFechar}>Fechar</Button>
      </div>
      <p className="text-xs text-muted-foreground">Assinatura eletrônica (Lei 14.063/2020, art. 4º): cada pessoa acessou um link exclusivo, confirmou nome{signatarios.some((s) => s.document) ? ' e CPF/CNPJ' : ''} e aceitou o texto. O código de verificação (SHA-256) identifica o conteúdo exato assinado.</p>
      <ul className="space-y-2">
        {signatarios.map((s) => (
          <li key={s.id} className="rounded-md border p-2 text-xs">
            <p className="font-medium">{s.signed_name ?? s.name} · {nomePapelAssinatura(s.role)}</p>
            {s.signed_at ? (
              <>
                <p>Assinado em {dataHora(s.signed_at)}{s.signed_document ? ` · documento ${formatarDocumento(s.signed_document)}` : ''}</p>
                <p>IP {s.signed_ip || '—'} · {s.signed_user_agent || 'navegador não informado'}</p>
                <p className="break-all font-mono">SHA-256: {s.document_hash}</p>
              </>
            ) : <p className="text-muted-foreground">Ainda não assinou.</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}
