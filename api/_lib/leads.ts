/** Normaliza o lead recebido de sites, Zapier, Make e formulários (nomes em português ou inglês). */
const SINONIMOS: Record<string, string[]> = {
  nome: ['nome', 'name', 'full_name', 'fullname', 'nome_completo', 'contato', 'contact'],
  empresa: ['empresa', 'company', 'company_name', 'organization', 'negocio'],
  email: ['email', 'e-mail', 'e_mail', 'mail'],
  telefone: ['telefone', 'phone', 'whatsapp', 'celular', 'mobile', 'fone', 'tel'],
  servico: ['servico', 'serviço', 'service', 'interesse', 'interest', 'produto'],
  origem: ['origem', 'source', 'utm_source', 'canal', 'fonte'],
  valor: ['valor', 'value', 'orcamento', 'orçamento', 'budget'],
  mensagem: ['mensagem', 'message', 'msg', 'comentario', 'comentário', 'observacao', 'observação', 'descricao', 'descrição'],
  titulo: ['titulo', 'título', 'title', 'assunto', 'subject'],
}
/** campo-armadilha para robôs: se vier preenchido, o lead é descartado em silêncio */
export const ARMADILHAS = ['_gotcha', 'website_url', 'hp_field']

export function normalizarLead(bruto: Record<string, unknown>): Record<string, string> {
  const baixo = new Map(Object.entries(bruto).map(([k, v]) => [k.trim().toLowerCase(), v]))
  const out: Record<string, string> = {}
  for (const [campo, nomes] of Object.entries(SINONIMOS)) {
    for (const n of nomes) {
      const v = baixo.get(n)
      if (typeof v === 'string' || typeof v === 'number') {
        const s = String(v).trim()
        if (s) {
          out[campo] = s.slice(0, campo === 'mensagem' ? 5000 : 300)
          break
        }
      }
    }
  }
  // campos extras (UTMs, respostas) vão para a mensagem, para não se perderem
  const usados = new Set(Object.values(SINONIMOS).flat().concat(ARMADILHAS))
  const extras = [...baixo.entries()]
    .filter(([k, v]) => !usados.has(k) && (typeof v === 'string' || typeof v === 'number') && String(v).trim())
    .slice(0, 30)
    .map(([k, v]) => `${k}: ${String(v).trim().slice(0, 300)}`)
  if (extras.length) out.mensagem = [out.mensagem, extras.join('\n')].filter(Boolean).join('\n\n').slice(0, 5000)
  return out
}

export const ehRobo = (bruto: Record<string, unknown>) => ARMADILHAS.some((k) => typeof bruto[k] === 'string' && (bruto[k] as string).trim() !== '')
