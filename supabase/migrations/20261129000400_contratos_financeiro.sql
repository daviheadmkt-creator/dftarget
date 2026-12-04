-- =====================================================================
-- DFTARGET ERP — Etapa 4: Contratos e Financeiro
-- Regras:
--  * financeiro e contratos são visíveis só para admin e financeiro (dados sensíveis)
--  * valores em centavos (bigint); datas de vencimento/baixa no fuso de São Paulo
--  * contrato MENSAL gera uma cobrança por mês (até o mês seguinte ao atual), sem duplicar;
--    contrato PONTUAL gera uma única cobrança; o dia do vencimento acompanha o 1º vencimento
--    (31 vira 28/29/30 nos meses mais curtos)
--  * cancelar exige motivo e remove as cobranças ainda não vencidas (as vencidas continuam devidas)
--  * baixa: data não pode ser no futuro; valor pago pode diferir do previsto (juros/desconto)
--  * lançamento liquidado ou gerado por contrato não pode ser excluído
--  * todo o histórico é gravado pelo banco, com o autor real, e é imutável
-- =====================================================================

CREATE FUNCTION public.sp_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date;
$$;

-- ---------------------------------------------------------------------
-- Contas (banco, caixa, cartão…)
-- ---------------------------------------------------------------------
CREATE TABLE public.finance_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL DEFAULT 'corrente' CHECK (kind IN ('corrente','poupanca','caixa','investimento','cartao','outro')),
  opening_balance bigint NOT NULL DEFAULT 0 CHECK (opening_balance BETWEEN -99999999999 AND 99999999999),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX finance_accounts_name_idx ON public.finance_accounts(organization_id, lower(trim(name)));

-- ---------------------------------------------------------------------
-- Contratos
-- ---------------------------------------------------------------------
CREATE TABLE public.contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 180),
  kind text NOT NULL CHECK (kind IN ('mensal','pontual')),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 99999999999),
  start_date date NOT NULL CHECK (start_date BETWEEN '2000-01-01' AND '2100-12-31'),
  end_date date,
  account_id uuid NOT NULL,
  category text NOT NULL DEFAULT 'Honorários de agência' CHECK (length(trim(category)) BETWEEN 1 AND 80),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  cancelled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  cancelled_by uuid REFERENCES auth.users(id),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (account_id, organization_id) REFERENCES public.finance_accounts(id, organization_id),
  CHECK (end_date IS NULL OR (kind = 'mensal' AND end_date >= start_date)),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE INDEX contracts_org_idx ON public.contracts(organization_id, cancelled_at);
CREATE INDEX contracts_client_idx ON public.contracts(client_id);

-- ---------------------------------------------------------------------
-- Lançamentos (contas a receber e a pagar)
-- ---------------------------------------------------------------------
CREATE TABLE public.finance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('receita','despesa')),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 200),
  client_id uuid,
  party text NOT NULL DEFAULT '' CHECK (length(party) <= 180),
  category text NOT NULL DEFAULT 'Outros' CHECK (length(trim(category)) BETWEEN 1 AND 80),
  amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 99999999999),
  due_date date NOT NULL CHECK (due_date BETWEEN '2000-01-01' AND '2100-12-31'),
  paid_date date,
  paid_amount bigint CHECK (paid_amount IS NULL OR paid_amount BETWEEN 0 AND 99999999999),
  account_id uuid NOT NULL,
  project_id uuid,
  contract_id uuid,
  period date,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (account_id, organization_id) REFERENCES public.finance_accounts(id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id),
  FOREIGN KEY (contract_id, organization_id) REFERENCES public.contracts(id, organization_id),
  UNIQUE (contract_id, period),
  CHECK ((contract_id IS NULL AND period IS NULL) OR (contract_id IS NOT NULL AND period IS NOT NULL AND kind = 'receita')),
  CHECK ((paid_date IS NULL) = (paid_amount IS NULL))
);
CREATE INDEX finance_org_due_idx ON public.finance_entries(organization_id, due_date);
CREATE INDEX finance_org_paid_idx ON public.finance_entries(organization_id, paid_date);
CREATE INDEX finance_contract_idx ON public.finance_entries(contract_id);
CREATE INDEX finance_account_idx ON public.finance_entries(account_id);

