-- =====================================================================
-- DFTARGET ERP — Bloco 5: Cliente 360, cofre de senhas e Portal do Cliente
--  * visão 360 do cliente (relacionamento, projetos, entregas, aprovações, financeiro p/ quem pode)
--  * cofre de senhas: segredo no Supabase Vault (criptografado com chave fora do banco); revelar exige
--    permissão e fica registrado; senha "restrita" só o administrador revela
--  * portal do cliente: contatos do cliente com login próprio, SEM serem membros da agência;
--    veem só os próprios projetos, aprovações, propostas, formulários, financeiro (se a agência liberar) e conversa
--  * regras de resposta (prazo em horas) e privacidade da equipe (nome da pessoa ou só da agência)
-- =====================================================================

ALTER TABLE public.organizations
  ADD COLUMN portal_show_member_names boolean NOT NULL DEFAULT false,
  ADD COLUMN portal_response_hours integer NOT NULL DEFAULT 24 CHECK (portal_response_hours BETWEEN 1 AND 720),
  ADD COLUMN portal_show_finance boolean NOT NULL DEFAULT false;
GRANT UPDATE (portal_show_member_names, portal_response_hours, portal_show_finance) ON public.organizations TO authenticated;

ALTER TABLE public.forms ADD COLUMN portal_visible boolean NOT NULL DEFAULT false;
GRANT INSERT (portal_visible) ON public.forms TO authenticated;
GRANT UPDATE (portal_visible) ON public.forms TO authenticated;

-- ---------------------------------------------------------------------
-- Cofre de senhas
-- ---------------------------------------------------------------------
CREATE TABLE public.client_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  service text NOT NULL CHECK (length(trim(service)) BETWEEN 1 AND 100),
  url text NOT NULL DEFAULT '' CHECK (url = '' OR url ~ '^https?://\S+$'),
  username text NOT NULL DEFAULT '' CHECK (length(username) <= 200),
  secret_id uuid,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  restricted boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_revealed_at timestamptz,
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX client_credentials_idx ON public.client_credentials(client_id);

