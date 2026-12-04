-- =====================================================================
-- DFTARGET ERP — Bloco 1: Tarefas e projetos avançados
--  * etiquetas e capas nas tarefas; controle de refações (com motivo)
--  * quadro por projeto com colunas próprias (cada coluna corresponde a uma etapa)
--  * fases/etapas de produção do projeto e datas de início (cronograma / Gantt)
--  * modelos de escopo de serviço: aplicados ao projeto, geram fases, tarefas e checklist com datas
-- =====================================================================

-- ---------------------------------------------------------------------
-- Etiquetas
-- ---------------------------------------------------------------------
CREATE TABLE public.task_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  color text NOT NULL DEFAULT 'primary' CHECK (color IN ('primary','success','warning','destructive','info','tile-1','tile-2','tile-3','tile-4','muted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX task_labels_name_idx ON public.task_labels(organization_id, lower(trim(name)));

-- ---------------------------------------------------------------------
-- Fases do projeto e colunas do quadro
-- ---------------------------------------------------------------------
CREATE TABLE public.project_phases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  position integer NOT NULL DEFAULT 0,
  start_date date,
  due_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id) ON DELETE CASCADE,
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE INDEX project_phases_idx ON public.project_phases(project_id, position);

CREATE TABLE public.task_columns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  stage text NOT NULL CHECK (stage IN ('a_fazer','em_andamento','em_revisao','concluida')),
  position integer NOT NULL DEFAULT 0,
  wip_limit integer CHECK (wip_limit IS NULL OR wip_limit BETWEEN 1 AND 999),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX task_columns_idx ON public.task_columns(project_id, position);

-- ---------------------------------------------------------------------
-- Novos campos nas tarefas e no projeto
-- ---------------------------------------------------------------------
ALTER TABLE public.tasks
  ADD COLUMN start_date date,
  ADD COLUMN phase_id uuid,
  ADD COLUMN column_id uuid,
  ADD COLUMN cover_color text CHECK (cover_color IS NULL OR cover_color IN ('primary','success','warning','destructive','info','tile-1','tile-2','tile-3','tile-4','muted')),
  ADD COLUMN rework_count integer NOT NULL DEFAULT 0 CHECK (rework_count >= 0),
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT tasks_phase_fk FOREIGN KEY (phase_id, organization_id) REFERENCES public.project_phases(id, organization_id) ON DELETE SET NULL (phase_id),
  ADD CONSTRAINT tasks_column_fk FOREIGN KEY (column_id, organization_id) REFERENCES public.task_columns(id, organization_id) ON DELETE SET NULL (column_id),
  ADD CONSTRAINT tasks_dates_chk CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date);
CREATE INDEX tasks_phase_idx ON public.tasks(phase_id);
CREATE INDEX tasks_column_idx ON public.tasks(column_id, position);

ALTER TABLE public.projects
  ADD COLUMN scope text NOT NULL DEFAULT '' CHECK (length(scope) <= 20000),
  ADD COLUMN template_id uuid;

