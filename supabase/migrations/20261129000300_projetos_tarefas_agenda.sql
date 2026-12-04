-- =====================================================================
-- DFTARGET ERP — Etapa 3: Projetos, Tarefas (checklist + histórico) e Agenda
-- Regras:
--  * leitura: qualquer membro; criar/editar projetos e tarefas: admin/editor
--  * o RESPONSÁVEL por uma tarefa (mesmo revisor/financeiro) pode mudar a etapa e marcar o checklist
--  * eventos da agenda: qualquer membro cria; edita/exclui quem criou ou um editor
--  * projetos não são apagados se tiverem tarefas (use a situação "cancelado")
-- =====================================================================

CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  kind text NOT NULL DEFAULT 'outro' CHECK (kind IN ('site','landing_page','trafego','social_media','identidade_visual','video','consultoria','outro')),
  status text NOT NULL DEFAULT 'planejamento' CHECK (status IN ('planejamento','em_andamento','pausado','concluido','cancelado')),
  start_date date,
  due_date date,
  budget bigint NOT NULL DEFAULT 0 CHECK (budget BETWEEN 0 AND 99999999999),
  manager_id uuid REFERENCES auth.users(id),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  completed_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE INDEX projects_org_idx ON public.projects(organization_id, status);

CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  owner_id uuid REFERENCES auth.users(id),
  due_date date,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('baixa','normal','alta','urgente')),
  stage text NOT NULL DEFAULT 'a_fazer' CHECK (stage IN ('a_fazer','em_andamento','em_revisao','concluida')),
  completed_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id)
);
CREATE INDEX tasks_org_idx ON public.tasks(organization_id, stage, due_date);
CREATE INDEX tasks_owner_idx ON public.tasks(organization_id, owner_id);
CREATE INDEX tasks_project_idx ON public.tasks(project_id);

CREATE TABLE public.task_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  task_id uuid NOT NULL,
  text text NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 300),
  done boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX checklist_task_idx ON public.task_checklist_items(task_id, position);

CREATE TABLE public.task_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  task_id uuid NOT NULL,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(text) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX task_history_idx ON public.task_history(task_id, id DESC);

CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  kind text NOT NULL DEFAULT 'reuniao' CHECK (kind IN ('reuniao','gravacao','entrega','evento','pessoal','outro')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 500),
  client_id uuid,
  project_id uuid,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id),
  CHECK (ends_at >= starts_at),
  CHECK (ends_at - starts_at <= interval '31 days')
);
CREATE INDEX events_org_time_idx ON public.events(organization_id, starts_at);

CREATE TABLE public.event_attendees (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, user_id),
  FOREIGN KEY (event_id, organization_id) REFERENCES public.events(id, organization_id) ON DELETE CASCADE
);

-- =====================================================================
-- Projetos
-- =====================================================================
CREATE FUNCTION public.projects_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.organization_id <> OLD.organization_id THEN
    RAISE EXCEPTION 'A agência do projeto não pode mudar.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.manager_id, 'O gerente do projeto');
  IF TG_OP = 'INSERT' THEN NEW.created_by := auth.uid(); ELSE NEW.created_by := OLD.created_by; END IF;
  IF NEW.status = 'concluido' THEN NEW.completed_at := coalesce(CASE WHEN TG_OP = 'UPDATE' AND OLD.status = 'concluido' THEN OLD.completed_at END, now());
  ELSE NEW.completed_at := NULL; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER projects_before BEFORE INSERT OR UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.projects_before();

