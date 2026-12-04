-- =====================================================================
-- DFTARGET ERP — Bloco 3: Propostas e comercial
--  * propostas numeradas com itens (pontuais e mensais), desconto, validade e termos
--  * envio por link seguro (token no #, banco guarda só o hash); cliente vê, aceita ou recusa sem login
--  * aceite registra nome, documento, data, IP, navegador e um hash do conteúdo aceito (prova)
--  * aceite → negócio ganho / cliente, contratos (mensal e pontual com cobranças) e projetos (com modelo de escopo)
--  * metas comerciais por mês (equipe ou pessoa); qualificação (BANT + temperatura) e diagnóstico dos leads
-- =====================================================================

-- ---------------------------------------------------------------------
-- Qualificação e diagnóstico no negócio
-- ---------------------------------------------------------------------
ALTER TABLE public.crm_deals
  ADD COLUMN qual_budget boolean,
  ADD COLUMN qual_authority boolean,
  ADD COLUMN qual_need boolean,
  ADD COLUMN qual_timing boolean,
  ADD COLUMN temperature text CHECK (temperature IS NULL OR temperature IN ('frio','morno','quente')),
  ADD COLUMN diagnostic jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(diagnostic) = 'object' AND length(diagnostic::text) <= 20000),
  ADD COLUMN diagnostic_score smallint CHECK (diagnostic_score IS NULL OR diagnostic_score BETWEEN 0 AND 100),
  ADD COLUMN diagnostic_at timestamptz;
GRANT UPDATE (qual_budget, qual_authority, qual_need, qual_timing, temperature, diagnostic, diagnostic_score) ON public.crm_deals TO authenticated;

CREATE FUNCTION public.crm_deal_diagnostic_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.diagnostic IS DISTINCT FROM OLD.diagnostic THEN NEW.diagnostic_at := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_deal_diagnostic BEFORE UPDATE ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.crm_deal_diagnostic_trg();

