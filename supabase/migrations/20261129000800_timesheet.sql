-- =====================================================================
-- DFTARGET ERP — Bloco 2: Timesheet e produtividade
--  * registro de tempo por cronômetro ou manual; um cronômetro aberto por pessoa; sem sobreposição
--  * cada um lança/edita o próprio tempo; admin corrige o de qualquer pessoa
--  * capacidade semanal (todos veem) e custo/hora (só admin/financeiro)
--  * relatório de produtividade: utilização, esforço por projeto/cliente, gargalos e lucratividade
-- =====================================================================

CREATE TABLE public.member_capacity (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  weekly_minutes integer NOT NULL DEFAULT 2400 CHECK (weekly_minutes BETWEEN 0 AND 6000),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE public.member_costs (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  hourly_cost bigint NOT NULL DEFAULT 0 CHECK (hourly_cost BETWEEN 0 AND 100000000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE public.time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  task_id uuid,
  project_id uuid,
  client_id uuid,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  minutes integer NOT NULL DEFAULT 0 CHECK (minutes BETWEEN 0 AND 1440),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  billable boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, organization_id) REFERENCES public.tasks(id, organization_id) ON DELETE SET NULL (task_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK (ended_at IS NULL OR ended_at - started_at <= interval '24 hours')
);
CREATE UNIQUE INDEX time_entries_one_running ON public.time_entries(organization_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX time_entries_user_idx ON public.time_entries(organization_id, user_id, started_at DESC);
CREATE INDEX time_entries_project_idx ON public.time_entries(project_id, started_at);
CREATE INDEX time_entries_task_idx ON public.time_entries(task_id);

CREATE FUNCTION public.time_entries_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _proj uuid; _cli uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- só o admin lança tempo em nome de outra pessoa
    IF NEW.user_id IS NULL OR (NEW.user_id <> auth.uid() AND NOT public.is_org_admin(NEW.organization_id)) THEN NEW.user_id := auth.uid(); END IF;
  ELSE
    IF NEW.organization_id <> OLD.organization_id OR NEW.user_id <> OLD.user_id THEN RAISE EXCEPTION 'O registro não pode mudar de pessoa ou agência.' USING ERRCODE = '42501'; END IF;
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.user_id, 'A pessoa');
  IF NEW.started_at > now() + interval '1 minute' OR (NEW.ended_at IS NOT NULL AND NEW.ended_at > now() + interval '1 minute') THEN
    RAISE EXCEPTION 'Não registre horas no futuro.' USING ERRCODE = '22023';
  END IF;
  -- projeto e cliente vêm da tarefa (ou do projeto informado)
  IF NEW.task_id IS NOT NULL THEN
    SELECT project_id INTO _proj FROM public.tasks WHERE id = NEW.task_id;
    NEW.project_id := _proj;
  END IF;
  IF NEW.project_id IS NOT NULL THEN
    SELECT client_id INTO _cli FROM public.projects WHERE id = NEW.project_id;
    NEW.client_id := _cli;
  END IF;
  NEW.minutes := CASE WHEN NEW.ended_at IS NULL THEN 0 ELSE greatest(1, round(extract(epoch FROM NEW.ended_at - NEW.started_at) / 60)::int) END;
  IF EXISTS (SELECT 1 FROM public.time_entries e
              WHERE e.organization_id = NEW.organization_id AND e.user_id = NEW.user_id AND e.id <> NEW.id
                AND tstzrange(e.started_at, coalesce(e.ended_at, greatest(now(), e.started_at))) && tstzrange(NEW.started_at, coalesce(NEW.ended_at, greatest(now(), NEW.started_at)))) THEN
    RAISE EXCEPTION 'Este horário se sobrepõe a outro registro seu.' USING ERRCODE = '23P01';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER time_entries_before BEFORE INSERT OR UPDATE ON public.time_entries FOR EACH ROW EXECUTE FUNCTION public.time_entries_before();

-- Cronômetro: encerra o que estiver aberto e inicia outro.
CREATE FUNCTION public.timer_start(_org uuid, _task uuid DEFAULT NULL, _project uuid DEFAULT NULL, _note text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _fim timestamptz;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  UPDATE public.time_entries SET ended_at = greatest(now(), started_at + interval '1 millisecond')
   WHERE organization_id = _org AND user_id = auth.uid() AND ended_at IS NULL RETURNING ended_at INTO _fim;
  -- o novo começa exatamente quando o anterior terminou (sem sobreposição)
  INSERT INTO public.time_entries(organization_id, user_id, task_id, project_id, started_at, note)
  VALUES (_org, auth.uid(), _task, _project, greatest(now(), coalesce(_fim, now())), left(coalesce(_note, ''), 500)) RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE FUNCTION public.timer_stop(_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m integer;
BEGIN
  UPDATE public.time_entries SET ended_at = least(greatest(now(), started_at + interval '1 millisecond'), started_at + interval '24 hours')
   WHERE organization_id = _org AND user_id = auth.uid() AND ended_at IS NULL RETURNING minutes INTO m;
  RETURN coalesce(m, 0);
END $$;

-- ---------------------------------------------------------------------
-- Relatório de produtividade (custos e margens só para admin/financeiro)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.productivity_report(_org uuid, _from date, _to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  fin boolean := public.can_finance(_org);
  ini timestamptz := (_from::timestamp AT TIME ZONE 'America/Sao_Paulo');
  fim timestamptz := ((_to + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo');
  uteis integer;
  r jsonb;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF _from IS NULL OR _to IS NULL OR _to < _from OR _to - _from > 366 THEN RAISE EXCEPTION 'Período inválido (até 1 ano).' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO uteis FROM generate_series(_from, _to, interval '1 day') d WHERE extract(isodow FROM d) < 6;

  WITH te AS (
    SELECT e.*, coalesce(c.hourly_cost, 0) AS custo_hora FROM public.time_entries e
      LEFT JOIN public.member_costs c ON c.organization_id = e.organization_id AND c.user_id = e.user_id
     WHERE e.organization_id = _org AND e.ended_at IS NOT NULL AND e.started_at >= ini AND e.started_at < fim
  ),
  membros AS (
    SELECT m.user_id, coalesce(k.weekly_minutes, 2400) AS semana FROM public.organization_members m
      LEFT JOIN public.member_capacity k ON k.organization_id = m.organization_id AND k.user_id = m.user_id
     WHERE m.organization_id = _org AND m.active
  ),
  tk AS (SELECT * FROM public.tasks WHERE organization_id = _org)
  SELECT jsonb_build_object(
    'dias_uteis', uteis,
    'pessoas', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'minutos')::int DESC), '[]') FROM (
      SELECT jsonb_build_object(
        'user_id', mb.user_id,
        'minutos', coalesce((SELECT sum(minutes) FROM te WHERE te.user_id = mb.user_id), 0),
        'faturaveis', coalesce((SELECT sum(minutes) FROM te WHERE te.user_id = mb.user_id AND billable), 0),
        'capacidade', round(mb.semana * uteis / 5.0)::int,
        'concluidas', (SELECT count(*) FROM tk WHERE owner_id = mb.user_id AND stage = 'concluida' AND completed_at >= ini AND completed_at < fim),
        'no_prazo', (SELECT count(*) FROM tk WHERE owner_id = mb.user_id AND stage = 'concluida' AND completed_at >= ini AND completed_at < fim
                       AND (due_date IS NULL OR (completed_at AT TIME ZONE 'America/Sao_Paulo')::date <= due_date)),
        'atrasadas', (SELECT count(*) FROM tk WHERE owner_id = mb.user_id AND stage <> 'concluida' AND due_date < public.sp_today()),
        'abertas', (SELECT count(*) FROM tk WHERE owner_id = mb.user_id AND stage <> 'concluida'),
        'refacoes', (SELECT count(*) FROM public.task_reworks w WHERE w.organization_id = _org AND w.owner_id = mb.user_id AND w.created_at >= ini AND w.created_at < fim),
        'custo', CASE WHEN fin THEN (SELECT coalesce(round(sum(minutes * custo_hora / 60.0)), 0) FROM te WHERE te.user_id = mb.user_id) END
      ) x FROM membros mb) y),
    'projetos', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'minutos')::int DESC), '[]') FROM (
      SELECT jsonb_build_object(
        'project_id', p.id, 'nome', p.name, 'client_id', p.client_id, 'status', p.status,
        'minutos', coalesce(s.min, 0),
        'minutos_total', coalesce((SELECT sum(minutes) FROM public.time_entries WHERE project_id = p.id AND ended_at IS NOT NULL), 0),
        'progresso', CASE WHEN tot.n > 0 THEN round(100.0 * tot.c / tot.n) ELSE 0 END,
        'tempo_decorrido', CASE WHEN p.start_date IS NOT NULL AND p.due_date IS NOT NULL AND p.due_date > p.start_date
                             THEN least(100, greatest(0, round(100.0 * (public.sp_today() - p.start_date) / (p.due_date - p.start_date)))) END,
        'orcamento', CASE WHEN fin THEN p.budget END,
        'custo', CASE WHEN fin THEN coalesce(s.custo, 0) END,
        'custo_total', CASE WHEN fin THEN (SELECT coalesce(round(sum(e.minutes * coalesce(c.hourly_cost, 0) / 60.0)), 0) FROM public.time_entries e
                         LEFT JOIN public.member_costs c ON c.organization_id = e.organization_id AND c.user_id = e.user_id WHERE e.project_id = p.id AND e.ended_at IS NOT NULL) END,
        'receita', CASE WHEN fin THEN (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries f WHERE f.project_id = p.id AND f.kind = 'receita' AND f.paid_date IS NOT NULL) END,
        'despesa', CASE WHEN fin THEN (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries f WHERE f.project_id = p.id AND f.kind = 'despesa' AND f.paid_date IS NOT NULL) END
      ) x
      FROM public.projects p
      LEFT JOIN (SELECT project_id, sum(minutes) min, round(sum(minutes * custo_hora / 60.0)) custo FROM te GROUP BY project_id) s ON s.project_id = p.id
      LEFT JOIN LATERAL (SELECT count(*) n, count(*) FILTER (WHERE stage = 'concluida') c FROM tk WHERE tk.project_id = p.id) tot ON true
      WHERE p.organization_id = _org AND (s.min IS NOT NULL OR p.status IN ('em_andamento','planejamento','pausado'))) y),
    'clientes', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'minutos')::int DESC), '[]') FROM (
      SELECT jsonb_build_object('client_id', cl.id, 'nome', cl.company, 'minutos', s.min,
        'custo', CASE WHEN fin THEN s.custo END,
        'receita', CASE WHEN fin THEN (SELECT coalesce(sum(paid_amount), 0) FROM public.finance_entries f
                     WHERE f.client_id = cl.id AND f.kind = 'receita' AND f.paid_date BETWEEN _from AND _to) END
      ) x
      FROM (SELECT client_id, sum(minutes) min, round(sum(minutes * custo_hora / 60.0)) custo FROM te WHERE client_id IS NOT NULL GROUP BY client_id) s
      JOIN public.clients cl ON cl.id = s.client_id) y),
    'sem_projeto_minutos', (SELECT coalesce(sum(minutes), 0) FROM te WHERE project_id IS NULL),
    'gargalos', jsonb_build_object(
      'paradas_revisao', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'titulo', title, 'owner_id', owner_id, 'dias', public.sp_today() - (updated_at AT TIME ZONE 'America/Sao_Paulo')::date) ORDER BY updated_at), '[]')
                          FROM (SELECT * FROM tk WHERE stage = 'em_revisao' AND updated_at < now() - interval '3 days' ORDER BY updated_at LIMIT 20) z),
      'atrasadas_por_etapa', (SELECT coalesce(jsonb_object_agg(stage, n), '{}') FROM (SELECT stage, count(*) n FROM tk WHERE stage <> 'concluida' AND due_date < public.sp_today() GROUP BY stage) z),
      'sem_responsavel', (SELECT count(*) FROM tk WHERE stage <> 'concluida' AND owner_id IS NULL),
      'colunas_estouradas', (SELECT coalesce(jsonb_agg(jsonb_build_object('coluna', c.name, 'projeto', p.name, 'limite', c.wip_limit, 'cartoes', n)), '[]') FROM (
          SELECT column_id, count(*) n FROM tk WHERE column_id IS NOT NULL GROUP BY column_id) q
          JOIN public.task_columns c ON c.id = q.column_id JOIN public.projects p ON p.id = c.project_id WHERE c.wip_limit IS NOT NULL AND q.n > c.wip_limit))
  ) INTO r;
  RETURN r || jsonb_build_object('de', _from, 'ate', _to, 'financeiro', fin);
