# DFTARGET ERP

ERP para agências de marketing, tráfego pago e desenvolvimento web. Reconstrução do protótipo feito no Lovable
(`../dftarget-marketing.zip`), com a mesma identidade visual e módulos, agora com banco de dados real em todos
os módulos, regras de acesso no banco e testes.

**Stack:** React 18 + Vite + TypeScript + Tailwind · Supabase (Postgres com RLS, Auth, Storage) · deploy na Vercel.

## Plano de entrega

| Etapa | Conteúdo | Situação |
|---|---|---|
| 1 | Fundação: agência, equipe, papéis, convites, auditoria, login/recuperação de senha, layout, Configurações | ✅ concluída |
| 2 | CRM (funil, cadências, atividades, comentários, histórico) + Clientes gerados por venda ganha | ✅ concluída |
| 3 | Projetos, Tarefas (quadro e lista) e Agenda | ✅ concluída |
| 4 | Contratos (pontuais e mensais) + Financeiro (contas, baixa, fluxo de caixa, CSV) | ✅ concluída |
| 5 | Criativos: versões imutáveis, arquivos privados, aprovação interna e do cliente por link seguro | ✅ concluída |
| 6 | Tráfego pago (rascunhos Meta/Google), Comunicação (chat), Dashboard e Relatórios com dados reais | ✅ concluída |
| 7 | Tarefas e projetos avançados: etiquetas, capas, refações, quadro com colunas próprias, fases, Gantt, modelos de escopo | ✅ concluída |
| 8 | Timesheet e produtividade: registro de tempo, capacidade, esforço, gargalos, custo/hora e lucratividade | ✅ concluída |
| 9 | Propostas e comercial: propostas com aceite por link, contrato + projeto + cobranças automáticos, metas, qualificação e diagnóstico de leads | ✅ concluída |
| 10 | Briefings e demandas: formulários, link para o cliente, caixa de demandas, onboarding | ✅ concluída |
| 11 | Cliente 360 e Portal do Cliente: ficha completa, cofre de senhas, portal com login de convidados | ✅ concluída |
| 12 | Comunicação e administração: conversa por cliente, tarefa pelo chat, auditoria, departamentos, permissões | ✅ concluída |
| 13 | Automação: regras gatilho → ação e modelos de processo | ✅ concluída |
| 14 | Assistente de IA (Claude) e relatórios por IA | ✅ concluída |
| 15 | Integrações: Asaas, Conta Azul, assinatura eletrônica, webhooks, servidor MCP | ✅ concluída |
| 16 | WhatsApp oficial (Meta Cloud API): caixa compartilhada e histórico por cliente | ✅ concluída |
| 17 | QA final de segurança, testes de ponta a ponta e publicação | ✅ QA concluído · publicação: ver [PUBLICACAO.md](PUBLICACAO.md) |

Cada etapa entrega banco (migração + RLS) → back-end (funções/RPC) → front-end → testes.

### Melhorias em relação ao Lovable (até aqui)