CREATE TABLE public.task_label_links (
  task_id uuid NOT NULL,
  label_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  PRIMARY KEY (task_id, label_id),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (label_id, organization_id) REFERENCES public.task_labels(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX task_label_links_label_idx ON public.task_label_links(label_id);

CREATE TABLE public.task_reworks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  task_id uuid NOT NULL,
  number integer NOT NULL,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  owner_id uuid,
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX task_reworks_idx ON public.task_reworks(organization_id, created_at);
CREATE TRIGGER task_reworks_immutable BEFORE UPDATE ON public.task_reworks FOR EACH ROW EXECUTE FUNCTION public.reject_change();

-- regras das tarefas, agora com os novos campos (substitui a versão da etapa 3)
CREATE OR REPLACE FUNCTION public.tasks_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE col public.task_columns;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência da tarefa não pode mudar.' USING ERRCODE = '42501'; END IF;
    -- responsável sem papel de editor: só muda a etapa (e a coluna do quadro)
    IF NOT public.can_edit(OLD.organization_id) AND (
         NEW.title <> OLD.title OR NEW.description <> OLD.description OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
         OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.priority <> OLD.priority OR NEW.project_id IS DISTINCT FROM OLD.project_id
         OR NEW.start_date IS DISTINCT FROM OLD.start_date OR NEW.phase_id IS DISTINCT FROM OLD.phase_id OR NEW.cover_color IS DISTINCT FROM OLD.cover_color) THEN
      RAISE EXCEPTION 'Como responsável, você só pode mudar a etapa da tarefa e o checklist.' USING ERRCODE = '42501';
    END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
  END IF;

  -- coluna do quadro: precisa ser do projeto da tarefa e define a etapa
  IF NEW.column_id IS NOT NULL THEN
    SELECT * INTO col FROM public.task_columns WHERE id = NEW.column_id;
    IF col.project_id IS DISTINCT FROM NEW.project_id THEN
      IF TG_OP = 'UPDATE' AND NEW.column_id = OLD.column_id THEN -- tarefa mudou de projeto: vai para o quadro do novo
        NEW.column_id := (SELECT id FROM public.task_columns WHERE project_id = NEW.project_id AND stage = NEW.stage ORDER BY position, created_at LIMIT 1);
      ELSE RAISE EXCEPTION 'A coluna precisa ser do quadro do projeto da tarefa.' USING ERRCODE = '22023';
      END IF;
    ELSIF TG_OP = 'INSERT' OR NEW.column_id IS DISTINCT FROM OLD.column_id THEN
      NEW.stage := col.stage;
    ELSIF NEW.stage <> OLD.stage AND col.stage <> NEW.stage THEN
      -- etapa mudou fora do quadro: vai para a primeira coluna daquela etapa
      NEW.column_id := (SELECT id FROM public.task_columns WHERE project_id = NEW.project_id AND stage = NEW.stage ORDER BY position, created_at LIMIT 1);
    END IF;
  ELSIF NEW.project_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.stage <> OLD.stage OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    NEW.column_id := (SELECT id FROM public.task_columns WHERE project_id = NEW.project_id AND stage = NEW.stage ORDER BY position, created_at LIMIT 1);
  END IF;

  IF NEW.phase_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.project_phases WHERE id = NEW.phase_id AND project_id IS NOT DISTINCT FROM NEW.project_id) THEN
    IF TG_OP = 'UPDATE' AND NEW.phase_id = OLD.phase_id THEN NEW.phase_id := NULL;
    ELSE RAISE EXCEPTION 'A fase precisa ser do projeto da tarefa.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- refação: voltou de revisão/concluída para execução
  IF TG_OP = 'UPDATE' THEN
    NEW.rework_count := OLD.rework_count + CASE WHEN OLD.stage IN ('em_revisao','concluida') AND NEW.stage IN ('a_fazer','em_andamento') THEN 1 ELSE 0 END;
  ELSE
    NEW.rework_count := 0;
  END IF;

  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável');
  IF NEW.stage = 'concluida' THEN NEW.completed_at := coalesce(CASE WHEN TG_OP = 'UPDATE' AND OLD.stage = 'concluida' THEN OLD.completed_at END, now());
  ELSE NEW.completed_at := NULL; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION public.tasks_rework_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _motivo text := coalesce(nullif(current_setting('app.rework_reason', true), ''), '');
BEGIN
  IF NEW.rework_count > OLD.rework_count THEN
    INSERT INTO public.task_reworks(organization_id, task_id, number, reason, owner_id, requested_by)
    VALUES (NEW.organization_id, NEW.id, NEW.rework_count, left(_motivo, 1000), NEW.owner_id, auth.uid());
    PERFORM public.log_task(NEW.organization_id, NEW.id, 'Refação nº ' || NEW.rework_count || CASE WHEN _motivo <> '' THEN ': ' || _motivo ELSE '' END);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tasks_rework AFTER UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_rework_trg();

-- pedir refação com motivo (editor ou revisor)
CREATE FUNCTION public.request_rework(_task uuid, _reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.tasks; n integer;
BEGIN
  SELECT * INTO t FROM public.tasks WHERE id = _task FOR UPDATE;
  IF NOT FOUND OR NOT public.has_role(t.organization_id, ARRAY['admin','editor','revisor']) THEN
    RAISE EXCEPTION 'Só editores e revisores pedem refação.' USING ERRCODE = '42501';
  END IF;
  IF t.stage NOT IN ('em_revisao','concluida') THEN RAISE EXCEPTION 'Só tarefas em revisão ou concluídas voltam para refação.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Explique o que precisa ser refeito.' USING ERRCODE = '22023'; END IF;
  PERFORM set_config('app.rework_reason', trim(_reason), true);
  UPDATE public.tasks SET stage = 'em_andamento' WHERE id = _task RETURNING rework_count INTO n;
  PERFORM set_config('app.rework_reason', '', true);
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- Modelos de escopo de serviço
-- ---------------------------------------------------------------------
CREATE TABLE public.service_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 150),
  kind text NOT NULL DEFAULT 'outro' CHECK (kind IN ('site','landing_page','trafego','social_media','identidade_visual','video','consultoria','outro')),
  scope text NOT NULL DEFAULT '' CHECK (length(scope) <= 20000),
  default_budget bigint NOT NULL DEFAULT 0 CHECK (default_budget BETWEEN 0 AND 99999999999),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE TABLE public.template_phases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  position integer NOT NULL DEFAULT 0,
  offset_days integer NOT NULL DEFAULT 0 CHECK (offset_days BETWEEN 0 AND 730),
  duration_days integer NOT NULL DEFAULT 1 CHECK (duration_days BETWEEN 1 AND 730),
  FOREIGN KEY (template_id, organization_id) REFERENCES public.service_templates(id, organization_id) ON DELETE CASCADE
);
CREATE TABLE public.template_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  template_id uuid NOT NULL,
  phase_position integer,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  position integer NOT NULL DEFAULT 0,
  offset_days integer NOT NULL DEFAULT 0 CHECK (offset_days BETWEEN 0 AND 730),
  duration_days integer NOT NULL DEFAULT 1 CHECK (duration_days BETWEEN 1 AND 730),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('baixa','normal','alta','urgente')),
  checklist text[] NOT NULL DEFAULT '{}' CHECK (cardinality(checklist) <= 30),
  FOREIGN KEY (template_id, organization_id) REFERENCES public.service_templates(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX template_phases_idx ON public.template_phases(template_id, position);
CREATE INDEX template_tasks_idx ON public.template_tasks(template_id, position);
ALTER TABLE public.projects ADD CONSTRAINT projects_template_fk FOREIGN KEY (template_id, organization_id)
  REFERENCES public.service_templates(id, organization_id) ON DELETE SET NULL (template_id);

-- Salva o modelo inteiro (dados + fases + tarefas) de uma vez.
CREATE FUNCTION public.save_service_template(_org uuid, _template jsonb, _phases jsonb DEFAULT '[]', _tasks jsonb DEFAULT '[]') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid := nullif(_template->>'id', '')::uuid; p jsonb; t jsonb; i integer := 0;
BEGIN
  IF NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Sem permissão para editar modelos.' USING ERRCODE = '42501'; END IF;
  IF jsonb_array_length(coalesce(_phases, '[]')) > 30 OR jsonb_array_length(coalesce(_tasks, '[]')) > 200 THEN
    RAISE EXCEPTION 'Modelo grande demais (até 30 fases e 200 tarefas).' USING ERRCODE = '22023';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.service_templates(organization_id, name, kind, scope, default_budget, active)
    VALUES (_org, trim(coalesce(_template->>'name', '')), coalesce(nullif(_template->>'kind', ''), 'outro'), coalesce(_template->>'scope', ''),
      coalesce((_template->>'default_budget')::bigint, 0), coalesce((_template->>'active')::boolean, true))
    RETURNING id INTO _id;
  ELSE
    UPDATE public.service_templates SET name = trim(coalesce(_template->>'name', '')), kind = coalesce(nullif(_template->>'kind', ''), 'outro'),
      scope = coalesce(_template->>'scope', ''), default_budget = coalesce((_template->>'default_budget')::bigint, 0),
      active = coalesce((_template->>'active')::boolean, true), updated_at = now()
    WHERE id = _id AND organization_id = _org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Modelo não encontrado.' USING ERRCODE = '42501'; END IF;
    DELETE FROM public.template_phases WHERE template_id = _id;
    DELETE FROM public.template_tasks WHERE template_id = _id;
  END IF;
  FOR p IN SELECT * FROM jsonb_array_elements(coalesce(_phases, '[]')) LOOP
    INSERT INTO public.template_phases(organization_id, template_id, name, position, offset_days, duration_days)
    VALUES (_org, _id, p->>'name', i, coalesce((p->>'offset_days')::int, 0), coalesce((p->>'duration_days')::int, 1));
    i := i + 1;
  END LOOP;
  i := 0;
  FOR t IN SELECT * FROM jsonb_array_elements(coalesce(_tasks, '[]')) LOOP
    INSERT INTO public.template_tasks(organization_id, template_id, phase_position, title, description, position, offset_days, duration_days, priority, checklist)
    VALUES (_org, _id, nullif(t->>'phase_position', '')::int, t->>'title', coalesce(t->>'description', ''), i,
      coalesce((t->>'offset_days')::int, 0), coalesce((t->>'duration_days')::int, 1), coalesce(nullif(t->>'priority', ''), 'normal'),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(t->'checklist')), '{}'));
    i := i + 1;
  END LOOP;
  RETURN _id;
