-- =====================================================================
-- DFTARGET ERP — Etapa 6: Tráfego pago, Comunicação (chat), Dashboard e Relatórios
-- Regras:
--  * campanhas e resultados: leitura de qualquer membro; escrita admin/editor
--  * campanha só vai "no ar" com orçamento, início e (se tiver criativo) criativo aprovado
--  * resultados diários por campanha (investimento, impressões, cliques, leads, vendas, receita), sem datas futuras
--  * chat: canais da agência visíveis a todos os membros; conversas diretas só aos dois participantes
--  * cada um edita/apaga só as próprias mensagens (admin pode apagar qualquer uma para moderação)
--  * dashboard e relatórios calculados no banco; números financeiros só para admin/financeiro
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tráfego pago
-- ---------------------------------------------------------------------
CREATE TABLE public.ad_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  creative_id uuid,
  platform text NOT NULL CHECK (platform IN ('meta','google')),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  objective text NOT NULL DEFAULT '' CHECK (length(objective) <= 60),
  campaign_type text NOT NULL DEFAULT '' CHECK (length(campaign_type) <= 60),
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','em_revisao','aprovada','no_ar','pausada','encerrada')),
  budget_type text NOT NULL DEFAULT 'diario' CHECK (budget_type IN ('diario','total')),
  budget bigint NOT NULL DEFAULT 0 CHECK (budget BETWEEN 0 AND 99999999999),
  start_date date,
  end_date date,
  ad_account text NOT NULL DEFAULT '' CHECK (length(ad_account) <= 60),
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object' AND length(fields::text) <= 60000),
  owner_id uuid REFERENCES auth.users(id),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  launched_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (creative_id, organization_id, client_id) REFERENCES public.creatives(id, organization_id, client_id),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
CREATE INDEX ad_campaigns_org_idx ON public.ad_campaigns(organization_id, status);

CREATE TABLE public.ad_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  day date NOT NULL,
  spend bigint NOT NULL DEFAULT 0 CHECK (spend BETWEEN 0 AND 99999999999),
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks bigint NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  leads integer NOT NULL DEFAULT 0 CHECK (leads >= 0),
  sales integer NOT NULL DEFAULT 0 CHECK (sales >= 0),
  revenue bigint NOT NULL DEFAULT 0 CHECK (revenue BETWEEN 0 AND 99999999999),
  created_by uuid REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, day),
  FOREIGN KEY (campaign_id, organization_id) REFERENCES public.ad_campaigns(id, organization_id) ON DELETE CASCADE,
  CHECK (impressions = 0 OR clicks <= impressions)
);
CREATE INDEX ad_results_org_day_idx ON public.ad_results(organization_id, day);

