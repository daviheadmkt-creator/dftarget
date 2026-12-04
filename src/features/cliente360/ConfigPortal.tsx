import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { mensagemErro } from '@/lib/supabase'
import { lerConfigPortal, salvarConfigPortal } from './api'

/** Regras do Portal do Cliente: prazo de resposta, privacidade da equipe e financeiro visível. */
export function ConfigPortal() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['config-portal', org], queryFn: () => lerConfigPortal(org) })
  const [f, setF] = useState({ portal_show_member_names: false, portal_response_hours: 24, portal_show_finance: false })
  useEffect(() => {
    if (!q.data) return
    const d = q.data
    setF((x) => ({
      portal_show_member_names: d.portal_show_member_names ?? x.portal_show_member_names,
      portal_response_hours: d.portal_response_hours ?? x.portal_response_hours,
      portal_show_finance: d.portal_show_finance ?? x.portal_show_finance,
    }))
  }, [q.data])
  const salvar = useMutation({
    mutationFn: () => salvarConfigPortal(org, f),
    onSuccess: () => { toast.success('Regras do portal salvas.'); void qc.invalidateQueries({ queryKey: ['config-portal', org] }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <div className="max-w-xl space-y-4 rounded-lg bg-card p-5 shadow-card">
      <p className="text-sm text-muted-foreground">O Portal do Cliente fica em <b>{window.location.origin}/portal</b>. Libere o acesso de cada contato na ficha do cliente (aba Portal e conversa).</p>
      <Field label="Prazo de resposta às mensagens (horas)" htmlFor="cp-h" ajuda="Mensagens do cliente sem resposta depois disso aparecem como atrasadas na Comunicação. O cliente vê esse prazo.">
        <Input id="cp-h" type="number" min={1} max={720} disabled={!pode.administrar} value={f.portal_response_hours} onChange={(e) => setF({ ...f, portal_response_hours: Math.min(720, Math.max(1, Number(e.target.value) || 1)) })} />
      </Field>
      <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" disabled={!pode.administrar} checked={f.portal_show_member_names} onCheckedChange={(x) => setF({ ...f, portal_show_member_names: !!x })} />
        <span>Mostrar o primeiro nome de quem respondeu <span className="block text-xs text-muted-foreground">Desmarcado: o cliente vê só o nome da agência (privacidade da equipe).</span></span></label>
      <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" disabled={!pode.administrar} checked={f.portal_show_finance} onCheckedChange={(x) => setF({ ...f, portal_show_finance: !!x })} />
        <span>Mostrar as cobranças do cliente no portal <span className="block text-xs text-muted-foreground">Vencimentos e pagamentos das receitas ligadas a ele.</span></span></label>
      {pode.administrar && <Button disabled={salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>}
    </div>
  )
}
