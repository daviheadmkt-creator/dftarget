import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'
import { centavosParaTexto, paraCentavos } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Campo em reais; o valor trafega em centavos. onChange recebe null quando o texto é inválido. */
export function CampoDinheiro({
  id,
  valor,
  onChange,
  className,
  invalido,
  disabled,
}: {
  id?: string
  valor: number | null
  onChange: (centavos: number | null) => void
  className?: string
  invalido?: boolean
  disabled?: boolean
}) {
  const [texto, setTexto] = useState(valor ? centavosParaTexto(valor) : '')
  useEffect(() => {
    // sincroniza quando o valor muda por fora (ex.: abrir outro registro)
    if (valor !== paraCentavos(texto || '0')) setTexto(valor ? centavosParaTexto(valor) : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor])
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R$</span>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        disabled={disabled}
        aria-invalid={invalido}
        className={cn('pl-10 text-right tabular-nums', className)}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value)
          onChange(e.target.value.trim() ? paraCentavos(e.target.value) : 0)
        }}
        onBlur={() => {
          const c = paraCentavos(texto || '0')
          if (c !== null) setTexto(c ? centavosParaTexto(c) : '')
        }}
      />
    </div>
  )
}
