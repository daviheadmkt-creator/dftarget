/** Regras puras do assistente: histórico da conversa e leitura do markdown simples das respostas. */

export type Acao = { ferramenta: string; resumo: string; link: string }
export type MsgChat = { papel: 'usuario' | 'assistente'; texto: string; acoes?: Acao[]; erro?: boolean }

export const SUGESTOES = [
  'O que está atrasado hoje?',
  'Quais são os gargalos da equipe nesta semana?',
  'Resuma o funil comercial e o que fechar este mês.',
  'Como está a operação do cliente com mais tarefas abertas?',
]

/** histórico enviado ao servidor: só texto, sem mensagens de erro, começando e terminando no usuário */
export function historicoParaEnvio(msgs: MsgChat[], limite = 20): { papel: MsgChat['papel']; texto: string }[] {
  const validas = msgs.filter((m) => !m.erro && m.texto.trim()).slice(-limite)
  while (validas.length && validas[0].papel !== 'usuario') validas.shift()
  return validas.map(({ papel, texto }) => ({ papel, texto }))
}

export type Trecho = { texto: string; negrito: boolean }
export type Bloco =
  | { tipo: 'paragrafo'; trechos: Trecho[] }
  | { tipo: 'titulo'; trechos: Trecho[] }
  | { tipo: 'lista'; ordenada: boolean; itens: Trecho[][] }

/** **negrito** → trechos (o resto fica texto puro; nada de HTML) */
export function trechos(linha: string): Trecho[] {
  const out: Trecho[] = []
  const partes = linha.split(/(\*\*[^*]+\*\*)/g)
  for (const p of partes) {
    if (!p) continue
    const neg = /^\*\*[^*]+\*\*$/.test(p)
    out.push({ texto: neg ? p.slice(2, -2) : p, negrito: neg })
  }
  return out
}

/** markdown mínimo: títulos (#), listas (-, *, 1.), parágrafos e negrito */
export function blocos(texto: string): Bloco[] {
  const out: Bloco[] = []
  let par: string[] = []
  const fecharPar = () => {
    if (par.length) out.push({ tipo: 'paragrafo', trechos: trechos(par.join(' ')) })
    par = []
  }
  for (const bruta of texto.replace(/\r/g, '').split('\n')) {
    const linha = bruta.trim()
    const item = /^(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(linha)
    const titulo = /^#{1,6}\s+(.*)$/.exec(linha)
    if (!linha) fecharPar()
    else if (titulo) {
      fecharPar()
      out.push({ tipo: 'titulo', trechos: trechos(titulo[1].replace(/\*\*/g, '')) })
    } else if (item) {
      fecharPar()
      const ordenada = Boolean(item[2])
      const ultimo = out[out.length - 1]
      if (ultimo?.tipo === 'lista' && ultimo.ordenada === ordenada) ultimo.itens.push(trechos(item[3]))
      else out.push({ tipo: 'lista', ordenada, itens: [trechos(item[3])] })
    } else par.push(linha)
  }
  fecharPar()
  return out
}

/** links devolvidos pelo servidor só podem apontar para telas do próprio sistema */
export const linkInterno = (l: string) => /^\/[a-z0-9/_?=&-]*$/i.test(l) && !l.startsWith('//')
