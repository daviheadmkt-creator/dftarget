-- =====================================================================
-- DFTARGET ERP — Etapa 2: CRM (funil, cadência, atividades, comentários, histórico) e Clientes
-- Regras:
--  * um negócio só gera cliente quando a venda é GANHA; reabrir desativa o cliente (histórico preservado)
--  * negócio perdido exige motivo
--  * histórico gravado pelo banco (autor real), imutável
--  * leitura: qualquer membro; escrita: admin/editor; comentários: qualquer membro
-- =====================================================================

CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  origin_deal_id uuid UNIQUE,
  company text NOT NULL CHECK (length(trim(company)) BETWEEN 1 AND 200),
  document text NOT NULL DEFAULT '' CHECK (length(document) <= 30),
  contact_name text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 150),
  email text NOT NULL DEFAULT '' CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  service text NOT NULL DEFAULT '' CHECK (length(service) <= 300),
  monthly_fee bigint NOT NULL DEFAULT 0 CHECK (monthly_fee BETWEEN 0 AND 99999999999),
  active boolean NOT NULL DEFAULT true,
  since date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE INDEX clients_org_idx ON public.clients(organization_id, active, company);

CREATE TABLE public.crm_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  company text NOT NULL CHECK (length(trim(company)) BETWEEN 1 AND 200),
  contact_name text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 150),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  email text NOT NULL DEFAULT '' CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  service text NOT NULL DEFAULT '' CHECK (length(service) <= 300),
  source text NOT NULL DEFAULT '' CHECK (length(source) <= 150),
  value bigint NOT NULL DEFAULT 0 CHECK (value BETWEEN 0 AND 99999999999),
  billing text NOT NULL DEFAULT 'mensal' CHECK (billing IN ('mensal','pontual')),
  stage text NOT NULL DEFAULT 'prospeccao' CHECK (stage IN ('prospeccao','contato','qualificado','proposta','negociacao','ganho','perdido')),
  probability smallint NOT NULL DEFAULT 20 CHECK (probability BETWEEN 0 AND 100),
  expected_close date,
  owner_id uuid REFERENCES auth.users(id),
  client_id uuid,
  cadence_start date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  lost_reason text NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 1000),
  won_at timestamptz,
  lost_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  CHECK (stage <> 'perdido' OR length(trim(lost_reason)) > 0)
);
CREATE INDEX crm_deals_org_stage_idx ON public.crm_deals(organization_id, stage);
ALTER TABLE public.clients ADD CONSTRAINT clients_origin_deal_fk
  FOREIGN KEY (origin_deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.crm_cadence_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  deal_id uuid NOT NULL,
  day smallint NOT NULL CHECK (day BETWEEN 0 AND 365),
  channel text NOT NULL CHECK (channel IN ('E-mail','WhatsApp','Ligação','LinkedIn','Reunião')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  done_at timestamptz,
  done_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX crm_cadence_deal_idx ON public.crm_cadence_steps(deal_id, day);

CREATE TABLE public.crm_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  deal_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('Tarefa','Reunião','Ligação','Contato realizado','Lembrete')),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 2000),
  owner_id uuid REFERENCES auth.users(id),
  due_at timestamptz,
  done_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX crm_activities_deal_idx ON public.crm_activities(deal_id, due_at);
CREATE INDEX crm_activities_owner_idx ON public.crm_activities(organization_id, owner_id, done_at);

CREATE TABLE public.crm_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  deal_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES auth.users(id),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX crm_comments_deal_idx ON public.crm_comments(deal_id, created_at DESC);

CREATE TABLE public.crm_deal_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  deal_id uuid NOT NULL,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(text) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX crm_history_deal_idx ON public.crm_deal_history(deal_id, created_at DESC);

-- =====================================================================
-- Funções auxiliares
-- =====================================================================
CREATE FUNCTION public.actor_name() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(nullif((SELECT display_name FROM public.profiles WHERE id = auth.uid()), ''), 'Sistema');
$$;

