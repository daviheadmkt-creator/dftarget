-- =====================================================================
-- DFTARGET ERP — Bloco 6: Comunicação e administração
--  * canal interno por cliente; tarefa criada a partir de mensagem; formulário enviado na conversa do portal
--  * histórico de edições/exclusões de mensagens (auditoria, só admin)
--  * departamentos (equipes) com responsável; tarefa pode pertencer a um departamento
--  * usuários convidados (freelancers): papel "convidado" NÃO é membro (não vê nada por padrão);
--    vê só as tarefas atribuídas a ele e os projetos liberados, e registra as próprias horas
--  * histórico de movimentações unificado e uso de armazenamento (admin)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Papel "convidado"
-- ---------------------------------------------------------------------
ALTER TABLE public.organization_members DROP CONSTRAINT organization_members_role_check;
ALTER TABLE public.organization_members ADD CONSTRAINT organization_members_role_check CHECK (role IN ('admin','editor','financeiro','revisor','convidado'));
ALTER TABLE public.organization_invites DROP CONSTRAINT organization_invites_role_check;
ALTER TABLE public.organization_invites ADD CONSTRAINT organization_invites_role_check CHECK (role IN ('admin','editor','financeiro','revisor','convidado'));

-- membro = qualquer papel, exceto convidado (que só tem os acessos específicos abaixo)
CREATE OR REPLACE FUNCTION public.is_member(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.member_role(_org) <> 'convidado', false);
$$;
CREATE FUNCTION public.is_guest(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.member_role(_org) = 'convidado', false);
$$;

