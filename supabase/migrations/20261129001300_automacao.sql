-- =====================================================================
-- DFTARGET ERP — Bloco 7: Automação de processos
--  * regras "quando X, faça Y" executadas pelo banco (valem para tela, portal, links e outras regras)
--  * gatilhos: tarefa criada / mudou de etapa / atrasada (diário), negócio mudou de etapa,
--    criativo mudou de etapa, demanda recebida, proposta aceita
--  * ações: criar tarefa, atribuir, mover etapa, etiquetar, notificar, mensagem em canal, criar projeto com modelo
--  * proteção contra ciclos (profundidade máx. 3) e contra repetir alerta de atraso no mesmo dia; tudo registrado
--  * notificações por pessoa (sininho)
-- =====================================================================

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 1000),
  link text NOT NULL DEFAULT '' CHECK (link = '' OR link ~ '^/[a-z0-9/_?=&-]*$'),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON public.notifications(user_id, read_at, created_at DESC);

CREATE TABLE public.automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 150),
  active boolean NOT NULL DEFAULT true,
  trigger_type text NOT NULL CHECK (trigger_type IN ('tarefa_criada','tarefa_etapa','tarefa_atrasada','negocio_etapa','criativo_etapa','demanda_recebida','proposta_aceita')),
  trigger_config jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(trigger_config) = 'object'),
  actions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) BETWEEN 1 AND 10),
  runs integer NOT NULL DEFAULT 0,
  last_run_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX automation_rules_idx ON public.automation_rules(organization_id, trigger_type) WHERE active;

CREATE TABLE public.automation_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  rule_id uuid NOT NULL REFERENCES public.automation_rules(id) ON DELETE CASCADE,
  event text NOT NULL,
  ref_id uuid,
  run_day date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  ok boolean NOT NULL,
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX automation_runs_idx ON public.automation_runs(organization_id, created_at DESC);
CREATE UNIQUE INDEX automation_runs_daily_once ON public.automation_runs(rule_id, ref_id, run_day) WHERE event = 'tarefa_atrasada' AND ok;

-- ---------------------------------------------------------------------
-- Validação das regras (todo id citado precisa ser da agência)
-- ---------------------------------------------------------------------
CREATE FUNCTION public.automation_check_ref(_org uuid, _tabela text, _id text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE ok boolean;
BEGIN
  IF _id IS NULL OR _id = '' OR _id IN ('responsavel','gerente','mesmo') THEN RETURN; END IF;
  IF public.try_uuid(_id) IS NULL THEN RAISE EXCEPTION 'Referência inválida na regra.' USING ERRCODE = '22023'; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %s = $1 AND organization_id = $2)', _tabela, CASE WHEN _tabela = 'organization_members' THEN 'user_id' ELSE 'id' END)
    INTO ok USING _id::uuid, _org;
  IF NOT ok THEN RAISE EXCEPTION 'A regra cita algo que não é desta agência (%).', _tabela USING ERRCODE = '22023'; END IF;
END $$;

