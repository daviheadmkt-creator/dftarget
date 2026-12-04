import { Field } from '@/components/common/Field'
import { Checkbox } from '@/components/ui/checkbox'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { Campo, Respostas } from './regras'

/** Renderiza os campos do formulário (prévia interna e página pública). */
export function CamposFormulario({ campos, valores, onChange, erros = {}, desabilitado }: {
  campos: Campo[]
  valores: Respostas
  onChange: (v: Respostas) => void
  erros?: Record<string, string>
  desabilitado?: boolean
}) {
  const set = (id: string, v: Respostas[string]) => onChange({ ...valores, [id]: v })
  return (
    <div className="space-y-4">
      {campos.map((c) => {
        if (c.type === 'secao') return <h3 key={c.id} className="border-b pb-1 pt-2 font-display text-lg font-semibold">{c.label}</h3>
        const idc = `campo-${c.id}`
        const v = valores[c.id]
        return (
          <Field key={c.id} label={c.label} htmlFor={idc} obrigatorio={c.required} ajuda={c.help} erro={erros[c.id]}>
            {c.type === 'paragrafo' ? (
              <Textarea id={idc} disabled={desabilitado} rows={4} maxLength={10000} value={(v as string) ?? ''} onChange={(e) => set(c.id, e.target.value)} />
            ) : c.type === 'opcao' ? (
              <NativeSelect id={idc} disabled={desabilitado} value={(v as string) ?? ''} onChange={(e) => set(c.id, e.target.value)}>
                <option value="">Escolha…</option>
                {c.options?.map((o) => <option key={o}>{o}</option>)}
              </NativeSelect>
            ) : c.type === 'multipla' ? (
              <div id={idc} className="flex flex-wrap gap-2">
                {c.options?.map((o) => {
                  const lista = Array.isArray(v) ? v : []
                  const ativo = lista.includes(o)
                  return (
                    <label key={o} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm', ativo && 'border-primary bg-primary/10')}>
                      <Checkbox disabled={desabilitado} checked={ativo} onCheckedChange={(x) => set(c.id, x ? [...lista, o] : lista.filter((y) => y !== o))} /> {o}
                    </label>
                  )
                })}
              </div>
            ) : c.type === 'sim_nao' ? (
              <div id={idc} className="flex gap-2">
                {[[true, 'Sim'], [false, 'Não']].map(([b, r]) => (
                  <button key={String(r)} type="button" disabled={desabilitado} onClick={() => set(c.id, b as boolean)}
                    className={cn('rounded-md border px-4 py-1.5 text-sm', v === b && 'border-primary bg-primary/10 font-medium')}>{String(r)}</button>
                ))}
              </div>
            ) : (
              <Input id={idc} disabled={desabilitado} maxLength={1000} value={(v as string) ?? ''} onChange={(e) => set(c.id, e.target.value)}
                type={c.type === 'data' ? 'date' : c.type === 'email' ? 'email' : c.type === 'telefone' ? 'tel' : c.type === 'link' ? 'url' : 'text'}
                inputMode={c.type === 'numero' ? 'decimal' : undefined} placeholder={c.type === 'link' ? 'https://' : undefined} />
            )}
          </Field>
        )
      })}
    </div>
  )
}