CREATE FUNCTION public.ad_status_label(_s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _s WHEN 'rascunho' THEN 'Rascunho' WHEN 'em_revisao' THEN 'Em revisão' WHEN 'aprovada' THEN 'Aprovada'
    WHEN 'no_ar' THEN 'No ar' WHEN 'pausada' THEN 'Pausada' WHEN 'encerrada' THEN 'Encerrada' ELSE _s END;
$$;

CREATE FUNCTION public.ad_campaigns_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cs text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.client_id <> OLD.client_id THEN
      RAISE EXCEPTION 'A agência e o cliente da campanha não podem mudar.' USING ERRCODE = '42501';
    END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável pela campanha');
  IF NEW.status = 'no_ar' AND (TG_OP = 'INSERT' OR OLD.status <> 'no_ar') THEN
    IF NEW.budget <= 0 OR NEW.start_date IS NULL THEN
      RAISE EXCEPTION 'Para colocar no ar, informe o orçamento e a data de início.' USING ERRCODE = '22023';
    END IF;
    IF NEW.creative_id IS NOT NULL THEN
      SELECT status INTO _cs FROM public.creatives WHERE id = NEW.creative_id;
      IF _cs NOT IN ('aprovado','agendado','publicado') THEN
        RAISE EXCEPTION 'O criativo ligado à campanha ainda não foi aprovado.' USING ERRCODE = '22023';
      END IF;
    END IF;
    NEW.launched_at := coalesce(NEW.launched_at, now());
  END IF;
  NEW.name := trim(NEW.name);
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ad_campaigns_before BEFORE INSERT OR UPDATE ON public.ad_campaigns FOR EACH ROW EXECUTE FUNCTION public.ad_campaigns_before();

CREATE FUNCTION public.ad_campaigns_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_audit(NEW.organization_id, 'ad_campaign', NEW.id::text, 'created', jsonb_build_object('name', NEW.name, 'status', NEW.status));
  ELSIF NEW.status <> OLD.status THEN
    PERFORM public.log_audit(NEW.organization_id, 'ad_campaign', NEW.id::text, 'status',
      jsonb_build_object('de', public.ad_status_label(OLD.status), 'para', public.ad_status_label(NEW.status), 'por', public.actor_name()));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ad_campaigns_audit AFTER INSERT OR UPDATE ON public.ad_campaigns FOR EACH ROW EXECUTE FUNCTION public.ad_campaigns_audit();

CREATE FUNCTION public.ad_results_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.day > public.sp_today() THEN RAISE EXCEPTION 'Não lance resultados de datas futuras.' USING ERRCODE = '22023'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.campaign_id <> OLD.campaign_id THEN RAISE EXCEPTION 'Resultado não pode mudar de campanha.' USING ERRCODE = '42501'; END IF;
  END IF;
  NEW.created_by := auth.uid();
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ad_results_before BEFORE INSERT OR UPDATE ON public.ad_results FOR EACH ROW EXECUTE FUNCTION public.ad_results_before();

-- ---------------------------------------------------------------------
-- Comunicação (chat da equipe)
-- ---------------------------------------------------------------------
CREATE TABLE public.chat_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('canal','direto')),
  name text NOT NULL DEFAULT '' CHECK (kind = 'direto' OR name ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  topic text NOT NULL DEFAULT '' CHECK (length(topic) <= 200),
  direct_key text,
  archived_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, direct_key),
  CHECK ((kind = 'direto') = (direct_key IS NOT NULL))
);
CREATE UNIQUE INDEX chat_channels_name_idx ON public.chat_channels(organization_id, name) WHERE kind = 'canal';

CREATE TABLE public.chat_members (
  channel_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id),
  FOREIGN KEY (channel_id, organization_id) REFERENCES public.chat_channels(id, organization_id) ON DELETE CASCADE
);

CREATE TABLE public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  author_id uuid REFERENCES auth.users(id),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
  mentions uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(mentions) <= 50),
  attachment_path text CHECK (attachment_path IS NULL OR split_part(attachment_path, '/', 1) = organization_id::text),
  attachment_name text CHECK (attachment_name IS NULL OR length(attachment_name) <= 255),
  attachment_mime text,
  attachment_size bigint CHECK (attachment_size IS NULL OR attachment_size BETWEEN 1 AND 20971520),
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (channel_id, organization_id) REFERENCES public.chat_channels(id, organization_id) ON DELETE CASCADE,
  CHECK (length(trim(body)) > 0 OR attachment_path IS NOT NULL OR deleted_at IS NOT NULL),
  CHECK ((attachment_path IS NULL) = (attachment_name IS NULL))
);
CREATE INDEX chat_messages_channel_idx ON public.chat_messages(channel_id, created_at DESC);
CREATE INDEX chat_messages_mentions_idx ON public.chat_messages USING gin (mentions);

CREATE FUNCTION public.can_read_channel(_ch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_channels c
     WHERE c.id = _ch AND public.is_member(c.organization_id)
       AND (c.kind = 'canal' OR EXISTS (SELECT 1 FROM public.chat_members m WHERE m.channel_id = c.id AND m.user_id = auth.uid())));
$$;

-- canal #geral em toda agência
CREATE FUNCTION public.organizations_default_channel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.chat_channels(organization_id, kind, name, topic) VALUES (NEW.id, 'canal', 'geral', 'Avisos e conversas da equipe');
  RETURN NEW;
END $$;
CREATE TRIGGER organizations_default_channel AFTER INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.organizations_default_channel();
INSERT INTO public.chat_channels(organization_id, kind, name, topic) SELECT id, 'canal', 'geral', 'Avisos e conversas da equipe' FROM public.organizations;

