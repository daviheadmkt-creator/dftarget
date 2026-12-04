import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Palette, Paperclip, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { chavesOp, listarProjetos } from '@/features/operacao/api'
import { mensagemErro } from '@/lib/supabase'
import { atualizarCriativo, chavesCri, criarCriativo, enviarArquivo, novaVersao, type Criativo, type DadosCriativo, type DadosVersao, type Versao } from './api'
import { FORMATOS, PLATAFORMAS, tamanho, TIPOS_ACEITOS, validarArquivo } from './regras'

/** Seleção de arquivos com validação (tipo e 50 MB) antes de enviar. */
export function CampoArquivos({ arquivos, onChange }: { arquivos: File[]; onChange: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const adicionar = (lista: FileList | null) => {
    if (!lista) return
    const ok: File[] = []
    for (const f of Array.from(lista)) {
      const erro = validarArquivo(f)
      if (erro) toast.error(erro)
      else ok.push(f)
    }
    const total = [...arquivos, ...ok]
    if (total.length > 20) toast.error('No máximo 20 arquivos por versão.')
    onChange(total.slice(0, 20))
  }
  return (
    <div
      className="rounded-md border border-dashed p-3"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); adicionar(e.dataTransfer.files) }}
    >
      <input ref={ref} type="file" multiple accept={TIPOS_ACEITOS.join(',')} className="hidden" onChange={(e) => { adicionar(e.target.files); e.target.value = '' }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => ref.current?.click()}><Upload /> Escolher arquivos</Button>
        <span className="text-xs text-muted-foreground">ou arraste aqui · imagens, vídeos ou PDF até 50 MB</span>
      </div>
      {arquivos.length > 0 && (
        <ul className="mt-2 space-y-1">
          {arquivos.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm">
              <Paperclip className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-muted-foreground">{tamanho(f.size)}</span>
              <button type="button" aria-label={`Remover ${f.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => onChange(arquivos.filter((_, j) => j !== i))}><X className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const localParaIso = (v: string) => (v ? new Date(`${v}:00-03:00`).toISOString() : null)
const isoParaLocal = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(new Date(iso).getTime() - 3 * 3600 * 1000)
  return d.toISOString().slice(0, 16)
}

function CamposVersao({ v, setV }: { v: DadosVersao; setV: (v: DadosVersao) => void }) {
  return (
    <>
      <Field label="Legenda / texto" htmlFor="v-leg" className="sm:col-span-2">
        <Textarea id="v-leg" rows={4} maxLength={10000} value={v.caption} onChange={(e) => setV({ ...v, caption: e.target.value })} />
      </Field>
      <Field label="Título do anúncio" htmlFor="v-tit">
        <Input id="v-tit" maxLength={500} value={v.headline} onChange={(e) => setV({ ...v, headline: e.target.value })} />
      </Field>
      <Field label="Chamada (CTA)" htmlFor="v-cta">
        <Input id="v-cta" maxLength={100} value={v.cta} onChange={(e) => setV({ ...v, cta: e.target.value })} placeholder="Ex.: Saiba mais" />
      </Field>
      <Field label="Link de destino" htmlFor="v-link" className="sm:col-span-2">
        <Input id="v-link" type="url" maxLength={2000} value={v.link_url} onChange={(e) => setV({ ...v, link_url: e.target.value })} placeholder="https://" />
      </Field>
    </>
  )
}

const linkValido = (u: string) => !u || /^https?:\/\/\S+$/.test(u)

async function subir(org: string, arquivos: File[], aoProgredir: (n: number) => void) {
  const enviados = []
  for (const [i, f] of arquivos.entries()) {
    enviados.push(await enviarArquivo(org, f))
    aoProgredir(i + 1)
  }
  return enviados
}

export function CriativoDialog({ criativo, onFechar, onCriado }: { criativo?: Criativo; onFechar: () => void; onCriado?: (id: string) => void }) {
  const { org, conta } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const [f, setF] = useState<DadosCriativo>(
    criativo
      ? { client_id: criativo.client_id, project_id: criativo.project_id, name: criativo.name, format: criativo.format, platform: criativo.platform, owner_id: criativo.owner_id, publish_at: criativo.publish_at, approval_due: criativo.approval_due, client_approval: criativo.client_approval, internal_notes: criativo.internal_notes }
      : { client_id: '', project_id: null, name: '', format: 'imagem', platform: 'instagram', owner_id: conta?.id ?? null, publish_at: null, approval_due: null, client_approval: true, internal_notes: '' },
  )
  const [etapaInicial, setEtapaInicial] = useState<'briefing' | 'criacao'>('briefing')
  const [v, setV] = useState<DadosVersao>({ caption: '', headline: '', cta: '', link_url: '', change_note: '' })
  const [arquivos, setArquivos] = useState<File[]>([])
  const [enviados, setEnviados] = useState(0)
  const salvar = useMutation({
    mutationFn: async () => {
      if (criativo) {
        const { client_id: _c, ...resto } = f
        await atualizarCriativo(criativo.id, resto)
        return criativo.id
      }
      const subidos = await subir(org, arquivos, setEnviados)
      return criarCriativo(org, { ...f, status: etapaInicial }, v, subidos)
    },
    onSuccess: (id) => {
      toast.success(criativo ? 'Criativo atualizado.' : 'Criativo criado.')
      void qc.invalidateQueries({ queryKey: chavesCri.lista(org) })
      void qc.invalidateQueries({ queryKey: chavesCri.detalhe(id) })
      onFechar()
      if (!criativo) onCriado?.(id)
    },
    onError: (e) => { setEnviados(0); toast.error(mensagemErro(e)) },
  })
  return (
    <Dialog open onOpenChange={(o) => !o && !salvar.isPending && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Palette className="size-5 text-primary" /> {criativo ? 'Editar criativo' : 'Novo criativo'}</DialogTitle>
          {criativo && <DialogDescription>Para mudar a peça, a legenda ou os arquivos, crie uma nova versão.</DialogDescription>}
        </DialogHeader>
        <form
          id="form-criativo"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.client_id) return toast.error('Escolha o cliente.')
            if (!f.name.trim()) return toast.error('Dê um nome ao criativo.')
            if (!criativo && !linkValido(v.link_url.trim())) return toast.error('O link de destino precisa começar com http:// ou https://')
            salvar.mutate()
          }}
        >
          <Field label="Nome" htmlFor="c-nome" className="sm:col-span-2" obrigatorio>
            <Input id="c-nome" maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Carrossel Black Friday — semana 1" />
          </Field>
          <Field label="Cliente" htmlFor="c-cli" obrigatorio>
            <NativeSelect id="c-cli" disabled={!!criativo} value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}>
              <option value="">Escolha…</option>
              {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Projeto" htmlFor="c-proj">
            <NativeSelect id="c-proj" value={f.project_id ?? ''} onChange={(e) => setF({ ...f, project_id: e.target.value || null })}>
              <option value="">Nenhum</option>
              {projetos.data?.filter((p) => (!f.client_id || !p.client_id || p.client_id === f.client_id) && (p.status !== 'cancelado' || p.id === f.project_id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Formato" htmlFor="c-fmt">
            <NativeSelect id="c-fmt" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as DadosCriativo['format'] })}>
              {FORMATOS.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Plataforma" htmlFor="c-plat">
            <NativeSelect id="c-plat" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value as DadosCriativo['platform'] })}>
              {PLATAFORMAS.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Responsável" htmlFor="c-resp">
            <NativeSelect id="c-resp" value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
              <option value="">Ninguém</option>
              {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
            </NativeSelect>
          </Field>
          {!criativo && (
            <Field label="Começa em" htmlFor="c-etapa">
              <NativeSelect id="c-etapa" value={etapaInicial} onChange={(e) => setEtapaInicial(e.target.value as 'briefing' | 'criacao')}>
                <option value="briefing">Briefing</option>
                <option value="criacao">Em criação</option>
              </NativeSelect>
            </Field>
          )}
          <Field label="Prazo para o cliente aprovar" htmlFor="c-prazo">
            <Input id="c-prazo" type="date" value={f.approval_due ?? ''} onChange={(e) => setF({ ...f, approval_due: e.target.value || null })} />
          </Field>
          <Field label="Publicação prevista" htmlFor="c-pub" ajuda="Horário de Brasília.">
            <Input id="c-pub" type="datetime-local" value={isoParaLocal(f.publish_at)} onChange={(e) => setF({ ...f, publish_at: localParaIso(e.target.value) })} />
          </Field>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <Checkbox className="mt-0.5" checked={f.client_approval} disabled={criativo?.status === 'aguardando_cliente'} onCheckedChange={(x) => setF({ ...f, client_approval: !!x })} />
            <span>Precisa da aprovação do cliente <span className="block text-xs text-muted-foreground">Desmarcado: aprovado na revisão interna, já fica pronto para agendar.</span></span>
          </label>
          <Field label="Briefing / observações internas" htmlFor="c-obs" className="sm:col-span-2" ajuda="Nunca aparece para o cliente.">
            <Textarea id="c-obs" rows={3} maxLength={5000} value={f.internal_notes} onChange={(e) => setF({ ...f, internal_notes: e.target.value })} />
          </Field>
          {!criativo && (
            <>
              <p className="pt-2 text-sm font-medium sm:col-span-2">Versão 1 <span className="font-normal text-muted-foreground">(pode ficar em branco no briefing)</span></p>
              <CamposVersao v={v} setV={setV} />
              <div className="sm:col-span-2"><CampoArquivos arquivos={arquivos} onChange={setArquivos} /></div>
            </>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={salvar.isPending} onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-criativo" disabled={salvar.isPending}>
            {salvar.isPending && <Loader2 className="animate-spin" />}
            {salvar.isPending && arquivos.length && !criativo ? `Enviando ${enviados}/${arquivos.length}…` : 'Salvar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function NovaVersaoDialog({ criativo, atual, onFechar }: { criativo: Criativo; atual: Versao | undefined; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [v, setV] = useState<DadosVersao>({ caption: atual?.caption ?? '', headline: atual?.headline ?? '', cta: atual?.cta ?? '', link_url: atual?.link_url ?? '', change_note: '' })
  const [arquivos, setArquivos] = useState<File[]>([])
  const [manter, setManter] = useState(true)
  const [enviados, setEnviados] = useState(0)
  const anteriores = atual?.creative_files.length ?? 0
  const salvar = useMutation({
    mutationFn: async () => novaVersao(criativo.id, criativo.current_version, v, await subir(org, arquivos, setEnviados), manter),
    onSuccess: (n) => {
      toast.success(`Versão ${n} criada e enviada para a revisão interna.`)
      void qc.invalidateQueries({ queryKey: chavesCri.lista(org) })
      void qc.invalidateQueries({ queryKey: chavesCri.detalhe(criativo.id) })
      onFechar()
    },
    onError: (e) => { setEnviados(0); toast.error(mensagemErro(e)) },
  })
  return (
    <Dialog open onOpenChange={(o) => !o && !salvar.isPending && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nova versão (v{criativo.current_version + 1})</DialogTitle>
          <DialogDescription>A versão anterior fica guardada como estava. A nova volta para a revisão interna{criativo.status === 'aguardando_cliente' ? ' e o link já enviado ao cliente deixa de valer para este criativo' : ''}.</DialogDescription>
        </DialogHeader>
        <form
          id="form-versao"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!v.change_note.trim()) return toast.error('Conte o que mudou nesta versão.')
            if (!linkValido(v.link_url.trim())) return toast.error('O link de destino precisa começar com http:// ou https://')
            if ((manter ? anteriores : 0) + arquivos.length > 20) return toast.error('No máximo 20 arquivos por versão.')
            salvar.mutate()
          }}
        >
          <Field label="O que mudou" htmlFor="v-mud" className="sm:col-span-2" obrigatorio>
            <Input id="v-mud" maxLength={2000} value={v.change_note} onChange={(e) => setV({ ...v, change_note: e.target.value })} placeholder="Ex.: Logo maior e nova cor de fundo, como o cliente pediu" />
          </Field>
          <CamposVersao v={v} setV={setV} />
          {anteriores > 0 && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Checkbox checked={manter} onCheckedChange={(x) => setManter(!!x)} /> Manter os {anteriores} arquivo(s) da versão anterior
            </label>
          )}
          <div className="sm:col-span-2"><CampoArquivos arquivos={arquivos} onChange={setArquivos} /></div>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={salvar.isPending} onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-versao" disabled={salvar.isPending}>
            {salvar.isPending && <Loader2 className="animate-spin" />}
            {salvar.isPending && arquivos.length ? `Enviando ${enviados}/${arquivos.length}…` : 'Criar versão'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