CREATE FUNCTION public.stage_label(_stage text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _stage WHEN 'prospeccao' THEN 'Novo lead' WHEN 'contato' THEN 'Primeiro contato' WHEN 'qualificado' THEN 'Reunião agendada'
    WHEN 'proposta' THEN 'Proposta enviada' WHEN 'negociacao' THEN 'Em negociação' WHEN 'ganho' THEN 'Fechado — ganho'
    WHEN 'perdido' THEN 'Fechado — perdido' ELSE _stage END;
$$;

CREATE FUNCTION public.money_text(_cents bigint) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'R$ ' || replace(replace(replace(to_char(_cents / 100.0, 'FM999G999G999G990D00'), ',', '#'), '.', ','), '#', '.');
$$;

CREATE FUNCTION public.log_deal(_org uuid, _deal uuid, _text text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.crm_deal_history(organization_id, deal_id, actor_id, actor_name, text)
  VALUES (_org, _deal, auth.uid(), public.actor_name(), left(_text, 500));
$$;

-- garante que o usuário referenciado é membro da agência
CREATE FUNCTION public.assert_member_of(_org uuid, _user uuid, _campo text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = _org AND user_id = _user) THEN
    RAISE EXCEPTION '% precisa ser membro da equipe.', _campo USING ERRCODE = '22023';
  END IF;
END $$;

-- =====================================================================
-- Triggers dos negócios
-- =====================================================================
CREATE FUNCTION public.crm_deal_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id OR NEW.created_by IS DISTINCT FROM OLD.created_by) THEN
    RAISE EXCEPTION 'A agência do negócio não pode mudar.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável');
  IF NEW.stage = 'ganho' AND (TG_OP = 'INSERT' OR OLD.stage <> 'ganho') THEN NEW.won_at := now(); NEW.probability := 100; END IF;
  IF NEW.stage <> 'ganho' THEN NEW.won_at := NULL; END IF;
  IF NEW.stage = 'perdido' AND (TG_OP = 'INSERT' OR OLD.stage <> 'perdido') THEN NEW.lost_at := now(); NEW.probability := 0; END IF;
  IF NEW.stage <> 'perdido' THEN NEW.lost_at := NULL; NEW.lost_reason := ''; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER crm_deals_before BEFORE INSERT OR UPDATE ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.crm_deal_before();

-- venda ganha → cliente; reabertura → cliente inativo (se nenhuma outra venda ganha o sustenta)
CREATE FUNCTION public.crm_deal_sync_client() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cid uuid;
BEGIN
  IF NEW.stage = 'ganho' AND (TG_OP = 'INSERT' OR OLD.stage <> 'ganho') THEN
    IF NEW.client_id IS NULL THEN
      INSERT INTO public.clients(organization_id, origin_deal_id, company, contact_name, email, phone, service, monthly_fee)
      VALUES (NEW.organization_id, NEW.id, NEW.company, NEW.contact_name, NEW.email, NEW.phone, NEW.service,
              CASE WHEN NEW.billing = 'mensal' THEN NEW.value ELSE 0 END)
      ON CONFLICT (origin_deal_id) DO UPDATE SET active = true
      RETURNING id INTO _cid;
      UPDATE public.crm_deals SET client_id = _cid WHERE id = NEW.id;
    ELSE
      UPDATE public.clients SET active = true WHERE id = NEW.client_id;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.stage = 'ganho' AND NEW.stage <> 'ganho' AND NEW.client_id IS NOT NULL THEN
    UPDATE public.clients c SET active = false
    WHERE c.id = NEW.client_id AND c.origin_deal_id = NEW.id
      AND NOT EXISTS (SELECT 1 FROM public.crm_deals d WHERE d.client_id = c.id AND d.id <> NEW.id AND d.stage = 'ganho');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_deals_sync_client AFTER INSERT OR UPDATE OF stage ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.crm_deal_sync_client();