CREATE TABLE public.credential_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  credential_id uuid,
  client_id uuid,
  service text NOT NULL DEFAULT '',
  user_id uuid,
  actor_name text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (action IN ('criou','alterou','revelou','excluiu')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX credential_access_idx ON public.credential_access_log(organization_id, created_at DESC);
CREATE TRIGGER credential_access_immutable BEFORE UPDATE ON public.credential_access_log FOR EACH ROW EXECUTE FUNCTION public.reject_change();

CREATE FUNCTION public.log_credential(_c public.client_credentials, _action text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.credential_access_log(organization_id, credential_id, client_id, service, user_id, actor_name, action)
  VALUES (_c.organization_id, _c.id, _c.client_id, _c.service, auth.uid(), public.actor_name(), _action);
$$;

-- quem pode guardar e revelar senhas: administrador e editor (restrita: só administrador)
CREATE FUNCTION public.can_vault(_org uuid, _restricted boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN _restricted THEN public.is_org_admin(_org) ELSE public.can_edit(_org) END;
$$;

CREATE FUNCTION public.credential_save(_org uuid, _client uuid, _id uuid, _service text, _url text, _username text, _secret text, _notes text, _restricted boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
DECLARE c public.client_credentials;
BEGIN
  IF NOT public.can_vault(_org, coalesce(_restricted, false)) THEN RAISE EXCEPTION 'Sem permissão para o cofre de senhas.' USING ERRCODE = '42501'; END IF;
  IF _secret IS NOT NULL AND length(_secret) > 2000 THEN RAISE EXCEPTION 'Senha longa demais.' USING ERRCODE = '22023'; END IF;
  IF _id IS NULL THEN
    INSERT INTO public.client_credentials(organization_id, client_id, service, url, username, notes, restricted, created_by)
    VALUES (_org, _client, trim(coalesce(_service, '')), trim(coalesce(_url, '')), trim(coalesce(_username, '')), coalesce(_notes, ''), coalesce(_restricted, false), auth.uid())
    RETURNING * INTO c;
    IF coalesce(_secret, '') <> '' THEN
      UPDATE public.client_credentials SET secret_id = vault.create_secret(_secret, 'cred_' || c.id::text, 'DFTARGET cofre') WHERE id = c.id RETURNING * INTO c;
    END IF;
    PERFORM public.log_credential(c, 'criou');
  ELSE
    SELECT * INTO c FROM public.client_credentials WHERE id = _id AND organization_id = _org FOR UPDATE;
    IF NOT FOUND OR NOT public.can_vault(_org, c.restricted) THEN RAISE EXCEPTION 'Sem permissão para esta senha.' USING ERRCODE = '42501'; END IF;
    UPDATE public.client_credentials SET service = trim(coalesce(_service, '')), url = trim(coalesce(_url, '')), username = trim(coalesce(_username, '')),
      notes = coalesce(_notes, ''), restricted = coalesce(_restricted, false), updated_at = now() WHERE id = _id RETURNING * INTO c;
    IF _secret IS NOT NULL THEN
      IF c.secret_id IS NULL THEN
        UPDATE public.client_credentials SET secret_id = vault.create_secret(_secret, 'cred_' || c.id::text, 'DFTARGET cofre') WHERE id = c.id RETURNING * INTO c;
      ELSE
        PERFORM vault.update_secret(c.secret_id, _secret);
      END IF;
    END IF;
    PERFORM public.log_credential(c, 'alterou');
  END IF;
  RETURN c.id;
END $$;

CREATE FUNCTION public.credential_reveal(_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
DECLARE c public.client_credentials; s text;
BEGIN
  SELECT * INTO c FROM public.client_credentials WHERE id = _id;
  IF NOT FOUND OR NOT public.can_vault(c.organization_id, c.restricted) THEN RAISE EXCEPTION 'Sem permissão para ver esta senha.' USING ERRCODE = '42501'; END IF;
  IF c.secret_id IS NULL THEN RETURN ''; END IF;
  SELECT decrypted_secret INTO s FROM vault.decrypted_secrets WHERE id = c.secret_id;
  UPDATE public.client_credentials SET last_revealed_at = now() WHERE id = _id;
  PERFORM public.log_credential(c, 'revelou');
  RETURN coalesce(s, '');
END $$;

CREATE FUNCTION public.credential_delete(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
DECLARE c public.client_credentials;
BEGIN
  SELECT * INTO c FROM public.client_credentials WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_vault(c.organization_id, c.restricted) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  PERFORM public.log_credential(c, 'excluiu');
  DELETE FROM public.client_credentials WHERE id = _id;
  IF c.secret_id IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = c.secret_id; END IF;
END $$;

-- ---------------------------------------------------------------------
-- Portal do cliente
-- ---------------------------------------------------------------------
CREATE TABLE public.client_portal_users (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 150),
  email text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, user_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX client_portal_users_user_idx ON public.client_portal_users(user_id);

CREATE TABLE public.client_portal_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  email text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 150),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX client_portal_invites_uni ON public.client_portal_invites(client_id, lower(email));

CREATE FUNCTION public.portal_client_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT client_id FROM public.client_portal_users WHERE user_id = auth.uid() AND active;
$$;
CREATE FUNCTION public.is_portal_client(_client uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.client_portal_users WHERE user_id = auth.uid() AND client_id = _client AND active);
$$;

CREATE FUNCTION public.portal_invite(_client uuid, _email text, _name text DEFAULT '') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cl public.clients; _uid uuid; _mail text := lower(trim(coalesce(_email, '')));
BEGIN
  SELECT * INTO cl FROM public.clients WHERE id = _client;
  IF NOT FOUND OR NOT public.can_edit(cl.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido.' USING ERRCODE = '22023'; END IF;
  SELECT id INTO _uid FROM auth.users WHERE lower(email) = _mail;
  IF _uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = _uid) THEN
    RAISE EXCEPTION 'Este e-mail é de alguém da equipe de uma agência; use outro e-mail para o portal.' USING ERRCODE = '22023';
  END IF;
  IF _uid IS NOT NULL THEN
    INSERT INTO public.client_portal_users(organization_id, client_id, user_id, name, email) VALUES (cl.organization_id, cl.id, _uid, left(trim(coalesce(_name, '')), 150), _mail)
    ON CONFLICT (client_id, user_id) DO UPDATE SET active = true, name = coalesce(nullif(EXCLUDED.name, ''), client_portal_users.name);
    RETURN 'adicionado';
  END IF;
  INSERT INTO public.client_portal_invites(organization_id, client_id, email, name, created_by) VALUES (cl.organization_id, cl.id, _mail, left(trim(coalesce(_name, '')), 150), auth.uid())
  ON CONFLICT (client_id, lower(email)) DO UPDATE SET name = EXCLUDED.name;
  RETURN 'convidado';
END $$;

CREATE FUNCTION public.accept_portal_invites() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _mail text; n integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RETURN 0; END IF;
  SELECT lower(email) INTO _mail FROM auth.users WHERE id = auth.uid();
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid()) THEN RETURN 0; END IF; -- equipe não vira cliente
  INSERT INTO public.client_portal_users(organization_id, client_id, user_id, name, email)
  SELECT i.organization_id, i.client_id, auth.uid(), i.name, _mail FROM public.client_portal_invites i WHERE lower(i.email) = _mail
  ON CONFLICT (client_id, user_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.client_portal_invites WHERE lower(email) = _mail;
  RETURN n;
END $$;

-- membro da equipe da agência nunca tem acesso de portal (evita misturar papéis)
CREATE FUNCTION public.portal_users_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'Membro da equipe não pode ser usuário do portal.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_users_before BEFORE INSERT ON public.client_portal_users FOR EACH ROW EXECUTE FUNCTION public.portal_users_before();

CREATE TABLE public.portal_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  author_id uuid REFERENCES auth.users(id),
  author_kind text NOT NULL CHECK (author_kind IN ('cliente','equipe')),
  author_name text NOT NULL DEFAULT '',
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_by_team_at timestamptz,
  read_by_client_at timestamptz,
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX portal_messages_idx ON public.portal_messages(client_id, created_at);

CREATE FUNCTION public.portal_messages_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.organizations; _nome text;
BEGIN
  SELECT * INTO o FROM public.organizations WHERE id = NEW.organization_id;
  NEW.author_id := auth.uid();
  NEW.body := trim(NEW.body);
  NEW.read_by_team_at := NULL; NEW.read_by_client_at := NULL;
  IF public.is_member(NEW.organization_id) THEN
    NEW.author_kind := 'equipe';
    _nome := split_part(public.actor_name(), ' ', 1);
    NEW.author_name := CASE WHEN o.portal_show_member_names THEN _nome || ' · ' || o.name ELSE o.name END;
    NEW.read_by_team_at := now();
  ELSIF public.is_portal_client(NEW.client_id) THEN
    NEW.author_kind := 'cliente';
    NEW.author_name := coalesce((SELECT nullif(name, '') FROM public.client_portal_users WHERE client_id = NEW.client_id AND user_id = auth.uid()), 'Cliente');
    NEW.read_by_client_at := now();
  ELSE
    RAISE EXCEPTION 'Sem acesso a esta conversa.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER portal_messages_before BEFORE INSERT ON public.portal_messages FOR EACH ROW EXECUTE FUNCTION public.portal_messages_before();

CREATE FUNCTION public.portal_mark_read(_client uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _org uuid;
BEGIN
  SELECT organization_id INTO _org FROM public.clients WHERE id = _client;
  IF public.is_member(_org) THEN
    UPDATE public.portal_messages SET read_by_team_at = now() WHERE client_id = _client AND author_kind = 'cliente' AND read_by_team_at IS NULL;
  ELSIF public.is_portal_client(_client) THEN
    UPDATE public.portal_messages SET read_by_client_at = now() WHERE client_id = _client AND author_kind = 'equipe' AND read_by_client_at IS NULL;
  ELSE
    RAISE EXCEPTION 'Sem acesso.' USING ERRCODE = '42501';
  END IF;
END $$;

-- Caixa da agência: conversas com mensagem do cliente aguardando resposta (e se passou do prazo).
CREATE FUNCTION public.portal_inbox(_org uuid) RETURNS TABLE (client_id uuid, company text, ultima_cliente timestamptz, ultima_equipe timestamptz, nao_lidas integer, aguardando_horas numeric, atrasada boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.id, c.company,
         max(m.created_at) FILTER (WHERE m.author_kind = 'cliente'),
         max(m.created_at) FILTER (WHERE m.author_kind = 'equipe'),
         count(*) FILTER (WHERE m.author_kind = 'cliente' AND m.read_by_team_at IS NULL)::int,
         CASE WHEN max(m.created_at) FILTER (WHERE m.author_kind = 'cliente') > coalesce(max(m.created_at) FILTER (WHERE m.author_kind = 'equipe'), '-infinity')
              THEN round(extract(epoch FROM now() - max(m.created_at) FILTER (WHERE m.author_kind = 'cliente')) / 3600, 1) END,
         coalesce(max(m.created_at) FILTER (WHERE m.author_kind = 'cliente') > coalesce(max(m.created_at) FILTER (WHERE m.author_kind = 'equipe'), '-infinity')
           AND now() - max(m.created_at) FILTER (WHERE m.author_kind = 'cliente') > make_interval(hours => (SELECT portal_response_hours FROM public.organizations WHERE id = _org)), false)
    FROM public.portal_messages m JOIN public.clients c ON c.id = m.client_id
   WHERE m.organization_id = _org AND public.is_member(_org)
   GROUP BY c.id, c.company;
$$;

-- Tudo o que o cliente vê no portal
CREATE FUNCTION public.portal_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Faça login.' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
    'client_id', cl.id, 'org_id', cl.organization_id, 'empresa', cl.company,
    'agencia', o.name, 'prazo_resposta_horas', o.portal_response_hours,
    'projetos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.name, 'situacao', p.status, 'entrega', p.due_date,
        'progresso', (SELECT CASE WHEN count(*) > 0 THEN round(100.0 * count(*) FILTER (WHERE stage = 'concluida') / count(*)) ELSE 0 END FROM public.tasks t WHERE t.project_id = p.id),
        'fases', coalesce((SELECT jsonb_agg(jsonb_build_object('nome', f.name, 'inicio', f.start_date, 'fim', f.due_date) ORDER BY f.position) FROM public.project_phases f WHERE f.project_id = p.id), '[]'))
        ORDER BY p.created_at DESC) FROM public.projects p WHERE p.client_id = cl.id AND p.status <> 'cancelado'), '[]'),
    'aprovacoes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.name, 'formato', c.format, 'plataforma', c.platform, 'publicacao', c.publish_at, 'prazo', c.approval_due,
        'versao', (SELECT jsonb_build_object('id', v.id, 'numero', v.number, 'legenda', v.caption, 'titulo', v.headline, 'cta', v.cta, 'link', v.link_url,
                    'arquivos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.name, 'tipo', a.mime_type, 'caminho', a.storage_path) ORDER BY a.position) FROM public.creative_files a WHERE a.version_id = v.id), '[]'))
                   FROM public.creative_versions v WHERE v.creative_id = c.id AND v.number = c.current_version))
        ORDER BY c.approval_due NULLS LAST) FROM public.creatives c WHERE c.client_id = cl.id AND c.status = 'aguardando_cliente'), '[]'),
    'entregas', coalesce((SELECT jsonb_agg(jsonb_build_object('nome', c.name, 'situacao', c.status, 'publicado_em', c.published_at, 'link', c.published_url) ORDER BY c.updated_at DESC)
        FROM (SELECT * FROM public.creatives WHERE client_id = cl.id AND status IN ('aprovado','agendado','publicado') ORDER BY updated_at DESC LIMIT 30) c), '[]'),
    'propostas', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.number, 'titulo', p.title, 'situacao', p.status, 'validade', p.valid_until,
        'total_pontual', p.total_once, 'total_mensal', p.total_monthly, 'documento', public.proposal_document(p.id)) ORDER BY p.number DESC)
        FROM public.proposals p WHERE p.client_id = cl.id AND p.status IN ('enviada','visualizada','aceita')), '[]'),
    'formularios', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.name, 'descricao', f.description, 'campos', f.fields) ORDER BY f.name)
        FROM public.forms f WHERE f.organization_id = cl.organization_id AND f.portal_visible AND f.active), '[]'),
    'financeiro', CASE WHEN o.portal_show_finance THEN coalesce((SELECT jsonb_agg(jsonb_build_object('descricao', e.description, 'valor', e.amount, 'vencimento', e.due_date, 'pago_em', e.paid_date) ORDER BY e.due_date DESC)
        FROM (SELECT * FROM public.finance_entries WHERE client_id = cl.id AND kind = 'receita' ORDER BY due_date DESC LIMIT 24) e), '[]') END,
    'nao_lidas', (SELECT count(*) FROM public.portal_messages m WHERE m.client_id = cl.id AND m.author_kind = 'equipe' AND m.read_by_client_at IS NULL)
  ) ORDER BY cl.company)
  FROM public.clients cl JOIN public.organizations o ON o.id = cl.organization_id
  WHERE cl.id IN (SELECT public.portal_client_ids())), '[]');
