import { z } from 'zod'

/** Política de senha: mínimo 10 caracteres com letras e números. */
export const senhaSchema = z
  .string()
  .min(10, 'A senha deve ter ao menos 10 caracteres')
  .regex(/[A-Za-z]/, 'Inclua ao menos uma letra')
  .regex(/\d/, 'Inclua ao menos um número')

export function validarNovaSenha(senha: string, confirmacao: string): string | null {
  const r = senhaSchema.safeParse(senha)
  if (!r.success) return r.error.issues[0].message
  if (senha !== confirmacao) return 'As senhas não conferem'
  return null
}

export const emailValido = (v: string) => z.string().email().safeParse(v.trim()).success