END $$;

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.member_capacity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_capacity, public.member_costs, public.time_entries FROM anon, authenticated;
GRANT ALL ON public.member_capacity, public.member_costs, public.time_entries TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_capacity TO authenticated;
CREATE POLICY capacity_read ON public.member_capacity FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY capacity_insert ON public.member_capacity FOR INSERT TO authenticated WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY capacity_update ON public.member_capacity FOR UPDATE TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY capacity_delete ON public.member_capacity FOR DELETE TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_costs TO authenticated;
CREATE POLICY costs_read ON public.member_costs FOR SELECT TO authenticated USING (public.can_finance(organization_id));
CREATE POLICY costs_insert ON public.member_costs FOR INSERT TO authenticated WITH CHECK (public.can_finance(organization_id));
CREATE POLICY costs_update ON public.member_costs FOR UPDATE TO authenticated USING (public.can_finance(organization_id)) WITH CHECK (public.can_finance(organization_id));
CREATE POLICY costs_delete ON public.member_costs FOR DELETE TO authenticated USING (public.can_finance(organization_id));

-- tempo: todos os membros veem (transparência de esforço); cada um mexe no seu; admin em todos
GRANT SELECT, DELETE ON public.time_entries TO authenticated;
GRANT INSERT (organization_id, user_id, task_id, project_id, started_at, ended_at, note, billable) ON public.time_entries TO authenticated;
GRANT UPDATE (task_id, project_id, started_at, ended_at, note, billable) ON public.time_entries TO authenticated;
CREATE POLICY time_read ON public.time_entries FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY time_insert ON public.time_entries FOR INSERT TO authenticated WITH CHECK (public.is_member(organization_id));
CREATE POLICY time_update ON public.time_entries FOR UPDATE TO authenticated
  USING (public.is_member(organization_id) AND (user_id = auth.uid() OR public.is_org_admin(organization_id)))
  WITH CHECK (public.is_member(organization_id) AND (user_id = auth.uid() OR public.is_org_admin(organization_id)));
CREATE POLICY time_delete ON public.time_entries FOR DELETE TO authenticated
  USING (public.is_member(organization_id) AND (user_id = auth.uid() OR public.is_org_admin(organization_id)));

REVOKE ALL ON FUNCTION public.time_entries_before(), public.timer_start(uuid, uuid, uuid, text), public.timer_stop(uuid), public.productivity_report(uuid, date, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.timer_start(uuid, uuid, uuid, text), public.timer_stop(uuid), public.productivity_report(uuid, date, date) TO authenticated;