END $$;

CREATE FUNCTION public.portal_creative_decide(_creative uuid, _decision text, _comment text DEFAULT '') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.creatives; _v uuid; _nome text;
BEGIN
  SELECT * INTO c FROM public.creatives WHERE id = _creative FOR UPDATE;
  IF NOT FOUND OR NOT public.is_portal_client(c.client_id) THEN RAISE EXCEPTION 'Sem acesso a este material.' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'aguardando_cliente' THEN RAISE EXCEPTION 'Este material não está aguardando sua aprovação.' USING ERRCODE = '22023'; END IF;
  IF _decision NOT IN ('aprovado','ajustes','reprovado') THEN RAISE EXCEPTION 'Decisão inválida.' USING ERRCODE = '22023'; END IF;
  IF _decision <> 'aprovado' AND length(trim(coalesce(_comment, ''))) = 0 THEN RAISE EXCEPTION 'Conte o que precisa mudar.' USING ERRCODE = '22023'; END IF;
  SELECT id INTO _v FROM public.creative_versions WHERE creative_id = c.id AND number = c.current_version;
  IF EXISTS (SELECT 1 FROM public.creative_reviews WHERE version_id = _v AND stage = 'cliente') THEN RAISE EXCEPTION 'Esta versão já foi respondida.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(nullif(name, ''), email) INTO _nome FROM public.client_portal_users WHERE client_id = c.client_id AND user_id = auth.uid();
  INSERT INTO public.creative_reviews(organization_id, creative_id, version_id, stage, decision, comment, reviewer_name)
  VALUES (c.organization_id, c.id, _v, 'cliente', _decision, left(trim(coalesce(_comment, '')), 5000), coalesce(_nome, 'Cliente') || ' (portal)');
  UPDATE public.creatives SET status = _decision WHERE id = c.id;
  RETURN _decision;
