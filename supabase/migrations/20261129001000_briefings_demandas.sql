-- =====================================================================
-- DFTARGET ERP — Bloco 4: Briefings e demandas
--  * formulários configuráveis (briefing, solicitação, onboarding, pesquisa)
--  * links: público ou por cliente, com validade e limite de respostas; token no #, banco guarda o hash
--  * envio sem login com validação no banco (obrigatórios, tipos, opções, tamanhos) e limite por hora
--  * caixa de demandas: cada resposta vira demanda; pode gerar tarefa automaticamente ou com um clique
-- =====================================================================

CREATE TABLE public.forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 150),
  kind text NOT NULL DEFAULT 'briefing' CHECK (kind IN ('briefing','solicitacao','onboarding','pesquisa')),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) <= 60 AND length(fields::text) <= 60000),
  thank_you text NOT NULL DEFAULT 'Recebemos suas respostas. Obrigado!' CHECK (length(thank_you) <= 1000),
  creates_task boolean NOT NULL DEFAULT false,
  task_project_id uuid,
  task_owner_id uuid REFERENCES auth.users(id),
  task_due_days integer CHECK (task_due_days IS NULL OR task_due_days BETWEEN 0 AND 365),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (task_project_id, organization_id) REFERENCES public.projects(id, organization_id) ON DELETE SET NULL (task_project_id)
);

CREATE TABLE public.form_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  form_id uuid NOT NULL,
  client_id uuid,
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 150),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz,
  max_submissions integer CHECK (max_submissions IS NULL OR max_submissions BETWEEN 1 AND 100000),
  submissions integer NOT NULL DEFAULT 0,
  revoked_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (form_id, organization_id) REFERENCES public.forms(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id)
);
CREATE INDEX form_links_form_idx ON public.form_links(form_id);

CREATE TABLE public.form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  form_id uuid NOT NULL,
  link_id uuid REFERENCES public.form_links(id) ON DELETE SET NULL,
  client_id uuid,
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 200000),
  form_snapshot jsonb NOT NULL DEFAULT '[]',
  submitter_name text NOT NULL DEFAULT '' CHECK (length(submitter_name) <= 150),
  submitter_email text NOT NULL DEFAULT '' CHECK (length(submitter_email) <= 200),
  status text NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','em_analise','convertida','arquivada')),
  task_id uuid,
  assigned_to uuid REFERENCES auth.users(id),
  internal_notes text NOT NULL DEFAULT '' CHECK (length(internal_notes) <= 5000),
  ip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (form_id, organization_id) REFERENCES public.forms(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE SET NULL (task_id)
);
CREATE INDEX form_submissions_org_idx ON public.form_submissions(organization_id, status, created_at DESC);
CREATE INDEX form_submissions_form_idx ON public.form_submissions(form_id, created_at DESC);

-- ---------------------------------------------------------------------
-- Validação da estrutura do formulário
-- ---------------------------------------------------------------------
CREATE FUNCTION public.forms_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE f jsonb; ids text[] := '{}';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'O formulário não pode mudar de agência.' USING ERRCODE = '42501'; END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
  END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(NEW.fields) LOOP
    IF jsonb_typeof(f) <> 'object' OR coalesce(f->>'id', '') !~ '^[a-z0-9_]{1,40}$' THEN RAISE EXCEPTION 'Campo com identificador inválido.' USING ERRCODE = '22023'; END IF;
    IF f->>'id' = ANY (ids) THEN RAISE EXCEPTION 'Identificador de campo repetido: %', f->>'id' USING ERRCODE = '22023'; END IF;
    ids := ids || (f->>'id');
    IF coalesce(f->>'type', '') NOT IN ('texto','paragrafo','opcao','multipla','data','numero','email','telefone','link','sim_nao','secao') THEN
      RAISE EXCEPTION 'Tipo de campo inválido: %', f->>'type' USING ERRCODE = '22023';
    END IF;
    IF length(trim(coalesce(f->>'label', ''))) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Todo campo precisa de pergunta (até 300 caracteres).' USING ERRCODE = '22023'; END IF;
    IF f->>'type' IN ('opcao','multipla') AND (jsonb_typeof(f->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(f->'options') NOT BETWEEN 1 AND 50) THEN
      RAISE EXCEPTION 'A pergunta "%" precisa de 1 a 50 opções.', f->>'label' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.task_owner_id, 'O responsável das tarefas');
  NEW.name := trim(NEW.name);
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER forms_before BEFORE INSERT OR UPDATE ON public.forms FOR EACH ROW EXECUTE FUNCTION public.forms_before();

