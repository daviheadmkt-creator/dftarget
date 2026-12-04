-- =====================================================================
-- Etapa 15: Integrações
--   1. Asaas: cobrança (boleto/Pix) a partir do lançamento e baixa automática pelo webhook
--   2. Webhooks de saída: eventos do sistema enviados a outros sistemas, assinados (HMAC-SHA256),
--      com novas tentativas; o envio é feito pelo próprio banco (pg_net + pg_cron no Supabase)
--   3. Entrada de leads: sites, Zapier e Make criam negócios no CRM com um token da agência
--   4. Tokens pessoais de API (servidor MCP: usar o ERP pelo Claude e outros assistentes)
--   5. Assinatura eletrônica de contratos, com evidências (nome, documento, IP, navegador,
--      data/hora e hash do documento assinado)
-- Segredos (chave do Asaas, segredos dos webhooks) ficam no Supabase Vault; tokens, só o hash.
-- =====================================================================

-- ---------------------------------------------------------------------
-- HMAC-SHA256 sem extensões (RFC 2104), usado para assinar os webhooks
-- ---------------------------------------------------------------------
CREATE FUNCTION public.hmac_sha256(_key bytea, _msg bytea) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE k bytea := _key; ipad bytea; opad bytea; i int;
BEGIN
  IF length(k) > 64 THEN k := sha256(k); END IF;
  k := k || decode(repeat('00', 64 - length(k)), 'hex');
  ipad := k; opad := k;
  FOR i IN 0..63 LOOP
    ipad := set_byte(ipad, i, get_byte(k, i) # 54);  -- 0x36
    opad := set_byte(opad, i, get_byte(k, i) # 92);  -- 0x5c
  END LOOP;
  RETURN sha256(opad || sha256(ipad || _msg));
END $$;

CREATE FUNCTION public.new_token() RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

-- ---------------------------------------------------------------------
-- Configuração das integrações por agência (lida só por funções)
-- ---------------------------------------------------------------------
CREATE TABLE public.org_integrations (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  asaas_env text NOT NULL DEFAULT 'sandbox' CHECK (asaas_env IN ('sandbox','producao')),
  asaas_secret_id uuid,
  asaas_key_hint text NOT NULL DEFAULT '' CHECK (length(asaas_key_hint) <= 8),
  asaas_webhook_hash text CHECK (asaas_webhook_hash ~ '^[a-f0-9]{64}$'),
  inbound_token_hash text UNIQUE CHECK (inbound_token_hash ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.org_integrations ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.org_integrations_row(_org uuid) RETURNS public.org_integrations
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.org_integrations;
BEGIN
  INSERT INTO public.org_integrations(organization_id) VALUES (_org) ON CONFLICT DO NOTHING;
  SELECT * INTO r FROM public.org_integrations WHERE organization_id = _org;
  RETURN r;
END $$;

-- situação (sem segredos) para a tela de Configurações
CREATE FUNCTION public.integration_status(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.org_integrations;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem acesso a esta agência.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.org_integrations WHERE organization_id = _org;
  RETURN jsonb_build_object(
    'asaas', jsonb_build_object('conectado', r.asaas_secret_id IS NOT NULL, 'ambiente', coalesce(r.asaas_env, 'sandbox'),
                                'final_chave', coalesce(r.asaas_key_hint, ''), 'webhook', r.asaas_webhook_hash IS NOT NULL),
    'entrada_leads', r.inbound_token_hash IS NOT NULL);
END $$;

-- ---------------------------------------------------------------------
-- 1. Asaas
-- ---------------------------------------------------------------------
ALTER TABLE public.finance_entries
  ADD COLUMN asaas_payment_id text UNIQUE CHECK (asaas_payment_id IS NULL OR asaas_payment_id ~ '^[A-Za-z0-9_-]{1,60}$'),
  ADD COLUMN asaas_url text CHECK (asaas_url IS NULL OR (asaas_url ~ '^https://' AND length(asaas_url) <= 500)),
  ADD COLUMN asaas_status text CHECK (asaas_status IS NULL OR length(asaas_status) <= 40);

CREATE FUNCTION public.asaas_configure(_org uuid, _env text, _api_key text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.org_integrations; k text := nullif(trim(coalesce(_api_key, '')), '');
BEGIN
  IF NOT public.can_finance(_org) THEN RAISE EXCEPTION 'Apenas administradores e financeiro.' USING ERRCODE = '42501'; END IF;
  IF _env NOT IN ('sandbox','producao') THEN RAISE EXCEPTION 'Ambiente inválido.'; END IF;
  IF k IS NOT NULL AND (length(k) < 20 OR length(k) > 400 OR k ~ '\s') THEN RAISE EXCEPTION 'Chave de API do Asaas inválida.'; END IF;
  r := public.org_integrations_row(_org);
  IF k IS NULL AND r.asaas_secret_id IS NULL THEN RAISE EXCEPTION 'Informe a chave de API do Asaas.'; END IF;
  IF k IS NOT NULL THEN
    IF r.asaas_secret_id IS NULL THEN
      r.asaas_secret_id := vault.create_secret(k, 'asaas_' || _org::text, 'Chave do Asaas da agência');
    ELSE
      PERFORM vault.update_secret(r.asaas_secret_id, k);
    END IF;
  END IF;
  UPDATE public.org_integrations SET asaas_env = _env, asaas_secret_id = r.asaas_secret_id,
    asaas_key_hint = CASE WHEN k IS NOT NULL THEN right(k, 4) ELSE asaas_key_hint END, updated_at = now()
  WHERE organization_id = _org;
  PERFORM public.log_audit(_org, 'integracao', 'asaas', 'configurada', jsonb_build_object('ambiente', _env, 'chave_trocada', k IS NOT NULL));
END $$;

CREATE FUNCTION public.asaas_disconnect(_org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.org_integrations;
BEGIN
  IF NOT public.can_finance(_org) THEN RAISE EXCEPTION 'Apenas administradores e financeiro.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.org_integrations WHERE organization_id = _org;
  IF r.asaas_secret_id IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = r.asaas_secret_id; END IF;
  UPDATE public.org_integrations SET asaas_secret_id = NULL, asaas_key_hint = '', asaas_webhook_hash = NULL, updated_at = now() WHERE organization_id = _org;
  PERFORM public.log_audit(_org, 'integracao', 'asaas', 'desconectada');
END $$;

-- token que o Asaas manda no cabeçalho asaas-access-token (mostrado uma vez)
CREATE FUNCTION public.asaas_webhook_token(_org uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := public.new_token();
BEGIN
  IF NOT public.can_finance(_org) THEN RAISE EXCEPTION 'Apenas administradores e financeiro.' USING ERRCODE = '42501'; END IF;
  PERFORM public.org_integrations_row(_org);
  UPDATE public.org_integrations SET asaas_webhook_hash = public.token_hash(t), updated_at = now() WHERE organization_id = _org;
  PERFORM public.log_audit(_org, 'integracao', 'asaas', 'token do webhook gerado');
  RETURN t;
END $$;

-- servidor: credenciais para chamar a API do Asaas
CREATE FUNCTION public.asaas_credentials(_org uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ambiente', i.asaas_env, 'chave', s.decrypted_secret)
    FROM public.org_integrations i JOIN vault.decrypted_secrets s ON s.id = i.asaas_secret_id
   WHERE i.organization_id = _org;
$$;

-- quem pede a cobrança (login do usuário): confere permissão e devolve os dados necessários
CREATE FUNCTION public.asaas_charge_prepare(_entry uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.finance_entries; c public.clients;
BEGIN
  SELECT * INTO e FROM public.finance_entries WHERE id = _entry;
  IF NOT FOUND OR NOT public.can_finance(e.organization_id) THEN RAISE EXCEPTION 'Lançamento não encontrado.' USING ERRCODE = '42501'; END IF;
  IF e.kind <> 'receita' THEN RAISE EXCEPTION 'Só receitas podem virar cobrança.'; END IF;
  IF e.paid_date IS NOT NULL THEN RAISE EXCEPTION 'Este lançamento já está pago.'; END IF;
  IF e.client_id IS NULL THEN RAISE EXCEPTION 'Vincule um cliente ao lançamento para cobrar.'; END IF;
  SELECT * INTO c FROM public.clients WHERE id = e.client_id;
  IF length(regexp_replace(c.document, '\D', '', 'g')) NOT IN (11, 14) THEN
    RAISE EXCEPTION 'Cadastre o CPF ou CNPJ do cliente % antes de gerar a cobrança.', c.company;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.org_integrations WHERE organization_id = e.organization_id AND asaas_secret_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Conecte o Asaas em Configurações → Integrações.';
  END IF;
  RETURN jsonb_build_object('org', e.organization_id, 'id', e.id, 'descricao', e.description, 'valor', e.amount, 'vencimento', e.due_date,
    'cobranca_atual', e.asaas_payment_id, 'status_atual', e.asaas_status,
    'cliente', jsonb_build_object('nome', c.company, 'documento', regexp_replace(c.document, '\D', '', 'g'), 'email', c.email, 'telefone', regexp_replace(c.phone, '\D', '', 'g')));
END $$;

-- servidor: grava a cobrança criada (ou a limpa ao cancelar)
CREATE FUNCTION public.asaas_charge_saved(_entry uuid, _payment text, _url text, _status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.finance_entries;
BEGIN
  UPDATE public.finance_entries SET asaas_payment_id = _payment, asaas_url = nullif(_url, ''), asaas_status = _status
   WHERE id = _entry RETURNING * INTO e;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.log_finance(e.organization_id, 'lancamento', e.id,
    CASE WHEN _payment IS NULL THEN 'Cobrança do Asaas cancelada' ELSE 'Cobrança gerada no Asaas (' || _payment || ')' END);
END $$;

CREATE TABLE public.asaas_events (
  event_id text PRIMARY KEY CHECK (length(event_id) BETWEEN 1 AND 100),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event text NOT NULL,
  payment_id text,
  result text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.asaas_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY asaas_events_read ON public.asaas_events FOR SELECT TO authenticated USING (public.can_finance(organization_id));
GRANT SELECT ON public.asaas_events TO authenticated;

-- servidor: evento recebido do Asaas (idempotente pelo id do evento)
CREATE FUNCTION public.asaas_webhook(_org uuid, _token text, _event_id text, _event text, _payment jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.finance_entries; _pid text := _payment->>'id'; _ref uuid := public.try_uuid(_payment->>'externalReference');
        _pago date; _valor bigint; res text := 'ignorado';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.org_integrations WHERE organization_id = _org AND asaas_webhook_hash = public.token_hash(_token)) THEN
    RAISE EXCEPTION 'Token inválido.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.asaas_events WHERE event_id = _event_id) THEN RETURN 'repetido'; END IF;

  SELECT * INTO e FROM public.finance_entries
   WHERE organization_id = _org AND (asaas_payment_id = _pid OR (id = _ref AND (asaas_payment_id IS NULL OR asaas_payment_id = _pid)))
   ORDER BY (asaas_payment_id = _pid) DESC NULLS LAST LIMIT 1;
  IF FOUND THEN
    IF _event IN ('PAYMENT_RECEIVED','PAYMENT_CONFIRMED') THEN
      _pago := least(coalesce(nullif(_payment->>'clientPaymentDate', '')::date, nullif(_payment->>'paymentDate', '')::date, public.sp_today()), public.sp_today());
      _valor := round(coalesce(nullif(_payment->>'value', '')::numeric, e.amount / 100.0) * 100)::bigint;
      UPDATE public.finance_entries SET asaas_status = coalesce(_payment->>'status', asaas_status), asaas_payment_id = _pid,
        paid_date = coalesce(paid_date, _pago), paid_amount = coalesce(paid_amount, _valor)
      WHERE id = e.id;
      res := CASE WHEN e.paid_date IS NULL THEN 'baixa registrada' ELSE 'já estava pago' END;
      IF e.paid_date IS NULL THEN PERFORM public.log_finance(_org, 'lancamento', e.id, 'Pagamento confirmado pelo Asaas'); END IF;
    ELSIF _event IN ('PAYMENT_REFUNDED','PAYMENT_RECEIVED_IN_CASH_UNDONE') THEN
      UPDATE public.finance_entries SET asaas_status = coalesce(_payment->>'status', asaas_status), paid_date = NULL, paid_amount = NULL WHERE id = e.id;
      PERFORM public.log_finance(_org, 'lancamento', e.id, 'Pagamento estornado no Asaas');
      res := 'baixa estornada';
    ELSIF _event = 'PAYMENT_DELETED' THEN
      UPDATE public.finance_entries SET asaas_payment_id = NULL, asaas_url = NULL, asaas_status = 'DELETED' WHERE id = e.id;
      PERFORM public.log_finance(_org, 'lancamento', e.id, 'Cobrança removida no Asaas');
      res := 'cobrança removida';
    ELSE
      UPDATE public.finance_entries SET asaas_status = left(coalesce(_payment->>'status', asaas_status), 40) WHERE id = e.id;
      res := 'situação atualizada';
    END IF;
  ELSE
    res := 'lançamento não encontrado';
  END IF;
  INSERT INTO public.asaas_events(event_id, organization_id, event, payment_id, result) VALUES (_event_id, _org, left(_event, 60), _pid, res);
  RETURN res;
END $$;

-- lançamento com cobrança aberta no Asaas não pode ser excluído (evita cobrar algo que sumiu do sistema)
CREATE FUNCTION public.finance_entries_asaas_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.asaas_payment_id IS NOT NULL AND OLD.paid_date IS NULL THEN
    RAISE EXCEPTION 'Cancele a cobrança do Asaas antes de excluir este lançamento.' USING ERRCODE = '22023';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER finance_entries_asaas_guard BEFORE DELETE ON public.finance_entries FOR EACH ROW EXECUTE FUNCTION public.finance_entries_asaas_guard();

-- ---------------------------------------------------------------------
-- 2. Webhooks de saída
-- ---------------------------------------------------------------------
CREATE FUNCTION public.webhook_events() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['tarefa_criada','tarefa_etapa','negocio_etapa','criativo_etapa','demanda_recebida','proposta_aceita',
               'lancamento_pago','contrato_assinado','lead_recebido','teste'];
$$;

CREATE TABLE public.webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  url text NOT NULL CHECK (url ~ '^https://[^\s/]+' AND length(url) <= 500),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 150),
  events text[] NOT NULL CHECK (cardinality(events) > 0),
  secret_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  failures integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE TABLE public.webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  event text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','enviando','ok','falhou')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  request_id bigint,
  response_status integer,
  error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  FOREIGN KEY (endpoint_id, organization_id) REFERENCES public.webhook_endpoints(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_fila_idx ON public.webhook_deliveries(status, next_attempt_at);
CREATE INDEX webhook_deliveries_endpoint_idx ON public.webhook_deliveries(endpoint_id, created_at DESC);
ALTER TABLE public.webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY webhook_endpoints_read ON public.webhook_endpoints FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));
CREATE POLICY webhook_deliveries_read ON public.webhook_deliveries FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));
GRANT SELECT (id, organization_id, url, description, events, active, failures, created_by, created_at) ON public.webhook_endpoints TO authenticated;
GRANT SELECT ON public.webhook_deliveries TO authenticated;

-- endereço público: bloqueia rede interna (o envio parte do servidor do banco)
CREATE FUNCTION public.webhook_url_ok(_url text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT _url ~ '^https://[a-zA-Z0-9.-]+(:[0-9]{2,5})?(/[^\s]*)?$'
     AND lower(substring(_url FROM '^https://([^/:]+)')) !~ '^(localhost|.*\.local|.*\.internal|.*\.localhost|127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[)'
     AND lower(substring(_url FROM '^https://([^/:]+)')) ~ '\.[a-z]{2,}$';
$$;

-- cria/atualiza; o segredo só volta na criação (ou ao trocar)
CREATE FUNCTION public.webhook_save(_org uuid, _id uuid, _url text, _description text, _events text[], _active boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _segredo text; _sid uuid; _novo uuid;
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  _url := trim(coalesce(_url, ''));
  IF NOT public.webhook_url_ok(_url) THEN RAISE EXCEPTION 'Endereço inválido: use https:// e um domínio público.'; END IF;
  IF cardinality(coalesce(_events, '{}')) = 0 OR NOT (_events <@ public.webhook_events()) THEN RAISE EXCEPTION 'Escolha eventos válidos.'; END IF;
  IF _id IS NULL THEN
    IF (SELECT count(*) FROM public.webhook_endpoints WHERE organization_id = _org) >= 20 THEN RAISE EXCEPTION 'Limite de 20 webhooks por agência.'; END IF;
    _segredo := 'whsec_' || public.new_token();
    _sid := vault.create_secret(_segredo, NULL, 'Segredo de webhook');
    INSERT INTO public.webhook_endpoints(organization_id, url, description, events, secret_id, active, created_by)
    VALUES (_org, _url, left(trim(coalesce(_description, '')), 150), _events, _sid, coalesce(_active, true), auth.uid()) RETURNING id INTO _novo;
    PERFORM public.log_audit(_org, 'webhook', _novo::text, 'criado', jsonb_build_object('url', _url));
    RETURN jsonb_build_object('id', _novo, 'segredo', _segredo);
  END IF;
  UPDATE public.webhook_endpoints SET url = _url, description = left(trim(coalesce(_description, '')), 150), events = _events,
    active = coalesce(_active, active), failures = CASE WHEN coalesce(_active, active) AND NOT active THEN 0 ELSE failures END
   WHERE id = _id AND organization_id = _org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Webhook não encontrado.'; END IF;
  PERFORM public.log_audit(_org, 'webhook', _id::text, 'alterado', jsonb_build_object('url', _url, 'ativo', _active));
  RETURN jsonb_build_object('id', _id);
END $$;

CREATE FUNCTION public.webhook_rotate_secret(_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.webhook_endpoints; s text := 'whsec_' || public.new_token();
BEGIN
  SELECT * INTO w FROM public.webhook_endpoints WHERE id = _id;
  IF NOT FOUND OR NOT public.is_org_admin(w.organization_id) THEN RAISE EXCEPTION 'Webhook não encontrado.' USING ERRCODE = '42501'; END IF;
  PERFORM vault.update_secret(w.secret_id, s);
  PERFORM public.log_audit(w.organization_id, 'webhook', _id::text, 'segredo trocado');
  RETURN s;
END $$;

CREATE FUNCTION public.webhook_delete(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.webhook_endpoints;
BEGIN
  SELECT * INTO w FROM public.webhook_endpoints WHERE id = _id;
  IF NOT FOUND OR NOT public.is_org_admin(w.organization_id) THEN RAISE EXCEPTION 'Webhook não encontrado.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.webhook_endpoints WHERE id = _id;
  DELETE FROM vault.secrets WHERE id = w.secret_id;
  PERFORM public.log_audit(w.organization_id, 'webhook', _id::text, 'excluído', jsonb_build_object('url', w.url));
END $$;

-- enfileira o evento para cada webhook ativo que o assina
CREATE FUNCTION public.webhook_emit(_org uuid, _event text, _data jsonb, _only uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  INSERT INTO public.webhook_deliveries(id, organization_id, endpoint_id, event, payload)
  SELECT d.id, _org, w.id, _event,
         jsonb_build_object('id', d.id, 'evento', _event, 'criado_em', now(), 'agencia', _org, 'dados', coalesce(_data, '{}'::jsonb) - 'link')
    FROM public.webhook_endpoints w CROSS JOIN LATERAL (SELECT gen_random_uuid() AS id) d
   WHERE w.organization_id = _org AND w.active AND (_only IS NULL OR w.id = _only) AND (_event = 'teste' OR _event = ANY(w.events));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION public.webhook_test(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.webhook_endpoints;
BEGIN
  SELECT * INTO w FROM public.webhook_endpoints WHERE id = _id;
  IF NOT FOUND OR NOT public.is_org_admin(w.organization_id) THEN RAISE EXCEPTION 'Webhook não encontrado.' USING ERRCODE = '42501'; END IF;
  IF NOT w.active THEN RAISE EXCEPTION 'Ative o webhook para testar.'; END IF;
  PERFORM public.webhook_emit(w.organization_id, 'teste', jsonb_build_object('mensagem', 'Teste do DFTARGET ERP'), _id);
END $$;

-- os eventos do sistema já passam por automation_fire: ali também saem os webhooks.
-- Falha ao enfileirar nunca derruba a operação.
CREATE OR REPLACE FUNCTION public.automation_fire(_org uuid, _event text, _ctx jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.automation_rules; prof int := coalesce(nullif(current_setting('app.automacao_nivel', true), '')::int, 0); res text; c jsonb := _ctx;
BEGIN
  BEGIN
    PERFORM public.webhook_emit(_org, _event, _ctx);
  EXCEPTION WHEN others THEN RAISE NOTICE 'webhook não enfileirado: %', SQLERRM;
  END;
  IF prof >= 3 THEN RETURN; END IF;
  FOR r IN SELECT * FROM public.automation_rules WHERE organization_id = _org AND active AND trigger_type = _event ORDER BY created_at LOOP
    CONTINUE WHEN r.trigger_config ? 'etapa' AND r.trigger_config->>'etapa' <> '' AND r.trigger_config->>'etapa' IS DISTINCT FROM c->>'etapa';
    CONTINUE WHEN r.trigger_config ? 'project_id' AND r.trigger_config->>'project_id' <> '' AND r.trigger_config->>'project_id' IS DISTINCT FROM c->>'project_id';
    CONTINUE WHEN r.trigger_config ? 'department_id' AND r.trigger_config->>'department_id' <> '' AND r.trigger_config->>'department_id' IS DISTINCT FROM c->>'department_id';
    CONTINUE WHEN r.trigger_config ? 'form_id' AND r.trigger_config->>'form_id' <> '' AND r.trigger_config->>'form_id' IS DISTINCT FROM c->>'form_id';
    BEGIN
      PERFORM set_config('app.automacao_nivel', (prof + 1)::text, true);
      res := public.automation_execute(r, c);
      PERFORM set_config('app.automacao_nivel', prof::text, true);
      INSERT INTO public.automation_runs(organization_id, rule_id, event, ref_id, ok, message) VALUES (_org, r.id, _event, nullif(c->>'ref_id', '')::uuid, true, left(coalesce(res, ''), 1000));
      UPDATE public.automation_rules SET runs = runs + 1, last_run_at = now() WHERE id = r.id;
    EXCEPTION WHEN others THEN
      PERFORM set_config('app.automacao_nivel', prof::text, true);
      INSERT INTO public.automation_runs(organization_id, rule_id, event, ref_id, ok, message) VALUES (_org, r.id, _event, nullif(c->>'ref_id', '')::uuid, false, left(SQLERRM, 1000));
    END;
  END LOOP;
END $$;

-- pagamento registrado (manual ou pelo Asaas) → evento lancamento_pago
CREATE FUNCTION public.finance_entries_paid_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.paid_date IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.paid_date IS NULL) THEN
    PERFORM public.automation_fire(NEW.organization_id, 'lancamento_pago', jsonb_build_object('ref_id', NEW.id, 'tipo', NEW.kind,
      'descricao', NEW.description, 'valor_centavos', NEW.paid_amount, 'pago_em', NEW.paid_date, 'client_id', NEW.client_id,
      'cliente', (SELECT company FROM public.clients WHERE id = NEW.client_id), 'via_asaas', NEW.asaas_payment_id IS NOT NULL));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER finance_entries_paid_event AFTER INSERT OR UPDATE OF paid_date ON public.finance_entries FOR EACH ROW EXECUTE FUNCTION public.finance_entries_paid_event();

-- envio pelo banco (pg_net): pega a fila, assina e dispara
CREATE FUNCTION public.webhook_dispatch(_max integer DEFAULT 50) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; corpo text; ts text; assinatura text; rid bigint; n int := 0;
BEGIN
  FOR d IN
    SELECT wd.id, wd.payload, wd.event, w.url, s.decrypted_secret AS segredo
      FROM public.webhook_deliveries wd
      JOIN public.webhook_endpoints w ON w.id = wd.endpoint_id
      JOIN vault.decrypted_secrets s ON s.id = w.secret_id
     WHERE wd.status = 'pendente' AND wd.next_attempt_at <= now() AND w.active
     ORDER BY wd.next_attempt_at LIMIT _max
     FOR UPDATE OF wd SKIP LOCKED
  LOOP
    corpo := d.payload::text;
    ts := floor(extract(epoch FROM now()))::bigint::text;
    assinatura := 'sha256=' || encode(public.hmac_sha256(convert_to(d.segredo, 'UTF8'), convert_to(ts || '.' || corpo, 'UTF8')), 'hex');
    BEGIN
      rid := net.http_post(url := d.url, body := d.payload,
        headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'DFTARGET-Webhooks/1.0',
          'X-DFTARGET-Event', d.event, 'X-DFTARGET-Delivery', d.id::text, 'X-DFTARGET-Timestamp', ts, 'X-DFTARGET-Signature', assinatura),
        timeout_milliseconds := 8000);
      UPDATE public.webhook_deliveries SET status = 'enviando', request_id = rid, sent_at = now(), attempts = attempts + 1 WHERE id = d.id;
      n := n + 1;
    EXCEPTION WHEN others THEN
      UPDATE public.webhook_deliveries SET attempts = attempts + 1, error = left(SQLERRM, 500),
        status = CASE WHEN attempts + 1 >= 6 THEN 'falhou' ELSE 'pendente' END,
        next_attempt_at = now() + (interval '1 minute' * power(5, least(attempts, 4)))
       WHERE id = d.id;
    END;
  END LOOP;
  RETURN n;
END $$;

-- lê as respostas do pg_net: 2xx = entregue; senão nova tentativa (1, 5, 25 min, 2h, 10h) até 6 vezes
CREATE FUNCTION public.webhook_collect() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.webhook_deliveries; r record; ok boolean; erro text; n int := 0;
BEGIN
  FOR d IN SELECT * FROM public.webhook_deliveries WHERE status = 'enviando' ORDER BY sent_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    SELECT status_code, timed_out, error_msg INTO r FROM net._http_response WHERE id = d.request_id;
    IF NOT FOUND THEN
      CONTINUE WHEN d.sent_at > now() - interval '10 minutes';
      ok := false; erro := 'Sem resposta do destino.';
    ELSE
      ok := coalesce(r.status_code BETWEEN 200 AND 299, false) AND NOT coalesce(r.timed_out, false);
      erro := CASE WHEN ok THEN '' WHEN r.timed_out THEN 'Tempo esgotado.' WHEN r.error_msg IS NOT NULL THEN left(r.error_msg, 500)
                   ELSE 'Resposta HTTP ' || coalesce(r.status_code::text, '?') END;
    END IF;
    IF ok THEN
      UPDATE public.webhook_deliveries SET status = 'ok', response_status = r.status_code, error = '', delivered_at = now() WHERE id = d.id;
      UPDATE public.webhook_endpoints SET failures = 0 WHERE id = d.endpoint_id;
    ELSE
      UPDATE public.webhook_deliveries SET response_status = r.status_code, error = erro,
        status = CASE WHEN d.attempts >= 6 THEN 'falhou' ELSE 'pendente' END,
        next_attempt_at = now() + (interval '1 minute' * power(5, least(d.attempts - 1, 4)))
       WHERE id = d.id;
      IF d.attempts >= 6 THEN
        -- 20 entregas perdidas seguidas: desativa e avisa os administradores
        UPDATE public.webhook_endpoints SET failures = failures + 1, active = CASE WHEN failures + 1 >= 20 THEN false ELSE active END WHERE id = d.endpoint_id;
      END IF;
    END IF;
    n := n + 1;
  END LOOP;
  DELETE FROM public.webhook_deliveries WHERE created_at < now() - interval '30 days';
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- 3. Entrada de leads (site, Zapier, Make, formulários externos)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.inbound_token_new(_org uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := 'lead_' || public.new_token();
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  PERFORM public.org_integrations_row(_org);
  UPDATE public.org_integrations SET inbound_token_hash = public.token_hash(t), updated_at = now() WHERE organization_id = _org;
  PERFORM public.log_audit(_org, 'integracao', 'entrada_leads', 'token gerado');
  RETURN t;
END $$;

CREATE FUNCTION public.inbound_token_revoke(_org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  UPDATE public.org_integrations SET inbound_token_hash = NULL, updated_at = now() WHERE organization_id = _org;
  PERFORM public.log_audit(_org, 'integracao', 'entrada_leads', 'token revogado');
END $$;

-- servidor: cria o negócio a partir do lead recebido
CREATE FUNCTION public.inbound_lead(_token text, _lead jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _org uuid; _id uuid; _nome text; _empresa text; _email text; _valor numeric;
BEGIN
  SELECT organization_id INTO _org FROM public.org_integrations WHERE inbound_token_hash = public.token_hash(_token);
  IF _org IS NULL THEN RAISE EXCEPTION 'Token inválido.' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM public.crm_deals WHERE organization_id = _org AND created_by IS NULL AND created_at > now() - interval '1 hour') >= 300 THEN
    RAISE EXCEPTION 'Muitos leads na última hora; tente mais tarde.' USING ERRCODE = '54000';
  END IF;
  _nome := left(trim(coalesce(_lead->>'nome', '')), 150);
  _empresa := left(trim(coalesce(nullif(trim(_lead->>'empresa'), ''), _nome)), 200);
  IF _empresa = '' THEN RAISE EXCEPTION 'Informe ao menos o nome ou a empresa.' USING ERRCODE = '22023'; END IF;
  _email := lower(trim(coalesce(_lead->>'email', '')));
  IF _email <> '' AND _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN _email := ''; END IF;
  _valor := CASE WHEN coalesce(_lead->>'valor', '') ~ '^\d{1,9}([.,]\d{1,2})?$' THEN replace(_lead->>'valor', ',', '.')::numeric ELSE 0 END;
  INSERT INTO public.crm_deals(organization_id, title, company, contact_name, email, phone, service, source, value, description, stage)
  VALUES (_org, left(coalesce(nullif(trim(_lead->>'titulo'), ''), 'Lead: ' || _empresa), 200), _empresa, _nome, left(_email, 200),
          left(trim(coalesce(_lead->>'telefone', '')), 40), left(trim(coalesce(_lead->>'servico', '')), 300),
          left(coalesce(nullif(trim(_lead->>'origem'), ''), 'Integração'), 150), round(_valor * 100)::bigint,
          left(trim(coalesce(_lead->>'mensagem', '')), 5000), 'prospeccao')
  RETURNING id INTO _id;
  PERFORM public.log_deal(_org, _id, 'Lead recebido pela integração' || CASE WHEN _lead ? 'origem' THEN ' (' || left(_lead->>'origem', 60) || ')' ELSE '' END);
  PERFORM public.automation_fire(_org, 'lead_recebido', jsonb_build_object('ref_id', _id, 'titulo', _empresa, 'contato', _nome, 'email', _email,
    'origem', coalesce(nullif(trim(_lead->>'origem'), ''), 'Integração'), 'link', '/crm'));
  RETURN _id;
END $$;

-- ---------------------------------------------------------------------
-- 4. Tokens pessoais de API (servidor MCP)
-- ---------------------------------------------------------------------
CREATE TABLE public.api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  prefix text NOT NULL,
  can_write boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_tokens_user_idx ON public.api_tokens(organization_id, user_id);
ALTER TABLE public.api_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY api_tokens_read ON public.api_tokens FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_member(organization_id) OR public.is_org_admin(organization_id));
GRANT SELECT (id, organization_id, user_id, name, prefix, can_write, expires_at, last_used_at, revoked_at, created_at) ON public.api_tokens TO authenticated;

CREATE FUNCTION public.api_token_create(_org uuid, _name text, _write boolean DEFAULT false, _days integer DEFAULT 90) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := 'dft_' || public.new_token();
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem acesso a esta agência.' USING ERRCODE = '42501'; END IF;
  IF _write AND NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Seu papel não permite token com alteração de dados.' USING ERRCODE = '42501'; END IF;
  IF _days IS NOT NULL AND (_days < 1 OR _days > 365) THEN RAISE EXCEPTION 'Validade de 1 a 365 dias.'; END IF;
  IF (SELECT count(*) FROM public.api_tokens WHERE organization_id = _org AND user_id = auth.uid() AND revoked_at IS NULL) >= 10 THEN
    RAISE EXCEPTION 'Limite de 10 tokens ativos por pessoa.';
  END IF;
  INSERT INTO public.api_tokens(organization_id, user_id, name, token_hash, prefix, can_write, expires_at)
  VALUES (_org, auth.uid(), trim(_name), public.token_hash(t), left(t, 10), coalesce(_write, false),
          CASE WHEN _days IS NULL THEN NULL ELSE now() + make_interval(days => _days) END);
  PERFORM public.log_audit(_org, 'api_token', left(t, 10), 'criado', jsonb_build_object('nome', trim(_name), 'escrita', coalesce(_write, false)));
  RETURN t;
END $$;

CREATE FUNCTION public.api_token_revoke(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k public.api_tokens;
BEGIN
  SELECT * INTO k FROM public.api_tokens WHERE id = _id;
  IF NOT FOUND OR NOT (k.user_id = auth.uid() OR public.is_org_admin(k.organization_id)) THEN RAISE EXCEPTION 'Token não encontrado.' USING ERRCODE = '42501'; END IF;
  UPDATE public.api_tokens SET revoked_at = coalesce(revoked_at, now()) WHERE id = _id;
  PERFORM public.log_audit(k.organization_id, 'api_token', k.prefix, 'revogado');
END $$;

-- servidor: valida o token; a pessoa precisa seguir ativa na agência e não ser convidada
CREATE FUNCTION public.api_token_auth(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k public.api_tokens; m public.organization_members;
BEGIN
  SELECT * INTO k FROM public.api_tokens WHERE token_hash = public.token_hash(_token);
  IF NOT FOUND OR k.revoked_at IS NOT NULL OR (k.expires_at IS NOT NULL AND k.expires_at < now()) THEN RETURN NULL; END IF;
  SELECT * INTO m FROM public.organization_members WHERE organization_id = k.organization_id AND user_id = k.user_id;
  IF NOT FOUND OR NOT m.active OR m.role = 'convidado' THEN RETURN NULL; END IF;
  IF k.last_used_at IS NULL OR k.last_used_at < now() - interval '5 minutes' THEN
    UPDATE public.api_tokens SET last_used_at = now() WHERE id = k.id;
  END IF;
  RETURN jsonb_build_object('user_id', k.user_id, 'org', k.organization_id, 'escrita', k.can_write AND m.role IN ('admin','editor'),
    'nome', coalesce((SELECT display_name FROM public.profiles WHERE id = k.user_id), ''), 'papel', m.role);
END $$;

-- ---------------------------------------------------------------------
-- 5. Assinatura eletrônica de contratos
-- ---------------------------------------------------------------------
ALTER TABLE public.contracts
  ADD COLUMN terms text NOT NULL DEFAULT '' CHECK (length(terms) <= 50000),
  ADD COLUMN signed_at timestamptz;
GRANT INSERT (terms) ON public.contracts TO authenticated;
GRANT UPDATE (terms) ON public.contracts TO authenticated;

CREATE TABLE public.contract_signers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 3 AND 150),
  email text NOT NULL DEFAULT '' CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  document text NOT NULL DEFAULT '' CHECK (document ~ '^(\d{11}|\d{14})?$'),
  role text NOT NULL CHECK (role IN ('contratante','contratada','testemunha')),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  viewed_at timestamptz,
  signed_at timestamptz,
  signed_name text,
  signed_document text,
  signed_ip text,
  signed_user_agent text,
  document_hash text,
  revoked_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contract_id, organization_id) REFERENCES public.contracts(id, organization_id) ON DELETE CASCADE,
  CHECK (signed_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX contract_signers_contract_idx ON public.contract_signers(contract_id);
ALTER TABLE public.contract_signers ENABLE ROW LEVEL SECURITY;
CREATE POLICY contract_signers_read ON public.contract_signers FOR SELECT TO authenticated USING (public.can_finance(organization_id));
GRANT SELECT (id, organization_id, contract_id, name, email, document, role, expires_at, viewed_at, signed_at, signed_name, signed_document,
  signed_ip, signed_user_agent, document_hash, revoked_at, created_by, created_at) ON public.contract_signers TO authenticated;

-- documento canônico (o hash dele é o que cada pessoa assina)
CREATE FUNCTION public.contract_document(_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'contrato', c.id, 'titulo', c.title, 'tipo', c.kind, 'valor_centavos', c.amount, 'inicio', c.start_date, 'fim', c.end_date,
    'clausulas', c.terms,
    'contratada', jsonb_build_object('nome', o.name, 'documento', o.document),
    'contratante', jsonb_build_object('nome', cl.company, 'documento', cl.document, 'contato', cl.contact_name),
    'signatarios', coalesce((SELECT jsonb_agg(jsonb_build_object('nome', s.name, 'papel', s.role, 'documento', s.document) ORDER BY s.created_at)
                               FROM public.contract_signers s WHERE s.contract_id = c.id AND s.revoked_at IS NULL), '[]'))
  FROM public.contracts c JOIN public.organizations o ON o.id = c.organization_id JOIN public.clients cl ON cl.id = c.client_id
  WHERE c.id = _id;
$$;

-- depois que alguém foi convidado a assinar, o conteúdo do contrato fica travado
CREATE FUNCTION public.contracts_signature_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.title, NEW.amount, NEW.terms, NEW.end_date) IS DISTINCT FROM (OLD.title, OLD.amount, OLD.terms, OLD.end_date)
     AND EXISTS (SELECT 1 FROM public.contract_signers WHERE contract_id = NEW.id AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'Este contrato está em assinatura. Revogue os links pendentes para editar (assinaturas já feitas impedem a edição).' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contracts_signature_lock BEFORE UPDATE ON public.contracts FOR EACH ROW EXECUTE FUNCTION public.contracts_signature_lock();

CREATE FUNCTION public.contract_add_signer(_contract uuid, _name text, _email text, _document text, _role text, _days integer DEFAULT 15) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.contracts; t text := public.new_token(); doc text := regexp_replace(coalesce(_document, ''), '\D', '', 'g');
BEGIN
  SELECT * INTO c FROM public.contracts WHERE id = _contract;
  IF NOT FOUND OR NOT public.can_finance(c.organization_id) THEN RAISE EXCEPTION 'Contrato não encontrado.' USING ERRCODE = '42501'; END IF;
  IF c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Contrato cancelado.'; END IF;
  IF c.signed_at IS NOT NULL THEN RAISE EXCEPTION 'Contrato já assinado por todos.'; END IF;
  IF EXISTS (SELECT 1 FROM public.contract_signers WHERE contract_id = _contract AND signed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Já há assinaturas: não é possível incluir novos signatários (o documento mudaria).';
  END IF;
  IF doc <> '' AND length(doc) NOT IN (11, 14) THEN RAISE EXCEPTION 'CPF/CNPJ inválido.'; END IF;
  IF coalesce(_days, 0) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Validade de 1 a 60 dias.'; END IF;
  IF (SELECT count(*) FROM public.contract_signers WHERE contract_id = _contract AND revoked_at IS NULL) >= 10 THEN RAISE EXCEPTION 'Máximo de 10 signatários.'; END IF;
  INSERT INTO public.contract_signers(organization_id, contract_id, name, email, document, role, token_hash, expires_at, created_by)
  VALUES (c.organization_id, _contract, trim(_name), lower(trim(coalesce(_email, ''))), doc, _role, public.token_hash(t), now() + make_interval(days => _days), auth.uid());
  PERFORM public.log_finance(c.organization_id, 'contrato', c.id, 'Enviado para assinatura: ' || trim(_name) || ' (' || _role || ')');
  RETURN t;
END $$;

CREATE FUNCTION public.contract_revoke_signer(_signer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.contract_signers;
BEGIN
  SELECT * INTO s FROM public.contract_signers WHERE id = _signer;
  IF NOT FOUND OR NOT public.can_finance(s.organization_id) THEN RAISE EXCEPTION 'Signatário não encontrado.' USING ERRCODE = '42501'; END IF;
  IF s.signed_at IS NOT NULL THEN RAISE EXCEPTION 'Assinatura já realizada não pode ser revogada.'; END IF;
  UPDATE public.contract_signers SET revoked_at = now() WHERE id = _signer;
  PERFORM public.log_finance(s.organization_id, 'contrato', s.contract_id, 'Link de assinatura revogado: ' || s.name);
END $$;

CREATE FUNCTION public.valid_signer(_token text) RETURNS public.contract_signers
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.* FROM public.contract_signers s JOIN public.contracts c ON c.id = s.contract_id
   WHERE s.token_hash = public.token_hash(_token) AND s.revoked_at IS NULL AND c.cancelled_at IS NULL
     AND (s.signed_at IS NOT NULL OR s.expires_at > now());
$$;

-- página pública: documento, quem assina e situação
CREATE FUNCTION public.signature_open(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.contract_signers;
BEGIN
  s := public.valid_signer(_token);
  IF s.id IS NULL THEN RAISE EXCEPTION 'Link inválido ou expirado.' USING ERRCODE = '42501'; END IF;
  IF s.viewed_at IS NULL THEN UPDATE public.contract_signers SET viewed_at = now() WHERE id = s.id; END IF;
  RETURN jsonb_build_object(
    'documento', public.contract_document(s.contract_id),
    'hash', encode(sha256(convert_to(public.contract_document(s.contract_id)::text, 'UTF8')), 'hex'),
    'voce', jsonb_build_object('nome', s.name, 'papel', s.role, 'pede_documento', s.document <> '', 'assinado_em', s.signed_at, 'expira_em', s.expires_at),
    'assinaturas', (SELECT jsonb_agg(jsonb_build_object('nome', x.name, 'papel', x.role, 'assinado_em', x.signed_at) ORDER BY x.created_at)
                      FROM public.contract_signers x WHERE x.contract_id = s.contract_id AND x.revoked_at IS NULL));
END $$;

CREATE FUNCTION public.signature_sign(_token text, _name text, _document text, _accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.contract_signers; c public.contracts; _hdr json; doc text := regexp_replace(coalesce(_document, ''), '\D', '', 'g'); h text; faltam int;
BEGIN
  s := public.valid_signer(_token);
  IF s.id IS NULL THEN RAISE EXCEPTION 'Link inválido ou expirado.' USING ERRCODE = '42501'; END IF;
  IF s.signed_at IS NOT NULL THEN RAISE EXCEPTION 'Você já assinou este contrato.' USING ERRCODE = '22023'; END IF;
  IF NOT coalesce(_accept, false) THEN RAISE EXCEPTION 'Confirme que leu e concorda com o contrato.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(_name, ''))) < 3 THEN RAISE EXCEPTION 'Digite seu nome completo.' USING ERRCODE = '22023'; END IF;
  IF s.document <> '' AND doc <> s.document THEN RAISE EXCEPTION 'O CPF/CNPJ não confere com o cadastrado para este signatário.' USING ERRCODE = '22023'; END IF;
  IF doc <> '' AND length(doc) NOT IN (11, 14) THEN RAISE EXCEPTION 'CPF/CNPJ inválido.' USING ERRCODE = '22023'; END IF;
  BEGIN _hdr := nullif(current_setting('request.headers', true), '')::json; EXCEPTION WHEN others THEN _hdr := NULL; END;
  h := encode(sha256(convert_to(public.contract_document(s.contract_id)::text, 'UTF8')), 'hex');
  UPDATE public.contract_signers SET signed_at = now(), signed_name = left(trim(_name), 150), signed_document = doc,
    signed_ip = left(coalesce(_hdr->>'x-forwarded-for', _hdr->>'x-real-ip', ''), 100), signed_user_agent = left(coalesce(_hdr->>'user-agent', ''), 300),
    document_hash = h
  WHERE id = s.id;
  SELECT * INTO c FROM public.contracts WHERE id = s.contract_id;
  PERFORM public.log_finance(c.organization_id, 'contrato', c.id, 'Assinado por ' || trim(_name) || ' (' || s.role || ')');
  SELECT count(*) INTO faltam FROM public.contract_signers WHERE contract_id = c.id AND revoked_at IS NULL AND signed_at IS NULL;
  IF faltam = 0 THEN
    UPDATE public.contracts SET signed_at = now() WHERE id = c.id;
    PERFORM public.log_finance(c.organization_id, 'contrato', c.id, 'Contrato assinado por todos');
    PERFORM public.notify(c.organization_id, c.created_by, 'Contrato assinado: ' || c.title, 'Todas as assinaturas foram concluídas.', '/contratos');
    PERFORM public.automation_fire(c.organization_id, 'contrato_assinado', jsonb_build_object('ref_id', c.id, 'titulo', c.title, 'client_id', c.client_id,
      'cliente', (SELECT company FROM public.clients WHERE id = c.client_id), 'hash', h, 'link', '/contratos'));
  END IF;
  RETURN jsonb_build_object('hash', h, 'faltam', faltam);
END $$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.hmac_sha256(bytea, bytea), public.new_token(), public.org_integrations_row(uuid), public.integration_status(uuid),
  public.asaas_configure(uuid, text, text), public.asaas_disconnect(uuid), public.asaas_webhook_token(uuid), public.asaas_credentials(uuid),
  public.asaas_charge_prepare(uuid), public.asaas_charge_saved(uuid, text, text, text), public.asaas_webhook(uuid, text, text, text, jsonb),
  public.finance_entries_asaas_guard(), public.webhook_events(), public.webhook_url_ok(text), public.webhook_save(uuid, uuid, text, text, text[], boolean),
  public.webhook_rotate_secret(uuid), public.webhook_delete(uuid), public.webhook_emit(uuid, text, jsonb, uuid), public.webhook_test(uuid),
  public.finance_entries_paid_event(), public.webhook_dispatch(integer), public.webhook_collect(),
  public.inbound_token_new(uuid), public.inbound_token_revoke(uuid), public.inbound_lead(text, jsonb),
  public.api_token_create(uuid, text, boolean, integer), public.api_token_revoke(uuid), public.api_token_auth(text),
  public.contract_document(uuid), public.contracts_signature_lock(), public.contract_add_signer(uuid, text, text, text, text, integer),
  public.contract_revoke_signer(uuid), public.valid_signer(text), public.signature_open(text), public.signature_sign(text, text, text, boolean)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.integration_status(uuid), public.asaas_configure(uuid, text, text), public.asaas_disconnect(uuid),
  public.asaas_webhook_token(uuid), public.asaas_charge_prepare(uuid), public.webhook_events(),
  public.webhook_save(uuid, uuid, text, text, text[], boolean), public.webhook_rotate_secret(uuid), public.webhook_delete(uuid), public.webhook_test(uuid),
  public.inbound_token_new(uuid), public.inbound_token_revoke(uuid), public.api_token_create(uuid, text, boolean, integer), public.api_token_revoke(uuid),
  public.contract_document(uuid), public.contract_add_signer(uuid, text, text, text, text, integer), public.contract_revoke_signer(uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.signature_open(text), public.signature_sign(text, text, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.asaas_credentials(uuid), public.asaas_charge_saved(uuid, text, text, text), public.asaas_webhook(uuid, text, text, text, jsonb),
  public.inbound_lead(text, jsonb), public.api_token_auth(text), public.webhook_dispatch(integer), public.webhook_collect() TO service_role;
GRANT ALL ON public.org_integrations, public.asaas_events, public.webhook_endpoints, public.webhook_deliveries, public.api_tokens, public.contract_signers TO service_role;

-- envio dos webhooks a cada minuto (Supabase: pg_net + pg_cron)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') AND EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_net;
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      PERFORM cron.schedule('dftarget-webhooks', '* * * * *', 'SELECT public.webhook_collect(); SELECT public.webhook_dispatch();');
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_net/pg_cron indisponível (%); webhooks ficam na fila.', SQLERRM;
    END;
  END IF;
END $$;
