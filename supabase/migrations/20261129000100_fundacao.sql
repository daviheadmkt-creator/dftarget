-- =====================================================================
-- DFTARGET ERP — Etapa 1: Fundação (agência, equipe, papéis, convites, auditoria)
-- Todas as tabelas de negócio são isoladas por organization_id com RLS.
-- Papéis por organização:
--   admin      → tudo, inclusive equipe e configurações
--   editor     → cadastra e edita a operação (CRM, projetos, tarefas, criativos...)
--   financeiro → financeiro e contratos (+ leitura geral)
--   revisor    → leitura geral + aprovação interna de criativos
-- =====================================================================

-- ---------------------------------------------------------------------
-- Seguro por padrão: o Supabase concede acesso total a anon/authenticated em tudo o que for
-- criado no esquema public. Invertemos: nada fica acessível sem GRANT explícito em cada
-- migração (o RLS continua valendo por cima). Também tira o EXECUTE implícito de PUBLIC.
-- ---------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, PUBLIC;
-- o EXECUTE de PUBLIC em funções é padrão global do Postgres (a regra por esquema não o remove)
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ---------------------------------------------------------------------
-- Organizações (agências)
-- ---------------------------------------------------------------------
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 150),
  document text NOT NULL DEFAULT '' CHECK (length(document) <= 30),
  email text NOT NULL DEFAULT '' CHECK (length(email) <= 200),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  logo_url text NOT NULL DEFAULT '' CHECK (logo_url = '' OR logo_url ~ '^https://'),
  monthly_revenue_goal bigint NOT NULL DEFAULT 0 CHECK (monthly_revenue_goal BETWEEN 0 AND 99999999999),
  owner_id uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Perfis (nome de exibição da equipe)