END $$;

-- Aplica o modelo ao projeto a partir de uma data: cria fases, tarefas (com datas) e checklist. Devolve quantas tarefas criou.
CREATE FUNCTION public.apply_service_template(_project uuid, _template uuid, _start date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pr public.projects; tp public.service_templates; ph record; tk record; _fase uuid; _tarefa uuid; n integer := 0; item text; k integer;
  fases uuid[] := '{}'; fim date;
BEGIN
  SELECT * INTO pr FROM public.projects WHERE id = _project FOR UPDATE;
  -- app.sistema: operação interna do banco (ex.: aceite de proposta), nunca acessível pela API
  IF NOT FOUND OR (NOT public.can_edit(pr.organization_id) AND current_setting('app.sistema', true) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'Sem permissão para editar este projeto.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO tp FROM public.service_templates WHERE id = _template AND organization_id = pr.organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Modelo não encontrado.' USING ERRCODE = '22023'; END IF;
  IF _start IS NULL THEN RAISE EXCEPTION 'Informe a data de início.' USING ERRCODE = '22023'; END IF;
  k := coalesce((SELECT max(position) + 1 FROM public.project_phases WHERE project_id = pr.id), 0);
  FOR ph IN SELECT * FROM public.template_phases WHERE template_id = tp.id ORDER BY position LOOP
    INSERT INTO public.project_phases(organization_id, project_id, name, position, start_date, due_date)
    VALUES (pr.organization_id, pr.id, ph.name, k + ph.position, _start + ph.offset_days, _start + ph.offset_days + ph.duration_days - 1)
    RETURNING id INTO _fase;
    fases := fases || _fase;
  END LOOP;
  FOR tk IN SELECT * FROM public.template_tasks WHERE template_id = tp.id ORDER BY position LOOP
    INSERT INTO public.tasks(organization_id, project_id, title, description, priority, start_date, due_date, phase_id, position)
    VALUES (pr.organization_id, pr.id, tk.title, tk.description, tk.priority, _start + tk.offset_days, _start + tk.offset_days + tk.duration_days - 1,
      CASE WHEN tk.phase_position IS NOT NULL THEN fases[tk.phase_position + 1] END, tk.position)
    RETURNING id INTO _tarefa;
    k := 0;
    FOREACH item IN ARRAY tk.checklist LOOP
      IF length(trim(item)) > 0 THEN
        INSERT INTO public.task_checklist_items(organization_id, task_id, text, position) VALUES (pr.organization_id, _tarefa, left(trim(item), 300), k);
        k := k + 1;
      END IF;
    END LOOP;
    n := n + 1;
  END LOOP;
  SELECT max(d) INTO fim FROM (SELECT due_date d FROM public.tasks WHERE project_id = pr.id UNION ALL SELECT due_date FROM public.project_phases WHERE project_id = pr.id) x;
  UPDATE public.projects SET template_id = tp.id,
    scope = CASE WHEN scope = '' THEN tp.scope ELSE scope END,
    kind = CASE WHEN kind = 'outro' THEN tp.kind ELSE kind END,
    budget = CASE WHEN budget = 0 THEN tp.default_budget ELSE budget END,
    start_date = coalesce(start_date, _start),
    due_date = CASE WHEN due_date IS NULL OR due_date < fim THEN fim ELSE due_date END
  WHERE id = pr.id;
  RETURN n;
END $$;

-- Cria as 4 colunas padrão do quadro do projeto (para depois personalizar).
CREATE FUNCTION public.init_project_board(_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pr public.projects;
BEGIN
  SELECT * INTO pr FROM public.projects WHERE id = _project;
  IF NOT FOUND OR NOT public.can_edit(pr.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.task_columns WHERE project_id = _project) THEN RETURN; END IF;
  INSERT INTO public.task_columns(organization_id, project_id, name, stage, position) VALUES
    (pr.organization_id, _project, 'A fazer', 'a_fazer', 0), (pr.organization_id, _project, 'Em andamento', 'em_andamento', 1),
    (pr.organization_id, _project, 'Em revisão', 'em_revisao', 2), (pr.organization_id, _project, 'Concluída', 'concluida', 3);
  -- encaixa as tarefas existentes na coluna da sua etapa
  UPDATE public.tasks t SET column_id = c.id FROM public.task_columns c WHERE t.project_id = _project AND c.project_id = _project AND c.stage = t.stage;
END $$;

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.task_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_label_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_columns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_reworks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.template_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.task_labels, public.task_label_links, public.project_phases, public.task_columns, public.task_reworks,
  public.service_templates, public.template_phases, public.template_tasks FROM anon, authenticated;
GRANT ALL ON public.task_labels, public.task_label_links, public.project_phases, public.task_columns, public.task_reworks,
  public.service_templates, public.template_phases, public.template_tasks TO service_role;

GRANT SELECT, DELETE ON public.task_labels TO authenticated;
GRANT INSERT (organization_id, name, color) ON public.task_labels TO authenticated;
GRANT UPDATE (name, color) ON public.task_labels TO authenticated;
CREATE POLICY labels_read ON public.task_labels FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY labels_write ON public.task_labels FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY labels_update ON public.task_labels FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY labels_delete ON public.task_labels FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT, INSERT, DELETE ON public.task_label_links TO authenticated;
CREATE POLICY label_links_read ON public.task_label_links FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY label_links_insert ON public.task_label_links FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY label_links_delete ON public.task_label_links FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT, DELETE ON public.project_phases TO authenticated;
GRANT INSERT (organization_id, project_id, name, position, start_date, due_date) ON public.project_phases TO authenticated;
GRANT UPDATE (name, position, start_date, due_date) ON public.project_phases TO authenticated;
CREATE POLICY phases_read ON public.project_phases FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY phases_insert ON public.project_phases FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY phases_update ON public.project_phases FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY phases_delete ON public.project_phases FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT, DELETE ON public.task_columns TO authenticated;
GRANT INSERT (organization_id, project_id, name, stage, position, wip_limit) ON public.task_columns TO authenticated;
GRANT UPDATE (name, stage, position, wip_limit) ON public.task_columns TO authenticated;
CREATE POLICY columns_read ON public.task_columns FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY columns_insert ON public.task_columns FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY columns_update ON public.task_columns FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY columns_delete ON public.task_columns FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT ON public.task_reworks TO authenticated;
CREATE POLICY reworks_read ON public.task_reworks FOR SELECT TO authenticated USING (public.is_member(organization_id));

GRANT SELECT, DELETE ON public.service_templates TO authenticated;
GRANT SELECT ON public.template_phases, public.template_tasks TO authenticated;
CREATE POLICY templates_read ON public.service_templates FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY templates_delete ON public.service_templates FOR DELETE TO authenticated USING (public.can_edit(organization_id));
CREATE POLICY template_phases_read ON public.template_phases FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY template_tasks_read ON public.template_tasks FOR SELECT TO authenticated USING (public.is_member(organization_id));

-- novos campos editáveis das tarefas e do projeto
GRANT INSERT (start_date, phase_id, column_id, cover_color, position) ON public.tasks TO authenticated;
GRANT UPDATE (start_date, phase_id, column_id, cover_color, position) ON public.tasks TO authenticated;
GRANT INSERT (scope) ON public.projects TO authenticated;
GRANT UPDATE (scope) ON public.projects TO authenticated;

REVOKE ALL ON FUNCTION public.tasks_rework_trg(), public.request_rework(uuid, text), public.save_service_template(uuid, jsonb, jsonb, jsonb),
  public.apply_service_template(uuid, uuid, date), public.init_project_board(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_rework(uuid, text), public.save_service_template(uuid, jsonb, jsonb, jsonb),
  public.apply_service_template(uuid, uuid, date), public.init_project_board(uuid) TO authenticated;