-- =====================================================================
-- Tarefas
-- =====================================================================
CREATE FUNCTION public.task_stage_label(_s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _s WHEN 'a_fazer' THEN 'A fazer' WHEN 'em_andamento' THEN 'Em andamento' WHEN 'em_revisao' THEN 'Em revisão' WHEN 'concluida' THEN 'Concluída' ELSE _s END;
$$;

CREATE FUNCTION public.log_task(_org uuid, _task uuid, _text text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.task_history(organization_id, task_id, actor_id, actor_name, text)
  VALUES (_org, _task, auth.uid(), public.actor_name(), left(_text, 500));
$$;

CREATE FUNCTION public.tasks_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência da tarefa não pode mudar.' USING ERRCODE = '42501'; END IF;
    -- responsável sem papel de editor: só muda a etapa
    IF NOT public.can_edit(OLD.organization_id) AND (
         NEW.title <> OLD.title OR NEW.description <> OLD.description OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
         OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.priority <> OLD.priority OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
      RAISE EXCEPTION 'Como responsável, você só pode mudar a etapa da tarefa e o checklist.' USING ERRCODE = '42501';
    END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável');
  IF NEW.stage = 'concluida' THEN NEW.completed_at := coalesce(CASE WHEN TG_OP = 'UPDATE' AND OLD.stage = 'concluida' THEN OLD.completed_at END, now());
  ELSE NEW.completed_at := NULL; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_before BEFORE INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_before();

CREATE FUNCTION public.tasks_history_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _nome text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_task(NEW.organization_id, NEW.id, 'Tarefa criada em "' || public.task_stage_label(NEW.stage) || '"');
    RETURN NULL;
  END IF;
  IF NEW.stage <> OLD.stage THEN PERFORM public.log_task(NEW.organization_id, NEW.id, 'Etapa: ' || public.task_stage_label(NEW.stage)); END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    SELECT coalesce(nullif(display_name, ''), 'membro') INTO _nome FROM public.profiles WHERE id = NEW.owner_id;
    PERFORM public.log_task(NEW.organization_id, NEW.id, 'Responsável: ' || coalesce(_nome, 'ninguém'));
  END IF;
  IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
    PERFORM public.log_task(NEW.organization_id, NEW.id, 'Prazo: ' || coalesce(to_char(NEW.due_date, 'DD/MM/YYYY'), 'sem prazo'));
  END IF;
  IF NEW.priority <> OLD.priority THEN PERFORM public.log_task(NEW.organization_id, NEW.id, 'Prioridade: ' || NEW.priority); END IF;
  IF NEW.title <> OLD.title OR NEW.description <> OLD.description OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    PERFORM public.log_task(NEW.organization_id, NEW.id, 'Dados da tarefa editados');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tasks_history AFTER INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_history_trg();

CREATE FUNCTION public.checklist_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.task_id <> OLD.task_id OR NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'O item não pode mudar de tarefa.' USING ERRCODE = '42501'; END IF;
    IF NOT public.can_edit(OLD.organization_id) AND (NEW.text <> OLD.text OR NEW.position <> OLD.position) THEN
      RAISE EXCEPTION 'Como responsável, você só pode marcar os itens do checklist.' USING ERRCODE = '42501';
    END IF;
    IF NEW.done <> OLD.done THEN
      PERFORM public.log_task(NEW.organization_id, NEW.task_id, CASE WHEN NEW.done THEN 'Checklist concluído: ' ELSE 'Checklist reaberto: ' END || NEW.text);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER checklist_before BEFORE UPDATE ON public.task_checklist_items FOR EACH ROW EXECUTE FUNCTION public.checklist_trg();

-- o responsável pela tarefa
CREATE FUNCTION public.is_task_owner(_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = _task AND t.owner_id = auth.uid() AND public.is_member(t.organization_id));
$$;

CREATE TRIGGER task_history_immutable BEFORE UPDATE ON public.task_history FOR EACH ROW EXECUTE FUNCTION public.reject_change();

-- =====================================================================
-- Agenda
-- =====================================================================
CREATE FUNCTION public.events_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.created_by := auth.uid();
  ELSE
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência do evento não pode mudar.' USING ERRCODE = '42501'; END IF;
    NEW.created_by := OLD.created_by;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER events_before BEFORE INSERT OR UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.events_before();

CREATE FUNCTION public.can_manage_event(_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.events e WHERE e.id = _event AND public.is_member(e.organization_id)
                 AND (e.created_by = auth.uid() OR public.can_edit(e.organization_id)));
$$;

CREATE FUNCTION public.attendee_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_member_of(NEW.organization_id, NEW.user_id, 'O participante');
  RETURN NEW;
END $$;
CREATE TRIGGER attendee_before BEFORE INSERT ON public.event_attendees FOR EACH ROW EXECUTE FUNCTION public.attendee_before();

-- salva evento + participantes numa transação
CREATE FUNCTION public.save_event(_org uuid, _event jsonb, _attendees uuid[] DEFAULT '{}') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid := (_event->>'id')::uuid; _u uuid;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Você não faz parte desta agência.' USING ERRCODE = '42501'; END IF;
  IF cardinality(coalesce(_attendees, '{}')) > 100 THEN RAISE EXCEPTION 'Participantes demais.' USING ERRCODE = '22023'; END IF;
  IF _id IS NULL THEN
    INSERT INTO public.events(organization_id, title, kind, starts_at, ends_at, all_day, location, client_id, project_id, description, created_by)
    VALUES (_org, coalesce(_event->>'title', ''), coalesce(_event->>'kind', 'reuniao'), (_event->>'starts_at')::timestamptz,
      (_event->>'ends_at')::timestamptz, coalesce((_event->>'all_day')::boolean, false), coalesce(_event->>'location', ''),
      (_event->>'client_id')::uuid, (_event->>'project_id')::uuid, coalesce(_event->>'description', ''), auth.uid())
    RETURNING id INTO _id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.events WHERE id = _id AND organization_id = _org) OR NOT public.can_manage_event(_id) THEN
      RAISE EXCEPTION 'Só quem criou o evento ou um editor pode alterá-lo.' USING ERRCODE = '42501';
    END IF;
    UPDATE public.events SET title = coalesce(_event->>'title', ''), kind = coalesce(_event->>'kind', 'reuniao'),
      starts_at = (_event->>'starts_at')::timestamptz, ends_at = (_event->>'ends_at')::timestamptz,
      all_day = coalesce((_event->>'all_day')::boolean, false), location = coalesce(_event->>'location', ''),
      client_id = (_event->>'client_id')::uuid, project_id = (_event->>'project_id')::uuid, description = coalesce(_event->>'description', '')
    WHERE id = _id;
    DELETE FROM public.event_attendees WHERE event_id = _id;
  END IF;
  FOREACH _u IN ARRAY coalesce(_attendees, '{}') LOOP
    INSERT INTO public.event_attendees(organization_id, event_id, user_id) VALUES (_org, _id, _u) ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN _id;
END $$;

-- =====================================================================
-- RLS e privilégios
-- =====================================================================
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_attendees ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.projects, public.tasks, public.task_checklist_items, public.task_history, public.events, public.event_attendees FROM anon, authenticated;
GRANT ALL ON public.projects, public.tasks, public.task_checklist_items, public.task_history, public.events, public.event_attendees TO service_role;

GRANT SELECT, DELETE ON public.projects TO authenticated;
GRANT INSERT (organization_id, client_id, name, kind, status, start_date, due_date, budget, manager_id, description) ON public.projects TO authenticated;
GRANT UPDATE (client_id, name, kind, status, start_date, due_date, budget, manager_id, description) ON public.projects TO authenticated;
CREATE POLICY projects_read ON public.projects FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY projects_insert ON public.projects FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY projects_update ON public.projects FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY projects_delete ON public.projects FOR DELETE TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT, DELETE ON public.tasks TO authenticated;
GRANT INSERT (organization_id, project_id, title, description, owner_id, due_date, priority, stage) ON public.tasks TO authenticated;
GRANT UPDATE (project_id, title, description, owner_id, due_date, priority, stage) ON public.tasks TO authenticated;
CREATE POLICY tasks_read ON public.tasks FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY tasks_insert ON public.tasks FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY tasks_update ON public.tasks FOR UPDATE TO authenticated
  USING (public.can_edit(organization_id) OR (owner_id = auth.uid() AND public.is_member(organization_id)))
  WITH CHECK (public.can_edit(organization_id) OR (owner_id = auth.uid() AND public.is_member(organization_id)));
CREATE POLICY tasks_delete ON public.tasks FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT, DELETE ON public.task_checklist_items TO authenticated;
GRANT INSERT (organization_id, task_id, text, done, position) ON public.task_checklist_items TO authenticated;
GRANT UPDATE (text, done, position) ON public.task_checklist_items TO authenticated;
CREATE POLICY checklist_read ON public.task_checklist_items FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY checklist_insert ON public.task_checklist_items FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY checklist_update ON public.task_checklist_items FOR UPDATE TO authenticated
  USING (public.can_edit(organization_id) OR public.is_task_owner(task_id)) WITH CHECK (public.can_edit(organization_id) OR public.is_task_owner(task_id));
CREATE POLICY checklist_delete ON public.task_checklist_items FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT ON public.task_history TO authenticated;
CREATE POLICY task_history_read ON public.task_history FOR SELECT TO authenticated USING (public.is_member(organization_id));

GRANT SELECT, DELETE ON public.events TO authenticated;
CREATE POLICY events_read ON public.events FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY events_delete ON public.events FOR DELETE TO authenticated USING (public.is_member(organization_id) AND (created_by = auth.uid() OR public.can_edit(organization_id)));

GRANT SELECT ON public.event_attendees TO authenticated;
CREATE POLICY attendees_read ON public.event_attendees FOR SELECT TO authenticated USING (public.is_member(organization_id));

REVOKE ALL ON FUNCTION public.projects_before(), public.task_stage_label(text), public.log_task(uuid, uuid, text), public.tasks_before(),
  public.tasks_history_trg(), public.checklist_trg(), public.is_task_owner(uuid), public.events_before(), public.can_manage_event(uuid),
  public.attendee_before(), public.save_event(uuid, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_task_owner(uuid), public.can_manage_event(uuid), public.save_event(uuid, jsonb, uuid[]), public.task_stage_label(text) TO authenticated;
