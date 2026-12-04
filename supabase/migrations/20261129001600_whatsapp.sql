-- =====================================================================
-- Etapa 16: WhatsApp oficial (Meta WhatsApp Cloud API)
--   * caixa compartilhada: conversas por contato, responsável, aberta/resolvida, não lidas
--   * histórico por cliente (contato ligado ao cliente pelo telefone ou manualmente)
--   * regra da Meta: mensagem livre só até 24h depois da última mensagem do cliente;
--     fora disso, apenas modelos (templates) aprovados
--   * modelos e respostas rápidas
-- O token de acesso e o App Secret ficam no Vault. O envio e o recebimento passam pelas
-- funções do servidor (api/whatsapp-*.ts); o webhook é validado pela assinatura da Meta.
-- =====================================================================

-- só dígitos, com DDI 55 quando vier número nacional
CREATE FUNCTION public.wa_digits(_t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(d) IN (10, 11) THEN '55' || d ELSE d END
    FROM (SELECT regexp_replace(coalesce(_t, ''), '\D', '', 'g') AS d) x;
$$;
-- chave de comparação: no Brasil o WhatsApp às vezes entrega o celular sem o 9º dígito
CREATE FUNCTION public.wa_key(_t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d LIKE '55%' AND length(d) IN (12, 13) THEN '55' || substr(d, 3, 2) || right(d, 8) ELSE d END
    FROM (SELECT public.wa_digits(_t) AS d) x;
$$;

CREATE TABLE public.whatsapp_accounts (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL UNIQUE CHECK (phone_number_id ~ '^\d{5,30}$'),
  waba_id text NOT NULL DEFAULT '' CHECK (waba_id ~ '^\d{0,30}$'),
  display_phone text NOT NULL DEFAULT '' CHECK (length(display_phone) <= 30),
  graph_version text NOT NULL DEFAULT 'v24.0' CHECK (graph_version ~ '^v\d{2}\.\d$'),
  token_secret_id uuid NOT NULL,
  app_secret_id uuid NOT NULL,
  verify_token_hash text NOT NULL CHECK (verify_token_hash ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.whatsapp_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.whatsapp_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  wa_id text NOT NULL CHECK (wa_id ~ '^\d{8,15}$'),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 150),
  client_id uuid,
  deal_id uuid,
  assigned_to uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','resolvida')),
  unread integer NOT NULL DEFAULT 0 CHECK (unread >= 0),
  last_inbound_at timestamptz,
  last_message_at timestamptz,
  last_preview text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, wa_id),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE SET NULL (client_id),
  FOREIGN KEY (deal_id, organization_id) REFERENCES public.crm_deals(id, organization_id) ON DELETE SET NULL (deal_id)
);
CREATE INDEX whatsapp_contacts_lista_idx ON public.whatsapp_contacts(organization_id, status, last_message_at DESC);
CREATE INDEX whatsapp_contacts_cliente_idx ON public.whatsapp_contacts(client_id);

CREATE TABLE public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('entrada','saida')),
  wa_message_id text UNIQUE CHECK (wa_message_id IS NULL OR length(wa_message_id) <= 200),
  type text NOT NULL DEFAULT 'texto' CHECK (type IN ('texto','imagem','video','audio','documento','figurinha','localizacao','modelo','reacao','botao','outro')),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 5000),
  media_id text CHECK (media_id IS NULL OR media_id ~ '^[A-Za-z0-9_.-]{1,100}$'),
  media_mime text CHECK (media_mime IS NULL OR length(media_mime) <= 100),
  file_name text CHECK (file_name IS NULL OR length(file_name) <= 200),
  template_name text CHECK (template_name IS NULL OR length(template_name) <= 200),
  status text NOT NULL DEFAULT 'recebida' CHECK (status IN ('recebida','enviando','enviada','entregue','lida','falhou')),
  error text NOT NULL DEFAULT '' CHECK (length(error) <= 500),
  sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, organization_id) REFERENCES public.whatsapp_contacts(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX whatsapp_messages_contato_idx ON public.whatsapp_messages(contact_id, sent_at);

-- status que chegaram antes de o servidor gravar o id da mensagem enviada
CREATE TABLE public.whatsapp_status_pending (
  wa_message_id text PRIMARY KEY,
  status text NOT NULL,
  error text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.whatsapp_status_pending ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.whatsapp_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[a-z0-9_]{1,200}$'),
  language text NOT NULL DEFAULT 'pt_BR' CHECK (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 1024),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name, language)
);
CREATE TABLE public.whatsapp_quick_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  shortcut text NOT NULL CHECK (shortcut ~ '^[a-z0-9_-]{1,30}$'),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, shortcut)
);