CREATE FUNCTION public.crm_deal_history_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _nome text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_deal(NEW.organization_id, NEW.id, 'Negócio criado em "' || public.stage_label(NEW.stage) || '"');
    RETURN NULL;
  END IF;
  IF NEW.stage <> OLD.stage THEN
    PERFORM public.log_deal(NEW.organization_id, NEW.id, 'Etapa alterada para "' || public.stage_label(NEW.stage) || '"'
      || CASE WHEN NEW.stage = 'perdido' THEN ' — motivo: ' || NEW.lost_reason ELSE '' END
      || CASE WHEN NEW.stage = 'ganho' THEN ' — convertido em cliente' ELSE '' END);
  END IF;
  IF NEW.value <> OLD.value OR NEW.billing <> OLD.billing THEN
    PERFORM public.log_deal(NEW.organization_id, NEW.id, 'Valor alterado para ' || public.money_text(NEW.value) || CASE WHEN NEW.billing = 'mensal' THEN '/mês' ELSE ' (pontual)' END);
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    SELECT coalesce(nullif(display_name, ''), 'membro') INTO _nome FROM public.profiles WHERE id = NEW.owner_id;
    PERFORM public.log_deal(NEW.organization_id, NEW.id, 'Responsável alterado para ' || coalesce(_nome, 'ninguém'));
  END IF;
  IF NEW.title <> OLD.title OR NEW.company <> OLD.company OR NEW.contact_name <> OLD.contact_name OR NEW.phone <> OLD.phone
     OR NEW.email <> OLD.email OR NEW.service <> OLD.service OR NEW.source <> OLD.source OR NEW.description <> OLD.description
     OR NEW.notes <> OLD.notes OR NEW.expected_close IS DISTINCT FROM OLD.expected_close OR NEW.probability <> OLD.probability AND NEW.stage = OLD.stage THEN
    PERFORM public.log_deal(NEW.organization_id, NEW.id, 'Dados do negócio editados');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_deals_history AFTER INSERT OR UPDATE ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.crm_deal_history_trg();

-- histórico das partes do negócio
CREATE FUNCTION public.crm_child_history_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  r := coalesce(NEW, OLD);
  IF TG_TABLE_NAME = 'crm_activities' THEN
    IF TG_OP = 'INSERT' THEN PERFORM public.log_deal(r.organization_id, r.deal_id, r.type || ' criada: ' || r.description);
    ELSIF TG_OP = 'DELETE' THEN
      -- na exclusão do próprio negócio (cascata) não há onde registrar
      IF EXISTS (SELECT 1 FROM public.crm_deals WHERE id = r.deal_id) THEN
        PERFORM public.log_deal(r.organization_id, r.deal_id, r.type || ' excluída: ' || r.description);
      END IF;
    ELSIF NEW.done_at IS DISTINCT FROM OLD.done_at THEN
      PERFORM public.log_deal(r.organization_id, r.deal_id, r.type || CASE WHEN NEW.done_at IS NULL THEN ' reaberta: ' ELSE ' concluída: ' END || r.description);
    END IF;
  ELSIF TG_TABLE_NAME = 'crm_cadence_steps' THEN
    IF TG_OP = 'UPDATE' AND NEW.done_at IS DISTINCT FROM OLD.done_at THEN
      PERFORM public.log_deal(r.organization_id, r.deal_id, 'Cadência D+' || r.day || CASE WHEN NEW.done_at IS NULL THEN ' reaberta: ' ELSE ' concluída: ' END || r.title);
    END IF;
  ELSIF TG_TABLE_NAME = 'crm_comments' AND TG_OP = 'INSERT' THEN
    PERFORM public.log_deal(r.organization_id, r.deal_id, 'Comentário adicionado');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER crm_activities_history AFTER INSERT OR UPDATE OR DELETE ON public.crm_activities FOR EACH ROW EXECUTE FUNCTION public.crm_child_history_trg();