-- ---------------------------------------------------------------------
-- Metas comerciais
-- ---------------------------------------------------------------------
CREATE TABLE public.sales_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  target_value bigint NOT NULL DEFAULT 0 CHECK (target_value BETWEEN 0 AND 99999999999),
  target_deals integer NOT NULL DEFAULT 0 CHECK (target_deals BETWEEN 0 AND 100000),
  target_leads integer NOT NULL DEFAULT 0 CHECK (target_leads BETWEEN 0 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sales_goals_uni ON public.sales_goals(organization_id, month, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE FUNCTION public.sales_goals_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_member_of(NEW.organization_id, NEW.user_id, 'A pessoa da meta');
  RETURN NEW;
END $$;
CREATE TRIGGER sales_goals_before BEFORE INSERT OR UPDATE ON public.sales_goals FOR EACH ROW EXECUTE FUNCTION public.sales_goals_before();

-- Andamento das metas do mês (realizado x meta), da equipe e por pessoa.
CREATE FUNCTION public.sales_goal_progress(_org uuid, _month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE ini date := date_trunc('month', _month)::date; fim date := (date_trunc('month', _month) + interval '1 month')::date; r jsonb;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'user_id', g.user_id, 'target_value', g.target_value, 'target_deals', g.target_deals, 'target_leads', g.target_leads,
      'valor', (SELECT coalesce(sum(value), 0) FROM public.crm_deals d WHERE d.organization_id = _org AND d.stage = 'ganho'
                 AND (d.won_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini AND (d.won_at AT TIME ZONE 'America/Sao_Paulo')::date < fim
                 AND (g.user_id IS NULL OR d.owner_id = g.user_id)),
      'ganhos', (SELECT count(*) FROM public.crm_deals d WHERE d.organization_id = _org AND d.stage = 'ganho'
                 AND (d.won_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini AND (d.won_at AT TIME ZONE 'America/Sao_Paulo')::date < fim
                 AND (g.user_id IS NULL OR d.owner_id = g.user_id)),
      'leads', (SELECT count(*) FROM public.crm_deals d WHERE d.organization_id = _org
                 AND (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date >= ini AND (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date < fim
                 AND (g.user_id IS NULL OR d.owner_id = g.user_id))
    ) ORDER BY g.user_id NULLS FIRST), '[]')
  INTO r FROM public.sales_goals g WHERE g.organization_id = _org AND g.month = ini;
  RETURN r;
END $$;

-- ---------------------------------------------------------------------
-- Propostas
-- ---------------------------------------------------------------------
CREATE TABLE public.proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  number integer NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  client_id uuid,
  deal_id uuid,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','enviada','visualizada','aceita','recusada','cancelada')),
  intro text NOT NULL DEFAULT '' CHECK (length(intro) <= 10000),
  terms text NOT NULL DEFAULT '' CHECK (length(terms) <= 20000),
  discount_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  valid_until date,
  first_due_date date,
  create_project boolean NOT NULL DEFAULT true,
  total_once bigint NOT NULL DEFAULT 0,
  total_monthly bigint NOT NULL DEFAULT 0,
  token_hash text UNIQUE CHECK (token_hash IS NULL OR token_hash ~ '^[a-f0-9]{64}$'),
  sent_at timestamptz,
  first_viewed_at timestamptz,
  views integer NOT NULL DEFAULT 0,
  accepted_at timestamptz,
  accepted_name text,
  accepted_document text,
  accepted_ip text,
  accepted_user_agent text,
  accepted_hash text,
  rejected_at timestamptz,
  rejected_reason text,
  owner_id uuid REFERENCES auth.users(id),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, number),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE SET NULL (deal_id),
  CHECK (client_id IS NOT NULL OR deal_id IS NOT NULL)
);
CREATE INDEX proposals_org_idx ON public.proposals(organization_id, status);

CREATE TABLE public.proposal_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  position integer NOT NULL DEFAULT 0,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 300),
  details text NOT NULL DEFAULT '' CHECK (length(details) <= 5000),
  quantity numeric(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 100000),
  unit_price bigint NOT NULL CHECK (unit_price BETWEEN 0 AND 99999999999),
  billing text NOT NULL DEFAULT 'pontual' CHECK (billing IN ('pontual','mensal')),
  template_id uuid,
  FOREIGN KEY (proposal_id, organization_id) REFERENCES public.proposals(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (template_id, organization_id) REFERENCES public.service_templates(id, organization_id) ON DELETE SET NULL (template_id)
);
CREATE INDEX proposal_items_idx ON public.proposal_items(proposal_id, position);

ALTER TABLE public.contracts ADD COLUMN proposal_id uuid REFERENCES public.proposals(id) ON DELETE SET NULL;
ALTER TABLE public.projects ADD COLUMN proposal_id uuid REFERENCES public.proposals(id) ON DELETE SET NULL;

CREATE TABLE public.proposal_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(text) <= 600),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (proposal_id, organization_id) REFERENCES public.proposals(id, organization_id) ON DELETE CASCADE
);
CREATE TRIGGER proposal_history_immutable BEFORE UPDATE ON public.proposal_history FOR EACH ROW EXECUTE FUNCTION public.reject_change();