CREATE OR REPLACE FUNCTION public.invite_member(_org uuid, _email text, _role text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _target uuid; _mail text := lower(trim(coalesce(_email, '')));
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores gerenciam a equipe.' USING ERRCODE = '42501'; END IF;
  IF _role NOT IN ('admin','editor','financeiro','revisor','convidado') THEN RAISE EXCEPTION 'Papel inválido.' USING ERRCODE = '22023'; END IF;
  IF _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Informe um e-mail válido.' USING ERRCODE = '22023'; END IF;
  SELECT id INTO _target FROM auth.users WHERE lower(email) = _mail;
  IF _target IS NOT NULL AND EXISTS (SELECT 1 FROM public.client_portal_users WHERE user_id = _target) THEN
    RAISE EXCEPTION 'Este e-mail é de um contato de cliente (portal). Use outro e-mail para a equipe.' USING ERRCODE = '22023';
  END IF;
  IF _target IS NOT NULL THEN
    INSERT INTO public.organization_members(organization_id, user_id, role) VALUES (_org, _target, _role)
    ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role, active = true;
    INSERT INTO public.profiles(id) VALUES (_target) ON CONFLICT (id) DO NOTHING;
    PERFORM public.log_audit(_org, 'member', _target::text, 'added', jsonb_build_object('role', _role));
    RETURN 'adicionado';
  END IF;
  INSERT INTO public.organization_invites(organization_id, email, role, invited_by)
  VALUES (_org, _mail, _role, auth.uid())
  ON CONFLICT (organization_id, email) WHERE accepted_at IS NULL AND cancelled_at IS NULL DO UPDATE SET role = EXCLUDED.role;
  PERFORM public.log_audit(_org, 'invite', _mail, 'created', jsonb_build_object('role', _role));
  RETURN 'convidado';
END $$;

CREATE OR REPLACE FUNCTION public.update_member(_org uuid, _user uuid, _role text, _active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores gerenciam a equipe.' USING ERRCODE = '42501'; END IF;
  IF _role NOT IN ('admin','editor','financeiro','revisor','convidado') THEN RAISE EXCEPTION 'Papel inválido.' USING ERRCODE = '22023'; END IF;
  UPDATE public.organization_members SET role = _role, active = coalesce(_active, true)
  WHERE organization_id = _org AND user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membro não encontrado.' USING ERRCODE = '42501'; END IF;
  PERFORM public.log_audit(_org, 'member', _user::text, 'updated', jsonb_build_object('role', _role, 'active', _active));
END $$;

-- equipe visível também para o convidado (nomes, para saber com quem fala); e-mails seguem restritos
CREATE OR REPLACE FUNCTION public.organization_team(_org uuid)
RETURNS TABLE(user_id uuid, email text, role text, active boolean, display_name text, job_title text, avatar_url text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.user_id,
         CASE WHEN public.is_org_admin(_org) OR m.user_id = auth.uid() THEN u.email::text ELSE NULL END,
         m.role, m.active, coalesce(p.display_name, ''), coalesce(p.job_title, ''), coalesce(p.avatar_url, ''), m.created_at
  FROM public.organization_members m
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.organization_id = _org AND public.member_role(_org) IS NOT NULL
  ORDER BY m.active DESC, coalesce(nullif(p.display_name, ''), u.email::text);
$$;

-- o responsável pela tarefa pode ser membro ou convidado
CREATE OR REPLACE FUNCTION public.is_task_owner(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.owner_id = auth.uid() AND public.member_role(t.organization_id) IS NOT NULL);
$$;

CREATE TABLE public.project_guests (
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id) ON DELETE CASCADE
);
CREATE FUNCTION public.project_guests_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = NEW.organization_id AND user_id = NEW.user_id AND role = 'convidado') THEN
    RAISE EXCEPTION 'Só usuários convidados são liberados por projeto (a equipe já vê tudo).' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_guests_before BEFORE INSERT ON public.project_guests FOR EACH ROW EXECUTE FUNCTION public.project_guests_before();

CREATE FUNCTION public.guest_projects() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT g.project_id FROM public.project_guests g JOIN public.organization_members m ON m.organization_id = g.organization_id AND m.user_id = g.user_id
   WHERE g.user_id = auth.uid() AND m.active AND m.role = 'convidado';
$$;
CREATE FUNCTION public.guest_sees_task(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND public.is_guest(t.organization_id)
                 AND (t.owner_id = auth.uid() OR t.project_id IN (SELECT public.guest_projects())));
$$;

CREATE POLICY organizations_guest_read ON public.organizations FOR SELECT TO authenticated USING (public.is_guest(id));
CREATE POLICY projects_guest_read ON public.projects FOR SELECT TO authenticated USING (public.is_guest(organization_id) AND id IN (SELECT public.guest_projects()));
CREATE POLICY tasks_guest_read ON public.tasks FOR SELECT TO authenticated
  USING (public.is_guest(organization_id) AND (owner_id = auth.uid() OR project_id IN (SELECT public.guest_projects())));
CREATE POLICY tasks_guest_update ON public.tasks FOR UPDATE TO authenticated
  USING (public.is_guest(organization_id) AND owner_id = auth.uid()) WITH CHECK (public.is_guest(organization_id) AND owner_id = auth.uid());
CREATE POLICY checklist_guest_read ON public.task_checklist_items FOR SELECT TO authenticated USING (public.guest_sees_task(task_id));
CREATE POLICY task_history_guest_read ON public.task_history FOR SELECT TO authenticated USING (public.guest_sees_task(task_id));
CREATE POLICY labels_guest_read ON public.task_labels FOR SELECT TO authenticated USING (public.is_guest(organization_id));
CREATE POLICY label_links_guest_read ON public.task_label_links FOR SELECT TO authenticated USING (public.guest_sees_task(task_id));
CREATE POLICY phases_guest_read ON public.project_phases FOR SELECT TO authenticated USING (project_id IN (SELECT public.guest_projects()));
CREATE POLICY columns_guest_read ON public.task_columns FOR SELECT TO authenticated USING (project_id IN (SELECT public.guest_projects()));
CREATE POLICY time_guest_read ON public.time_entries FOR SELECT TO authenticated USING (public.is_guest(organization_id) AND user_id = auth.uid());
CREATE POLICY time_guest_insert ON public.time_entries FOR INSERT TO authenticated
  WITH CHECK (public.is_guest(organization_id) AND user_id = auth.uid()
    AND ((task_id IS NOT NULL AND public.guest_sees_task(task_id)) OR (task_id IS NULL AND (project_id IS NULL OR project_id IN (SELECT public.guest_projects())))));
CREATE POLICY time_guest_update ON public.time_entries FOR UPDATE TO authenticated
  USING (public.is_guest(organization_id) AND user_id = auth.uid()) WITH CHECK (public.is_guest(organization_id) AND user_id = auth.uid());
CREATE POLICY time_guest_delete ON public.time_entries FOR DELETE TO authenticated USING (public.is_guest(organization_id) AND user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.timer_start(_org uuid, _task uuid DEFAULT NULL, _project uuid DEFAULT NULL, _note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _fim timestamptz;
BEGIN
  IF NOT public.is_member(_org) AND NOT (public.is_guest(_org) AND (_task IS NULL OR public.guest_sees_task(_task))) THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.time_entries SET ended_at = greatest(now(), started_at + interval '1 millisecond')
   WHERE organization_id = _org AND user_id = auth.uid() AND ended_at IS NULL RETURNING ended_at INTO _fim;
  INSERT INTO public.time_entries(organization_id, user_id, task_id, project_id, started_at, note)
  VALUES (_org, auth.uid(), _task, CASE WHEN public.is_member(_org) THEN _project END, greatest(now(), coalesce(_fim, now())), left(coalesce(_note, ''), 500)) RETURNING id INTO _id;
  RETURN _id;
END $$;

GRANT SELECT, INSERT, DELETE ON public.project_guests TO authenticated;
ALTER TABLE public.project_guests ENABLE ROW LEVEL SECURITY;
CREATE POLICY pguests_read ON public.project_guests FOR SELECT TO authenticated USING (public.is_member(organization_id) OR user_id = auth.uid());
CREATE POLICY pguests_insert ON public.project_guests FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY pguests_delete ON public.project_guests FOR DELETE TO authenticated USING (public.can_edit(organization_id));

-- ---------------------------------------------------------------------
-- Departamentos
-- ---------------------------------------------------------------------
CREATE TABLE public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  color text NOT NULL DEFAULT 'primary' CHECK (color IN ('primary','success','warning','destructive','info','tile-1','tile-2','tile-3','tile-4','muted')),
  lead_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX departments_name_idx ON public.departments(organization_id, lower(trim(name)));
CREATE TABLE public.department_members (
  department_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (department_id, user_id),
  FOREIGN KEY (department_id, organization_id) REFERENCES public.departments(id, organization_id) ON DELETE CASCADE
);
CREATE FUNCTION public.departments_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_member_of(NEW.organization_id, NEW.lead_id, 'O responsável do departamento');
  RETURN NEW;
END $$;
CREATE FUNCTION public.department_members_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_member_of(NEW.organization_id, NEW.user_id, 'A pessoa');
  RETURN NEW;
END $$;
CREATE TRIGGER departments_before BEFORE INSERT OR UPDATE ON public.departments FOR EACH ROW EXECUTE FUNCTION public.departments_before();
CREATE TRIGGER department_members_before BEFORE INSERT ON public.department_members FOR EACH ROW EXECUTE FUNCTION public.department_members_before();

ALTER TABLE public.tasks ADD COLUMN department_id uuid,
  ADD CONSTRAINT tasks_department_fk FOREIGN KEY (department_id, organization_id) REFERENCES public.departments(id, organization_id) ON DELETE SET NULL (department_id);
GRANT INSERT (department_id) ON public.tasks TO authenticated;
GRANT UPDATE (department_id) ON public.tasks TO authenticated;

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.departments, public.department_members FROM anon, authenticated;
GRANT ALL ON public.departments, public.department_members, public.project_guests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.departments, public.department_members TO authenticated;
CREATE POLICY depts_read ON public.departments FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY depts_write ON public.departments FOR ALL TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY dmembers_read ON public.department_members FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY dmembers_write ON public.department_members FOR ALL TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));

-- ---------------------------------------------------------------------
-- Chat: canal por cliente, auditoria de edições, tarefa a partir de mensagem
-- ---------------------------------------------------------------------
ALTER TABLE public.chat_channels ADD COLUMN client_id uuid,
  ADD CONSTRAINT chat_channels_client_fk FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id) ON DELETE SET NULL (client_id);