CREATE FUNCTION public.automation_rules_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a jsonb; u text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A regra não pode mudar de agência.' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN NEW.created_by := auth.uid(); NEW.runs := 0; NEW.last_run_at := NULL; END IF;
  -- só revalida quando gatilho/ações mudam (permite desativar regra cuja referência foi apagada)
  IF TG_OP = 'UPDATE' AND NEW.trigger_config = OLD.trigger_config AND NEW.actions = OLD.actions AND NEW.trigger_type = OLD.trigger_type THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  PERFORM public.automation_check_ref(NEW.organization_id, 'projects', NEW.trigger_config->>'project_id');
  PERFORM public.automation_check_ref(NEW.organization_id, 'departments', NEW.trigger_config->>'department_id');
  PERFORM public.automation_check_ref(NEW.organization_id, 'forms', NEW.trigger_config->>'form_id');
  FOR a IN SELECT * FROM jsonb_array_elements(NEW.actions) LOOP
    IF coalesce(a->>'tipo', '') NOT IN ('criar_tarefa','atribuir','mover_etapa','etiquetar','notificar','mensagem_canal','criar_projeto') THEN
      RAISE EXCEPTION 'Ação desconhecida: %', a->>'tipo' USING ERRCODE = '22023';
    END IF;
    PERFORM public.automation_check_ref(NEW.organization_id, 'organization_members', a->>'owner_id');
    PERFORM public.automation_check_ref(NEW.organization_id, 'projects', a->>'project_id');
    PERFORM public.automation_check_ref(NEW.organization_id, 'departments', a->>'department_id');
    PERFORM public.automation_check_ref(NEW.organization_id, 'task_labels', a->>'label_id');
    PERFORM public.automation_check_ref(NEW.organization_id, 'chat_channels', a->>'channel_id');
    PERFORM public.automation_check_ref(NEW.organization_id, 'service_templates', a->>'template_id');
    IF jsonb_typeof(a->'user_ids') = 'array' THEN
      FOR u IN SELECT * FROM jsonb_array_elements_text(a->'user_ids') LOOP PERFORM public.automation_check_ref(NEW.organization_id, 'organization_members', u); END LOOP;
    END IF;
    IF a->>'tipo' = 'mover_etapa' AND coalesce(a->>'etapa', '') NOT IN ('a_fazer','em_andamento','em_revisao','concluida') THEN RAISE EXCEPTION 'Etapa inválida na regra.' USING ERRCODE = '22023'; END IF;
    IF a->>'tipo' = 'criar_tarefa' AND length(trim(coalesce(a->>'titulo', ''))) = 0 THEN RAISE EXCEPTION 'Informe o título da tarefa a criar.' USING ERRCODE = '22023'; END IF;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER automation_rules_before BEFORE INSERT OR UPDATE ON public.automation_rules FOR EACH ROW EXECUTE FUNCTION public.automation_rules_before();

-- ---------------------------------------------------------------------
-- Motor
-- ---------------------------------------------------------------------
-- {{titulo}}, {{cliente}}, {{responsavel}}, {{projeto}}, {{etapa}} no texto
CREATE FUNCTION public.automation_text(_t text, _ctx jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(replace(replace(coalesce(_t, ''),
    '{{titulo}}', coalesce(_ctx->>'titulo', '')), '{{cliente}}', coalesce(_ctx->>'cliente', '')),
    '{{responsavel}}', coalesce(_ctx->>'responsavel_nome', '')), '{{projeto}}', coalesce(_ctx->>'projeto', '')), '{{etapa}}', coalesce(_ctx->>'etapa', ''));
$$;

CREATE FUNCTION public.notify(_org uuid, _user uuid, _title text, _body text DEFAULT '', _link text DEFAULT '') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.notifications(organization_id, user_id, title, body, link)
  SELECT _org, _user, left(_title, 200), left(coalesce(_body, ''), 1000), coalesce(_link, '')
   WHERE _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = _org AND user_id = _user AND active);
$$;