-- ---------------------------------------------------------------------
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '' CHECK (length(display_name) <= 150),
  job_title text NOT NULL DEFAULT '' CHECK (length(job_title) <= 100),
  avatar_url text NOT NULL DEFAULT '' CHECK (avatar_url = '' OR avatar_url ~ '^https://'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Membros da organização
-- ---------------------------------------------------------------------
CREATE TABLE public.organization_members (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin','editor','financeiro','revisor')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX organization_members_user_idx ON public.organization_members(user_id);

-- ---------------------------------------------------------------------
-- Convites pendentes (aceitos automaticamente quando a pessoa cria a conta/entra)
-- ---------------------------------------------------------------------
CREATE TABLE public.organization_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(trim(email)) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text NOT NULL CHECK (role IN ('admin','editor','financeiro','revisor')),
  invited_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX organization_invites_open_uq ON public.organization_invites(organization_id, email)
  WHERE accepted_at IS NULL AND cancelled_at IS NULL;

-- ---------------------------------------------------------------------
-- Administradores gerais do sistema (acesso a todas as organizações)
-- ---------------------------------------------------------------------
CREATE TABLE public.system_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Auditoria genérica (histórico de alterações de qualquer módulo)
-- ---------------------------------------------------------------------
CREATE TABLE public.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid,
  entity text NOT NULL CHECK (length(entity) <= 60),
  entity_id text NOT NULL CHECK (length(entity_id) <= 80),
  action text NOT NULL CHECK (length(action) <= 60),
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON public.audit_logs(organization_id, entity, entity_id, created_at DESC);

-- =====================================================================
-- Funções de autorização (SECURITY DEFINER evita recursão de RLS)
-- =====================================================================
CREATE FUNCTION public.is_system_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.system_admins WHERE user_id = auth.uid());
$$;

CREATE FUNCTION public.member_role(_org uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.is_system_admin() THEN 'admin'
    ELSE (SELECT role FROM public.organization_members WHERE organization_id = _org AND user_id = auth.uid() AND active) END;
$$;

CREATE FUNCTION public.is_member(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.member_role(_org) IS NOT NULL;
$$;

CREATE FUNCTION public.has_role(_org uuid, _roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(public.member_role(_org) = ANY (_roles), false);
$$;

-- editor de operação (CRM, projetos, tarefas, tráfego, criativos)
CREATE FUNCTION public.can_edit(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(_org, ARRAY['admin','editor']);
$$;

-- financeiro e contratos
CREATE FUNCTION public.can_finance(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(_org, ARRAY['admin','financeiro']);
$$;

CREATE FUNCTION public.is_org_admin(_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(_org, ARRAY['admin']);
$$;

-- registra auditoria a partir de outras funções
CREATE FUNCTION public.log_audit(_org uuid, _entity text, _entity_id text, _action text, _details jsonb DEFAULT '{}')
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.audit_logs(organization_id, actor_id, entity, entity_id, action, details)
  VALUES (_org, auth.uid(), _entity, _entity_id, _action, coalesce(_details, '{}'));
$$;

-- updated_at automático
CREATE FUNCTION public.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER organizations_touch BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE TRIGGER profiles_touch BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- =====================================================================
-- Fluxo de cadastro
-- =====================================================================
-- Ao criar conta: cria perfil e aceita convites pendentes para o e-mail.
CREATE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles(id, display_name)
  VALUES (NEW.id, left(coalesce(nullif(trim(NEW.raw_user_meta_data->>'display_name'), ''), nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''),
                                split_part(coalesce(NEW.email, ''), '@', 1)), 150))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.organization_members(organization_id, user_id, role)
  SELECT i.organization_id, NEW.id, i.role FROM public.organization_invites i
  WHERE i.email = lower(NEW.email) AND i.accepted_at IS NULL AND i.cancelled_at IS NULL
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  UPDATE public.organization_invites SET accepted_at = now()
  WHERE email = lower(NEW.email) AND accepted_at IS NULL AND cancelled_at IS NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Para contas que já existiam quando o convite foi criado (chamado a cada login).
CREATE FUNCTION public.accept_pending_invites() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _email text; _n integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticação necessária' USING ERRCODE = '42501'; END IF;
  SELECT lower(email) INTO _email FROM auth.users WHERE id = auth.uid();
  INSERT INTO public.profiles(id) VALUES (auth.uid()) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.organization_members(organization_id, user_id, role)
  SELECT organization_id, auth.uid(), role FROM public.organization_invites
  WHERE email = _email AND accepted_at IS NULL AND cancelled_at IS NULL
  ON CONFLICT (organization_id, user_id) DO NOTHING;
  UPDATE public.organization_invites SET accepted_at = now()
  WHERE email = _email AND accepted_at IS NULL AND cancelled_at IS NULL;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- Instalação nova: a primeira conta cria a agência e vira administradora.
-- Depois disso, novas agências só podem ser criadas por um administrador geral do sistema;
-- as demais pessoas entram por convite.
CREATE FUNCTION public.can_create_workspace() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_system_admin() OR NOT EXISTS (SELECT 1 FROM public.organizations));
$$;

CREATE FUNCTION public.create_workspace(_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _org uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticação necessária' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(_name, ''))) NOT BETWEEN 1 AND 150 THEN RAISE EXCEPTION 'Informe o nome da agência (até 150 caracteres).' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('create_workspace'));
  IF NOT public.can_create_workspace() THEN
    RAISE EXCEPTION 'A agência já está configurada. Peça um convite ao administrador.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Sua conta já pertence a uma agência.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.organizations(name, owner_id) VALUES (trim(_name), auth.uid()) RETURNING id INTO _org;
  INSERT INTO public.organization_members(organization_id, user_id, role) VALUES (_org, auth.uid(), 'admin');
  INSERT INTO public.profiles(id) VALUES (auth.uid()) ON CONFLICT (id) DO NOTHING;
  PERFORM public.log_audit(_org, 'organization', _org::text, 'created', jsonb_build_object('name', trim(_name)));
  RETURN _org;
END $$;

-- =====================================================================
-- Gestão da equipe (somente administradores)
-- =====================================================================
CREATE FUNCTION public.organization_team(_org uuid)
RETURNS TABLE(user_id uuid, email text, role text, active boolean, display_name text, job_title text, avatar_url text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.user_id,
         CASE WHEN public.is_org_admin(_org) OR m.user_id = auth.uid() THEN u.email::text ELSE NULL END,
         m.role, m.active, coalesce(p.display_name, ''), coalesce(p.job_title, ''), coalesce(p.avatar_url, ''), m.created_at
  FROM public.organization_members m
  JOIN auth.users u ON u.id = m.user_id
  LEFT JOIN public.profiles p ON p.id = m.user_id
  WHERE m.organization_id = _org AND public.is_member(_org)
  ORDER BY m.active DESC, coalesce(nullif(p.display_name, ''), u.email::text);
$$;

CREATE FUNCTION public.invite_member(_org uuid, _email text, _role text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _target uuid; _mail text := lower(trim(coalesce(_email, '')));
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores gerenciam a equipe.' USING ERRCODE = '42501'; END IF;
  IF _role NOT IN ('admin','editor','financeiro','revisor') THEN RAISE EXCEPTION 'Papel inválido.' USING ERRCODE = '22023'; END IF;
  IF _mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Informe um e-mail válido.' USING ERRCODE = '22023'; END IF;
  SELECT id INTO _target FROM auth.users WHERE lower(email) = _mail;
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

CREATE FUNCTION public.cancel_invite(_invite uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _org uuid;
BEGIN
  SELECT organization_id INTO _org FROM public.organization_invites WHERE id = _invite AND accepted_at IS NULL AND cancelled_at IS NULL;
  IF _org IS NULL OR NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Convite não encontrado.' USING ERRCODE = '42501'; END IF;
  UPDATE public.organization_invites SET cancelled_at = now() WHERE id = _invite;
  PERFORM public.log_audit(_org, 'invite', _invite::text, 'cancelled');
END $$;

-- impede que a agência fique sem administrador ativo
CREATE FUNCTION public.guard_last_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR NEW.role <> 'admin' OR NOT NEW.active) AND OLD.role = 'admin' AND OLD.active
     AND NOT EXISTS (SELECT 1 FROM public.organization_members
                     WHERE organization_id = OLD.organization_id AND user_id <> OLD.user_id AND role = 'admin' AND active)
     AND EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.organization_id) THEN
    RAISE EXCEPTION 'A agência precisa de pelo menos um administrador ativo.' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER organization_members_last_admin BEFORE UPDATE OR DELETE ON public.organization_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_admin();

CREATE FUNCTION public.update_member(_org uuid, _user uuid, _role text, _active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores gerenciam a equipe.' USING ERRCODE = '42501'; END IF;
  IF _role NOT IN ('admin','editor','financeiro','revisor') THEN RAISE EXCEPTION 'Papel inválido.' USING ERRCODE = '22023'; END IF;
  UPDATE public.organization_members SET role = _role, active = coalesce(_active, true)
  WHERE organization_id = _org AND user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membro não encontrado.' USING ERRCODE = '42501'; END IF;
  PERFORM public.log_audit(_org, 'member', _user::text, 'updated', jsonb_build_object('role', _role, 'active', _active));
END $$;

CREATE FUNCTION public.remove_member(_org uuid, _user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_org_admin(_org) THEN RAISE EXCEPTION 'Somente administradores gerenciam a equipe.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.organization_members WHERE organization_id = _org AND user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membro não encontrado.' USING ERRCODE = '42501'; END IF;
  PERFORM public.log_audit(_org, 'member', _user::text, 'removed');
END $$;

-- =====================================================================
-- RLS e privilégios mínimos
-- =====================================================================
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.organizations, public.profiles, public.organization_members, public.organization_invites,
  public.system_admins, public.audit_logs FROM anon, authenticated;

GRANT SELECT ON public.organizations TO authenticated;
GRANT UPDATE (name, document, email, phone, logo_url, monthly_revenue_goal) ON public.organizations TO authenticated;
CREATE POLICY organizations_read ON public.organizations FOR SELECT TO authenticated USING (public.is_member(id));
CREATE POLICY organizations_update ON public.organizations FOR UPDATE TO authenticated
  USING (public.is_org_admin(id)) WITH CHECK (public.is_org_admin(id));

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name, job_title, avatar_url) ON public.profiles TO authenticated;
-- vê o próprio perfil e o de colegas de alguma organização em comum
CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated USING (
  id = auth.uid() OR public.is_system_admin() OR EXISTS (
    SELECT 1 FROM public.organization_members a JOIN public.organization_members b ON a.organization_id = b.organization_id
    WHERE a.user_id = auth.uid() AND a.active AND b.user_id = profiles.id));
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

GRANT SELECT ON public.organization_members TO authenticated;
CREATE POLICY members_read ON public.organization_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_member(organization_id));

GRANT SELECT ON public.organization_invites TO authenticated;
CREATE POLICY invites_read ON public.organization_invites FOR SELECT TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT ON public.system_admins TO authenticated;
CREATE POLICY system_admins_read ON public.system_admins FOR SELECT TO authenticated USING (user_id = auth.uid());

GRANT SELECT ON public.audit_logs TO authenticated;
CREATE POLICY audit_read ON public.audit_logs FOR SELECT TO authenticated USING (public.is_member(organization_id));

GRANT ALL ON public.organizations, public.profiles, public.organization_members, public.organization_invites,
  public.system_admins, public.audit_logs TO service_role;

-- funções: ninguém anônimo; somente as RPCs públicas para usuários autenticados
REVOKE ALL ON FUNCTION public.is_system_admin(), public.member_role(uuid), public.is_member(uuid), public.has_role(uuid, text[]),
  public.can_edit(uuid), public.can_finance(uuid), public.is_org_admin(uuid),
  public.log_audit(uuid, text, text, text, jsonb), public.handle_new_user(), public.accept_pending_invites(), public.can_create_workspace(),
  public.create_workspace(text), public.organization_team(uuid), public.invite_member(uuid, text, text),
  public.cancel_invite(uuid), public.guard_last_admin(), public.update_member(uuid, uuid, text, boolean),
  public.remove_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_system_admin(), public.member_role(uuid), public.is_member(uuid), public.has_role(uuid, text[]),
  public.can_edit(uuid), public.can_finance(uuid), public.is_org_admin(uuid), public.accept_pending_invites(), public.can_create_workspace(),
  public.create_workspace(text), public.organization_team(uuid), public.invite_member(uuid, text, text),
  public.cancel_invite(uuid), public.update_member(uuid, uuid, text, boolean), public.remove_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.log_audit(uuid, text, text, text, jsonb) FROM authenticated;