-- Valida as respostas contra os campos; devolve só as chaves conhecidas, normalizadas.
CREATE FUNCTION public.validate_form_answers(_fields jsonb, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE f jsonb; v jsonb; s text; res jsonb := '{}'; k text;
BEGIN
  IF _answers IS NULL OR jsonb_typeof(_answers) <> 'object' THEN RAISE EXCEPTION 'Respostas inválidas.' USING ERRCODE = '22023'; END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(_fields) LOOP
    k := f->>'id';
    CONTINUE WHEN f->>'type' = 'secao';
    v := _answers->k;
    IF v IS NULL OR v = 'null'::jsonb OR (jsonb_typeof(v) = 'string' AND trim(v #>> '{}') = '') OR (jsonb_typeof(v) = 'array' AND jsonb_array_length(v) = 0) THEN
      IF coalesce((f->>'required')::boolean, false) THEN RAISE EXCEPTION 'Responda: %', f->>'label' USING ERRCODE = '22023'; END IF;
      CONTINUE;
    END IF;
    IF f->>'type' = 'multipla' THEN
      IF jsonb_typeof(v) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE NOT (f->'options') @> jsonb_build_array(x.value)) THEN
        RAISE EXCEPTION 'Opção inválida em: %', f->>'label' USING ERRCODE = '22023';
      END IF;
      res := res || jsonb_build_object(k, v);
      CONTINUE;
    END IF;
    IF f->>'type' = 'sim_nao' THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'Responda sim ou não em: %', f->>'label' USING ERRCODE = '22023'; END IF;
      res := res || jsonb_build_object(k, v);
      CONTINUE;
    END IF;
    s := trim(v #>> '{}');
    IF length(s) > (CASE WHEN f->>'type' = 'paragrafo' THEN 10000 ELSE 1000 END) THEN RAISE EXCEPTION 'Resposta longa demais em: %', f->>'label' USING ERRCODE = '22023'; END IF;
    IF f->>'type' = 'opcao' AND NOT (f->'options') @> jsonb_build_array(s) THEN RAISE EXCEPTION 'Opção inválida em: %', f->>'label' USING ERRCODE = '22023'; END IF;
    IF f->>'type' = 'email' AND s !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido em: %', f->>'label' USING ERRCODE = '22023'; END IF;
    IF f->>'type' = 'numero' AND s !~ '^-?\d+([.,]\d+)?$' THEN RAISE EXCEPTION 'Número inválido em: %', f->>'label' USING ERRCODE = '22023'; END IF;
    IF f->>'type' = 'data' AND s !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Data inválida em: %', f->>'label' USING ERRCODE = '22023'; END IF;
    IF f->>'type' = 'link' AND s !~ '^https?://\S+$' THEN RAISE EXCEPTION 'Link inválido em: % (comece com https://)', f->>'label' USING ERRCODE = '22023'; END IF;
    res := res || jsonb_build_object(k, s);
  END LOOP;
  RETURN res;
END $$;

-- Texto legível das respostas (descrição da tarefa gerada)
CREATE FUNCTION public.form_answers_text(_fields jsonb, _answers jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(string_agg(
    CASE WHEN f->>'type' = 'secao' THEN E'\n## ' || (f->>'label')
         ELSE (f->>'label') || ': ' || coalesce(CASE jsonb_typeof(_answers->(f->>'id'))
           WHEN 'array' THEN (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(_answers->(f->>'id')) x)
           WHEN 'boolean' THEN CASE WHEN (_answers->>(f->>'id'))::boolean THEN 'Sim' ELSE 'Não' END
           ELSE _answers->>(f->>'id') END, '—') END, E'\n' ORDER BY o), '')
  FROM jsonb_array_elements(_fields) WITH ORDINALITY AS t(f, o);
$$;

-- Converte demanda em tarefa
CREATE FUNCTION public.submission_create_task(_sub uuid, _project uuid DEFAULT NULL, _owner uuid DEFAULT NULL, _due date DEFAULT NULL, _title text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.form_submissions; fm public.forms; _t uuid; _cli text;
BEGIN
  SELECT * INTO s FROM public.form_submissions WHERE id = _sub FOR UPDATE;
  IF NOT FOUND OR (NOT public.can_edit(s.organization_id) AND current_setting('app.sistema', true) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501';
  END IF;
  IF s.task_id IS NOT NULL THEN RETURN s.task_id; END IF;
  SELECT * INTO fm FROM public.forms WHERE id = s.form_id;
  SELECT company INTO _cli FROM public.clients WHERE id = s.client_id;
  INSERT INTO public.tasks(organization_id, project_id, title, description, owner_id, due_date, priority)
  VALUES (s.organization_id, coalesce(_project, fm.task_project_id),
    left(coalesce(nullif(trim(_title), ''), fm.name || ' — ' || coalesce(_cli, nullif(s.submitter_name, ''), 'sem identificação')), 200),
    left('Demanda recebida pelo formulário "' || fm.name || '"' || coalesce(' de ' || _cli, '') || CASE WHEN s.submitter_name <> '' THEN ' (' || s.submitter_name || coalesce(', ' || nullif(s.submitter_email, ''), '') || ')' ELSE '' END
      || E'\n\n' || public.form_answers_text(s.form_snapshot, s.answers), 5000),
    coalesce(_owner, fm.task_owner_id), coalesce(_due, CASE WHEN fm.task_due_days IS NOT NULL THEN public.sp_today() + fm.task_due_days END), 'normal')
  RETURNING id INTO _t;
  UPDATE public.form_submissions SET task_id = _t, status = 'convertida', updated_at = now() WHERE id = _sub;
  RETURN _t;
END $$;

-- ---------------------------------------------------------------------
-- Links e RPCs públicas
-- ---------------------------------------------------------------------
CREATE FUNCTION public.form_create_link(_form uuid, _client uuid DEFAULT NULL, _label text DEFAULT '', _days integer DEFAULT NULL, _max integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE fm public.forms; _token text; _id uuid;
BEGIN
  SELECT * INTO fm FROM public.forms WHERE id = _form;
  IF NOT FOUND OR NOT public.can_edit(fm.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _days IS NOT NULL AND _days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'Validade de 1 a 365 dias.' USING ERRCODE = '22023'; END IF;
  _token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  INSERT INTO public.form_links(organization_id, form_id, client_id, label, token_hash, expires_at, max_submissions, created_by)
  VALUES (fm.organization_id, fm.id, _client, left(coalesce(_label, ''), 150), public.token_hash(_token),
    CASE WHEN _days IS NOT NULL THEN now() + make_interval(days => _days) END, _max, auth.uid())
  RETURNING id INTO _id;
  RETURN jsonb_build_object('id', _id, 'token', _token);
END $$;

CREATE FUNCTION public.valid_form_link(_token text) RETURNS public.form_links
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.form_links;
BEGIN
  IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
  SELECT k.* INTO l FROM public.form_links k JOIN public.forms f ON f.id = k.form_id
   WHERE k.token_hash = public.token_hash(_token) AND k.revoked_at IS NULL AND f.active
     AND (k.expires_at IS NULL OR k.expires_at > now()) AND (k.max_submissions IS NULL OR k.submissions < k.max_submissions);
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN l;
END $$;

CREATE FUNCTION public.form_open(_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.form_links;
BEGIN
  l := public.valid_form_link(_token);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('nome', f.name, 'tipo', f.kind, 'descricao', f.description, 'campos', f.fields,
    'agencia', (SELECT name FROM public.organizations WHERE id = f.organization_id),
    'cliente', (SELECT company FROM public.clients WHERE id = l.client_id))
    FROM public.forms f WHERE f.id = l.form_id);
END $$;

CREATE FUNCTION public.form_submit(_token text, _answers jsonb, _name text DEFAULT '', _email text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.form_links; fm public.forms; _ans jsonb; _id uuid; _hdr json;
BEGIN
  l := public.valid_form_link(_token);
  IF l.id IS NULL THEN RAISE EXCEPTION 'Este formulário não está mais disponível.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO fm FROM public.forms WHERE id = l.form_id FOR UPDATE;
  -- limite de abuso: até 60 respostas por hora por formulário
  IF (SELECT count(*) FROM public.form_submissions WHERE form_id = fm.id AND created_at > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'Muitas respostas em pouco tempo. Tente novamente mais tarde.' USING ERRCODE = '53400';
  END IF;
  IF length(coalesce(_name, '')) > 150 OR length(coalesce(_email, '')) > 200 THEN RAISE EXCEPTION 'Nome ou e-mail longo demais.' USING ERRCODE = '22023'; END IF;
  IF coalesce(_email, '') <> '' AND trim(_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido.' USING ERRCODE = '22023'; END IF;
  _ans := public.validate_form_answers(fm.fields, _answers);
  BEGIN _hdr := nullif(current_setting('request.headers', true), '')::json; EXCEPTION WHEN others THEN _hdr := NULL; END;
  INSERT INTO public.form_submissions(organization_id, form_id, link_id, client_id, answers, form_snapshot, submitter_name, submitter_email, ip)
  VALUES (fm.organization_id, fm.id, l.id, l.client_id, _ans, fm.fields, trim(coalesce(_name, '')), lower(trim(coalesce(_email, ''))),
    left(coalesce(_hdr->>'x-forwarded-for', ''), 100))
  RETURNING id INTO _id;
  UPDATE public.form_links SET submissions = submissions + 1 WHERE id = l.id;
  IF fm.creates_task THEN
    PERFORM set_config('app.sistema', 'on', true);
    PERFORM public.submission_create_task(_id);
    PERFORM set_config('app.sistema', '', true);
  END IF;
  RETURN jsonb_build_object('mensagem', fm.thank_you);
END $$;

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.form_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.form_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.forms, public.form_links, public.form_submissions FROM anon, authenticated;
GRANT ALL ON public.forms, public.form_links, public.form_submissions TO service_role;

GRANT SELECT, DELETE ON public.forms TO authenticated;
GRANT INSERT (organization_id, name, kind, description, fields, thank_you, creates_task, task_project_id, task_owner_id, task_due_days, active) ON public.forms TO authenticated;
GRANT UPDATE (name, kind, description, fields, thank_you, creates_task, task_project_id, task_owner_id, task_due_days, active) ON public.forms TO authenticated;
CREATE POLICY forms_read ON public.forms FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY forms_insert ON public.forms FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY forms_update ON public.forms FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY forms_delete ON public.forms FOR DELETE TO authenticated
  USING (public.can_edit(organization_id) AND NOT EXISTS (SELECT 1 FROM public.form_submissions s WHERE s.form_id = forms.id));

GRANT SELECT (id, organization_id, form_id, client_id, label, expires_at, max_submissions, submissions, revoked_at, created_by, created_at) ON public.form_links TO authenticated;
GRANT UPDATE (revoked_at, label) ON public.form_links TO authenticated;
CREATE POLICY flinks_read ON public.form_links FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY flinks_update ON public.form_links FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

GRANT SELECT ON public.form_submissions TO authenticated;
GRANT UPDATE (status, assigned_to, internal_notes) ON public.form_submissions TO authenticated;
CREATE POLICY subs_read ON public.form_submissions FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY subs_update ON public.form_submissions FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

REVOKE ALL ON FUNCTION public.forms_before(), public.validate_form_answers(jsonb, jsonb), public.form_answers_text(jsonb, jsonb),
  public.submission_create_task(uuid, uuid, uuid, date, text), public.form_create_link(uuid, uuid, text, integer, integer),
  public.valid_form_link(text), public.form_open(text), public.form_submit(text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submission_create_task(uuid, uuid, uuid, date, text), public.form_create_link(uuid, uuid, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.form_open(text), public.form_submit(text, jsonb, text, text) TO anon, authenticated;