CREATE TRIGGER crm_cadence_history AFTER UPDATE ON public.crm_cadence_steps FOR EACH ROW EXECUTE FUNCTION public.crm_child_history_trg();
CREATE TRIGGER crm_comments_history AFTER INSERT ON public.crm_comments FOR EACH ROW EXECUTE FUNCTION public.crm_child_history_trg();

-- preenche quem concluiu / criou e valida responsáveis
CREATE FUNCTION public.crm_child_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.deal_id <> OLD.deal_id OR NEW.organization_id <> OLD.organization_id) THEN
    RAISE EXCEPTION 'O negócio do registro não pode mudar.' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'crm_activities' THEN
    PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável');
    IF TG_OP = 'INSERT' THEN NEW.created_by := auth.uid(); ELSE NEW.created_by := OLD.created_by; END IF;
  ELSIF TG_TABLE_NAME = 'crm_cadence_steps' THEN
    IF NEW.done_at IS NULL THEN NEW.done_by := NULL;
    ELSIF TG_OP = 'INSERT' OR OLD.done_at IS NULL THEN NEW.done_by := auth.uid();
    ELSE NEW.done_by := OLD.done_by; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_activities_before BEFORE INSERT OR UPDATE ON public.crm_activities FOR EACH ROW EXECUTE FUNCTION public.crm_child_before();
CREATE TRIGGER crm_cadence_before BEFORE INSERT OR UPDATE ON public.crm_cadence_steps FOR EACH ROW EXECUTE FUNCTION public.crm_child_before();

-- histórico imutável
CREATE FUNCTION public.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Registro de histórico não pode ser alterado.' USING ERRCODE = '42501'; END $$;
CREATE TRIGGER crm_history_immutable BEFORE UPDATE ON public.crm_deal_history FOR EACH ROW EXECUTE FUNCTION public.reject_change();

CREATE FUNCTION public.clients_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id OR NEW.origin_deal_id IS DISTINCT FROM OLD.origin_deal_id) THEN
    RAISE EXCEPTION 'A origem do cliente não pode mudar.' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER clients_before BEFORE INSERT OR UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION public.clients_before();

-- =====================================================================
-- RPC: criar negócio com a cadência numa única transação
-- =====================================================================
CREATE FUNCTION public.create_deal(_org uuid, _deal jsonb, _cadence jsonb DEFAULT '[]') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid := gen_random_uuid(); _step jsonb;
BEGIN
  IF NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Você não tem permissão para criar negócios.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(coalesce(_cadence, '[]')) <> 'array' OR jsonb_array_length(coalesce(_cadence, '[]')) > 50 THEN
    RAISE EXCEPTION 'Cadência inválida.' USING ERRCODE = '22023';
  END IF;
  IF (_deal->>'client_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = (_deal->>'client_id')::uuid AND organization_id = _org) THEN
    RAISE EXCEPTION 'Cliente não encontrado.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.crm_deals(id, organization_id, title, company, contact_name, phone, email, service, source, value, billing, stage,
    probability, expected_close, owner_id, client_id, description, notes, lost_reason, created_by)
  VALUES (_id, _org, coalesce(_deal->>'title', ''), coalesce(_deal->>'company', ''), coalesce(_deal->>'contact_name', ''),
    coalesce(_deal->>'phone', ''), coalesce(_deal->>'email', ''), coalesce(_deal->>'service', ''), coalesce(_deal->>'source', ''),
    coalesce((_deal->>'value')::bigint, 0), coalesce(_deal->>'billing', 'mensal'), coalesce(_deal->>'stage', 'prospeccao'),
    coalesce((_deal->>'probability')::smallint, 20), nullif(_deal->>'expected_close', '')::date, (_deal->>'owner_id')::uuid,
    (_deal->>'client_id')::uuid, coalesce(_deal->>'description', ''), coalesce(_deal->>'notes', ''), coalesce(_deal->>'lost_reason', ''), auth.uid());
  FOR _step IN SELECT * FROM jsonb_array_elements(coalesce(_cadence, '[]')) LOOP
    INSERT INTO public.crm_cadence_steps(organization_id, deal_id, day, channel, title)
    VALUES (_org, _id, (_step->>'day')::smallint, _step->>'channel', _step->>'title');
  END LOOP;
  RETURN _id;
