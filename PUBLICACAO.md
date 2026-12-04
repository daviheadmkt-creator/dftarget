# Publicação do DFTARGET ERP

Roteiro para colocar o sistema no ar (Supabase + Vercel) e conferir que tudo funciona.
Siga na ordem; cada passo diz onde clicar e o que copiar.

---

## 0. Antes de começar

- O código precisa estar num repositório Git (GitHub) para a Vercel publicar.
- Rode a verificação completa na sua máquina (tipos, 300+ testes, build e varredura de segredos):

  ```bash
  npm install
  npm run verificar
  ```

  Tem que terminar com **"Pronto para publicar."**

## 1. Supabase (banco, login e arquivos)

1. Em [supabase.com](https://supabase.com) → **New project**.
   - Região: **South America (São Paulo)**.
   - Guarde a senha do banco num gerenciador de senhas.
2. **Database → Extensions**: ative **pg_net** e **pg_cron**. Eles enviam os webhooks e rodam as rotinas diárias. O Vault já vem ativo.
3. **Authentication → URL Configuration**:
   - Site URL: `https://SEU-DOMINIO`
   - Redirect URLs: `https://SEU-DOMINIO/**` e `http://localhost:5180/**`
4. **Authentication → Providers → Email**: mantenha **Confirm email** ligado.
5. **Authentication → Attack Protection**: ative a proteção contra senhas vazadas, se o seu plano tiver.
6. **Project Settings → Authentication → SMTP**: configure um SMTP próprio (Resend, Brevo, Amazon SES…). O SMTP padrão do Supabase envia poucos e-mails por hora e é só para testes.
7. Copie para o arquivo `.env.local` da sua máquina (modelo em `.env.example`):

   | Variável | Onde encontrar |
   |---|---|
   | `VITE_SUPABASE_URL` | Project Settings → API → Project URL |
   | `VITE_SUPABASE_ANON_KEY` | Project Settings → API → anon / publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API → service_role / secret key |
   | `SUPABASE_JWT_SECRET` | Project Settings → API → JWT Secret (legacy) |
   | `POSTGRES_URL_NON_POOLING` | Connect → Direct connection (porta 5432) |

8. Aplique as migrações. Primeiro em simulação, que roda tudo e desfaz no final; depois de verdade:

   ```bash
   npm run db:apply -- --simular
   npm run db:apply
   ```

   As migrações criam tabelas, regras de segurança (RLS), funções, os buckets de arquivos e as rotinas do pg_cron. Elas também fecham o padrão do Supabase: nada fica acessível sem permissão explícita.

## 2. Vercel (site e funções do servidor)

1. [vercel.com](https://vercel.com) → **Add New → Project** → importe o repositório.
   - Framework: **Vite**.
   - Build: `npm run build`.
   - Saída: `dist`.
2. **Settings → Environment Variables** (marque Production e Preview):

   | Variável | Obrigatória? | Para quê |
   |---|---|---|
   | `VITE_SUPABASE_URL` | sim | site |
   | `VITE_SUPABASE_ANON_KEY` | sim | site |
   | `SUPABASE_SERVICE_ROLE_KEY` | sim | funções do servidor (arquivos, Asaas, WhatsApp, leads, MCP, IA) |
   | `SUPABASE_JWT_SECRET` | para o MCP | servidor MCP |
   | `ANTHROPIC_API_KEY` | para a IA | Assistente e Análise por IA |

   Nunca coloque `VITE_` na frente das chaves secretas: tudo que começa com `VITE_` vai para o navegador.
3. **Deploy**. Depois, em **Settings → Domains**, ligue o seu domínio.
4. Rode o teste de fumaça contra o site publicado. Ele não precisa de login e não altera dados:

   ```bash
   node scripts/fumaca.mjs https://SEU-DOMINIO
   ```

   Tem que terminar com **"Site publicado respondendo como esperado."**

## 3. Primeiro acesso

1. Abra o site → **Criar conta** com o seu e-mail → confirme pelo e-mail recebido.
2. A primeira pessoa a entrar cria a agência e vira administradora. Depois disso, novas agências só podem ser criadas pelo administrador geral.
3. Em **Configurações → Equipe**, convide as pessoas com o papel certo:
   - **Administrador:** acesso total.
   - **Editor:** opera o sistema.
   - **Financeiro:** financeiro e contratos.
   - **Revisor:** leitura e aprovação de criativos.
   - **Convidado:** freelancer.

## 4. Integrações (opcionais, em Configurações → Integrações)

- **Asaas:** comece no **sandbox**.
  1. Cole a chave de API.
  2. Clique em "Ativar baixa automática".
  3. No painel do Asaas → Integrações → Webhooks, cadastre a URL e o token mostrados. Use a API v3 e marque os eventos de Cobranças.
  4. Teste gerando uma cobrança e pagando no sandbox.
- **WhatsApp:**
  1. No painel da Meta, pegue o Phone number ID, o WABA ID, um token permanente de usuário do sistema e o App Secret.
  2. Salve esses dados no sistema.
  3. Na Meta → WhatsApp → Configuração → Webhook, cole a URL de retorno e o token de verificação mostrados, e assine o campo `messages`.
  4. Cadastre no sistema os modelos aprovados.
- **Webhooks (Zapier/Make/n8n):** cadastre o endereço, guarde o segredo e use "Testar". O envio sai em até 1 minuto, pelo pg_net.
- **Entrada de leads:** ative, guarde o token e use o exemplo pronto no formulário do site ou no Zapier/Make.
- **Servidor MCP:** cada pessoa cria o próprio token e usa o comando pronto do Claude Code.
- **Assistente de IA:** depois de configurar a `ANTHROPIC_API_KEY`, ajuste o limite mensal em **Configurações → Assistente de IA**.

## 5. Roteiro de teste de ponta a ponta (com o banco real)

Faça com duas contas: um **admin** e um **editor**. Use uma janela anônima para os links públicos.

1. **Login e equipe:**
   - Criar conta, confirmar e-mail e criar a agência.
   - Convidar o editor, que entra e vê só o que pode.
2. **CRM → Clientes:** criar negócio e marcar como ganho. O cliente deve aparecer em Clientes.
3. **Proposta:**
   - Criar proposta e enviar o link.
   - Aceitar na janela anônima.
   - Devem ser criados contrato, cobranças e projeto.
4. **Contrato:**
   - Escrever as cláusulas e adicionar dois signatários.
   - Assinar os dois links na janela anônima. O contrato fica "Assinado" e aparecem as evidências.
5. **Financeiro:**
   - Gerar cobrança no Asaas (sandbox) e pagar.
   - A baixa deve entrar sozinha. A planilha contábil deve baixar.
6. **Tarefas:**
   - Criar, mover no quadro e cronometrar.
   - Ver no Timesheet e conferir que a automação dispara (sininho).
7. **Criativos:** enviar uma versão e aprovar pelo link do cliente na janela anônima.
8. **Briefing:** abrir o formulário público e enviar. A demanda deve chegar.
9. **Portal do cliente:** convidar o contato, que entra e só vê o que é dele.
10. **WhatsApp:**
    - Mandar mensagem do celular: deve aparecer na caixa, ligada ao cliente.
    - Responder.
    - Esperar 24h, ou usar um número novo, e enviar um modelo.
11. **Webhook:** "Testar" deve chegar no Zapier/webhook.site.
12. **Leads:** rodar o exemplo `curl`. O negócio deve aparecer no CRM.
13. **IA:** perguntar "o que está atrasado?" e pedir para criar uma tarefa. A tarefa deve aparecer.
14. **MCP:** conectar o Claude Code com o token e pedir a lista de tarefas.
15. **Permissões:**
    - O revisor não consegue responder WhatsApp nem editar.
    - O convidado só vê as tarefas dele.
    - Um link público expirado ou revogado não abre.

## 6. Depois de publicado

- **Backups:**
  - O plano pago do Supabase faz backup diário.
  - Para recuperação a qualquer momento, ative o PITR.
  - Exporte um backup antes de grandes mudanças.
- **Chaves:**
  - Se alguma vazar, troque no Supabase/Asaas/Meta/Anthropic e atualize na Vercel e em Configurações → Integrações.
  - Tokens pessoais e de leads se revogam pela própria tela.
- **Atualizações:** cada mudança no banco é uma nova migração em `supabase/migrations/`, aplicada com `npm run db:apply`. Nunca altere uma migração que já foi aplicada.