-- ---------------------------------------------------------------------
-- Histórico financeiro (lançamentos e contratos) — só admin/financeiro leem
-- ---------------------------------------------------------------------
CREATE TABLE public.finance_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  entity text NOT NULL CHECK (entity IN ('lancamento','contrato','conta')),
  entity_id uuid NOT NULL,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(text) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX finance_history_idx ON public.finance_history(organization_id, entity, entity_id, id DESC);
CREATE TRIGGER finance_history_immutable BEFORE UPDATE ON public.finance_history FOR EACH ROW EXECUTE FUNCTION public.reject_change();

CREATE FUNCTION public.log_finance(_org uuid, _entity text, _id uuid, _text text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.finance_history(organization_id, entity, entity_id, actor_id, actor_name, text)
  VALUES (_org, _entity, _id, auth.uid(), CASE WHEN auth.uid() IS NULL THEN 'Sistema' ELSE public.actor_name() END, left(_text, 500));
$$;

CREATE FUNCTION public.date_text(_d date) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(_d, 'DD/MM/YYYY');
$$;

-- ---------------------------------------------------------------------
-- Conta padrão: toda agência nasce com a "Conta principal"
-- ---------------------------------------------------------------------
CREATE FUNCTION public.organizations_default_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.finance_accounts(organization_id, name, kind) VALUES (NEW.id, 'Conta principal', 'corrente');
  RETURN NEW;
END $$;
CREATE TRIGGER organizations_default_account AFTER INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.organizations_default_account();
INSERT INTO public.finance_accounts(organization_id, name, kind) SELECT id, 'Conta principal', 'corrente' FROM public.organizations;

CREATE FUNCTION public.default_account(_org uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  SELECT id INTO _id FROM public.finance_accounts WHERE organization_id = _org AND active ORDER BY created_at, id LIMIT 1;
  IF _id IS NULL THEN RAISE EXCEPTION 'Cadastre uma conta ativa antes de lançar.' USING ERRCODE = '22023'; END IF;
  RETURN _id;
END $$;

CREATE FUNCTION public.assert_active_account(_account uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.finance_accounts WHERE id = _account AND NOT active) THEN
    RAISE EXCEPTION 'A conta escolhida está desativada.' USING ERRCODE = '22023';
  END IF;
END $$;

CREATE FUNCTION public.finance_accounts_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_finance(NEW.organization_id, 'conta', NEW.id, 'Conta criada: ' || NEW.name || ' · saldo inicial ' || public.money_text(NEW.opening_balance));
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência da conta não pode mudar.' USING ERRCODE = '42501'; END IF;
    IF NEW.opening_balance <> OLD.opening_balance THEN
      PERFORM public.log_finance(NEW.organization_id, 'conta', NEW.id, 'Saldo inicial: ' || public.money_text(OLD.opening_balance) || ' → ' || public.money_text(NEW.opening_balance));
    END IF;
    IF NEW.active <> OLD.active THEN
      PERFORM public.log_finance(NEW.organization_id, 'conta', NEW.id, CASE WHEN NEW.active THEN 'Conta reativada' ELSE 'Conta desativada' END);
    END IF;
    IF NEW.name <> OLD.name THEN
      PERFORM public.log_finance(NEW.organization_id, 'conta', NEW.id, 'Conta renomeada: ' || OLD.name || ' → ' || NEW.name);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_accounts_trg AFTER INSERT OR UPDATE ON public.finance_accounts FOR EACH ROW EXECUTE FUNCTION public.finance_accounts_trg();

-- ---------------------------------------------------------------------
-- Lançamentos: validação e histórico
-- ---------------------------------------------------------------------
CREATE FUNCTION public.finance_entries_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência do lançamento não pode mudar.' USING ERRCODE = '42501'; END IF;
    NEW.created_by := OLD.created_by;
    NEW.contract_id := OLD.contract_id;
    NEW.period := OLD.period;
  ELSE
    NEW.created_by := auth.uid();
  END IF;
  IF NEW.account_id IS NULL THEN NEW.account_id := public.default_account(NEW.organization_id); END IF;
  IF TG_OP = 'INSERT' OR NEW.account_id <> OLD.account_id THEN PERFORM public.assert_active_account(NEW.account_id); END IF;
  NEW.description := trim(NEW.description);
  NEW.party := trim(NEW.party);
  IF NEW.paid_date IS NULL THEN
    NEW.paid_amount := NULL;
  ELSE
    NEW.paid_amount := coalesce(NEW.paid_amount, NEW.amount);
    IF NEW.paid_date > public.sp_today() AND (TG_OP = 'INSERT' OR NEW.paid_date IS DISTINCT FROM OLD.paid_date) THEN
      RAISE EXCEPTION 'A data da baixa não pode ser no futuro.' USING ERRCODE = '22023';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER finance_entries_before BEFORE INSERT OR UPDATE ON public.finance_entries FOR EACH ROW EXECUTE FUNCTION public.finance_entries_before();

CREATE FUNCTION public.finance_entries_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _conta text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id,
      CASE WHEN NEW.contract_id IS NOT NULL THEN 'Cobrança gerada pelo contrato: ' ELSE 'Lançamento criado: ' END
      || NEW.description || ' · ' || public.money_text(NEW.amount) || ' · vence ' || public.date_text(NEW.due_date)
      || CASE WHEN NEW.paid_date IS NOT NULL THEN ' (já liquidado em ' || public.date_text(NEW.paid_date) || ')' ELSE '' END);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.log_finance(OLD.organization_id, 'lancamento', OLD.id, 'Lançamento excluído: ' || OLD.description || ' · ' || public.money_text(OLD.amount));
    RETURN OLD;
  END IF;
  IF OLD.paid_date IS NULL AND NEW.paid_date IS NOT NULL THEN
    SELECT name INTO _conta FROM public.finance_accounts WHERE id = NEW.account_id;
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Baixa registrada: ' || public.money_text(NEW.paid_amount)
      || ' em ' || public.date_text(NEW.paid_date) || ' · ' || coalesce(_conta, ''));
  ELSIF OLD.paid_date IS NOT NULL AND NEW.paid_date IS NULL THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Baixa estornada (era ' || public.money_text(OLD.paid_amount) || ' em ' || public.date_text(OLD.paid_date) || ')');
  ELSIF NEW.paid_date IS DISTINCT FROM OLD.paid_date OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Baixa corrigida: ' || public.money_text(NEW.paid_amount) || ' em ' || public.date_text(NEW.paid_date));
  END IF;
  IF NEW.amount <> OLD.amount THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Valor: ' || public.money_text(OLD.amount) || ' → ' || public.money_text(NEW.amount));
  END IF;
  IF NEW.due_date <> OLD.due_date THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Vencimento: ' || public.date_text(OLD.due_date) || ' → ' || public.date_text(NEW.due_date));
  END IF;
  IF NEW.kind <> OLD.kind OR NEW.description <> OLD.description OR NEW.category <> OLD.category OR NEW.party <> OLD.party
     OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR (NEW.account_id <> OLD.account_id AND NOT (OLD.paid_date IS NULL AND NEW.paid_date IS NOT NULL)) OR NEW.notes <> OLD.notes THEN
    PERFORM public.log_finance(NEW.organization_id, 'lancamento', NEW.id, 'Dados do lançamento alterados');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_entries_history AFTER INSERT OR UPDATE OR DELETE ON public.finance_entries FOR EACH ROW EXECUTE FUNCTION public.finance_entries_history();