END $$;

CREATE FUNCTION public.portal_proposal_accept(_proposal uuid, _document text DEFAULT '') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.proposals; _nome text;
BEGIN
  SELECT * INTO p FROM public.proposals WHERE id = _proposal FOR UPDATE;
  IF NOT FOUND OR p.client_id IS NULL OR NOT public.is_portal_client(p.client_id) THEN RAISE EXCEPTION 'Sem acesso a esta proposta.' USING ERRCODE = '42501'; END IF;
  IF p.status NOT IN ('enviada','visualizada') THEN RAISE EXCEPTION 'Esta proposta já foi respondida.' USING ERRCODE = '22023'; END IF;
  IF p.valid_until < public.sp_today() THEN RAISE EXCEPTION 'A proposta expirou.' USING ERRCODE = '22023'; END IF;
  SELECT coalesce(nullif(name, ''), email) INTO _nome FROM public.client_portal_users WHERE client_id = p.client_id AND user_id = auth.uid();
  PERFORM set_config('app.sistema', 'on', true);
  UPDATE public.proposals SET status = 'aceita', accepted_at = now(), accepted_name = left(_nome || ' (portal)', 150), accepted_document = left(trim(coalesce(_document, '')), 30),
    accepted_ip = 'portal:' || auth.uid()::text, accepted_hash = encode(sha256(convert_to(public.proposal_document(p.id)::text, 'UTF8')), 'hex')
  WHERE id = p.id;
  PERFORM set_config('app.sistema', '', true);
  PERFORM public.log_proposal(p.organization_id, p.id, 'Proposta aceita pelo portal por ' || _nome, _nome);
  PERFORM public.proposal_convert(p.id);
