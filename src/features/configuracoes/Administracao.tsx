import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download, HardDrive, Loader2, Minus, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { PAPEIS } from '@/features/auth/papeis'
import { celulaCsv } from '@/features/financeiro/regras'
import { cor } from '@/features/operacao/regras'
import { SeletorCor } from '@/features/operacao/Etiquetas'
import { tamanho } from '@/features/criativos/regras'
import { dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useEquipe } from './useEquipe'

/* ------------------------------------------------------------------ Departamentos */

interface Departamento { id: string; name: string; color: string; lead_id: string | null; department_members: { user_id: string }[] }
const chaveDep = (org: string) => ['departamentos', org] as const
export async function listarDepartamentos(org: string): Promise<Departamento[]> {
  return (verificar(await supabase.from('departments').select('id,name,color,lead_id,department_members(user_id)').eq('organization_id', org).order('name')) ?? []) as Departamento[]
}
export function useDepartamentos() {
  const { org } = useAuth()
  const q = useQuery({ queryKey: chaveDep(org), queryFn: () => listarDepartamentos(org), staleTime: 5 * 60_000, enabled: !!org })
  return q.data ?? []
}

export function Departamentos() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos, nome } = useEquipe()
  const q = useQuery({ queryKey: chaveDep(org), queryFn: () => listarDepartamentos(org) })
  const [novo, setNovo] = useState({ name: '', color: 'primary' as Parameters<typeof SeletorCor>[0]['valor'] })
  const inval = () => void qc.invalidateQueries({ queryKey: chaveDep(org) })
  const acao = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const criar = () => acao.mutate(async () => {
    verificar(await supabase.from('departments').insert({ organization_id: org, name: novo.name.trim(), color: novo.color }))
    setNovo({ name: '', color: 'primary' })
  })
  if (q.isLoading) return <Carregando />
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Organize a equipe em departamentos (Criação, Mídia, Atendimento…). As tarefas podem ser filtradas por departamento.</p>
      {pode.administrar && (
        <form className="flex flex-wrap items-center gap-2 rounded-lg bg-card p-3 shadow-card" onSubmit={(e) => { e.preventDefault(); if (novo.name.trim()) criar() }}>
          <Input className="w-56" placeholder="Novo departamento" maxLength={80} value={novo.name} onChange={(e) => setNovo({ ...novo, name: e.target.value })} />
          <SeletorCor valor={novo.color} onChange={(c) => c && setNovo({ ...novo, color: c })} />
          <Button type="submit" disabled={!novo.name.trim() || acao.isPending}><Plus /> Criar</Button>
        </form>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(q.data ?? []).map((d) => (
          <div key={d.id} className="space-y-2 rounded-lg bg-card p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 font-medium"><span className={cn('size-3 rounded-full', cor(d.color).fundo)} /> {d.name}</p>
              {pode.administrar && <button aria-label={`Excluir ${d.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir o departamento "${d.name}"?`) && acao.mutate(async () => verificar(await supabase.from('departments').delete().eq('id', d.id)))}><Trash2 className="size-4" /></button>}
            </div>
            <label className="grid gap-1 text-xs text-muted-foreground">Responsável
              <NativeSelect disabled={!pode.administrar} value={d.lead_id ?? ''} onChange={(e) => acao.mutate(async () => verificar(await supabase.from('departments').update({ lead_id: e.target.value || null }).eq('id', d.id)))}>
                <option value="">Ninguém</option>
                {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
              </NativeSelect>
            </label>
            <div className="flex flex-wrap gap-1">
              {d.department_members.map((m) => (
                <Badge key={m.user_id} variant="neutral" className="gap-1">{nome(m.user_id)}
                  {pode.administrar && <button aria-label="Remover" onClick={() => acao.mutate(async () => verificar(await supabase.from('department_members').delete().eq('department_id', d.id).eq('user_id', m.user_id)))}>×</button>}
                </Badge>
              ))}
            </div>
            {pode.administrar && (
              <NativeSelect value="" aria-label="Adicionar pessoa" onChange={(e) => e.target.value && acao.mutate(async () => verificar(await supabase.from('department_members').insert({ department_id: d.id, organization_id: org, user_id: e.target.value })))}>
                <option value="">+ Adicionar pessoa</option>
                {ativos.filter((m) => m.role !== 'convidado' && !d.department_members.some((x) => x.user_id === m.user_id)).map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
              </NativeSelect>
            )}
          </div>
        ))}
        {!q.data?.length && <p className="text-sm text-muted-foreground">Nenhum departamento.</p>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Matriz de permissões */

const CAPACIDADES: { area: string; itens: [string, ...boolean[]][] }[] = [
  // ordem das colunas: admin, editor, financeiro, revisor, convidado
  { area: 'Equipe e configurações', itens: [['Convidar e gerenciar a equipe, departamentos, regras do portal', true, false, false, false, false], ['Ver o histórico de movimentações e armazenamento', true, false, false, false, false]] },
  { area: 'Comercial', itens: [['Ver CRM, clientes e propostas', true, true, true, true, false], ['Criar e editar negócios, clientes e propostas; metas', true, true, false, false, false]] },
  { area: 'Operação', itens: [['Ver projetos e tarefas', true, true, true, true, false], ['Criar e editar projetos, tarefas, modelos e quadros', true, true, false, false, false],
    ['Mudar a etapa das próprias tarefas e marcar checklist', true, true, true, true, true], ['Pedir refação', true, true, false, true, false], ['Registrar as próprias horas', true, true, true, true, true]] },
  { area: 'Criativos', itens: [['Criar peças, versões e enviar ao cliente', true, true, false, false, false], ['Aprovar internamente', true, false, false, true, false]] },
  { area: 'Financeiro', itens: [['Ver e lançar financeiro, contratos, custos e margens', true, false, true, false, false]] },
  { area: 'Clientes', itens: [['Cofre de senhas (restritas: só administrador)', true, true, false, false, false], ['Dar acesso ao Portal do Cliente', true, true, false, false, false]] },
  { area: 'Convidados', itens: [['Ver só as tarefas atribuídas e os projetos liberados', false, false, false, false, true]] },
]

export function MatrizPermissoes() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">O que cada papel pode fazer. As regras são aplicadas pelo banco de dados (não dá para burlar pela tela). Para mudar o papel de alguém, use a aba Equipe.</p>
      <div className="overflow-x-auto rounded-lg bg-card shadow-card">
        <Table>
          <TableHeader><TableRow><TableHead>Permissão</TableHead>{PAPEIS.map((p) => <TableHead key={p.id} className="text-center">{p.nome}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {CAPACIDADES.map((g) => [
              <TableRow key={g.area} className="bg-muted/40"><TableCell colSpan={PAPEIS.length + 1} className="text-xs font-semibold uppercase text-muted-foreground">{g.area}</TableCell></TableRow>,
              ...g.itens.map(([t, ...v]) => (
                <TableRow key={t}>
                  <TableCell className="text-sm">{t}</TableCell>
                  {v.map((ok, i) => <TableCell key={i} className="text-center">{ok ? <Check className="mx-auto size-4 text-success" /> : <Minus className="mx-auto size-4 text-muted-foreground/50" />}</TableCell>)}
                </TableRow>
              )),
            ])}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Histórico de movimentações */

interface Movimento { em: string; modulo: string; autor: string; texto: string }

export function Auditoria() {
  const { org } = useAuth()
  const [dias, setDias] = useState(30)
  const [modulo, setModulo] = useState('')
  const [busca, setBusca] = useState('')
  const q = useQuery({
    queryKey: ['auditoria', org, dias],
    queryFn: async () => (modoVisualizacao ? [] : ((verificar(await supabase.rpc('activity_feed', { _org: org, _de: new Date(Date.now() - dias * 864e5).toISOString(), _ate: new Date().toISOString(), _limite: 2000 })) ?? []) as Movimento[])),
  })
  const uso = useQuery({ queryKey: ['armazenamento', org], queryFn: async () => (modoVisualizacao ? null : verificar(await supabase.rpc('storage_usage', { _org: org })) as { criativos: { arquivos: number; bytes: number }; chat: { arquivos: number; bytes: number }; por_cliente: { cliente: string; bytes: number }[] }) })
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (q.data ?? []).filter((m) => (!modulo || m.modulo === modulo) && (!t || `${m.autor} ${m.texto}`.toLowerCase().includes(t)))
  }, [q.data, modulo, busca])
  const modulos = [...new Set((q.data ?? []).map((m) => m.modulo))].sort()
  const exportar = () => {
    const csv = '﻿' + [['Quando', 'Módulo', 'Quem', 'O quê'], ...lista.map((m) => [dataHora(m.em), m.modulo, m.autor, m.texto])].map((l) => l.map((c) => celulaCsv(String(c))).join(';')).join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `movimentacoes-${dias}dias.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  return (
    <div className="space-y-4">
      {uso.data && (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-lg bg-card p-4 shadow-card"><p className="flex items-center gap-2 text-xs text-muted-foreground"><HardDrive className="size-3.5" /> Arquivos de criativos</p><p className="font-display text-xl font-bold">{tamanho(Number(uso.data.criativos.bytes))}</p><p className="text-[11px] text-muted-foreground">{uso.data.criativos.arquivos} arquivo(s)</p></div>
          <div className="rounded-lg bg-card p-4 shadow-card"><p className="flex items-center gap-2 text-xs text-muted-foreground"><HardDrive className="size-3.5" /> Anexos do chat</p><p className="font-display text-xl font-bold">{tamanho(Number(uso.data.chat.bytes))}</p><p className="text-[11px] text-muted-foreground">{uso.data.chat.arquivos} arquivo(s)</p></div>
          <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-1 text-xs text-muted-foreground">Maiores clientes em arquivos</p>
            {uso.data.por_cliente.slice(0, 3).map((c) => <p key={c.cliente} className="flex justify-between text-xs"><span className="truncate">{c.cliente}</span><span className="tabular-nums">{tamanho(Number(c.bytes))}</span></p>)}
            {!uso.data.por_cliente.length && <p className="text-xs text-muted-foreground">—</p>}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="w-36" value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Período">
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Últimos {d} dias</option>)}
        </NativeSelect>
        <NativeSelect className="w-44" value={modulo} onChange={(e) => setModulo(e.target.value)} aria-label="Módulo">
          <option value="">Todos os módulos</option>
          {modulos.map((m) => <option key={m}>{m}</option>)}
        </NativeSelect>
        <div className="relative min-w-48 flex-1 sm:max-w-xs"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Buscar pessoa ou ação…" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
        <Button variant="outline" size="sm" disabled={!lista.length} onClick={exportar}><Download /> CSV</Button>
        {q.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>
      {q.isLoading ? <Carregando /> : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader><TableRow><TableHead className="w-36">Quando</TableHead><TableHead className="w-36">Módulo</TableHead><TableHead className="w-40">Quem</TableHead><TableHead>O quê</TableHead></TableRow></TableHeader>
            <TableBody>
              {lista.slice(0, 500).map((m, i) => (
                <TableRow key={i}>
                  <TableCell className="whitespace-nowrap text-xs">{dataHora(m.em)}</TableCell>
                  <TableCell><Badge variant="neutral">{m.modulo}</Badge></TableCell>
                  <TableCell className="text-xs">{m.autor}</TableCell>
                  <TableCell className="break-words text-xs">{m.texto}</TableCell>
                </TableRow>
              ))}
              {!lista.length && <TableRow><TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">Nada no período.</TableCell></TableRow>}
            </TableBody>
          </Table>
          {lista.length > 500 && <p className="p-2 text-center text-xs text-muted-foreground">Mostrando 500 de {lista.length}. Exporte o CSV para ver tudo.</p>}
        </div>
      )}
    </div>
  )
}