-- ---------------------------------------------------------------------
-- Geração das cobranças de contrato (idempotente: UNIQUE(contract_id, period))
-- ---------------------------------------------------------------------
CREATE FUNCTION public.generate_contract_entries(_contract uuid, _today date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c public.contracts;
  m date; ultimo date; venc date; dia int; n int := 0; k int; cli text;
BEGIN
  SELECT * INTO c FROM public.contracts WHERE id = _contract FOR UPDATE;
  IF NOT FOUND OR c.cancelled_at IS NOT NULL THEN RETURN 0; END IF;
  m := date_trunc('month', c.start_date)::date;
  IF c.kind = 'pontual' THEN
    ultimo := m;
  ELSE
    ultimo := (date_trunc('month', _today) + interval '1 month')::date; -- cobra até o mês seguinte
    IF c.end_date IS NOT NULL THEN ultimo := least(ultimo, date_trunc('month', c.end_date)::date); END IF;
  END IF;
  SELECT company INTO cli FROM public.clients WHERE id = c.client_id;
  dia := extract(day FROM c.start_date)::int;
  WHILE m <= ultimo LOOP
    venc := m + (least(dia, extract(day FROM (m + interval '1 month - 1 day'))::int) - 1);
    INSERT INTO public.finance_entries(organization_id, contract_id, period, kind, description, client_id, party, category, amount, due_date, account_id)
    VALUES (c.organization_id, c.id, m, 'receita',
      CASE WHEN c.kind = 'mensal' THEN left(c.title, 185) || ' · ' || to_char(m, 'MM/YYYY') ELSE c.title END,
      c.client_id, coalesce(cli, ''), c.category, c.amount, venc, c.account_id)
    ON CONFLICT (contract_id, period) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
    m := (m + interval '1 month')::date;
  END LOOP;
  RETURN n;
END $$;

CREATE FUNCTION public.contracts_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id THEN RAISE EXCEPTION 'A agência do contrato não pode mudar.' USING ERRCODE = '42501'; END IF;
    IF OLD.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Contrato cancelado não pode ser alterado.' USING ERRCODE = '42501'; END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
    NEW.cancelled_at := NULL; NEW.cancel_reason := NULL; NEW.cancelled_by := NULL;
  END IF;
  IF NEW.account_id IS NULL THEN NEW.account_id := public.default_account(NEW.organization_id); END IF;
  IF TG_OP = 'INSERT' OR NEW.account_id <> OLD.account_id THEN PERFORM public.assert_active_account(NEW.account_id); END IF;
  NEW.title := trim(NEW.title);
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER contracts_before BEFORE INSERT OR UPDATE ON public.contracts FOR EACH ROW EXECUTE FUNCTION public.contracts_before();

CREATE FUNCTION public.contracts_after() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_finance(NEW.organization_id, 'contrato', NEW.id, 'Contrato criado: ' || NEW.title || ' · '
      || CASE WHEN NEW.kind = 'mensal' THEN 'mensal de ' ELSE 'pontual de ' END || public.money_text(NEW.amount)
      || ' · 1º vencimento ' || public.date_text(NEW.start_date));
    PERFORM public.generate_contract_entries(NEW.id, public.sp_today());
    RETURN NEW;
  END IF;
  IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF; -- cancelamento é tratado em cancel_contract
  IF NEW.amount <> OLD.amount THEN
    UPDATE public.finance_entries SET amount = NEW.amount
     WHERE contract_id = NEW.id AND paid_date IS NULL AND due_date >= public.sp_today();
    GET DIAGNOSTICS k = ROW_COUNT;
    PERFORM public.log_finance(NEW.organization_id, 'contrato', NEW.id, 'Valor: ' || public.money_text(OLD.amount) || ' → ' || public.money_text(NEW.amount)
      || ' (' || k || ' cobrança(s) em aberto ajustada(s))');
  END IF;
  IF NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    IF NEW.end_date IS NOT NULL THEN
      DELETE FROM public.finance_entries
       WHERE contract_id = NEW.id AND paid_date IS NULL AND period > date_trunc('month', NEW.end_date)::date;
      GET DIAGNOSTICS k = ROW_COUNT;
    ELSE k := 0;
    END IF;
    PERFORM public.log_finance(NEW.organization_id, 'contrato', NEW.id, 'Término: ' || coalesce(public.date_text(OLD.end_date), 'indeterminado')
      || ' → ' || coalesce(public.date_text(NEW.end_date), 'indeterminado') || CASE WHEN k > 0 THEN ' (' || k || ' cobrança(s) removida(s))' ELSE '' END);
  END IF;
  IF NEW.account_id <> OLD.account_id THEN
    UPDATE public.finance_entries SET account_id = NEW.account_id WHERE contract_id = NEW.id AND paid_date IS NULL;
  END IF;
  IF NEW.title <> OLD.title OR NEW.category <> OLD.category OR NEW.notes <> OLD.notes OR NEW.account_id <> OLD.account_id THEN
    PERFORM public.log_finance(NEW.organization_id, 'contrato', NEW.id, 'Dados do contrato alterados');
  END IF;
  PERFORM public.generate_contract_entries(NEW.id, public.sp_today());
  RETURN NEW;
END $$;
CREATE TRIGGER contracts_after AFTER INSERT OR UPDATE ON public.contracts FOR EACH ROW EXECUTE FUNCTION public.contracts_after();

-- ---------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------
-- Cancela o contrato; remove as cobranças em aberto ainda não vencidas
-- (e, se _remove_overdue, também as vencidas em aberto). Devolve quantas removeu.
CREATE FUNCTION public.cancel_contract(_contract uuid, _reason text, _remove_overdue boolean DEFAULT false) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.contracts; k int;
BEGIN
  SELECT * INTO c FROM public.contracts WHERE id = _contract FOR UPDATE;
  IF NOT FOUND OR NOT public.can_finance(c.organization_id) THEN
    RAISE EXCEPTION 'Contrato não encontrado ou sem permissão.' USING ERRCODE = '42501';
  END IF;
  IF c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'O contrato já está cancelado.' USING ERRCODE = '22023'; END IF;
  IF length(trim(coalesce(_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.contracts SET cancelled_at = now(), cancel_reason = trim(_reason), cancelled_by = auth.uid() WHERE id = _contract;
  DELETE FROM public.finance_entries
   WHERE contract_id = _contract AND paid_date IS NULL AND (due_date >= public.sp_today() OR coalesce(_remove_overdue, false));
  GET DIAGNOSTICS k = ROW_COUNT;
  PERFORM public.log_finance(c.organization_id, 'contrato', c.id, 'Contrato cancelado: ' || trim(_reason) || ' (' || k || ' cobrança(s) em aberto removida(s))');
  RETURN k;
END $$;

-- Gera as cobranças que faltam dos contratos da agência (chamado ao abrir o financeiro;
-- garante o funcionamento mesmo sem o agendador pg_cron). Devolve quantas criou.
CREATE FUNCTION public.sync_contracts(_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0;
BEGIN
  IF NOT public.can_finance(_org) THEN RAISE EXCEPTION 'Sem permissão para o financeiro.' USING ERRCODE = '42501'; END IF;
  FOR r IN SELECT id FROM public.contracts WHERE organization_id = _org AND cancelled_at IS NULL AND kind = 'mensal' ORDER BY id LOOP
    n := n + public.generate_contract_entries(r.id, public.sp_today());
  END LOOP;
  RETURN n;
END $$;

-- Rotina diária (pg_cron / service_role) para todas as agências.
CREATE FUNCTION public.run_monthly_contracts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT id FROM public.contracts WHERE cancelled_at IS NULL AND kind = 'mensal' ORDER BY id LOOP
    n := n + public.generate_contract_entries(r.id, public.sp_today());
  END LOOP;
  RETURN n;
END $$;

-- Lançamento com parcelamento: o valor TOTAL é dividido em N parcelas mensais
-- (os centavos que sobram vão na 1ª). Roda com as permissões de quem chama (RLS vale).
CREATE FUNCTION public.create_entries(_org uuid, _entry jsonb, _installments integer DEFAULT 1) RETURNS uuid[]
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  n int := coalesce(_installments, 1);
  total bigint := (_entry->>'amount')::bigint;
  base date := (_entry->>'due_date')::date;
  descr text := trim(coalesce(_entry->>'description', ''));
  ids uuid[] := '{}';
  _id uuid;
BEGIN
  IF n NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'O parcelamento vai de 1 a 60 vezes.' USING ERRCODE = '22023'; END IF;
  IF total IS NULL OR total < n THEN RAISE EXCEPTION 'Informe um valor maior que zero.' USING ERRCODE = '22023'; END IF;
  IF n > 1 AND nullif(_entry->>'paid_date', '') IS NOT NULL THEN
    RAISE EXCEPTION 'Lançamento parcelado não pode nascer liquidado: dê baixa em cada parcela.' USING ERRCODE = '22023';
  END IF;
  FOR i IN 1..n LOOP
    INSERT INTO public.finance_entries(organization_id, kind, description, client_id, party, category, amount, due_date,
      paid_date, paid_amount, account_id, project_id, notes)
    VALUES (_org, _entry->>'kind',
      CASE WHEN n > 1 THEN left(descr, 190) || ' (' || i || '/' || n || ')' ELSE descr END,
      nullif(_entry->>'client_id', '')::uuid, coalesce(_entry->>'party', ''), coalesce(nullif(_entry->>'category', ''), 'Outros'),
      total / n + CASE WHEN i = 1 THEN total % n ELSE 0 END,
      (base + make_interval(months => i - 1))::date,
      nullif(_entry->>'paid_date', '')::date, nullif(_entry->>'paid_amount', '')::bigint,
      nullif(_entry->>'account_id', '')::uuid, nullif(_entry->>'project_id', '')::uuid, coalesce(_entry->>'notes', ''))
    RETURNING id INTO _id;
    ids := ids || _id;
  END LOOP;
  RETURN ids;
END $$;

-- Saldo de cada conta (saldo inicial + recebido − pago), opcionalmente até uma data.
CREATE FUNCTION public.account_balances(_org uuid, _until date DEFAULT NULL)
RETURNS TABLE (account_id uuid, balance bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT a.id,
         (a.opening_balance + coalesce(sum(CASE WHEN e.kind = 'receita' THEN e.paid_amount ELSE -e.paid_amount END)
            FILTER (WHERE e.paid_date IS NOT NULL AND (_until IS NULL OR e.paid_date <= _until)), 0))::bigint
    FROM public.finance_accounts a
    LEFT JOIN public.finance_entries e ON e.account_id = a.id
   WHERE a.organization_id = _org
   GROUP BY a.id, a.opening_balance;
$$;

-- ---------------------------------------------------------------------
-- RLS e privilégios mínimos
-- ---------------------------------------------------------------------
ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_accounts, public.contracts, public.finance_entries, public.finance_history FROM anon, authenticated;
GRANT ALL ON public.finance_accounts, public.contracts, public.finance_entries, public.finance_history TO service_role;

GRANT SELECT, DELETE ON public.finance_accounts TO authenticated;
GRANT INSERT (organization_id, name, kind, opening_balance, active) ON public.finance_accounts TO authenticated;
GRANT UPDATE (name, kind, opening_balance, active) ON public.finance_accounts TO authenticated;
CREATE POLICY accounts_read ON public.finance_accounts FOR SELECT TO authenticated USING (public.can_finance(organization_id));
CREATE POLICY accounts_insert ON public.finance_accounts FOR INSERT TO authenticated WITH CHECK (public.can_finance(organization_id));
CREATE POLICY accounts_update ON public.finance_accounts FOR UPDATE TO authenticated USING (public.can_finance(organization_id)) WITH CHECK (public.can_finance(organization_id));
CREATE POLICY accounts_delete ON public.finance_accounts FOR DELETE TO authenticated USING (public.can_finance(organization_id));

GRANT SELECT ON public.contracts TO authenticated;
GRANT INSERT (organization_id, client_id, title, kind, amount, start_date, end_date, account_id, category, notes) ON public.contracts TO authenticated;
GRANT UPDATE (title, amount, end_date, account_id, category, notes) ON public.contracts TO authenticated;
CREATE POLICY contracts_read ON public.contracts FOR SELECT TO authenticated USING (public.can_finance(organization_id));
CREATE POLICY contracts_insert ON public.contracts FOR INSERT TO authenticated WITH CHECK (public.can_finance(organization_id));
CREATE POLICY contracts_update ON public.contracts FOR UPDATE TO authenticated USING (public.can_finance(organization_id)) WITH CHECK (public.can_finance(organization_id));

GRANT SELECT, DELETE ON public.finance_entries TO authenticated;
GRANT INSERT (organization_id, kind, description, client_id, party, category, amount, due_date, paid_date, paid_amount, account_id, project_id, notes)
  ON public.finance_entries TO authenticated;
GRANT UPDATE (kind, description, client_id, party, category, amount, due_date, paid_date, paid_amount, account_id, project_id, notes)
  ON public.finance_entries TO authenticated;
CREATE POLICY entries_read ON public.finance_entries FOR SELECT TO authenticated USING (public.can_finance(organization_id));
CREATE POLICY entries_insert ON public.finance_entries FOR INSERT TO authenticated WITH CHECK (public.can_finance(organization_id) AND contract_id IS NULL);
CREATE POLICY entries_update ON public.finance_entries FOR UPDATE TO authenticated USING (public.can_finance(organization_id)) WITH CHECK (public.can_finance(organization_id));
CREATE POLICY entries_delete ON public.finance_entries FOR DELETE TO authenticated
  USING (public.can_finance(organization_id) AND contract_id IS NULL AND paid_date IS NULL);

GRANT SELECT ON public.finance_history TO authenticated;
CREATE POLICY finance_history_read ON public.finance_history FOR SELECT TO authenticated USING (public.can_finance(organization_id));

REVOKE ALL ON FUNCTION public.sp_today(), public.log_finance(uuid, text, uuid, text), public.date_text(date), public.organizations_default_account(),
  public.default_account(uuid), public.assert_active_account(uuid), public.finance_accounts_trg(), public.finance_entries_before(),
  public.finance_entries_history(), public.generate_contract_entries(uuid, date), public.contracts_before(), public.contracts_after(),
  public.cancel_contract(uuid, text, boolean), public.sync_contracts(uuid), public.run_monthly_contracts(),
  public.create_entries(uuid, jsonb, integer), public.account_balances(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sp_today(), public.cancel_contract(uuid, text, boolean), public.sync_contracts(uuid),
  public.create_entries(uuid, jsonb, integer), public.account_balances(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_monthly_contracts() TO service_role;

-- ---------------------------------------------------------------------
-- Agendador diário (03:00 de Brasília), quando o pg_cron existir no servidor
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
      PERFORM cron.schedule('dftarget-contratos', '0 6 * * *', 'SELECT public.run_monthly_contracts()');
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'pg_cron indisponível (%); as cobranças são geradas ao abrir o financeiro.', SQLERRM;
    END;
  END IF;
END $$;