ALTER TABLE public.whatsapp_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_quick_replies ENABLE ROW LEVEL SECURITY;
CREATE POLICY wa_contacts_read ON public.whatsapp_contacts FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY wa_messages_read ON public.whatsapp_messages FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY wa_templates_read ON public.whatsapp_templates FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY wa_templates_write ON public.whatsapp_templates FOR ALL TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY wa_qr_read ON public.whatsapp_quick_replies FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY wa_qr_write ON public.whatsapp_quick_replies FOR ALL TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
GRANT SELECT ON public.whatsapp_contacts, public.whatsapp_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_templates, public.whatsapp_quick_replies TO authenticated;

-- ---------------------------------------------------------------------
-- Configuração (admin)
-- ---------------------------------------------------------------------
-- token e App Secret: obrigatórios na primeira vez; depois, só se forem trocados.
-- Devolve o "verify token" do webhook quando ele é gerado (primeira vez ou _new_verify).
CREATE FUNCTION public.wa_configure(_org uuid, _phone_number_id text, _waba_id text, _display text, _version text,
  _token text DEFAULT NULL, _app_secret text DEFAULT NULL, _new_verify boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.whatsapp_accounts; v text; tk text := nullif(trim(coalesce(_token, '')), ''); sec text := nullif(trim(coalesce(_app_secret, '')), '');
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  IF tk IS NOT NULL AND (length(tk) < 30 OR tk ~ '\s') THEN RAISE EXCEPTION 'Token de acesso inválido.'; END IF;
  IF sec IS NOT NULL AND sec !~ '^[a-f0-9]{32}$' THEN RAISE EXCEPTION 'App Secret inválido (32 caracteres hexadecimais).'; END IF;
  SELECT * INTO a FROM public.whatsapp_accounts WHERE organization_id = _org;
  IF NOT FOUND THEN
    IF tk IS NULL OR sec IS NULL THEN RAISE EXCEPTION 'Informe o token de acesso e o App Secret.'; END IF;
    v := public.new_token();
    INSERT INTO public.whatsapp_accounts(organization_id, phone_number_id, waba_id, display_phone, graph_version, token_secret_id, app_secret_id, verify_token_hash)
    VALUES (_org, trim(_phone_number_id), trim(coalesce(_waba_id, '')), trim(coalesce(_display, '')), coalesce(nullif(trim(_version), ''), 'v24.0'),
            vault.create_secret(tk, NULL, 'WhatsApp token'), vault.create_secret(sec, NULL, 'WhatsApp app secret'), public.token_hash(v));
  ELSE
    IF tk IS NOT NULL THEN PERFORM vault.update_secret(a.token_secret_id, tk); END IF;
    IF sec IS NOT NULL THEN PERFORM vault.update_secret(a.app_secret_id, sec); END IF;
    IF _new_verify THEN v := public.new_token(); END IF;
    UPDATE public.whatsapp_accounts SET phone_number_id = trim(_phone_number_id), waba_id = trim(coalesce(_waba_id, '')), display_phone = trim(coalesce(_display, '')),
      graph_version = coalesce(nullif(trim(_version), ''), graph_version), verify_token_hash = CASE WHEN v IS NULL THEN verify_token_hash ELSE public.token_hash(v) END,
      updated_at = now()
    WHERE organization_id = _org;
  END IF;
  PERFORM public.log_audit(_org, 'integracao', 'whatsapp', 'configurado', jsonb_build_object('numero', _display, 'token_trocado', tk IS NOT NULL));
  RETURN v;
END $$;

CREATE FUNCTION public.wa_disconnect(_org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.whatsapp_accounts;
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.whatsapp_accounts WHERE organization_id = _org RETURNING * INTO a;
  IF FOUND THEN DELETE FROM vault.secrets WHERE id IN (a.token_secret_id, a.app_secret_id); END IF;
  PERFORM public.log_audit(_org, 'integracao', 'whatsapp', 'desconectado');
END $$;

CREATE FUNCTION public.wa_status(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.whatsapp_accounts;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem acesso a esta agência.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM public.whatsapp_accounts WHERE organization_id = _org;
  RETURN jsonb_build_object('conectado', FOUND, 'numero', a.display_phone, 'phone_number_id', a.phone_number_id, 'waba_id', a.waba_id, 'versao', a.graph_version,
    'nao_lidas', (SELECT coalesce(sum(unread), 0) FROM public.whatsapp_contacts WHERE organization_id = _org AND status = 'aberta'));
END $$;

-- servidor
CREATE FUNCTION public.wa_credentials(_org uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('phone_number_id', a.phone_number_id, 'versao', a.graph_version,
    'token', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = a.token_secret_id),
    'app_secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = a.app_secret_id))
  FROM public.whatsapp_accounts a WHERE a.organization_id = _org;
$$;
CREATE FUNCTION public.wa_verify(_org uuid, _token text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.whatsapp_accounts WHERE organization_id = _org AND verify_token_hash = public.token_hash(_token));
$$;

-- ---------------------------------------------------------------------
-- Recebimento (servidor, depois de validar a assinatura da Meta)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.wa_status_rank(_s text) RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _s WHEN 'enviando' THEN 0 WHEN 'enviada' THEN 1 WHEN 'entregue' THEN 2 WHEN 'lida' THEN 3 WHEN 'falhou' THEN 4 ELSE -1 END;
$$;

CREATE FUNCTION public.wa_apply_status(_wa_id text, _status text, _erro text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.whatsapp_messages;
BEGIN
  SELECT * INTO m FROM public.whatsapp_messages WHERE wa_message_id = _wa_id;
  IF NOT FOUND THEN RETURN false; END IF;
  -- não volta atrás (entregue não vira enviada); falha só vale se ainda não foi lida
  IF (_status = 'falhou' AND m.status <> 'lida') OR (_status <> 'falhou' AND public.wa_status_rank(_status) > public.wa_status_rank(m.status) AND m.status <> 'falhou') THEN
    UPDATE public.whatsapp_messages SET status = _status, error = left(coalesce(_erro, ''), 500) WHERE id = m.id;
  END IF;
  RETURN true;
END $$;

-- _mensagens: [{wa_id, nome, id, tipo, texto, media_id, mime, arquivo, ts}]   _status: [{id, status, erro}]
CREATE FUNCTION public.wa_ingest(_org uuid, _phone_number_id text, _mensagens jsonb, _status jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m jsonb; s jsonb; c public.whatsapp_contacts; _cli uuid; _ts timestamptz; novas int := 0; _prev text; _ins uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_accounts WHERE organization_id = _org AND phone_number_id = _phone_number_id) THEN
    RETURN jsonb_build_object('ignorado', 'número de outra conta');
  END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(_mensagens, '[]')) LOOP
    CONTINUE WHEN coalesce(m->>'wa_id', '') !~ '^\d{8,15}$' OR coalesce(m->>'id', '') = '';
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.whatsapp_messages WHERE wa_message_id = m->>'id');
    _ts := coalesce(to_timestamp(nullif(m->>'ts', '')::bigint), now());
    INSERT INTO public.whatsapp_contacts(organization_id, wa_id, name) VALUES (_org, m->>'wa_id', left(coalesce(m->>'nome', ''), 150))
    ON CONFLICT (organization_id, wa_id) DO UPDATE SET name = CASE WHEN coalesce(EXCLUDED.name, '') <> '' THEN EXCLUDED.name ELSE whatsapp_contacts.name END
    RETURNING * INTO c;
    IF c.client_id IS NULL THEN
      SELECT id INTO _cli FROM public.clients WHERE organization_id = _org AND phone <> '' AND public.wa_key(phone) = public.wa_key(c.wa_id) ORDER BY active DESC, created_at LIMIT 1;
      IF _cli IS NOT NULL THEN UPDATE public.whatsapp_contacts SET client_id = _cli WHERE id = c.id; END IF;
    END IF;
    _prev := CASE m->>'tipo' WHEN 'texto' THEN m->>'texto' WHEN 'imagem' THEN '📷 Imagem' WHEN 'video' THEN '🎬 Vídeo' WHEN 'audio' THEN '🎤 Áudio'
               WHEN 'documento' THEN '📄 ' || coalesce(m->>'arquivo', 'Documento') WHEN 'localizacao' THEN '📍 Localização' WHEN 'reacao' THEN 'Reagiu ' || coalesce(m->>'texto', '')
               ELSE coalesce(nullif(m->>'texto', ''), 'Mensagem') END;
    INSERT INTO public.whatsapp_messages(organization_id, contact_id, direction, wa_message_id, type, body, media_id, media_mime, file_name, status, sent_at)
    VALUES (_org, c.id, 'entrada', m->>'id',
      CASE WHEN m->>'tipo' IN ('texto','imagem','video','audio','documento','figurinha','localizacao','reacao','botao') THEN m->>'tipo' ELSE 'outro' END,
      left(coalesce(m->>'texto', ''), 5000), nullif(m->>'media_id', ''), left(nullif(m->>'mime', ''), 100), left(nullif(m->>'arquivo', ''), 200), 'recebida', _ts)
    RETURNING id INTO _ins;
    UPDATE public.whatsapp_contacts SET unread = unread + 1, status = 'aberta',
      last_inbound_at = greatest(coalesce(last_inbound_at, _ts), _ts), last_message_at = greatest(coalesce(last_message_at, _ts), _ts), last_preview = left(coalesce(_prev, ''), 200)
    WHERE id = c.id RETURNING * INTO c;
    novas := novas + 1;
    IF c.assigned_to IS NOT NULL THEN
      PERFORM public.notify(_org, c.assigned_to, 'WhatsApp: ' || coalesce(nullif(c.name, ''), '+' || c.wa_id), left(coalesce(_prev, ''), 300), '/whatsapp?c=' || c.id);
    END IF;
    PERFORM public.automation_fire(_org, 'whatsapp_recebido', jsonb_build_object('ref_id', c.id, 'contato', c.name, 'telefone', c.wa_id,
      'client_id', c.client_id, 'cliente', (SELECT company FROM public.clients WHERE id = c.client_id), 'mensagem', left(coalesce(_prev, ''), 500), 'link', '/whatsapp'));
  END LOOP;

  FOR s IN SELECT * FROM jsonb_array_elements(coalesce(_status, '[]')) LOOP
    CONTINUE WHEN coalesce(s->>'id', '') = '' OR s->>'status' NOT IN ('enviada','entregue','lida','falhou');
    IF NOT public.wa_apply_status(s->>'id', s->>'status', s->>'erro') THEN
      INSERT INTO public.whatsapp_status_pending(wa_message_id, status, error) VALUES (left(s->>'id', 200), s->>'status', left(coalesce(s->>'erro', ''), 500))
      ON CONFLICT (wa_message_id) DO UPDATE SET status = CASE WHEN public.wa_status_rank(EXCLUDED.status) > public.wa_status_rank(whatsapp_status_pending.status) THEN EXCLUDED.status ELSE whatsapp_status_pending.status END,
        error = EXCLUDED.error;
    END IF;
  END LOOP;
  DELETE FROM public.whatsapp_status_pending WHERE received_at < now() - interval '1 day';
  RETURN jsonb_build_object('mensagens', novas);
END $$;

-- ---------------------------------------------------------------------
-- Envio
-- ---------------------------------------------------------------------
-- quem pode responder: quem edita (admin/editor)
CREATE FUNCTION public.wa_contact_open(_org uuid, _phone text, _name text DEFAULT '', _client uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d text := public.wa_digits(_phone); _id uuid;
BEGIN
  IF NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Sem permissão para iniciar conversas.' USING ERRCODE = '42501'; END IF;
  IF d !~ '^\d{12,15}$' THEN RAISE EXCEPTION 'Telefone inválido: use DDD + número (ou +DDI).'; END IF;
  IF _client IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = _client AND organization_id = _org) THEN RAISE EXCEPTION 'Cliente não encontrado.'; END IF;
  SELECT id INTO _id FROM public.whatsapp_contacts WHERE organization_id = _org AND public.wa_key(wa_id) = public.wa_key(d) LIMIT 1;
  IF _id IS NULL THEN
    INSERT INTO public.whatsapp_contacts(organization_id, wa_id, name, client_id, assigned_to) VALUES (_org, d, left(trim(coalesce(_name, '')), 150), _client, auth.uid()) RETURNING id INTO _id;
  ELSIF _client IS NOT NULL THEN
    UPDATE public.whatsapp_contacts SET client_id = coalesce(client_id, _client) WHERE id = _id;
  END IF;
  RETURN _id;
END $$;

-- prepara o envio: confere permissão e a janela de 24h, grava a mensagem como "enviando"
CREATE FUNCTION public.wa_send_prepare(_contact uuid, _text text DEFAULT NULL, _template uuid DEFAULT NULL, _params text[] DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.whatsapp_contacts; t public.whatsapp_templates; corpo text; _id uuid; i int; n int;
BEGIN
  SELECT * INTO c FROM public.whatsapp_contacts WHERE id = _contact;
  IF NOT FOUND OR NOT public.can_edit(c.organization_id) THEN RAISE EXCEPTION 'Conversa não encontrada ou sem permissão para responder.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.whatsapp_accounts WHERE organization_id = c.organization_id) THEN RAISE EXCEPTION 'Conecte o WhatsApp em Configurações → Integrações.'; END IF;
  IF _template IS NULL THEN
    corpo := trim(coalesce(_text, ''));
    IF corpo = '' OR length(corpo) > 4096 THEN RAISE EXCEPTION 'Mensagem vazia ou longa demais (máx. 4.096 caracteres).'; END IF;
    IF c.last_inbound_at IS NULL OR c.last_inbound_at < now() - interval '24 hours' THEN
      RAISE EXCEPTION 'Fora da janela de 24 horas do WhatsApp: envie um modelo aprovado para retomar a conversa.' USING ERRCODE = '22023';
    END IF;
  ELSE
    SELECT * INTO t FROM public.whatsapp_templates WHERE id = _template AND organization_id = c.organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Modelo não encontrado.'; END IF;
    n := (SELECT count(DISTINCT x[1]) FROM regexp_matches(t.body, '\{\{(\d+)\}\}', 'g') x);
    IF coalesce(array_length(_params, 1), 0) <> n THEN RAISE EXCEPTION 'Este modelo pede % parâmetro(s).', n; END IF;
    IF EXISTS (SELECT 1 FROM unnest(_params) p WHERE length(trim(p)) = 0 OR length(p) > 1000) THEN RAISE EXCEPTION 'Preencha todos os parâmetros do modelo.'; END IF;
    corpo := t.body;
    FOR i IN 1..n LOOP corpo := replace(corpo, '{{' || i || '}}', _params[i]); END LOOP;
  END IF;
  INSERT INTO public.whatsapp_messages(organization_id, contact_id, direction, type, body, template_name, status, sent_by)
  VALUES (c.organization_id, c.id, 'saida', CASE WHEN t.id IS NULL THEN 'texto' ELSE 'modelo' END, left(corpo, 5000), t.name, 'enviando', auth.uid())
  RETURNING id INTO _id;
  UPDATE public.whatsapp_contacts SET last_message_at = now(), last_preview = left('Você: ' || corpo, 200), unread = 0,
    assigned_to = coalesce(assigned_to, auth.uid())
  WHERE id = c.id;
  RETURN jsonb_build_object('mensagem', _id, 'org', c.organization_id, 'para', c.wa_id, 'texto', CASE WHEN t.id IS NULL THEN corpo END,
    'modelo', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('nome', t.name, 'idioma', t.language, 'parametros', to_jsonb(_params)) END);
END $$;

-- servidor: resultado do envio à Meta
CREATE FUNCTION public.wa_send_result(_msg uuid, _wa_message_id text, _erro text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.whatsapp_status_pending;
BEGIN
  IF _wa_message_id IS NULL THEN
    UPDATE public.whatsapp_messages SET status = 'falhou', error = left(coalesce(_erro, 'Falha no envio.'), 500) WHERE id = _msg AND status = 'enviando';
    RETURN;
  END IF;
  UPDATE public.whatsapp_messages SET wa_message_id = left(_wa_message_id, 200), status = 'enviada' WHERE id = _msg;
  DELETE FROM public.whatsapp_status_pending WHERE wa_message_id = _wa_message_id RETURNING * INTO p;
  IF FOUND THEN PERFORM public.wa_apply_status(p.wa_message_id, p.status, p.error); END IF;
END $$;

-- ---------------------------------------------------------------------
-- Ações da caixa compartilhada
-- ---------------------------------------------------------------------
CREATE FUNCTION public.wa_mark_read(_contact uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.whatsapp_contacts SET unread = 0 WHERE id = _contact AND public.is_member(organization_id);
$$;

CREATE FUNCTION public.wa_update_contact(_contact uuid, _changes jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.whatsapp_contacts; u uuid; cl uuid;
BEGIN
  SELECT * INTO c FROM public.whatsapp_contacts WHERE id = _contact;
  IF NOT FOUND OR NOT public.can_edit(c.organization_id) THEN RAISE EXCEPTION 'Conversa não encontrada.' USING ERRCODE = '42501'; END IF;
  IF _changes ? 'assigned_to' THEN
    u := nullif(_changes->>'assigned_to', '')::uuid;
    PERFORM public.assert_member_of(c.organization_id, u, 'O responsável');
    UPDATE public.whatsapp_contacts SET assigned_to = u WHERE id = c.id;
    IF u IS NOT NULL AND u IS DISTINCT FROM auth.uid() THEN
      PERFORM public.notify(c.organization_id, u, 'Conversa de WhatsApp atribuída a você', coalesce(nullif(c.name, ''), '+' || c.wa_id) || ' — por ' || public.actor_name(), '/whatsapp?c=' || c.id);
    END IF;
  END IF;
  IF _changes ? 'status' THEN
    IF _changes->>'status' NOT IN ('aberta','resolvida') THEN RAISE EXCEPTION 'Situação inválida.'; END IF;
    UPDATE public.whatsapp_contacts SET status = _changes->>'status', unread = CASE WHEN _changes->>'status' = 'resolvida' THEN 0 ELSE unread END WHERE id = c.id;
  END IF;
  IF _changes ? 'client_id' THEN
    cl := nullif(_changes->>'client_id', '')::uuid;
    IF cl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = cl AND organization_id = c.organization_id) THEN RAISE EXCEPTION 'Cliente não encontrado.'; END IF;
    UPDATE public.whatsapp_contacts SET client_id = cl WHERE id = c.id;
  END IF;
  IF _changes ? 'name' THEN
    UPDATE public.whatsapp_contacts SET name = left(trim(coalesce(_changes->>'name', '')), 150) WHERE id = c.id;
  END IF;
END $$;

-- vira negócio no CRM (com o histórico da conversa no resumo)
CREATE FUNCTION public.wa_create_deal(_contact uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.whatsapp_contacts; _deal uuid; resumo text;
BEGIN
  SELECT * INTO c FROM public.whatsapp_contacts WHERE id = _contact;
  IF NOT FOUND OR NOT public.can_edit(c.organization_id) THEN RAISE EXCEPTION 'Conversa não encontrada.' USING ERRCODE = '42501'; END IF;
  IF c.deal_id IS NOT NULL THEN RETURN c.deal_id; END IF;
  SELECT string_agg(CASE WHEN direction = 'entrada' THEN 'Cliente: ' ELSE 'Agência: ' END || body, E'\n' ORDER BY sent_at) INTO resumo
    FROM (SELECT * FROM public.whatsapp_messages WHERE contact_id = c.id AND body <> '' ORDER BY sent_at DESC LIMIT 10) x;
  _deal := public.create_deal(c.organization_id, jsonb_build_object(
    'title', 'WhatsApp: ' || coalesce(nullif(c.name, ''), '+' || c.wa_id), 'company', coalesce(nullif(c.name, ''), '+' || c.wa_id),
    'contact_name', c.name, 'phone', '+' || c.wa_id, 'source', 'WhatsApp', 'client_id', c.client_id, 'owner_id', coalesce(c.assigned_to, auth.uid()),
    'description', left(coalesce(resumo, ''), 5000)));
  UPDATE public.whatsapp_contacts SET deal_id = _deal WHERE id = c.id;
  RETURN _deal;
END $$;

CREATE FUNCTION public.wa_media_info(_msg uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('org', organization_id, 'media_id', media_id, 'mime', media_mime, 'arquivo', file_name)
    FROM public.whatsapp_messages WHERE id = _msg AND media_id IS NOT NULL AND public.is_member(organization_id);
$$;

-- histórico no cliente 360 e evento para webhooks de saída
CREATE OR REPLACE FUNCTION public.webhook_events() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['tarefa_criada','tarefa_etapa','negocio_etapa','criativo_etapa','demanda_recebida','proposta_aceita',
               'lancamento_pago','contrato_assinado','lead_recebido','whatsapp_recebido','teste'];
$$;

-- ---------------------------------------------------------------------
-- Permissões e tempo real
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.wa_digits(text), public.wa_key(text), public.wa_configure(uuid, text, text, text, text, text, text, boolean),
  public.wa_disconnect(uuid), public.wa_status(uuid), public.wa_credentials(uuid), public.wa_verify(uuid, text), public.wa_status_rank(text),
  public.wa_apply_status(text, text, text), public.wa_ingest(uuid, text, jsonb, jsonb), public.wa_contact_open(uuid, text, text, uuid),
  public.wa_send_prepare(uuid, text, uuid, text[]), public.wa_send_result(uuid, text, text), public.wa_mark_read(uuid),
  public.wa_update_contact(uuid, jsonb), public.wa_create_deal(uuid), public.wa_media_info(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wa_digits(text), public.wa_key(text), public.wa_configure(uuid, text, text, text, text, text, text, boolean), public.wa_disconnect(uuid),
  public.wa_status(uuid), public.wa_contact_open(uuid, text, text, uuid), public.wa_send_prepare(uuid, text, uuid, text[]), public.wa_mark_read(uuid),
  public.wa_update_contact(uuid, jsonb), public.wa_create_deal(uuid), public.wa_media_info(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.wa_digits(text), public.wa_key(text), public.wa_credentials(uuid), public.wa_verify(uuid, text), public.wa_ingest(uuid, text, jsonb, jsonb),
  public.wa_send_result(uuid, text, text) TO service_role;
GRANT ALL ON public.whatsapp_accounts, public.whatsapp_contacts, public.whatsapp_messages, public.whatsapp_status_pending, public.whatsapp_templates,
  public.whatsapp_quick_replies TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.whatsapp_messages, public.whatsapp_contacts;
  END IF;
END $$;