END $$;

-- =====================================================================
-- RLS e privilégios
-- =====================================================================
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_cadence_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deal_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.clients, public.crm_deals, public.crm_cadence_steps, public.crm_activities, public.crm_comments,
  public.crm_deal_history FROM anon, authenticated;
GRANT ALL ON public.clients, public.crm_deals, public.crm_cadence_steps, public.crm_activities, public.crm_comments,
  public.crm_deal_history TO service_role;

-- clientes: cadastro manual (clientes antigos) e edição pelos editores; nunca exclusão (histórico)
GRANT SELECT ON public.clients TO authenticated;
GRANT INSERT (organization_id, company, document, contact_name, email, phone, service, monthly_fee, since, notes) ON public.clients TO authenticated;
GRANT UPDATE (company, document, contact_name, email, phone, service, monthly_fee, active, since, notes) ON public.clients TO authenticated;
CREATE POLICY clients_read ON public.clients FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY clients_insert ON public.clients FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY clients_update ON public.clients FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

-- negócios: criação pela RPC; edição de campos de negócio; exclusão só para admin
GRANT SELECT, DELETE ON public.crm_deals TO authenticated;
GRANT UPDATE (title, company, contact_name, phone, email, service, source, value, billing, stage, probability, expected_close,
  owner_id, client_id, cadence_start, description, notes, lost_reason) ON public.crm_deals TO authenticated;
CREATE POLICY deals_read ON public.crm_deals FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY deals_update ON public.crm_deals FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY deals_delete ON public.crm_deals FOR DELETE TO authenticated
  USING (public.is_org_admin(organization_id) AND stage <> 'ganho' AND client_id IS NULL);

GRANT SELECT, DELETE ON public.crm_cadence_steps TO authenticated;
GRANT INSERT (organization_id, deal_id, day, channel, title, done_at) ON public.crm_cadence_steps TO authenticated;
GRANT UPDATE (day, channel, title, done_at) ON public.crm_cadence_steps TO authenticated;
CREATE POLICY cadence_read ON public.crm_cadence_steps FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY cadence_write ON public.crm_cadence_steps FOR ALL TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

GRANT SELECT, DELETE ON public.crm_activities TO authenticated;
GRANT INSERT (organization_id, deal_id, type, description, owner_id, due_at, done_at) ON public.crm_activities TO authenticated;
GRANT UPDATE (type, description, owner_id, due_at, done_at) ON public.crm_activities TO authenticated;
CREATE POLICY activities_read ON public.crm_activities FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY activities_write ON public.crm_activities FOR ALL TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

-- comentários: qualquer membro comenta; só o autor (ou admin) apaga
GRANT SELECT, DELETE ON public.crm_comments TO authenticated;
GRANT INSERT (organization_id, deal_id, author_id, body) ON public.crm_comments TO authenticated;
CREATE POLICY comments_read ON public.crm_comments FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY comments_insert ON public.crm_comments FOR INSERT TO authenticated WITH CHECK (public.is_member(organization_id) AND author_id = auth.uid());
CREATE POLICY comments_delete ON public.crm_comments FOR DELETE TO authenticated USING (author_id = auth.uid() OR public.is_org_admin(organization_id));

GRANT SELECT ON public.crm_deal_history TO authenticated;
CREATE POLICY history_read ON public.crm_deal_history FOR SELECT TO authenticated USING (public.is_member(organization_id));

REVOKE ALL ON FUNCTION public.actor_name(), public.log_deal(uuid, uuid, text), public.assert_member_of(uuid, uuid, text),
  public.crm_deal_before(), public.crm_deal_sync_client(), public.crm_deal_history_trg(), public.crm_child_history_trg(),
  public.crm_child_before(), public.clients_before(), public.create_deal(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_deal(uuid, jsonb, jsonb) TO authenticated;