CREATE UNIQUE INDEX chat_channels_client_idx ON public.chat_channels(organization_id, client_id) WHERE client_id IS NOT NULL;

CREATE FUNCTION public.chat_client_channel(_client uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cl public.clients; _id uuid; _n text; k integer := 1;
BEGIN
  SELECT * INTO cl FROM public.clients WHERE id = _client;
  IF NOT FOUND OR NOT public.is_member(cl.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT id INTO _id FROM public.chat_channels WHERE organization_id = cl.organization_id AND client_id = cl.id;
  IF _id IS NOT NULL THEN
    UPDATE public.chat_channels SET archived_at = NULL WHERE id = _id;
    RETURN _id;
  END IF;
  _n := left('cliente-' || trim(both '-' FROM regexp_replace(lower(translate(cl.company, 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g')), 36);
  WHILE EXISTS (SELECT 1 FROM public.chat_channels WHERE organization_id = cl.organization_id AND kind = 'canal' AND name = _n) LOOP
    k := k + 1; _n := left(_n, 33) || '-' || k;
  END LOOP;
  INSERT INTO public.chat_channels(organization_id, kind, name, topic, client_id, created_by)
  VALUES (cl.organization_id, 'canal', _n, 'Conversa interna da equipe sobre ' || cl.company, cl.id, auth.uid()) RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE TABLE public.chat_message_edits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  message_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('editou','apagou')),
  old_body text NOT NULL,
  old_attachment_name text,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_message_edits_idx ON public.chat_message_edits(organization_id, created_at DESC);
CREATE TRIGGER chat_message_edits_immutable BEFORE UPDATE ON public.chat_message_edits FOR EACH ROW EXECUTE FUNCTION public.reject_change();

CREATE FUNCTION public.chat_messages_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    INSERT INTO public.chat_message_edits(organization_id, message_id, channel_id, action, old_body, old_attachment_name, actor_id, actor_name)
    VALUES (OLD.organization_id, OLD.id, OLD.channel_id, 'apagou', OLD.body, OLD.attachment_name, auth.uid(), public.actor_name());
  ELSIF NEW.body <> OLD.body THEN
    INSERT INTO public.chat_message_edits(organization_id, message_id, channel_id, action, old_body, actor_id, actor_name)
    VALUES (OLD.organization_id, OLD.id, OLD.channel_id, 'editou', OLD.body, auth.uid(), public.actor_name());
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER chat_messages_audit AFTER UPDATE ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.chat_messages_audit();

CREATE FUNCTION public.chat_message_to_task(_message uuid, _title text, _owner uuid DEFAULT NULL, _due date DEFAULT NULL, _project uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.chat_messages; ch public.chat_channels; _t uuid; _autor text;
BEGIN
  SELECT * INTO m FROM public.chat_messages WHERE id = _message;
  IF NOT FOUND OR NOT public.can_read_channel(m.channel_id) THEN RAISE EXCEPTION 'Mensagem não encontrada.' USING ERRCODE = '42501'; END IF;
  IF NOT public.can_edit(m.organization_id) THEN RAISE EXCEPTION 'Só editores criam tarefas.' USING ERRCODE = '42501'; END IF;
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'A mensagem foi apagada.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO ch FROM public.chat_channels WHERE id = m.channel_id;
  SELECT coalesce(nullif(display_name, ''), 'membro') INTO _autor FROM public.profiles WHERE id = m.author_id;
  INSERT INTO public.tasks(organization_id, project_id, title, description, owner_id, due_date)
  VALUES (m.organization_id, _project, left(coalesce(nullif(trim(_title), ''), left(m.body, 120), 'Tarefa do chat'), 200),
    left('Criada a partir de mensagem de ' || coalesce(_autor, 'alguém') || CASE WHEN ch.kind = 'canal' THEN ' em #' || ch.name ELSE ' (conversa direta)' END || ':' || E'\n\n' || m.body, 5000),
    _owner, _due)
  RETURNING id INTO _t;
  INSERT INTO public.chat_messages(organization_id, channel_id, body)
  VALUES (m.organization_id, m.channel_id, '📌 Tarefa criada: ' || left(coalesce(nullif(trim(_title), ''), left(m.body, 120)), 200)
    || coalesce(' · responsável ' || (SELECT coalesce(nullif(display_name, ''), 'membro') FROM public.profiles WHERE id = _owner), '')
    || coalesce(' · prazo ' || to_char(_due, 'DD/MM/YYYY'), ''));
  RETURN _t;
END $$;

-- ---------------------------------------------------------------------
-- Portal: formulário enviado na conversa
-- ---------------------------------------------------------------------
ALTER TABLE public.portal_messages ADD COLUMN form_id uuid REFERENCES public.forms(id) ON DELETE SET NULL;
GRANT INSERT (form_id) ON public.portal_messages TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_messages_before() RETURNS trigger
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
    IF NEW.form_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.forms WHERE id = NEW.form_id AND organization_id = NEW.organization_id AND active) THEN
      RAISE EXCEPTION 'Formulário inválido.' USING ERRCODE = '22023';
    END IF;
  ELSIF public.is_portal_client(NEW.client_id) THEN
    NEW.author_kind := 'cliente';
    NEW.form_id := NULL;
    NEW.author_name := coalesce((SELECT nullif(name, '') FROM public.client_portal_users WHERE client_id = NEW.client_id AND user_id = auth.uid()), 'Cliente');
    NEW.read_by_client_at := now();
  ELSE
    RAISE EXCEPTION 'Sem acesso a esta conversa.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.portal_form(_client uuid, _form uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_portal_client(_client) THEN RAISE EXCEPTION 'Sem acesso.' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object('id', f.id, 'nome', f.name, 'descricao', f.description, 'campos', f.fields)
            FROM public.forms f JOIN public.clients c ON c.organization_id = f.organization_id AND c.id = _client
           WHERE f.id = _form AND f.active AND (f.portal_visible OR EXISTS (SELECT 1 FROM public.portal_messages m WHERE m.client_id = _client AND m.form_id = f.id)));
END $$;

CREATE OR REPLACE FUNCTION public.portal_form_submit(_client uuid, _form uuid, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE fm public.forms; _ans jsonb; _id uuid; u public.client_portal_users;
BEGIN
  SELECT * INTO u FROM public.client_portal_users WHERE client_id = _client AND user_id = auth.uid() AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sem acesso.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO fm FROM public.forms WHERE id = _form AND organization_id = u.organization_id AND active
    AND (portal_visible OR EXISTS (SELECT 1 FROM public.portal_messages m WHERE m.client_id = _client AND m.form_id = _form));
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
-- Histórico de movimentações e armazenamento (administrador)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.activity_feed(_org uuid, _de timestamptz DEFAULT now() - interval '30 days', _ate timestamptz DEFAULT now(), _limite integer DEFAULT 300)
RETURNS TABLE (em timestamptz, modulo text, autor text, texto text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores.' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT * FROM (
    SELECT a.created_at, 'Equipe e sistema'::text, coalesce((SELECT nullif(display_name, '') FROM public.profiles WHERE id = a.actor_id), 'Sistema'), a.entity || ' · ' || a.action || CASE WHEN a.details <> '{}' THEN ' · ' || a.details::text ELSE '' END
      FROM public.audit_logs a WHERE a.organization_id = _org AND a.created_at BETWEEN _de AND _ate
    UNION ALL SELECT h.created_at, 'Tarefas', h.actor_name, t.title || ': ' || h.text FROM public.task_history h JOIN public.tasks t ON t.id = h.task_id WHERE h.organization_id = _org AND h.created_at BETWEEN _de AND _ate
    UNION ALL SELECT h.created_at, 'CRM', h.actor_name, d.company || ': ' || h.text FROM public.crm_deal_history h JOIN public.crm_deals d ON d.id = h.deal_id WHERE h.organization_id = _org AND h.created_at BETWEEN _de AND _ate
    UNION ALL SELECT h.created_at, 'Criativos', h.actor_name, c.name || ': ' || h.text FROM public.creative_history h JOIN public.creatives c ON c.id = h.creative_id WHERE h.organization_id = _org AND h.created_at BETWEEN _de AND _ate
    UNION ALL SELECT h.created_at, 'Propostas', h.actor_name, h.text FROM public.proposal_history h WHERE h.organization_id = _org AND h.created_at BETWEEN _de AND _ate
    UNION ALL SELECT h.created_at, 'Financeiro', h.actor_name, h.text FROM public.finance_history h WHERE h.organization_id = _org AND h.created_at BETWEEN _de AND _ate
    UNION ALL SELECT l.created_at, 'Cofre de senhas', l.actor_name, l.action || ' a senha de ' || l.service FROM public.credential_access_log l WHERE l.organization_id = _org AND l.created_at BETWEEN _de AND _ate
    UNION ALL SELECT e.created_at, 'Chat', e.actor_name, e.action || ' uma mensagem: "' || left(e.old_body, 200) || '"' FROM public.chat_message_edits e WHERE e.organization_id = _org AND e.created_at BETWEEN _de AND _ate
  ) x ORDER BY 1 DESC LIMIT least(coalesce(_limite, 300), 2000);
END $$;

CREATE FUNCTION public.storage_usage(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'criativos', (SELECT jsonb_build_object('arquivos', count(*), 'bytes', coalesce(sum(size_bytes), 0)) FROM (SELECT DISTINCT ON (storage_path) storage_path, size_bytes FROM public.creative_files WHERE organization_id = _org) f),
    'chat', (SELECT jsonb_build_object('arquivos', count(*), 'bytes', coalesce(sum(attachment_size), 0)) FROM public.chat_messages WHERE organization_id = _org AND attachment_path IS NOT NULL AND deleted_at IS NULL),
    'por_cliente', (SELECT coalesce(jsonb_agg(jsonb_build_object('cliente', cl.company, 'bytes', s.b) ORDER BY s.b DESC), '[]') FROM (
        SELECT c.client_id, sum(f.size_bytes) b FROM (SELECT DISTINCT ON (storage_path) storage_path, size_bytes, creative_id FROM public.creative_files WHERE organization_id = _org) f
          JOIN public.creatives c ON c.id = f.creative_id GROUP BY c.client_id) s JOIN public.clients cl ON cl.id = s.client_id));
END $$;

-- ---------------------------------------------------------------------
-- Privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.chat_message_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_message_edits FROM anon, authenticated;
GRANT ALL ON public.chat_message_edits TO service_role;
GRANT SELECT ON public.chat_message_edits TO authenticated;
CREATE POLICY chat_edits_read ON public.chat_message_edits FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));

REVOKE ALL ON FUNCTION public.is_guest(uuid), public.project_guests_before(), public.guest_projects(), public.guest_sees_task(uuid), public.departments_before(), public.department_members_before(),
  public.chat_client_channel(uuid), public.chat_messages_audit(), public.chat_message_to_task(uuid, text, uuid, date, uuid), public.portal_form(uuid, uuid),
  public.activity_feed(uuid, timestamptz, timestamptz, integer), public.storage_usage(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_guest(uuid), public.guest_projects(), public.guest_sees_task(uuid), public.chat_client_channel(uuid),
  public.chat_message_to_task(uuid, text, uuid, date, uuid), public.portal_form(uuid, uuid), public.activity_feed(uuid, timestamptz, timestamptz, integer),
  public.storage_usage(uuid) TO authenticated;