CREATE FUNCTION public.chat_messages_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.chat_channels;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO c FROM public.chat_channels WHERE id = NEW.channel_id;
    IF c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Este canal foi arquivado.' USING ERRCODE = '22023'; END IF;
    NEW.author_id := auth.uid();
    NEW.edited_at := NULL; NEW.deleted_at := NULL;
    NEW.body := trim(NEW.body);
    -- menções só de membros da agência (e, em conversa direta, só dos participantes)
    NEW.mentions := coalesce((SELECT array_agg(DISTINCT u) FROM unnest(NEW.mentions) u
      WHERE EXISTS (SELECT 1 FROM public.organization_members m WHERE m.organization_id = NEW.organization_id AND m.user_id = u AND m.active)
        AND (c.kind = 'canal' OR EXISTS (SELECT 1 FROM public.chat_members cm WHERE cm.channel_id = c.id AND cm.user_id = u))), '{}');
    IF NEW.attachment_path IS NOT NULL AND NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'chat' AND name = NEW.attachment_path) THEN
      RAISE EXCEPTION 'Anexo não encontrado.' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: autor edita; autor ou admin apaga (apagar limpa o conteúdo)
  IF OLD.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Mensagem apagada não pode ser alterada.' USING ERRCODE = '42501'; END IF;
  IF NEW.deleted_at IS NOT NULL THEN
    NEW.body := ''; NEW.mentions := '{}';
    NEW.attachment_path := NULL; NEW.attachment_name := NULL; NEW.attachment_mime := NULL; NEW.attachment_size := NULL;
    NEW.deleted_at := now();
  ELSE
    IF OLD.author_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Só o autor edita a mensagem.' USING ERRCODE = '42501'; END IF;
    NEW.body := trim(NEW.body);
    IF NEW.body <> OLD.body THEN NEW.edited_at := now(); END IF;
    NEW.mentions := OLD.mentions;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER chat_messages_before BEFORE INSERT OR UPDATE ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.chat_messages_before();

