-- =====================================================================
-- Etapa 14: Assistente de IA (Claude) e relatórios por IA
--
-- O assistente roda numa função do servidor (api/assistente.ts). Ele consulta e altera
-- dados SEMPRE com o login de quem pergunta (RLS vale como em qualquer tela); este bloco
-- só acrescenta:
--   * liga/desliga e limite mensal de tokens por agência;
--   * registro de uso (tokens, ações executadas), gravado apenas pelo servidor;
--   * notify_team: aviso a pessoas da equipe (usado pelo assistente e disponível às telas).
-- As conversas não ficam guardadas no banco.
-- =====================================================================

ALTER TABLE public.organizations
  ADD COLUMN ai_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN ai_monthly_tokens bigint NOT NULL DEFAULT 2000000 CHECK (ai_monthly_tokens BETWEEN 0 AND 1000000000);
COMMENT ON COLUMN public.organizations.ai_monthly_tokens IS 'Limite mensal de tokens do assistente (0 = sem limite).';
GRANT UPDATE (ai_enabled, ai_monthly_tokens) ON public.organizations TO authenticated;

CREATE TABLE public.ai_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('assistente','relatorio')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 80),
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  actions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(actions) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_org_idx ON public.ai_usage(organization_id, created_at DESC);
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
-- cada um vê o próprio uso; administradores veem o da agência
CREATE POLICY ai_usage_read ON public.ai_usage FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_member(organization_id) OR public.is_org_admin(organization_id));
GRANT SELECT ON public.ai_usage TO authenticated;
CREATE TRIGGER ai_usage_immutable BEFORE UPDATE OR DELETE ON public.ai_usage FOR EACH ROW EXECUTE FUNCTION public.reject_change();

-- tokens usados no mês corrente (fuso de São Paulo)
CREATE FUNCTION public.ai_tokens_month(_org uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(input_tokens + output_tokens), 0)::bigint FROM public.ai_usage
   WHERE organization_id = _org
     AND created_at >= (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo');
$$;

-- o servidor consulta antes de chamar a IA (com o login de quem pede)
CREATE FUNCTION public.ai_quota(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.organizations; usado bigint;
BEGIN
  IF NOT public.is_member(_org) THEN RAISE EXCEPTION 'Sem acesso a esta agência.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM public.organizations WHERE id = _org;
  usado := public.ai_tokens_month(_org);
  RETURN jsonb_build_object(
    'ativo', o.ai_enabled,
    'limite', o.ai_monthly_tokens,
    'usado', usado,
    'liberado', o.ai_enabled AND (o.ai_monthly_tokens = 0 OR usado < o.ai_monthly_tokens));
END $$;

-- gravado só pelo servidor (chave de serviço): o navegador não consegue forjar o consumo
CREATE FUNCTION public.ai_usage_log(_org uuid, _user uuid, _kind text, _model text, _input integer, _output integer, _actions jsonb DEFAULT '[]')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE organization_id = _org AND user_id = _user) THEN
    RAISE EXCEPTION 'Pessoa não pertence à agência.';
  END IF;
  INSERT INTO public.ai_usage(organization_id, user_id, kind, model, input_tokens, output_tokens, actions)
  VALUES (_org, _user, _kind, left(_model, 80), greatest(coalesce(_input, 0), 0), greatest(coalesce(_output, 0), 0),
          CASE WHEN jsonb_typeof(_actions) = 'array' THEN _actions ELSE '[]' END)
  RETURNING id INTO _id;
  RETURN _id;
END $$;

-- consumo do mês por pessoa (tela de configurações; só administradores)
CREATE FUNCTION public.ai_usage_summary(_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'usado', public.ai_tokens_month(_org),
    'pessoas', coalesce((
      SELECT jsonb_agg(x ORDER BY (x->>'tokens')::bigint DESC) FROM (
        SELECT jsonb_build_object('user_id', u.user_id, 'nome', coalesce(nullif(p.display_name, ''), 'Sem nome'),
                 'pedidos', count(*), 'tokens', sum(u.input_tokens + u.output_tokens),
                 'acoes', coalesce(sum(jsonb_array_length(u.actions)), 0)) AS x
          FROM public.ai_usage u LEFT JOIN public.profiles p ON p.id = u.user_id
         WHERE u.organization_id = _org
           AND u.created_at >= (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')
         GROUP BY u.user_id, p.display_name) s), '[]'));
END $$;

-- avisar pessoas da equipe (notificação no sininho); quem avisa precisa poder editar
CREATE FUNCTION public.notify_team(_org uuid, _users uuid[], _title text, _body text DEFAULT '', _link text DEFAULT '')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Sem permissão para avisar a equipe.' USING ERRCODE = '42501'; END IF;
  IF coalesce(array_length(_users, 1), 0) = 0 OR array_length(_users, 1) > 50 THEN RAISE EXCEPTION 'Escolha de 1 a 50 pessoas.'; END IF;
  IF length(trim(coalesce(_title, ''))) = 0 THEN RAISE EXCEPTION 'Informe o título do aviso.'; END IF;
  IF coalesce(_link, '') <> '' AND _link !~ '^/[a-z0-9/_?=&-]*$' THEN RAISE EXCEPTION 'Link inválido.'; END IF;
  INSERT INTO public.notifications(organization_id, user_id, title, body, link)
  SELECT _org, m.user_id, left(trim(_title), 200),
         left(coalesce(_body, '') || CASE WHEN coalesce(_body, '') = '' THEN '' ELSE E'\n' END || '— ' || public.actor_name(), 1000),
         coalesce(_link, '')
    FROM public.organization_members m
   WHERE m.organization_id = _org AND m.active AND m.user_id = ANY(_users);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE EXECUTE ON FUNCTION public.ai_tokens_month(uuid), public.ai_quota(uuid), public.ai_usage_summary(uuid),
  public.ai_usage_log(uuid, uuid, text, text, integer, integer, jsonb),
  public.notify_team(uuid, uuid[], text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_quota(uuid), public.ai_usage_summary(uuid), public.notify_team(uuid, uuid[], text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ai_usage_log(uuid, uuid, text, text, integer, integer, jsonb) TO service_role;