CREATE FUNCTION public.log_proposal(_org uuid, _id uuid, _text text, _actor text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.proposal_history(organization_id, proposal_id, actor_name, text)
  VALUES (_org, _id, coalesce(_actor, CASE WHEN auth.uid() IS NULL THEN 'Sistema' ELSE public.actor_name() END), left(_text, 600));
$$;

CREATE FUNCTION public.proposal_status_label(_s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _s WHEN 'rascunho' THEN 'Rascunho' WHEN 'enviada' THEN 'Enviada' WHEN 'visualizada' THEN 'Visualizada'
    WHEN 'aceita' THEN 'Aceita' WHEN 'recusada' THEN 'Recusada' WHEN 'cancelada' THEN 'Cancelada' ELSE _s END;
$$;

-- recalcula os totais (com desconto) a partir dos itens
CREATE FUNCTION public.proposal_recalc(_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.proposals p SET
    total_once = coalesce((SELECT round(sum(i.quantity * i.unit_price) * (1 - p.discount_pct / 100)) FROM public.proposal_items i WHERE i.proposal_id = p.id AND i.billing = 'pontual'), 0),
    total_monthly = coalesce((SELECT round(sum(i.quantity * i.unit_price) * (1 - p.discount_pct / 100)) FROM public.proposal_items i WHERE i.proposal_id = p.id AND i.billing = 'mensal'), 0)
  WHERE p.id = _id;
$$;

CREATE FUNCTION public.proposals_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtext('proposal_number:' || NEW.organization_id::text));
    NEW.number := coalesce((SELECT max(number) FROM public.proposals WHERE organization_id = NEW.organization_id), 0) + 1;
    NEW.created_by := auth.uid();
    NEW.status := 'rascunho';
  ELSE
    IF NEW.organization_id <> OLD.organization_id OR NEW.number <> OLD.number THEN RAISE EXCEPTION 'A proposta não pode mudar de agência ou número.' USING ERRCODE = '42501'; END IF;
    -- depois de enviada, o conteúdo fica congelado (para mudar, volte a rascunho: o link deixa de valer)
    IF OLD.status <> 'rascunho' AND current_setting('app.sistema', true) IS DISTINCT FROM 'on' AND (
         NEW.title <> OLD.title OR NEW.intro <> OLD.intro OR NEW.terms <> OLD.terms OR NEW.discount_pct <> OLD.discount_pct
         OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.deal_id IS DISTINCT FROM OLD.deal_id OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
         OR NEW.first_due_date IS DISTINCT FROM OLD.first_due_date OR NEW.create_project <> OLD.create_project) THEN
      RAISE EXCEPTION 'Proposta já enviada: volte para rascunho para editar.' USING ERRCODE = '22023';
    END IF;
    NEW.created_by := OLD.created_by;
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável');
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER proposals_before BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposals_before();

CREATE FUNCTION public.proposals_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_proposal(NEW.organization_id, NEW.id, 'Proposta nº ' || NEW.number || ' criada');
  ELSIF NEW.discount_pct <> OLD.discount_pct THEN
    PERFORM public.proposal_recalc(NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER proposals_after AFTER INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposals_after();

CREATE FUNCTION public.proposal_items_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _p uuid := coalesce(NEW.proposal_id, OLD.proposal_id); _st text;
BEGIN
  SELECT status INTO _st FROM public.proposals WHERE id = _p;
  IF _st IS NOT NULL AND _st <> 'rascunho' THEN RAISE EXCEPTION 'Proposta já enviada: volte para rascunho para editar os itens.' USING ERRCODE = '22023'; END IF;
  IF TG_OP <> 'DELETE' THEN RETURN NEW; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER proposal_items_lock BEFORE INSERT OR UPDATE OR DELETE ON public.proposal_items FOR EACH ROW EXECUTE FUNCTION public.proposal_items_trg();

CREATE FUNCTION public.proposal_items_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.proposal_recalc(coalesce(NEW.proposal_id, OLD.proposal_id));
  RETURN NULL;
END $$;
CREATE TRIGGER proposal_items_after AFTER INSERT OR UPDATE OR DELETE ON public.proposal_items FOR EACH ROW EXECUTE FUNCTION public.proposal_items_after();

-- Conteúdo canônico da proposta (o que o cliente vê e o que é "assinado" pelo hash)
CREATE FUNCTION public.proposal_document(_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'numero', p.number, 'titulo', p.title, 'introducao', p.intro, 'termos', p.terms, 'desconto', p.discount_pct,
    'validade', p.valid_until, 'primeiro_vencimento', p.first_due_date, 'total_pontual', p.total_once, 'total_mensal', p.total_monthly,
    'agencia', (SELECT name FROM public.organizations WHERE id = p.organization_id),
    'cliente', coalesce((SELECT company FROM public.clients WHERE id = p.client_id), (SELECT company FROM public.crm_deals WHERE id = p.deal_id)),
    'contato', coalesce((SELECT nullif(contact_name, '') FROM public.clients WHERE id = p.client_id), (SELECT contact_name FROM public.crm_deals WHERE id = p.deal_id)),
    'itens', coalesce((SELECT jsonb_agg(jsonb_build_object('descricao', i.description, 'detalhes', i.details, 'quantidade', i.quantity,
                 'valor_unitario', i.unit_price, 'cobranca', i.billing, 'total', round(i.quantity * i.unit_price)) ORDER BY i.position, i.id)
               FROM public.proposal_items i WHERE i.proposal_id = p.id), '[]'))
  FROM public.proposals p WHERE p.id = _id;
$$;

-- Envia: gera o link (token devolvido uma vez) e congela o conteúdo.
CREATE FUNCTION public.proposal_send(_id uuid, _valid_days integer DEFAULT 15) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals; _token text;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit(p.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF p.status NOT IN ('rascunho','enviada','visualizada') THEN RAISE EXCEPTION 'Esta proposta já foi %.', lower(public.proposal_status_label(p.status)) USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.proposal_items WHERE proposal_id = _id) THEN RAISE EXCEPTION 'Adicione ao menos um item.' USING ERRCODE = '22023'; END IF;
  IF coalesce(_valid_days, 0) NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'A validade vai de 1 a 90 dias.' USING ERRCODE = '22023'; END IF;
  _token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET token_hash = public.token_hash(_token), status = 'enviada', sent_at = now(),
    valid_until = coalesce(CASE WHEN p.valid_until >= public.sp_today() THEN p.valid_until END, public.sp_today() + _valid_days)
  WHERE id = _id;
  PERFORM set_config('app.sistema', '', true);
  PERFORM public.log_proposal(p.organization_id, _id, 'Link da proposta gerado' || CASE WHEN p.token_hash IS NOT NULL THEN ' (o anterior deixou de valer)' ELSE '' END);
  RETURN jsonb_build_object('token', _token);
END $$;

-- Volta a rascunho (para editar) ou cancela; o link deixa de valer.
CREATE FUNCTION public.proposal_set_status(_id uuid, _status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit(p.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _status NOT IN ('rascunho','cancelada') THEN RAISE EXCEPTION 'Situação inválida.' USING ERRCODE = '22023'; END IF;
  IF p.status IN ('aceita') THEN RAISE EXCEPTION 'Proposta aceita não muda de situação.' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET status = _status, token_hash = NULL WHERE id = _id;
  PERFORM set_config('app.sistema', '', true);
  PERFORM public.log_proposal(p.organization_id, _id, 'Situação: ' || public.proposal_status_label(_status));
END $$;

CREATE FUNCTION public.valid_proposal(_token text) RETURNS public.proposals
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals;
BEGIN
  IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.proposals WHERE token_hash = public.token_hash(_token) AND status IN ('enviada','visualizada','aceita','recusada');
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN p;
END $$;

-- Público: abre a proposta (marca visualização).
CREATE FUNCTION public.proposal_open(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals;
BEGIN
  p := public.valid_proposal(_token);
  IF p.id IS NULL THEN RETURN NULL; END IF;
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()),
    status = CASE WHEN status = 'enviada' THEN 'visualizada' ELSE status END WHERE id = p.id;
  PERFORM set_config('app.sistema', '', true);
  IF p.first_viewed_at IS NULL THEN PERFORM public.log_proposal(p.organization_id, p.id, 'Cliente abriu a proposta', 'Cliente'); END IF;
  RETURN public.proposal_document(p.id) || jsonb_build_object(
    'situacao', CASE WHEN p.status IN ('aceita','recusada') THEN p.status WHEN p.valid_until < public.sp_today() THEN 'expirada' ELSE 'aberta' END,
    'aceite', CASE WHEN p.accepted_at IS NOT NULL THEN jsonb_build_object('nome', p.accepted_name, 'em', p.accepted_at) END,
    'recusa', CASE WHEN p.rejected_at IS NOT NULL THEN jsonb_build_object('motivo', p.rejected_reason, 'em', p.rejected_at) END);
END $$;

-- Converte a proposta aceita: cliente, contratos e projetos (idempotente pela situação 'aceita').
CREATE FUNCTION public.proposal_convert(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals; _cli uuid; _proj uuid; it record; _inicio date; d public.crm_deals; _escopo text;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id = _id;
  _cli := p.client_id;
  IF p.deal_id IS NOT NULL THEN
    SELECT * INTO d FROM public.crm_deals WHERE id = p.deal_id FOR UPDATE;
    IF d.stage <> 'ganho' THEN
      UPDATE public.crm_deals SET stage = 'ganho', value = greatest(p.total_monthly, p.total_once),
        billing = CASE WHEN p.total_monthly > 0 THEN 'mensal' ELSE 'pontual' END WHERE id = d.id;
      PERFORM public.log_deal(d.organization_id, d.id, 'Venda ganha pelo aceite da proposta nº ' || p.number);
    END IF;
    SELECT client_id INTO _cli FROM public.crm_deals WHERE id = d.id;
    _cli := coalesce(p.client_id, _cli);
  END IF;
  IF _cli IS NULL THEN RETURN; END IF;
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET client_id = _cli WHERE id = _id AND client_id IS NULL;
  PERFORM set_config('app.sistema', '', true);
  _inicio := coalesce(p.first_due_date, public.sp_today());
  IF p.total_monthly > 0 THEN
    INSERT INTO public.contracts(organization_id, client_id, title, kind, amount, start_date, notes, proposal_id)
    VALUES (p.organization_id, _cli, left(p.title, 180), 'mensal', p.total_monthly, _inicio, 'Gerado pela proposta nº ' || p.number, p.id);
  END IF;
  IF p.total_once > 0 THEN
    INSERT INTO public.contracts(organization_id, client_id, title, kind, amount, start_date, notes, proposal_id)
    VALUES (p.organization_id, _cli, left(p.title || ' (serviços pontuais)', 180), 'pontual', p.total_once, _inicio, 'Gerado pela proposta nº ' || p.number, p.id);
  END IF;
  -- escopo = itens da proposta
  SELECT string_agg('• ' || description || CASE WHEN details <> '' THEN E'\n  ' || details ELSE '' END, E'\n' ORDER BY position) INTO _escopo FROM public.proposal_items WHERE proposal_id = _id;
  IF p.create_project THEN
    -- um projeto por item com modelo de escopo; sem modelo, um projeto geral da proposta
    FOR it IN SELECT * FROM public.proposal_items WHERE proposal_id = _id AND template_id IS NOT NULL ORDER BY position LOOP
      INSERT INTO public.projects(organization_id, client_id, name, status, start_date, scope, proposal_id)
      VALUES (p.organization_id, _cli, left(it.description, 200), 'planejamento', public.sp_today(), it.details, p.id) RETURNING id INTO _proj;
      PERFORM set_config('app.sistema', 'on', true);
      PERFORM public.apply_service_template(_proj, it.template_id, public.sp_today());
      PERFORM set_config('app.sistema', '', true);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.proposal_items WHERE proposal_id = _id AND template_id IS NOT NULL) THEN
      INSERT INTO public.projects(organization_id, client_id, name, status, start_date, scope, budget, proposal_id)
      VALUES (p.organization_id, _cli, left(p.title, 200), 'planejamento', public.sp_today(), coalesce(_escopo, ''), p.total_once, p.id);
    END IF;
  END IF;
  PERFORM public.log_proposal(p.organization_id, _id, 'Convertida: contratos e projeto criados');
END $$;

-- Público: aceite (com prova) ou recusa.
CREATE FUNCTION public.proposal_accept(_token text, _name text, _document text DEFAULT '') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals; _hdr json;
BEGIN
  p := public.valid_proposal(_token);
  IF p.id IS NULL THEN RAISE EXCEPTION 'Link inválido.' USING ERRCODE = '42501'; END IF;
  IF p.status NOT IN ('enviada','visualizada') THEN RAISE EXCEPTION 'Esta proposta já foi respondida.' USING ERRCODE = '22023'; END IF;
  IF p.valid_until < public.sp_today() THEN RAISE EXCEPTION 'A proposta expirou. Peça uma nova à agência.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(_name, ''))) < 3 THEN RAISE EXCEPTION 'Informe seu nome completo.' USING ERRCODE = '22023'; END IF;
  BEGIN _hdr := nullif(current_setting('request.headers', true), '')::json; EXCEPTION WHEN others THEN _hdr := NULL; END;
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET status = 'aceita', accepted_at = now(), accepted_name = left(trim(_name), 150), accepted_document = left(trim(coalesce(_document, '')), 30),
    accepted_ip = left(coalesce(_hdr->>'x-forwarded-for', _hdr->>'x-real-ip', ''), 100), accepted_user_agent = left(coalesce(_hdr->>'user-agent', ''), 300),
    accepted_hash = encode(sha256(convert_to(public.proposal_document(p.id)::text, 'UTF8')), 'hex')
  WHERE id = p.id;
  PERFORM set_config('app.sistema', '', true);
  PERFORM public.log_proposal(p.organization_id, p.id, 'Proposta aceita por ' || trim(_name), trim(_name));
  PERFORM public.proposal_convert(p.id);
END $$;

CREATE FUNCTION public.proposal_reject(_token text, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals;
BEGIN
  p := public.valid_proposal(_token);
  IF p.id IS NULL THEN RAISE EXCEPTION 'Link inválido.' USING ERRCODE = '42501'; END IF;
  IF p.status NOT IN ('enviada','visualizada') THEN RAISE EXCEPTION 'Esta proposta já foi respondida.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Conte o motivo para a agência poder ajustar.' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET status = 'recusada', rejected_at = now(), rejected_reason = left(trim(_reason), 1000) WHERE id = p.id;
  PERFORM set_config('app.sistema', '', true);
  PERFORM public.log_proposal(p.organization_id, p.id, 'Proposta recusada: ' || trim(_reason), 'Cliente');
END $$;

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.sales_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sales_goals, public.proposals, public.proposal_items, public.proposal_history FROM anon, authenticated;
GRANT ALL ON public.sales_goals, public.proposals, public.proposal_items, public.proposal_history TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_goals TO authenticated;
CREATE POLICY goals_read ON public.sales_goals FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY goals_insert ON public.sales_goals FOR INSERT TO authenticated WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY goals_update ON public.sales_goals FOR UPDATE TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY goals_delete ON public.sales_goals FOR DELETE TO authenticated USING (public.is_org_admin(organization_id));

-- o hash do token e dados técnicos do aceite não são expostos à lista; o aceite (nome/data) sim
GRANT SELECT (id, organization_id, number, title, client_id, deal_id, status, intro, terms, discount_pct, valid_until, first_due_date, create_project,
  total_once, total_monthly, sent_at, first_viewed_at, views, accepted_at, accepted_name, accepted_document, accepted_ip, accepted_hash, rejected_at, rejected_reason,
  owner_id, created_by, created_at, updated_at) ON public.proposals TO authenticated;
GRANT INSERT (organization_id, title, client_id, deal_id, intro, terms, discount_pct, valid_until, first_due_date, create_project, owner_id) ON public.proposals TO authenticated;
GRANT UPDATE (title, client_id, deal_id, intro, terms, discount_pct, valid_until, first_due_date, create_project, owner_id) ON public.proposals TO authenticated;
GRANT DELETE ON public.proposals TO authenticated;
CREATE POLICY proposals_read ON public.proposals FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY proposals_insert ON public.proposals FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY proposals_update ON public.proposals FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY proposals_delete ON public.proposals FOR DELETE TO authenticated USING (public.can_edit(organization_id) AND status IN ('rascunho','cancelada'));

GRANT SELECT, DELETE ON public.proposal_items TO authenticated;
GRANT INSERT (organization_id, proposal_id, position, description, details, quantity, unit_price, billing, template_id) ON public.proposal_items TO authenticated;
GRANT UPDATE (position, description, details, quantity, unit_price, billing, template_id) ON public.proposal_items TO authenticated;
CREATE POLICY pitems_read ON public.proposal_items FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY pitems_insert ON public.proposal_items FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY pitems_update ON public.proposal_items FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY pitems_delete ON public.proposal_items FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT ON public.proposal_history TO authenticated;
CREATE POLICY phistory_read ON public.proposal_history FOR SELECT TO authenticated USING (public.is_member(organization_id));

REVOKE ALL ON FUNCTION public.crm_deal_diagnostic_trg(), public.sales_goals_before(), public.sales_goal_progress(uuid, date), public.log_proposal(uuid, uuid, text, text),
  public.proposal_status_label(text), public.proposal_recalc(uuid), public.proposals_before(), public.proposals_after(), public.proposal_items_trg(),
  public.proposal_items_after(), public.proposal_document(uuid), public.proposal_send(uuid, integer), public.proposal_set_status(uuid, text),
  public.valid_proposal(text), public.proposal_open(text), public.proposal_convert(uuid), public.proposal_accept(text, text, text), public.proposal_reject(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sales_goal_progress(uuid, date), public.proposal_send(uuid, integer), public.proposal_set_status(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.proposal_open(text), public.proposal_accept(text, text, text), public.proposal_reject(text, text) TO anon, authenticated;