CREATE FUNCTION public.chat_create_channel(_org uuid, _name text, _topic text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _n text;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  _n := trim(both '-' FROM regexp_replace(lower(translate(coalesce(_name, ''), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9_-]+', '-', 'g'));
  IF _n = '' OR length(_n) > 40 THEN RAISE EXCEPTION 'Nome do canal inválido (até 40 letras, números ou hífen).' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_channels WHERE organization_id = _org AND kind = 'canal' AND name = _n) THEN
    RAISE EXCEPTION 'Já existe o canal #%.', _n USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.chat_channels(organization_id, kind, name, topic, created_by) VALUES (_org, 'canal', _n, left(coalesce(_topic, ''), 200), auth.uid()) RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE FUNCTION public.chat_open_direct(_org uuid, _user uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _key text;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _user IS NULL OR _user = auth.uid() OR NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = _org AND user_id = _user AND active) THEN
    RAISE EXCEPTION 'Escolha outro membro ativo da equipe.' USING ERRCODE = '22023';
  END IF;
  _key := least(auth.uid()::text, _user::text) || ':' || greatest(auth.uid()::text, _user::text);
  SELECT id INTO _id FROM public.chat_channels WHERE organization_id = _org AND direct_key = _key;
  IF _id IS NULL THEN
    INSERT INTO public.chat_channels(organization_id, kind, direct_key, created_by) VALUES (_org, 'direto', _key, auth.uid()) RETURNING id INTO _id;
    INSERT INTO public.chat_members(channel_id, organization_id, user_id) VALUES (_id, _org, auth.uid()), (_id, _org, _user);
  END IF;
  RETURN _id;
END $$;

CREATE FUNCTION public.chat_archive_channel(_ch uuid, _archived boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.chat_channels;
BEGIN
  SELECT * INTO c FROM public.chat_channels WHERE id = _ch;
  IF NOT FOUND OR c.kind <> 'canal' OR NOT (public.is_org_admin(c.organization_id) OR (c.created_by = auth.uid() AND public.is_member(c.organization_id))) THEN
    RAISE EXCEPTION 'Só quem criou o canal ou um administrador pode arquivá-lo.' USING ERRCODE = '42501';
  END IF;
  IF c.name = 'geral' THEN RAISE EXCEPTION 'O canal #geral não pode ser arquivado.' USING ERRCODE = '22023'; END IF;
  UPDATE public.chat_channels SET archived_at = CASE WHEN _archived THEN now() END WHERE id = _ch;
END $$;

CREATE FUNCTION public.chat_mark_read(_ch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_read_channel(_ch) THEN RAISE EXCEPTION 'Sem acesso a esta conversa.' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.chat_members(channel_id, organization_id, user_id, last_read_at)
  SELECT id, organization_id, auth.uid(), now() FROM public.chat_channels WHERE id = _ch
  ON CONFLICT (channel_id, user_id) DO UPDATE SET last_read_at = now();
END $$;

-- Não lidas e menções por conversa (canal nunca aberto: conta só a última semana).
CREATE FUNCTION public.chat_unread(_org uuid) RETURNS TABLE (channel_id uuid, unread integer, mentions integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id,
         count(m.id) FILTER (WHERE m.author_id IS DISTINCT FROM auth.uid())::int,
         count(m.id) FILTER (WHERE m.author_id IS DISTINCT FROM auth.uid() AND auth.uid() = ANY (m.mentions))::int
    FROM public.chat_channels c
    LEFT JOIN public.chat_members me ON me.channel_id = c.id AND me.user_id = auth.uid()
    LEFT JOIN public.chat_messages m ON m.channel_id = c.id AND m.deleted_at IS NULL
         AND m.created_at > coalesce(me.last_read_at, now() - interval '7 days')
   WHERE c.organization_id = _org AND c.archived_at IS NULL AND public.is_member(_org) AND public.can_read_channel(c.id)
   GROUP BY c.id;
$$;

-- anexos do chat: bucket privado; lê quem pode ler a conversa da mensagem
INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
VALUES ('chat', 'chat', false, 20971520,
  ARRAY['image/jpeg','image/png','image/webp','image/gif','application/pdf','video/mp4','text/plain','text/csv',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/zip'])
ON CONFLICT (id) DO NOTHING;
CREATE POLICY chat_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat' AND public.is_member(public.try_uuid((storage.foldername(name))[1])));
CREATE POLICY chat_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'chat' AND EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.attachment_path = name AND m.deleted_at IS NULL AND public.can_read_channel(m.channel_id)));

-- tempo real (só existe no Supabase)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Dashboard (números do momento) — financeiro só para admin/financeiro
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_summary(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  hoje date := public.sp_today();
  ini_mes date := date_trunc('month', public.sp_today())::date;
  r jsonb;
  fin jsonb := NULL;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  r := jsonb_build_object(
    'clientes', jsonb_build_object(
      'ativos', (SELECT count(*) FROM public.clients WHERE organization_id = _org AND active),
      'novos_mes', (SELECT count(*) FROM public.clients WHERE organization_id = _org AND since >= ini_mes)),
    'crm', jsonb_build_object(
      'abertos', (SELECT count(*) FROM public.crm_deals WHERE organization_id = _org AND stage NOT IN ('ganho','perdido')),
      'pipeline', (SELECT coalesce(sum(value), 0) FROM public.crm_deals WHERE organization_id = _org AND stage NOT IN ('ganho','perdido')),
      'ponderado', (SELECT coalesce(sum(value * probability / 100), 0) FROM public.crm_deals WHERE organization_id = _org AND stage NOT IN ('ganho','perdido')),
      'leads_mes', (SELECT count(*) FROM public.crm_deals WHERE organization_id = _org AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini_mes),
      'ganhos_mes', (SELECT count(*) FROM public.crm_deals WHERE organization_id = _org AND stage = 'ganho' AND (won_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini_mes),
      'ganhos_mes_valor', (SELECT coalesce(sum(value), 0) FROM public.crm_deals WHERE organization_id = _org AND stage = 'ganho' AND (won_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini_mes),
      'por_etapa', (SELECT coalesce(jsonb_object_agg(stage, n), '{}') FROM (SELECT stage, count(*) n FROM public.crm_deals WHERE organization_id = _org AND stage NOT IN ('ganho','perdido') GROUP BY stage) x)),
    'projetos', jsonb_build_object(
      'andamento', (SELECT count(*) FROM public.projects WHERE organization_id = _org AND status = 'em_andamento'),
      'semana', (SELECT count(*) FROM public.projects WHERE organization_id = _org AND status NOT IN ('concluido','cancelado') AND due_date BETWEEN hoje AND hoje + 7),
      'atrasados', (SELECT count(*) FROM public.projects WHERE organization_id = _org AND status NOT IN ('concluido','cancelado') AND due_date < hoje)),
    'tarefas', jsonb_build_object(
      'abertas', (SELECT count(*) FROM public.tasks WHERE organization_id = _org AND stage <> 'concluida'),
      'atrasadas', (SELECT count(*) FROM public.tasks WHERE organization_id = _org AND stage <> 'concluida' AND due_date < hoje),
      'minhas', (SELECT count(*) FROM public.tasks WHERE organization_id = _org AND stage <> 'concluida' AND owner_id = auth.uid()),
      'concluidas_mes', (SELECT count(*) FROM public.tasks WHERE organization_id = _org AND stage = 'concluida' AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini_mes),
      'carga', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', owner_id, 'abertas', n, 'atrasadas', a) ORDER BY n DESC), '[]') FROM (
         SELECT owner_id, count(*) n, count(*) FILTER (WHERE due_date < hoje) a FROM public.tasks
          WHERE organization_id = _org AND stage <> 'concluida' AND owner_id IS NOT NULL GROUP BY owner_id) x)),
    'criativos', jsonb_build_object(
      'producao', (SELECT count(*) FROM public.creatives WHERE organization_id = _org AND status IN ('briefing','criacao','ajustes')),
      'revisao', (SELECT count(*) FROM public.creatives WHERE organization_id = _org AND status = 'revisao_interna'),
      'cliente', (SELECT count(*) FROM public.creatives WHERE organization_id = _org AND status = 'aguardando_cliente'),
      'atrasados', (SELECT count(*) FROM public.creatives WHERE organization_id = _org AND approval_due < hoje AND status IN ('briefing','criacao','revisao_interna','aguardando_cliente','ajustes')),
      'publicados_mes', (SELECT count(*) FROM public.creatives WHERE organization_id = _org AND status = 'publicado' AND (published_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini_mes)),
    'trafego', (SELECT jsonb_build_object(
        'no_ar', (SELECT count(*) FROM public.ad_campaigns WHERE organization_id = _org AND status = 'no_ar'),
        'investimento_mes', coalesce(sum(r2.spend), 0), 'leads_mes', coalesce(sum(r2.leads), 0), 'receita_mes', coalesce(sum(r2.revenue), 0),
        'cliques_mes', coalesce(sum(r2.clicks), 0), 'impressoes_mes', coalesce(sum(r2.impressions), 0))
      FROM public.ad_results r2 WHERE r2.organization_id = _org AND r2.day >= ini_mes),
    'proximos', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'quando'), '[]') FROM (
        SELECT jsonb_build_object('tipo', 'tarefa', 'id', id, 'titulo', title, 'quando', due_date::text) x FROM public.tasks
         WHERE organization_id = _org AND stage <> 'concluida' AND owner_id = auth.uid() AND due_date BETWEEN hoje - 30 AND hoje + 7
        UNION ALL
        SELECT jsonb_build_object('tipo', 'evento', 'id', id, 'titulo', title, 'quando', to_char(starts_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI'))
          FROM public.events e WHERE organization_id = _org AND starts_at >= now() AND starts_at < now() + interval '7 days'
           AND (e.created_by = auth.uid() OR EXISTS (SELECT 1 FROM public.event_attendees a WHERE a.event_id = e.id AND a.user_id = auth.uid()))
        LIMIT 30) y)
  );
  IF public.can_finance(_org) THEN
    fin := jsonb_build_object(
      'saldo', (SELECT coalesce(sum(balance), 0) FROM public.account_balances(_org, NULL)),
      'recebido_mes', (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'receita' AND paid_date >= ini_mes),
      'pago_mes', (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'despesa' AND paid_date >= ini_mes),
      'a_receber_mes', (SELECT coalesce(sum(amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'receita' AND paid_date IS NULL AND due_date BETWEEN ini_mes AND (ini_mes + interval '1 month - 1 day')::date),
      'vencido_receber', (SELECT coalesce(sum(amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'receita' AND paid_date IS NULL AND due_date < hoje),
      'vencido_pagar', (SELECT coalesce(sum(amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'despesa' AND paid_date IS NULL AND due_date < hoje),
      'mrr', (SELECT coalesce(sum(amount), 0) FROM public.contracts WHERE organization_id = _org AND kind = 'mensal' AND cancelled_at IS NULL AND (end_date IS NULL OR end_date >= hoje)),
      'meta', (SELECT monthly_revenue_goal FROM public.organizations WHERE id = _org),
      'serie', (SELECT jsonb_agg(jsonb_build_object('mes', to_char(m, 'YYYY-MM'),
          'receita', (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'receita' AND paid_date >= m AND paid_date < m + interval '1 month'),
          'despesa', (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries WHERE organization_id = _org AND kind = 'despesa' AND paid_date >= m AND paid_date < m + interval '1 month')) ORDER BY m)
        FROM generate_series(ini_mes - interval '5 months', ini_mes, interval '1 month') m));
  END IF;
  RETURN r || jsonb_build_object('financeiro', fin, 'gerado_em', now());
END $$;

-- ---------------------------------------------------------------------
-- Relatórios por período (opcionalmente de um cliente)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.report_data(_org uuid, _from date, _to date, _client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; fin jsonb := NULL;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _from IS NULL OR _to IS NULL OR _to < _from OR _to - _from > 731 THEN RAISE EXCEPTION 'Período inválido (até 2 anos).' USING ERRCODE = '22023'; END IF;
  WITH
  deals AS (SELECT * FROM public.crm_deals WHERE organization_id = _org AND (_client IS NULL OR client_id = _client)),
  tks AS (SELECT t.* FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id WHERE t.organization_id = _org AND (_client IS NULL OR p.client_id = _client)),
  crs AS (SELECT * FROM public.creatives WHERE organization_id = _org AND (_client IS NULL OR client_id = _client)),
  camp AS (SELECT * FROM public.ad_campaigns WHERE organization_id = _org AND (_client IS NULL OR client_id = _client)),
  res AS (SELECT r.* FROM public.ad_results r JOIN camp c ON c.id = r.campaign_id WHERE r.day BETWEEN _from AND _to)
  SELECT jsonb_build_object(
    'comercial', jsonb_build_object(
      'novos', (SELECT count(*) FROM deals WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'ganhos', (SELECT count(*) FROM deals WHERE stage = 'ganho' AND (won_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'ganhos_valor', (SELECT coalesce(sum(value), 0) FROM deals WHERE stage = 'ganho' AND (won_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'perdidos', (SELECT count(*) FROM deals WHERE stage = 'perdido' AND (lost_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'origens', (SELECT coalesce(jsonb_agg(jsonb_build_object('origem', o, 'novos', n, 'ganhos', g) ORDER BY n DESC), '[]') FROM (
          SELECT coalesce(nullif(source, ''), 'Não informada') o, count(*) n, count(*) FILTER (WHERE stage = 'ganho') g FROM deals
           WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to GROUP BY 1) x),
      'motivos_perda', (SELECT coalesce(jsonb_agg(jsonb_build_object('motivo', m, 'n', n) ORDER BY n DESC), '[]') FROM (
          SELECT lost_reason m, count(*) n FROM deals WHERE stage = 'perdido' AND (lost_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to GROUP BY 1) x),
      'por_responsavel', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', owner_id, 'ganhos', g, 'valor', v) ORDER BY v DESC), '[]') FROM (
          SELECT owner_id, count(*) g, sum(value) v FROM deals WHERE stage = 'ganho' AND (won_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to GROUP BY 1) x)),
    'operacao', jsonb_build_object(
      'concluidas', (SELECT count(*) FROM tks WHERE stage = 'concluida' AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'no_prazo', (SELECT count(*) FROM tks WHERE stage = 'concluida' AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to
                     AND (due_date IS NULL OR (completed_at AT TIME ZONE 'America/Sao_Paulo')::date <= due_date)),
      'criadas', (SELECT count(*) FROM tks WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
      'por_pessoa', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', owner_id, 'concluidas', n, 'no_prazo', p) ORDER BY n DESC), '[]') FROM (
          SELECT owner_id, count(*) n, count(*) FILTER (WHERE due_date IS NULL OR (completed_at AT TIME ZONE 'America/Sao_Paulo')::date <= due_date) p FROM tks
           WHERE stage = 'concluida' AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to GROUP BY 1) x),
      'projetos_concluidos', (SELECT count(*) FROM public.projects WHERE organization_id = _org AND (_client IS NULL OR client_id = _client)
                                AND status = 'concluido' AND (completed_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to)),
    'criativos', (SELECT jsonb_build_object(
        'decididos', count(*),
        'aprovados_primeira', count(*) FILTER (WHERE primeira = 'aprovado'),
        'ajustes', count(*) FILTER (WHERE primeira = 'ajustes'),
        'reprovados', count(*) FILTER (WHERE primeira = 'reprovado'),
        'publicados', (SELECT count(*) FROM crs WHERE status = 'publicado' AND (published_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to),
        'versoes_media', (SELECT round(avg(current_version)::numeric, 1) FROM crs WHERE status IN ('aprovado','agendado','publicado') AND (updated_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to))
      FROM (SELECT DISTINCT ON (d.creative_id) d.creative_id, d.decision primeira FROM public.creative_reviews d JOIN crs c ON c.id = d.creative_id
             WHERE d.stage = 'cliente' AND (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN _from AND _to ORDER BY d.creative_id, d.created_at) x),
    'trafego', jsonb_build_object(
      'total', (SELECT jsonb_build_object('investimento', coalesce(sum(spend), 0), 'impressoes', coalesce(sum(impressions), 0), 'cliques', coalesce(sum(clicks), 0),
                  'leads', coalesce(sum(leads), 0), 'vendas', coalesce(sum(sales), 0), 'receita', coalesce(sum(revenue), 0)) FROM res),
      'campanhas', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.name, 'plataforma', c.platform, 'client_id', c.client_id,
                      'investimento', s.spend, 'impressoes', s.imp, 'cliques', s.cli, 'leads', s.leads, 'vendas', s.sales, 'receita', s.rev) ORDER BY s.spend DESC), '[]')
                    FROM camp c JOIN (SELECT campaign_id, sum(spend) spend, sum(impressions) imp, sum(clicks) cli, sum(leads) leads, sum(sales) sales, sum(revenue) rev
                                        FROM res GROUP BY campaign_id) s ON s.campaign_id = c.id))
  ) INTO r;
  IF public.can_finance(_org) THEN
    SELECT jsonb_build_object(
      'receitas', coalesce(sum(paid_amount) FILTER (WHERE kind = 'receita'), 0),
      'despesas', coalesce(sum(paid_amount) FILTER (WHERE kind = 'despesa'), 0),
      'por_categoria', (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', kind, 'categoria', category, 'valor', v) ORDER BY kind, v DESC), '[]') FROM (
          SELECT kind, category, sum(paid_amount) v FROM public.finance_entries WHERE organization_id = _org AND (_client IS NULL OR client_id = _client)
           AND paid_date BETWEEN _from AND _to GROUP BY 1, 2) x),
      'por_mes', (SELECT coalesce(jsonb_agg(jsonb_build_object('mes', m, 'receita', rc, 'despesa', dp) ORDER BY m), '[]') FROM (
          SELECT to_char(paid_date, 'YYYY-MM') m, sum(paid_amount) FILTER (WHERE kind = 'receita') rc, sum(paid_amount) FILTER (WHERE kind = 'despesa') dp
            FROM public.finance_entries WHERE organization_id = _org AND (_client IS NULL OR client_id = _client) AND paid_date BETWEEN _from AND _to GROUP BY 1) x),
      'inadimplencia', (SELECT coalesce(jsonb_agg(jsonb_build_object('client_id', client_id, 'cliente', party, 'valor', v, 'cobrancas', n) ORDER BY v DESC), '[]') FROM (
          SELECT client_id, max(party) party, sum(amount) v, count(*) n FROM public.finance_entries
           WHERE organization_id = _org AND kind = 'receita' AND paid_date IS NULL AND due_date < public.sp_today() AND (_client IS NULL OR client_id = _client)
           GROUP BY client_id) x))
    INTO fin
    FROM public.finance_entries WHERE organization_id = _org AND (_client IS NULL OR client_id = _client) AND paid_date BETWEEN _from AND _to;
  END IF;
  RETURN r || jsonb_build_object('financeiro', fin, 'de', _from, 'ate', _to, 'cliente', _client);
END $$;

-- ---------------------------------------------------------------------
-- RLS e privilégios mínimos
-- ---------------------------------------------------------------------
ALTER TABLE public.ad_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_campaigns, public.ad_results, public.chat_channels, public.chat_members, public.chat_messages FROM anon, authenticated;
GRANT ALL ON public.ad_campaigns, public.ad_results, public.chat_channels, public.chat_members, public.chat_messages TO service_role;

GRANT SELECT, DELETE ON public.ad_campaigns TO authenticated;
GRANT INSERT (organization_id, client_id, creative_id, platform, name, objective, campaign_type, status, budget_type, budget, start_date, end_date, ad_account, fields, owner_id, notes)
  ON public.ad_campaigns TO authenticated;
GRANT UPDATE (creative_id, name, objective, campaign_type, status, budget_type, budget, start_date, end_date, ad_account, fields, owner_id, notes)
  ON public.ad_campaigns TO authenticated;
CREATE POLICY campaigns_read ON public.ad_campaigns FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY campaigns_insert ON public.ad_campaigns FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY campaigns_update ON public.ad_campaigns FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY campaigns_delete ON public.ad_campaigns FOR DELETE TO authenticated
  USING (public.can_edit(organization_id) AND status = 'rascunho' AND NOT EXISTS (SELECT 1 FROM public.ad_results r WHERE r.campaign_id = ad_campaigns.id));

GRANT SELECT, DELETE ON public.ad_results TO authenticated;
GRANT INSERT (organization_id, campaign_id, day, spend, impressions, clicks, leads, sales, revenue) ON public.ad_results TO authenticated;
-- upsert do PostgREST reenvia todas as colunas (o gatilho impede trocar agência/campanha)
GRANT UPDATE (organization_id, campaign_id, day, spend, impressions, clicks, leads, sales, revenue) ON public.ad_results TO authenticated;
CREATE POLICY results_read ON public.ad_results FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY results_insert ON public.ad_results FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY results_update ON public.ad_results FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY results_delete ON public.ad_results FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT ON public.chat_channels, public.chat_members TO authenticated;
GRANT UPDATE (topic) ON public.chat_channels TO authenticated;
CREATE POLICY channels_read ON public.chat_channels FOR SELECT TO authenticated USING (public.can_read_channel(id));
CREATE POLICY channels_topic ON public.chat_channels FOR UPDATE TO authenticated
  USING (kind = 'canal' AND public.is_member(organization_id)) WITH CHECK (kind = 'canal' AND public.is_member(organization_id));
CREATE POLICY chat_members_read ON public.chat_members FOR SELECT TO authenticated USING (public.can_read_channel(channel_id));

GRANT SELECT ON public.chat_messages TO authenticated;
GRANT INSERT (organization_id, channel_id, body, mentions, attachment_path, attachment_name, attachment_mime, attachment_size) ON public.chat_messages TO authenticated;
GRANT UPDATE (body, deleted_at) ON public.chat_messages TO authenticated;
CREATE POLICY messages_read ON public.chat_messages FOR SELECT TO authenticated USING (public.can_read_channel(channel_id));
CREATE POLICY messages_insert ON public.chat_messages FOR INSERT TO authenticated WITH CHECK (public.can_read_channel(channel_id));
CREATE POLICY messages_update ON public.chat_messages FOR UPDATE TO authenticated
  USING (public.can_read_channel(channel_id) AND (author_id = auth.uid() OR public.is_org_admin(organization_id)))
  WITH CHECK (public.can_read_channel(channel_id));

REVOKE ALL ON FUNCTION public.ad_status_label(text), public.ad_campaigns_before(), public.ad_campaigns_audit(), public.ad_results_before(),
  public.can_read_channel(uuid), public.organizations_default_channel(), public.chat_messages_before(), public.chat_create_channel(uuid, text, text),
  public.chat_open_direct(uuid, uuid), public.chat_archive_channel(uuid, boolean), public.chat_mark_read(uuid), public.chat_unread(uuid),
  public.dashboard_summary(uuid), public.report_data(uuid, date, date, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_channel(uuid), public.chat_create_channel(uuid, text, text), public.chat_open_direct(uuid, uuid),
  public.chat_archive_channel(uuid, boolean), public.chat_mark_read(uuid), public.chat_unread(uuid),
  public.dashboard_summary(uuid), public.report_data(uuid, date, date, uuid) TO authenticated;