END $$;

CREATE FUNCTION public.portal_form_submit(_client uuid, _form uuid, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE fm public.forms; _ans jsonb; _id uuid; u public.client_portal_users;
BEGIN
  SELECT * INTO u FROM public.client_portal_users WHERE client_id = _client AND user_id = auth.uid() AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sem acesso.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO fm FROM public.forms WHERE id = _form AND organization_id = u.organization_id AND portal_visible AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Formulário indisponível.' USING ERRCODE = '22023'; END IF;
  _ans := public.validate_form_answers(fm.fields, _answers);
  INSERT INTO public.form_submissions(organization_id, form_id, client_id, answers, form_snapshot, submitter_name, submitter_email, ip)
  VALUES (fm.organization_id, fm.id, _client, _ans, fm.fields, u.name, u.email, 'portal') RETURNING id INTO _id;
  IF fm.creates_task THEN
    PERFORM set_config('app.sistema', 'on', true);
    PERFORM public.submission_create_task(_id);
    PERFORM set_config('app.sistema', '', true);
  END IF;
  RETURN jsonb_build_object('mensagem', fm.thank_you);
END $$;

-- ---------------------------------------------------------------------
-- Visão 360 do cliente (para a equipe)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.client_overview(_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE cl public.clients; fin boolean; r jsonb;
BEGIN
  SELECT * INTO cl FROM public.clients WHERE id = _client;
  IF NOT FOUND OR NOT public.is_member(cl.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  fin := public.can_finance(cl.organization_id);
  SELECT jsonb_build_object(
    'projetos', (SELECT count(*) FROM public.projects WHERE client_id = _client AND status NOT IN ('concluido','cancelado')),
    'tarefas_abertas', (SELECT count(*) FROM public.tasks t JOIN public.projects p ON p.id = t.project_id WHERE p.client_id = _client AND t.stage <> 'concluida'),
    'tarefas_atrasadas', (SELECT count(*) FROM public.tasks t JOIN public.projects p ON p.id = t.project_id WHERE p.client_id = _client AND t.stage <> 'concluida' AND t.due_date < public.sp_today()),
    'criativos_cliente', (SELECT count(*) FROM public.creatives WHERE client_id = _client AND status = 'aguardando_cliente'),
    'aprovados_primeira', (SELECT count(*) FROM (SELECT DISTINCT ON (creative_id) decision FROM public.creative_reviews WHERE stage = 'cliente' AND creative_id IN (SELECT id FROM public.creatives WHERE client_id = _client) ORDER BY creative_id, created_at) x WHERE decision = 'aprovado'),
    'decididos', (SELECT count(DISTINCT creative_id) FROM public.creative_reviews WHERE stage = 'cliente' AND creative_id IN (SELECT id FROM public.creatives WHERE client_id = _client)),
    'horas_mes', (SELECT coalesce(sum(minutes), 0) FROM public.time_entries WHERE client_id = _client AND started_at >= date_trunc('month', now())),
    'portal_usuarios', (SELECT count(*) FROM public.client_portal_users WHERE client_id = _client AND active),
    'financeiro', CASE WHEN fin THEN jsonb_build_object(
        'mrr', (SELECT coalesce(sum(amount), 0) FROM public.contracts WHERE client_id = _client AND kind = 'mensal' AND cancelled_at IS NULL AND (end_date IS NULL OR end_date >= public.sp_today())),
        'recebido_12m', (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries WHERE client_id = _client AND kind = 'receita' AND paid_date >= public.sp_today() - 365),
        'em_aberto', (SELECT coalesce(sum(amount), 0) FROM public.finance_entries WHERE client_id = _client AND kind = 'receita' AND paid_date IS NULL),
        'vencido', (SELECT coalesce(sum(amount), 0) FROM public.finance_entries WHERE client_id = _client AND kind = 'receita' AND paid_date IS NULL AND due_date < public.sp_today())) END,
    'linha_do_tempo', (SELECT coalesce(jsonb_agg(u.x ORDER BY u.x->>'em' DESC), '[]') FROM (SELECT t.x FROM (
      SELECT jsonb_build_object('em', created_at, 'tipo', 'negocio', 'texto', 'Negócio criado: ' || title) x FROM public.crm_deals WHERE client_id = _client OR id = cl.origin_deal_id
      UNION ALL SELECT jsonb_build_object('em', won_at, 'tipo', 'negocio', 'texto', 'Venda ganha: ' || title || ' · ' || public.money_text(value)) FROM public.crm_deals WHERE (client_id = _client OR id = cl.origin_deal_id) AND won_at IS NOT NULL
      UNION ALL SELECT jsonb_build_object('em', coalesce(accepted_at, rejected_at, sent_at, created_at), 'tipo', 'proposta', 'texto', 'Proposta nº ' || number || ' ' || lower(public.proposal_status_label(status)) || ': ' || title) FROM public.proposals WHERE client_id = _client
      UNION ALL SELECT jsonb_build_object('em', created_at, 'tipo', 'projeto', 'texto', 'Projeto iniciado: ' || name) FROM public.projects WHERE client_id = _client
      UNION ALL SELECT jsonb_build_object('em', completed_at, 'tipo', 'projeto', 'texto', 'Projeto concluído: ' || name) FROM public.projects WHERE client_id = _client AND completed_at IS NOT NULL
      UNION ALL SELECT jsonb_build_object('em', r.created_at, 'tipo', 'aprovacao', 'texto', 'Cliente ' || lower(public.decision_label(r.decision)) || ': ' || c.name || CASE WHEN r.comment <> '' THEN ' — ' || left(r.comment, 120) ELSE '' END)
        FROM public.creative_reviews r JOIN public.creatives c ON c.id = r.creative_id WHERE c.client_id = _client AND r.stage = 'cliente'
      UNION ALL SELECT jsonb_build_object('em', c.published_at, 'tipo', 'entrega', 'texto', 'Publicado: ' || c.name) FROM public.creatives c WHERE c.client_id = _client AND c.published_at IS NOT NULL
      UNION ALL SELECT jsonb_build_object('em', s.created_at, 'tipo', 'demanda', 'texto', 'Formulário respondido: ' || f.name) FROM public.form_submissions s JOIN public.forms f ON f.id = s.form_id WHERE s.client_id = _client
      UNION ALL SELECT jsonb_build_object('em', created_at, 'tipo', 'contrato', 'texto', 'Contrato ' || kind || ': ' || title || CASE WHEN cancelled_at IS NOT NULL THEN ' (cancelado)' ELSE '' END) FROM public.contracts WHERE client_id = _client AND fin
      ) t WHERE t.x->>'em' IS NOT NULL ORDER BY t.x->>'em' DESC LIMIT 100) u)
  ) INTO r;
  RETURN r;
END $$;

-- ---------------------------------------------------------------------
-- Armazenamento: portal lê os arquivos dos criativos aguardando o cliente
-- ---------------------------------------------------------------------
CREATE FUNCTION public.portal_can_read_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.creative_files f JOIN public.creatives c ON c.id = f.creative_id
     WHERE f.storage_path = _path AND c.client_id IN (SELECT public.portal_client_ids()));
$$;
GRANT EXECUTE ON FUNCTION public.portal_can_read_file(text) TO authenticated;
CREATE POLICY criativos_portal_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'criativos' AND public.portal_can_read_file(name));

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.client_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credential_access_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_portal_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_portal_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_credentials, public.credential_access_log, public.client_portal_users, public.client_portal_invites, public.portal_messages FROM anon, authenticated;
GRANT ALL ON public.client_credentials, public.credential_access_log, public.client_portal_users, public.client_portal_invites, public.portal_messages TO service_role;

-- a referência ao segredo nunca sai; o resto só para quem pode usar o cofre
GRANT SELECT (id, organization_id, client_id, service, url, username, notes, restricted, created_by, created_at, updated_at, last_revealed_at) ON public.client_credentials TO authenticated;
CREATE POLICY creds_read ON public.client_credentials FOR SELECT TO authenticated USING (public.can_edit(organization_id));
GRANT SELECT ON public.credential_access_log TO authenticated;
CREATE POLICY creds_log_read ON public.credential_access_log FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT ON public.client_portal_users, public.client_portal_invites TO authenticated;
GRANT UPDATE (active, name) ON public.client_portal_users TO authenticated;
GRANT DELETE ON public.client_portal_invites TO authenticated;
CREATE POLICY pusers_read ON public.client_portal_users FOR SELECT TO authenticated USING (public.is_member(organization_id) OR user_id = auth.uid());
CREATE POLICY pusers_update ON public.client_portal_users FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY pinv_read ON public.client_portal_invites FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY pinv_delete ON public.client_portal_invites FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT ON public.portal_messages TO authenticated;
GRANT INSERT (organization_id, client_id, body) ON public.portal_messages TO authenticated;
CREATE POLICY pmsg_read ON public.portal_messages FOR SELECT TO authenticated USING (public.is_member(organization_id) OR public.is_portal_client(client_id));
CREATE POLICY pmsg_insert ON public.portal_messages FOR INSERT TO authenticated WITH CHECK (public.is_member(organization_id) OR public.is_portal_client(client_id));

-- o cliente do portal enxerga o nome do próprio cliente (para o cabeçalho)
CREATE POLICY clients_portal_read ON public.clients FOR SELECT TO authenticated USING (id IN (SELECT public.portal_client_ids()));

REVOKE ALL ON FUNCTION public.log_credential(public.client_credentials, text), public.can_vault(uuid, boolean),
  public.credential_save(uuid, uuid, uuid, text, text, text, text, text, boolean), public.credential_reveal(uuid), public.credential_delete(uuid),
  public.portal_client_ids(), public.is_portal_client(uuid), public.portal_invite(uuid, text, text), public.accept_portal_invites(), public.portal_users_before(),
  public.portal_messages_before(), public.portal_mark_read(uuid), public.portal_inbox(uuid), public.portal_overview(), public.portal_creative_decide(uuid, text, text),
  public.portal_proposal_accept(uuid, text), public.portal_form_submit(uuid, uuid, jsonb), public.client_overview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_vault(uuid, boolean), public.credential_save(uuid, uuid, uuid, text, text, text, text, text, boolean), public.credential_reveal(uuid), public.credential_delete(uuid),
  public.portal_client_ids(), public.is_portal_client(uuid), public.portal_invite(uuid, text, text), public.accept_portal_invites(), public.portal_mark_read(uuid), public.portal_inbox(uuid),
  public.portal_overview(), public.portal_creative_decide(uuid, text, text), public.portal_proposal_accept(uuid, text), public.portal_form_submit(uuid, uuid, jsonb), public.client_overview(uuid)
  TO authenticated;

-- tempo real da conversa do portal (só no Supabase)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.portal_messages;
  END IF;
END $$;