- Convite por e-mail para quem ainda não tem conta (no Lovable a pessoa precisava existir antes).
- Só a primeira conta cria a agência; o resto entra por convite (no Lovable qualquer cadastro abria uma agência).
- Papel **Financeiro** separado: lança contas sem poder mexer na operação, e vice-versa.
- Ativar/desativar membro sem apagar o histórico; a agência nunca fica sem administrador.
- Auditoria de todas as ações de equipe, gravada no banco e imutável para os usuários.
- Saída automática após 1 hora sem uso.
- CRM em tabelas próprias (no Lovable atividades, comentários e histórico ficavam num campo JSON do negócio).
- Histórico do negócio gravado pelo banco com o autor real (no Lovable o autor era um nome fixo) e imutável.
- Responsável escolhido entre os membros da equipe; valor em centavos com cobrança mensal ou pontual.
- Cadência com data real de vencimento (atrasado / hoje), troca de modelo e edição de passos.
- Negócio perdido exige motivo; indicadores de previsão ponderada, ganhos do mês e taxa de conversão.
- Venda adicional para cliente existente sem duplicar o cliente; reabrir a venda inativa o cliente sem apagar.
- Cadastro manual de clientes antigos, edição de CNPJ/contato/mensalidade e indicador de MRR.
- Tarefas gravadas no banco (no Lovable sumiam ao recarregar), ligadas a projetos e a membros da equipe, com checklist e histórico automático.
- O responsável pela tarefa (mesmo sem papel de editor) muda a etapa e marca o checklist, sem poder editar o resto.
- Projetos (no Lovable "em construção"): cliente, tipo, situação, prazos, orçamento, gerente e progresso pelas tarefas.
- Agenda (no Lovable "em construção"): eventos com participantes + prazos de tarefas, entregas de projetos e atividades do CRM num só calendário.
- Financeiro e contratos visíveis só para administrador e financeiro (no Lovable qualquer membro via os valores).
- Várias contas (banco, caixa, cartão) com saldo inicial e saldo atual calculado pelo banco; conta desativada não recebe lançamentos.
- Baixa com data (nunca no futuro), valor efetivamente pago (juros/desconto) e conta; estorno da baixa; histórico imutável de cada lançamento.
- Lançamento parcelado (até 60×), com os centavos da divisão na 1ª parcela; vínculo opcional com cliente e projeto.
- Contrato ligado a um cliente cadastrado, com término opcional; reajuste atualiza só as cobranças em aberto que ainda vão vencer.
- Cobranças mensais geradas sem duplicar ao abrir o financeiro (funciona mesmo sem agendador) e por rotina diária no servidor, quando o pg_cron existe.
- Cancelamento exige motivo e remove só as cobranças a vencer (as vencidas continuam devidas, salvo lançamento por engano).
- Fluxo de caixa diário com saldo realizado × previsto a partir do saldo real das contas, receitas/despesas por categoria e meta de receita do mês.
- Vencidos de meses anteriores continuam aparecendo; CSV protegido contra fórmulas maliciosas no Excel.
- Criativos com versões imutáveis numeradas (a anterior fica guardada como estava); nova versão volta para a revisão interna.
- Revisão interna por administrador/revisor antes do cliente; ajustes e reprovação exigem explicação.
- Link do cliente sem login, com segredo de 256 bits no fragmento (#) do endereço: não vai para servidores, logs nem Referer; o banco guarda só o hash.
- Link com validade (1 a 60 dias), revogável, com contagem de visualizações; aprovador desativado bloqueia os links dele.
- O cliente decide uma vez por versão; link antigo não serve para aprovar uma versão nova.
- Comentário num ponto exato da imagem (equipe e cliente); comentários internos nunca aparecem para o cliente.
- Arquivos em bucket privado (50 MB, tipos permitidos), URLs temporárias; publicado exige o link real da publicação.
- Toda regra do link público fica no banco e é testada; a função da Vercel só assina URLs que o banco liberou para aquele link.
- Tráfego pago gravado no banco (no Lovable era um rascunho na sessão, baixado em JSON): rascunho por plataforma e tipo, pendências, revisão, situação e histórico.
- Campanha só vai ao ar com orçamento, início e criativo aprovado do mesmo cliente; resultados diários (investimento, impressões, cliques, leads, vendas, receita) com CTR, CPC, CPM, CPL e ROAS, e importação colando da planilha.
- Chat da equipe gravado e em tempo real (no Lovable sumia ao recarregar): canais, conversas diretas privadas, menções que avisam a pessoa, anexos privados, editar/apagar a própria mensagem e contador de não lidas no menu.
- Dashboard com os números reais de todos os módulos (no Lovable eram valores fixos de exemplo), calculados no banco; financeiro só para administrador e financeiro.
- Etiquetas coloridas e capas nos cartões (com a paleta do sistema); filtro por etiqueta.
- Controle de refações: voltar de revisão/concluída conta automaticamente; "Pedir refação" exige motivo e fica no histórico.
- Quadro por projeto com colunas próprias (ex.: "Aprovação do cliente"), cada uma ligada a uma etapa, com limite de cartões (WIP).
- Fases/etapas de produção, datas de início e Gantt (por projeto, agrupado por fase, e na tela de tarefas).
- Modelos de escopo de serviço: ao criar ou aplicar num projeto, geram fases, tarefas com datas e checklist, e preenchem escopo e orçamento.
- Timesheet: cronômetro no cabeçalho e na tarefa (um por pessoa, sem horários sobrepostos) e lançamento manual; projeto e cliente vêm da tarefa.
- Capacidade semanal por pessoa e custo/hora (visível só para administrador e financeiro): utilização, esforço por projeto/cliente, gargalos (paradas em revisão, colunas acima do limite, sem responsável) e margem dos projetos.
- Propostas numeradas com itens mensais e pontuais, desconto e termos; conteúdo congelado depois de enviada.
- Aceite por link sem login (nome, documento, data, IP, navegador e hash SHA-256 do conteúdo aceito); recusa exige motivo.
- No aceite: negócio do CRM vira "ganho" (e cliente), contratos mensal e pontual com cobranças e projeto (com o modelo de escopo dos itens).
- Metas comerciais do mês (equipe e por pessoa), qualificação BANT, temperatura e diagnóstico pontuado do lead.
- Formulários de briefing, solicitação, onboarding e pesquisa com montador de perguntas (11 tipos) e modelos prontos.
- Link público ou por cliente (validade e limite de respostas); envio sem login validado no banco e limitado por hora.
- Caixa de demandas: cada resposta vira demanda, com notas internas; vira tarefa com um clique (ou sozinha), com as respostas na descrição.
- Ficha 360 do cliente: linha do tempo do relacionamento (negócios, propostas, projetos, aprovações, entregas, demandas, contratos), projetos, tarefas, entregas, horas e financeiro (para quem pode).
- Cofre de senhas no Supabase Vault (criptografado com chave fora do banco); revelar exige permissão, mostra por 30 s e fica registrado; senhas restritas só para administradores.
- Portal do Cliente (/portal) com login próprio dos contatos, sem acesso a nada interno: projetos e fases, aprovação de peças, aceite de propostas, solicitações, cobranças (se liberado) e conversa com a agência em tempo real.
- Regras de resposta (prazo em horas, atraso destacado na Comunicação) e privacidade da equipe (cliente vê o nome da agência ou o primeiro nome de quem respondeu).
- Canal interno por cliente (ligado à ficha 360); criar tarefa a partir de uma mensagem (o canal recebe o aviso); formulário enviado na conversa do portal e respondido ali.
- Auditoria de conversas: edições e exclusões guardam o texto anterior (só administradores veem).
- Departamentos com responsável e membros; tarefa com departamento e filtro.
- Usuários convidados (freelancers): não veem nada interno; só as tarefas atribuídas e os projetos liberados, com registro das próprias horas.
- Matriz de permissões por papel e histórico de movimentações unificado (equipe, tarefas, CRM, criativos, propostas, financeiro, cofre, chat), com CSV, e uso de armazenamento.
- Automações executadas pelo banco: quando tarefa é criada/muda de etapa/atrasa, negócio ou criativo muda de etapa, chega demanda ou proposta é aceita → criar tarefa (com prazo e checklist), atribuir, mover, etiquetar, avisar pessoas, mandar mensagem no canal, criar projeto com modelo.
- Modelos de processo prontos, proteção contra regras em ciclo, falha de uma regra não afeta a operação e fica registrada; sininho de notificações por pessoa.
- Assistente DFTARGET (IA Claude): painel flutuante que responde sobre tarefas, clientes, funil, relatórios e gargalos com dados reais, e cria/atualiza tarefas e avisa a equipe a pedido. Roda no servidor com o login de quem pergunta (mesmas permissões das telas), sem guardar conversas.
- Análise por IA nos relatórios (resumo executivo, destaques, pontos de atenção e recomendações); liga/desliga, limite mensal de tokens e consumo por pessoa em Configurações.
- Asaas: cobrança (boleto, Pix ou cartão, à escolha do cliente) gerada a partir da receita, link da fatura no lançamento e baixa/estorno automáticos pelo webhook do Asaas (eventos repetidos ignorados).
- Webhooks de saída assinados (HMAC-SHA256) para Zapier, Make, n8n etc.: tarefas, negócios, criativos, demandas, propostas, pagamentos, contratos assinados e leads; envio pelo próprio banco com novas tentativas e histórico.
- Entrada de leads por token (site, landing page, Zapier, Make) criando negócios no CRM, com proteção contra robôs e limite por hora.
- Assinatura eletrônica de contratos (Lei 14.063/2020): link exclusivo por signatário, conferência de CPF/CNPJ, registro de IP, navegador, data/hora e código SHA-256 do texto assinado; contrato travado durante a assinatura.
- Servidor MCP com tokens pessoais (somente leitura ou com ações): usar o ERP pelo Claude Desktop/Code com as mesmas permissões da pessoa.
- Planilha contábil de receitas e despesas para importar no Conta Azul ou no sistema do contador.
- WhatsApp oficial (API da Meta, sem QR code): caixa compartilhada com responsável, abertas/resolvidas, não lidas no menu e tempo real; conversa ligada ao cliente pelo telefone (inclusive sem o 9º dígito) e histórico na ficha 360.
- Regra das 24h da Meta aplicada no banco (fora da janela só modelos aprovados, com parâmetros), status enviado/entregue/lido, respostas rápidas com "/atalho", fotos e documentos recebidos, conversa vira negócio no CRM, aviso de mensagem nova e evento para webhooks.
- Relatórios por período e por cliente (no Lovable "em construção"): comercial, operação, criativos, tráfego e financeiro, com CSV e impressão em PDF.

## Rodando localmente

```sh
npm install
cp .env.example .env.local   # preencha URL e chave anon do Supabase
npm run dev
```

## Arquivos e link do cliente

- Bucket privado `criativos`, criado pela migração. A equipe vê os arquivos por URLs temporárias.
- `api/revisao-arquivos.ts` (função da Vercel) assina os arquivos do link do cliente. Precisa de `SUPABASE_SERVICE_ROLE_KEY`
  nas variáveis de ambiente da Vercel (e em `.env.local` para testar localmente). Nunca use prefixo `VITE_` nessa chave.
- `api/assistente.ts` (função da Vercel) é o Assistente de IA. Precisa de `ANTHROPIC_API_KEY` (e da `SUPABASE_SERVICE_ROLE_KEY`,
  usada só para registrar o consumo). Modelo `claude-opus-5-5` com raciocínio adaptativo e *fallback* no servidor
  (se o modelo recusar um pedido por política, a API tenta o modelo reserva na mesma chamada). Sem a chave, o botão
  mostra que a IA ainda não foi ativada; o resto do sistema funciona normalmente.
- `api/asaas-cobranca.ts` e `api/asaas-webhook.ts` (Asaas), `api/entrada-lead.ts` (leads externos) e `api/mcp.ts` (servidor MCP).
  O MCP precisa de `SUPABASE_JWT_SECRET` (Project Settings > API) para agir com o login do dono do token.
  Os webhooks de saída são enviados pelo banco: ative as extensões `pg_net` e `pg_cron` no Supabase (a migração agenda o envio a cada minuto).
- `api/whatsapp-webhook.ts` (recebe da Meta; só aceita com a assinatura do App Secret), `api/whatsapp-enviar.ts` e `api/whatsapp-midia.ts`.
  Token de acesso e App Secret do WhatsApp ficam no cofre do Supabase (cadastro em Configurações → Integrações).

## Banco de dados

- Migrações em `supabase/migrations` (ordem pelo nome).
- `npm run db:apply -- --simular` roda as migrações pendentes no Supabase e desfaz tudo (confere se rodam sem erro).
- `npm run db:apply` aplica e registra a versão em `supabase_migrations.schema_migrations`.
- Precisa de `POSTGRES_URL_NON_POOLING` em `.env.local` (conexão direta; nunca vai para o front-end).

## Testes

- `npm test` roda tudo: regras do front-end e **testes do banco** num Postgres real embutido (PGlite), que simula o
  Supabase (auth, papéis `anon`/`authenticated`) e valida RLS, permissões e regras de negócio sem precisar de servidor.
- `npm run test:db` roda só os testes do banco.

## QA de segurança e publicação

- `npm run verificar`: tipos, build, todos os testes e a varredura do pacote do navegador (nenhum segredo/código do servidor, sem script inline, cabeçalhos de segurança e migrações em ordem).
- `tests/db/seguranca.test.ts` audita o banco inteiro a cada execução:
  - RLS em todas as tabelas;
  - anônimo sem acesso a tabelas e só às funções dos links públicos;
  - funções privilegiadas com `search_path` fixo;
  - funções do servidor fechadas para usuários;
  - históricos imutáveis;
  - colunas de hash/segredo ilegíveis;
  - objetos novos nascendo fechados.
- O banco de testes imita o padrão do Supabase (tudo no `public` nasce liberado para `anon`/`authenticated`); a primeira migração inverte esse padrão.
- Cabeçalhos na Vercel: CSP restritiva (sem script inline), HSTS, `frame-ancestors 'none'`, COOP, `no-store` nas funções. `npm run preview` usa os mesmos cabeçalhos.
- `node scripts/fumaca.mjs https://SEU-DOMINIO`: teste de fumaça do site publicado.
- Passo a passo de publicação, integrações e roteiro de teste de ponta a ponta: [PUBLICACAO.md](PUBLICACAO.md).