-- executa as ações de uma regra; devolve um resumo
CREATE FUNCTION public.automation_execute(r public.automation_rules, _ctx jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a jsonb; feito text[] := '{}'; _t uuid; _alvo uuid := nullif(_ctx->>'task_id', '')::uuid; _u text; _dest uuid[]; _proj uuid; _cli uuid; item text; k int;
BEGIN
  FOR a IN SELECT * FROM jsonb_array_elements(r.actions) LOOP
    CASE a->>'tipo'
    WHEN 'criar_tarefa' THEN
      _proj := CASE WHEN a->>'project_id' = 'mesmo' THEN nullif(_ctx->>'project_id', '')::uuid ELSE nullif(a->>'project_id', '')::uuid END;
      INSERT INTO public.tasks(organization_id, project_id, title, description, owner_id, due_date, priority, department_id)
      VALUES (r.organization_id, _proj, left(public.automation_text(a->>'titulo', _ctx), 200),
        left(public.automation_text(coalesce(a->>'descricao', ''), _ctx) || E'\n\n(criada pela automação "' || r.name || '")', 5000),
        CASE WHEN a->>'owner_id' = 'responsavel' THEN nullif(_ctx->>'owner_id', '')::uuid ELSE nullif(a->>'owner_id', '')::uuid END,
        CASE WHEN a ? 'prazo_dias' THEN public.sp_today() + (a->>'prazo_dias')::int END,
        coalesce(nullif(a->>'prioridade', ''), 'normal'), nullif(a->>'department_id', '')::uuid)
      RETURNING id INTO _t;
      k := 0;
      FOR item IN SELECT * FROM jsonb_array_elements_text(coalesce(a->'checklist', '[]')) LOOP
        IF length(trim(item)) > 0 THEN INSERT INTO public.task_checklist_items(organization_id, task_id, text, position) VALUES (r.organization_id, _t, left(trim(item), 300), k); k := k + 1; END IF;
      END LOOP;
      feito := array_append(feito, ('tarefa criada')::text);
    WHEN 'atribuir' THEN
      IF _alvo IS NOT NULL THEN UPDATE public.tasks SET owner_id = nullif(a->>'owner_id', '')::uuid WHERE id = _alvo; feito := array_append(feito, ('atribuída')::text); END IF;
    WHEN 'mover_etapa' THEN
      IF _alvo IS NOT NULL THEN UPDATE public.tasks SET stage = a->>'etapa' WHERE id = _alvo; feito := array_append(feito, (('movida para ' || public.task_stage_label(a->>'etapa')))::text); END IF;
    WHEN 'etiquetar' THEN
      IF _alvo IS NOT NULL THEN
        INSERT INTO public.task_label_links(task_id, label_id, organization_id) VALUES (_alvo, (a->>'label_id')::uuid, r.organization_id) ON CONFLICT DO NOTHING;
        feito := array_append(feito, ('etiquetada')::text);
      END IF;
    WHEN 'notificar' THEN
      _dest := '{}';
      IF jsonb_typeof(a->'user_ids') = 'array' THEN
        FOR _u IN SELECT * FROM jsonb_array_elements_text(a->'user_ids') LOOP
          _dest := _dest || CASE _u WHEN 'responsavel' THEN nullif(_ctx->>'owner_id', '')::uuid WHEN 'gerente' THEN nullif(_ctx->>'manager_id', '')::uuid ELSE public.try_uuid(_u) END;
        END LOOP;
      END IF;
      PERFORM public.notify(r.organization_id, x, public.automation_text(coalesce(a->>'titulo', r.name), _ctx), public.automation_text(coalesce(a->>'mensagem', ''), _ctx), coalesce(_ctx->>'link', ''))
        FROM unnest(_dest) x WHERE x IS NOT NULL GROUP BY x;
      feito := array_append(feito, ('notificação')::text);
    WHEN 'mensagem_canal' THEN
      INSERT INTO public.chat_messages(organization_id, channel_id, body)
      SELECT r.organization_id, c.id, left('⚙️ ' || public.automation_text(a->>'mensagem', _ctx), 4000)
        FROM public.chat_channels c WHERE c.id = (a->>'channel_id')::uuid AND c.archived_at IS NULL;
      feito := array_append(feito, ('mensagem no canal')::text);
    WHEN 'criar_projeto' THEN
      _cli := nullif(_ctx->>'client_id', '')::uuid;
      IF _cli IS NOT NULL THEN
        INSERT INTO public.projects(organization_id, client_id, name, status, start_date)
        VALUES (r.organization_id, _cli, left(public.automation_text(coalesce(nullif(a->>'nome', ''), '{{cliente}} — onboarding'), _ctx), 200), 'planejamento', public.sp_today())
        RETURNING id INTO _proj;
        IF nullif(a->>'template_id', '') IS NOT NULL THEN
          PERFORM set_config('app.sistema', 'on', true);
          PERFORM public.apply_service_template(_proj, (a->>'template_id')::uuid, public.sp_today());
          PERFORM set_config('app.sistema', '', true);
        END IF;
        feito := array_append(feito, ('projeto criado')::text);
      END IF;
    END CASE;
  END LOOP;
  RETURN array_to_string(feito, ', ');
END $$;

-- Dispara as regras do evento (com proteção contra ciclos)
CREATE FUNCTION public.automation_fire(_org uuid, _event text, _ctx jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.automation_rules; prof int := coalesce(nullif(current_setting('app.automacao_nivel', true), '')::int, 0); res text; c jsonb := _ctx;
BEGIN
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

-- contexto padrão de uma tarefa
CREATE FUNCTION public.automation_task_ctx(t public.tasks) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('task_id', t.id, 'ref_id', t.id, 'titulo', t.title, 'etapa', t.stage, 'project_id', t.project_id, 'department_id', t.department_id,
    'owner_id', t.owner_id, 'responsavel_nome', (SELECT display_name FROM public.profiles WHERE id = t.owner_id),
    'projeto', p.name, 'manager_id', p.manager_id, 'client_id', p.client_id, 'cliente', (SELECT company FROM public.clients WHERE id = p.client_id), 'link', '/tarefas')
  FROM (SELECT 1) x LEFT JOIN public.projects p ON p.id = t.project_id;
$$;

CREATE FUNCTION public.tasks_automation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.automation_fire(NEW.organization_id, 'tarefa_criada', public.automation_task_ctx(NEW));
  ELSIF NEW.stage <> OLD.stage THEN
    PERFORM public.automation_fire(NEW.organization_id, 'tarefa_etapa', public.automation_task_ctx(NEW));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tasks_automation AFTER INSERT OR UPDATE OF stage ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tasks_automation();

CREATE FUNCTION public.deals_automation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.stage <> OLD.stage THEN
    PERFORM public.automation_fire(NEW.organization_id, 'negocio_etapa', jsonb_build_object('ref_id', NEW.id, 'titulo', NEW.title, 'etapa', NEW.stage,
      'owner_id', NEW.owner_id, 'responsavel_nome', (SELECT display_name FROM public.profiles WHERE id = NEW.owner_id),
      'client_id', (SELECT client_id FROM public.crm_deals WHERE id = NEW.id), 'cliente', NEW.company, 'link', '/crm'));
  END IF;
  RETURN NULL;
END $$;
-- depois da criação do cliente (gatilho de venda ganha), para o client_id já existir
CREATE TRIGGER zz_deals_automation AFTER UPDATE OF stage ON public.crm_deals FOR EACH ROW EXECUTE FUNCTION public.deals_automation();

CREATE FUNCTION public.creatives_automation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status <> OLD.status THEN
    PERFORM public.automation_fire(NEW.organization_id, 'criativo_etapa', jsonb_build_object('ref_id', NEW.id, 'titulo', NEW.name, 'etapa', NEW.status,
      'owner_id', NEW.owner_id, 'responsavel_nome', (SELECT display_name FROM public.profiles WHERE id = NEW.owner_id), 'project_id', NEW.project_id,
      'client_id', NEW.client_id, 'cliente', (SELECT company FROM public.clients WHERE id = NEW.client_id), 'link', '/criativos'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER creatives_automation AFTER UPDATE OF status ON public.creatives FOR EACH ROW EXECUTE FUNCTION public.creatives_automation();

CREATE FUNCTION public.submissions_automation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.automation_fire(NEW.organization_id, 'demanda_recebida', jsonb_build_object('ref_id', NEW.id, 'form_id', NEW.form_id,
    'titulo', (SELECT name FROM public.forms WHERE id = NEW.form_id), 'client_id', NEW.client_id, 'cliente', (SELECT company FROM public.clients WHERE id = NEW.client_id), 'link', '/briefings'));
  RETURN NULL;
END $$;
CREATE TRIGGER submissions_automation AFTER INSERT ON public.form_submissions FOR EACH ROW EXECUTE FUNCTION public.submissions_automation();

CREATE FUNCTION public.proposals_automation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'aceita' AND OLD.status <> 'aceita' THEN
    PERFORM public.automation_fire(NEW.organization_id, 'proposta_aceita', jsonb_build_object('ref_id', NEW.id, 'titulo', NEW.title, 'owner_id', NEW.owner_id,
      'client_id', NEW.client_id, 'cliente', coalesce((SELECT company FROM public.clients WHERE id = NEW.client_id), (SELECT company FROM public.crm_deals WHERE id = NEW.deal_id)), 'link', '/propostas'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER proposals_automation AFTER UPDATE OF status ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposals_automation();

-- Regras diárias (tarefa atrasada): uma vez por tarefa por dia. Chamado pelo app (qualquer membro) e pelo pg_cron.
CREATE FUNCTION public.run_daily_automations(_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.automation_rules; t public.tasks; n int := 0; res text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  FOR r IN SELECT * FROM public.automation_rules WHERE organization_id = _org AND active AND trigger_type = 'tarefa_atrasada' LOOP
    FOR t IN SELECT * FROM public.tasks WHERE organization_id = _org AND stage <> 'concluida' AND due_date < public.sp_today()
               AND (coalesce(r.trigger_config->>'project_id', '') = '' OR project_id::text = r.trigger_config->>'project_id')
               AND (coalesce(r.trigger_config->>'department_id', '') = '' OR department_id::text = r.trigger_config->>'department_id')
               AND NOT EXISTS (SELECT 1 FROM public.automation_runs x WHERE x.rule_id = r.id AND x.ref_id = tasks.id AND x.run_day = public.sp_today() AND x.ok) LIMIT 200 LOOP
      BEGIN
        PERFORM set_config('app.automacao_nivel', '1', true);
        res := public.automation_execute(r, public.automation_task_ctx(t));
        PERFORM set_config('app.automacao_nivel', '0', true);
        INSERT INTO public.automation_runs(organization_id, rule_id, event, ref_id, ok, message) VALUES (_org, r.id, 'tarefa_atrasada', t.id, true, left(coalesce(res, ''), 1000));
        n := n + 1;
      EXCEPTION WHEN others THEN
        PERFORM set_config('app.automacao_nivel', '0', true);
        INSERT INTO public.automation_runs(organization_id, rule_id, event, ref_id, ok, message) VALUES (_org, r.id, 'tarefa_atrasada', t.id, false, left(SQLERRM, 1000));
      END;
    END LOOP;
    IF n > 0 THEN UPDATE public.automation_rules SET runs = runs + n, last_run_at = now() WHERE id = r.id; END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION public.run_daily_automations_all() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o record; n int := 0;
BEGIN
  FOR o IN SELECT DISTINCT organization_id FROM public.automation_rules WHERE active AND trigger_type = 'tarefa_atrasada' LOOP
    n := n + public.run_daily_automations(o.organization_id);
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION public.notifications_mark_read(_ids uuid[] DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.notifications SET read_at = now() WHERE user_id = auth.uid() AND read_at IS NULL AND (_ids IS NULL OR id = ANY (_ids));
$$;

-- ---------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications, public.automation_rules, public.automation_runs FROM anon, authenticated;
GRANT ALL ON public.notifications, public.automation_rules, public.automation_runs TO service_role;

GRANT SELECT, DELETE ON public.notifications TO authenticated;
CREATE POLICY notif_read ON public.notifications FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY notif_delete ON public.notifications FOR DELETE TO authenticated USING (user_id = auth.uid());

GRANT SELECT, DELETE ON public.automation_rules TO authenticated;
GRANT INSERT (organization_id, name, active, trigger_type, trigger_config, actions) ON public.automation_rules TO authenticated;
GRANT UPDATE (name, active, trigger_type, trigger_config, actions) ON public.automation_rules TO authenticated;
CREATE POLICY rules_read ON public.automation_rules FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY rules_write ON public.automation_rules FOR INSERT TO authenticated WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY rules_update ON public.automation_rules FOR UPDATE TO authenticated USING (public.is_org_admin(organization_id)) WITH CHECK (public.is_org_admin(organization_id));
CREATE POLICY rules_delete ON public.automation_rules FOR DELETE TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT ON public.automation_runs TO authenticated;
CREATE POLICY runs_read ON public.automation_runs FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));

REVOKE ALL ON FUNCTION public.automation_check_ref(uuid, text, text), public.automation_rules_before(), public.automation_text(text, jsonb),
  public.notify(uuid, uuid, text, text, text), public.automation_execute(public.automation_rules, jsonb), public.automation_fire(uuid, text, jsonb),
  public.automation_task_ctx(public.tasks), public.tasks_automation(), public.deals_automation(), public.creatives_automation(), public.submissions_automation(),
  public.proposals_automation(), public.run_daily_automations(uuid), public.run_daily_automations_all(), public.notifications_mark_read(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_daily_automations(uuid), public.notifications_mark_read(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_daily_automations_all() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      PERFORM cron.schedule('dftarget-automacoes', '0 11 * * *', 'SELECT public.run_daily_automations_all()');
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron indisponível (%); as regras diárias rodam ao abrir o sistema.', SQLERRM;
    END;
  END IF;
END $$;
