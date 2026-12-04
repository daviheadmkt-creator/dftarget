-- =====================================================================
-- DFTARGET ERP — Etapa 5: Criativos (versões imutáveis, arquivos privados,
-- aprovação interna e aprovação do cliente por link seguro)
-- Regras:
--  * leitura: qualquer membro; criar/editar/nova versão/mudar etapa: admin/editor
--  * aprovação interna: admin/revisor, sempre sobre a versão atual
--  * cada nova versão volta para a revisão interna (aprovações anteriores não valem para ela)
--  * só vai ao cliente o que passou pela revisão interna; o link vale para a versão enviada
--  * o link do cliente é um segredo de 256 bits; o banco guarda só o hash (SHA-256)
--  * versões, arquivos, decisões e histórico são imutáveis
--  * publicado exige o endereço real da publicação
-- =====================================================================

CREATE FUNCTION public.try_uuid(_t text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN RETURN _t::uuid; EXCEPTION WHEN others THEN RETURN NULL; END $$;

CREATE FUNCTION public.token_hash(_t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(coalesce(_t, ''), 'UTF8')), 'hex');
$$;

-- ---------------------------------------------------------------------
-- Aprovadores do cliente (contatos que recebem o link)
-- ---------------------------------------------------------------------
CREATE TABLE public.creative_approvers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 150),
  email text NOT NULL DEFAULT '' CHECK (email = '' OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  role_title text NOT NULL DEFAULT '' CHECK (length(role_title) <= 100),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id, client_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id)
);
CREATE INDEX creative_approvers_client_idx ON public.creative_approvers(client_id);

-- ---------------------------------------------------------------------
-- Criativos
-- ---------------------------------------------------------------------
CREATE TABLE public.creatives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  project_id uuid,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  format text NOT NULL DEFAULT 'imagem' CHECK (format IN ('imagem','carrossel','video','reels','stories','banner','texto')),
  platform text NOT NULL DEFAULT 'instagram' CHECK (platform IN ('instagram','facebook','tiktok','linkedin','youtube','google_ads','site','outro')),
  status text NOT NULL DEFAULT 'briefing' CHECK (status IN ('briefing','criacao','revisao_interna','aguardando_cliente','ajustes','aprovado','agendado','publicado','reprovado')),
  owner_id uuid REFERENCES auth.users(id),
  publish_at timestamptz,
  approval_due date,
  client_approval boolean NOT NULL DEFAULT true,
  internal_notes text NOT NULL DEFAULT '' CHECK (length(internal_notes) <= 5000),
  current_version integer NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  published_url text CHECK (published_url IS NULL OR published_url ~ '^https?://[^\s]+$'),
  published_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id),
  UNIQUE (id, organization_id, client_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES public.clients(id, organization_id),
  FOREIGN KEY (project_id, organization_id) REFERENCES public.projects(id, organization_id),
  CHECK ((status = 'publicado') = (published_url IS NOT NULL AND published_at IS NOT NULL))
);
CREATE INDEX creatives_org_idx ON public.creatives(organization_id, status);
CREATE INDEX creatives_client_idx ON public.creatives(client_id);

CREATE TABLE public.creative_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  number integer NOT NULL CHECK (number > 0),
  caption text NOT NULL DEFAULT '' CHECK (length(caption) <= 10000),
  headline text NOT NULL DEFAULT '' CHECK (length(headline) <= 500),
  cta text NOT NULL DEFAULT '' CHECK (length(cta) <= 100),
  link_url text NOT NULL DEFAULT '' CHECK (link_url = '' OR link_url ~ '^https?://[^\s]+$'),
  change_note text NOT NULL DEFAULT '' CHECK (length(change_note) <= 2000),
  created_by uuid REFERENCES auth.users(id),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (creative_id, number),
  UNIQUE (id, organization_id, creative_id),
  FOREIGN KEY (creative_id, organization_id) REFERENCES public.creatives(id, organization_id) ON DELETE CASCADE
);

CREATE TABLE public.creative_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  version_id uuid NOT NULL,
  storage_path text NOT NULL CHECK (split_part(storage_path, '/', 1) = organization_id::text AND length(storage_path) <= 400),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/webm','application/pdf')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, storage_path),
  UNIQUE (id, version_id),
  FOREIGN KEY (version_id, organization_id, creative_id) REFERENCES public.creative_versions(id, organization_id, creative_id) ON DELETE CASCADE
);
CREATE INDEX creative_files_version_idx ON public.creative_files(version_id, position);
CREATE INDEX creative_files_path_idx ON public.creative_files(storage_path);

CREATE TABLE public.creative_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  approver_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  first_viewed_at timestamptz,
  last_viewed_at timestamptz,
  views integer NOT NULL DEFAULT 0,
  UNIQUE (id, organization_id),
  FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- aprovador com links não pode ser apagado (desative-o): o registro do envio fica
  FOREIGN KEY (approver_id, organization_id, client_id) REFERENCES public.creative_approvers(id, organization_id, client_id)
);
CREATE INDEX creative_links_org_idx ON public.creative_links(organization_id, created_at DESC);

CREATE TABLE public.creative_link_items (
  link_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  version_id uuid NOT NULL,
  PRIMARY KEY (link_id, creative_id),
  FOREIGN KEY (link_id, organization_id) REFERENCES public.creative_links(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (version_id, organization_id, creative_id) REFERENCES public.creative_versions(id, organization_id, creative_id) ON DELETE CASCADE
);
CREATE INDEX creative_link_items_creative_idx ON public.creative_link_items(creative_id);

CREATE TABLE public.creative_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  version_id uuid NOT NULL,
  stage text NOT NULL CHECK (stage IN ('interna','cliente')),
  decision text NOT NULL CHECK (decision IN ('aprovado','ajustes','reprovado')),
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 5000),
  reviewer_id uuid REFERENCES auth.users(id),
  approver_id uuid REFERENCES public.creative_approvers(id) ON DELETE SET NULL,
  link_id uuid REFERENCES public.creative_links(id) ON DELETE SET NULL,
  reviewer_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (version_id, organization_id, creative_id) REFERENCES public.creative_versions(id, organization_id, creative_id) ON DELETE CASCADE,
  CHECK (decision = 'aprovado' OR length(trim(comment)) > 0),
  CHECK (stage = 'cliente' OR reviewer_id IS NOT NULL)
);
CREATE INDEX creative_reviews_idx ON public.creative_reviews(creative_id, created_at DESC);
-- uma decisão do cliente por versão
CREATE UNIQUE INDEX creative_reviews_client_once ON public.creative_reviews(version_id) WHERE stage = 'cliente';

CREATE TABLE public.creative_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  version_id uuid NOT NULL,
  file_id uuid,
  x real CHECK (x IS NULL OR x BETWEEN 0 AND 1),
  y real CHECK (y IS NULL OR y BETWEEN 0 AND 1),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 5000),
  internal boolean NOT NULL DEFAULT true,
  author_id uuid REFERENCES auth.users(id),
  approver_id uuid REFERENCES public.creative_approvers(id) ON DELETE SET NULL,
  link_id uuid REFERENCES public.creative_links(id) ON DELETE SET NULL,
  author_name text NOT NULL DEFAULT '',
  resolved boolean NOT NULL DEFAULT false,
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (version_id, organization_id, creative_id) REFERENCES public.creative_versions(id, organization_id, creative_id) ON DELETE CASCADE,
  FOREIGN KEY (file_id, version_id) REFERENCES public.creative_files(id, version_id) ON DELETE CASCADE,
  CHECK ((x IS NULL) = (y IS NULL)),
  CHECK (x IS NULL OR file_id IS NOT NULL),
  CHECK (NOT internal OR link_id IS NULL)
);
CREATE INDEX creative_comments_idx ON public.creative_comments(creative_id, created_at);

CREATE TABLE public.creative_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL,
  creative_id uuid NOT NULL,
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(text) <= 600),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (creative_id, organization_id) REFERENCES public.creatives(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX creative_history_idx ON public.creative_history(creative_id, id DESC);

CREATE TRIGGER creative_versions_immutable BEFORE UPDATE ON public.creative_versions FOR EACH ROW EXECUTE FUNCTION public.reject_change();
CREATE TRIGGER creative_files_immutable BEFORE UPDATE ON public.creative_files FOR EACH ROW EXECUTE FUNCTION public.reject_change();
CREATE TRIGGER creative_reviews_immutable BEFORE UPDATE ON public.creative_reviews FOR EACH ROW EXECUTE FUNCTION public.reject_change();
CREATE TRIGGER creative_history_immutable BEFORE UPDATE ON public.creative_history FOR EACH ROW EXECUTE FUNCTION public.reject_change();

-- ---------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------
CREATE FUNCTION public.creative_status_label(_s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _s WHEN 'briefing' THEN 'Briefing' WHEN 'criacao' THEN 'Em criação' WHEN 'revisao_interna' THEN 'Revisão interna'
    WHEN 'aguardando_cliente' THEN 'Aguardando cliente' WHEN 'ajustes' THEN 'Ajustes' WHEN 'aprovado' THEN 'Aprovado'
    WHEN 'agendado' THEN 'Agendado' WHEN 'publicado' THEN 'Publicado' WHEN 'reprovado' THEN 'Reprovado' ELSE _s END;
$$;

CREATE FUNCTION public.decision_label(_d text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE _d WHEN 'aprovado' THEN 'Aprovado' WHEN 'ajustes' THEN 'Pediu ajustes' WHEN 'reprovado' THEN 'Reprovado' ELSE _d END;
$$;

CREATE FUNCTION public.log_creative(_org uuid, _creative uuid, _text text, _actor_name text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.creative_history(organization_id, creative_id, actor_id, actor_name, text)
  VALUES (_org, _creative, auth.uid(), coalesce(_actor_name, CASE WHEN auth.uid() IS NULL THEN 'Sistema' ELSE public.actor_name() END), left(_text, 600));
$$;

-- registra arquivos já enviados ao storage (bucket "criativos", pasta da agência)
CREATE FUNCTION public.attach_creative_files(_org uuid, _creative uuid, _version uuid, _files jsonb, _start integer DEFAULT 0) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE f jsonb; n integer := 0; caminho text;
BEGIN
  IF _files IS NULL OR jsonb_typeof(_files) <> 'array' THEN RETURN 0; END IF;
  IF jsonb_array_length(_files) > 20 THEN RAISE EXCEPTION 'No máximo 20 arquivos por versão.' USING ERRCODE = '22023'; END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(_files) LOOP
    caminho := f->>'storage_path';
    IF caminho IS NULL OR split_part(caminho, '/', 1) <> _org::text OR caminho LIKE '%..%'
       OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'criativos' AND name = caminho) THEN
      RAISE EXCEPTION 'Arquivo não encontrado no armazenamento da agência.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.creative_files(organization_id, creative_id, version_id, storage_path, name, mime_type, size_bytes, position)
    VALUES (_org, _creative, _version, caminho, trim(f->>'name'), f->>'mime_type', (f->>'size_bytes')::bigint, _start + n);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- Triggers dos criativos
-- ---------------------------------------------------------------------
CREATE FUNCTION public.creatives_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.client_id <> OLD.client_id THEN
      RAISE EXCEPTION 'A agência e o cliente do criativo não podem mudar.' USING ERRCODE = '42501';
    END IF;
    IF NEW.client_approval <> OLD.client_approval AND OLD.status = 'aguardando_cliente' THEN
      RAISE EXCEPTION 'O criativo está com o cliente: aguarde a resposta antes de mudar a exigência de aprovação.' USING ERRCODE = '22023';
    END IF;
    NEW.created_by := OLD.created_by;
  ELSE
    NEW.created_by := auth.uid();
  END IF;
  PERFORM public.assert_member_of(NEW.organization_id, NEW.owner_id, 'O responsável pelo criativo');
  NEW.name := trim(NEW.name);
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER creatives_before BEFORE INSERT OR UPDATE ON public.creatives FOR EACH ROW EXECUTE FUNCTION public.creatives_before();

CREATE FUNCTION public.creatives_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.log_creative(NEW.organization_id, NEW.id, 'Criativo criado: ' || NEW.name);
  ELSE
    IF NEW.status <> OLD.status THEN
      PERFORM public.log_creative(NEW.organization_id, NEW.id, 'Etapa: ' || public.creative_status_label(OLD.status) || ' → ' || public.creative_status_label(NEW.status)
        || CASE WHEN NEW.status = 'publicado' THEN ' (' || NEW.published_url || ')' ELSE '' END);
    END IF;
    IF NEW.name <> OLD.name OR NEW.format <> OLD.format OR NEW.platform <> OLD.platform OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.publish_at IS DISTINCT FROM OLD.publish_at OR NEW.approval_due IS DISTINCT FROM OLD.approval_due
       OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.client_approval <> OLD.client_approval OR NEW.internal_notes <> OLD.internal_notes THEN
      PERFORM public.log_creative(NEW.organization_id, NEW.id, 'Dados do criativo alterados');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER creatives_history AFTER INSERT OR UPDATE ON public.creatives FOR EACH ROW EXECUTE FUNCTION public.creatives_history();

-- não apaga o que já foi ao cliente (o histórico de aprovação precisa ficar)
CREATE FUNCTION public.creatives_before_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.creative_link_items WHERE creative_id = OLD.id) OR EXISTS (SELECT 1 FROM public.creative_reviews WHERE creative_id = OLD.id AND stage = 'cliente') THEN
    RAISE EXCEPTION 'Este criativo já foi enviado ao cliente e não pode ser excluído. Marque-o como reprovado.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER creatives_before_delete BEFORE DELETE ON public.creatives FOR EACH ROW EXECUTE FUNCTION public.creatives_before_delete();

CREATE FUNCTION public.creative_reviews_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  SELECT number INTO n FROM public.creative_versions WHERE id = NEW.version_id;
  PERFORM public.log_creative(NEW.organization_id, NEW.creative_id,
    CASE WHEN NEW.stage = 'interna' THEN 'Revisão interna (v' ELSE 'Cliente (v' END || n || '): ' || public.decision_label(NEW.decision)
    || CASE WHEN NEW.comment <> '' THEN ' — ' || left(NEW.comment, 300) ELSE '' END, NEW.reviewer_name);
  RETURN NEW;
END $$;
CREATE TRIGGER creative_reviews_history AFTER INSERT ON public.creative_reviews FOR EACH ROW EXECUTE FUNCTION public.creative_reviews_history();

-- comentários da equipe: autor sempre é quem está logado
CREATE FUNCTION public.creative_comments_before() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.approver_id IS NULL THEN
      NEW.author_id := auth.uid();
      NEW.author_name := public.actor_name();
      NEW.link_id := NULL;
    END IF;
    NEW.resolved := false; NEW.resolved_at := NULL; NEW.resolved_by := NULL;
  ELSE
    IF NEW.resolved <> OLD.resolved THEN
      NEW.resolved_at := CASE WHEN NEW.resolved THEN now() END;
      NEW.resolved_by := CASE WHEN NEW.resolved THEN auth.uid() END;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER creative_comments_before BEFORE INSERT OR UPDATE ON public.creative_comments FOR EACH ROW EXECUTE FUNCTION public.creative_comments_before();

-- ---------------------------------------------------------------------
-- RPCs da equipe
-- ---------------------------------------------------------------------
CREATE FUNCTION public.create_creative(_org uuid, _data jsonb, _version jsonb DEFAULT '{}', _files jsonb DEFAULT '[]') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _v uuid; _status text := coalesce(nullif(_data->>'status', ''), 'briefing');
BEGIN
  IF NOT public.can_edit(_org) THEN RAISE EXCEPTION 'Sem permissão para criar criativos.' USING ERRCODE = '42501'; END IF;
  IF _status NOT IN ('briefing','criacao') THEN RAISE EXCEPTION 'Um criativo novo começa em briefing ou em criação.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.creatives(organization_id, client_id, project_id, name, format, platform, status, owner_id, publish_at, approval_due, client_approval, internal_notes)
  VALUES (_org, (_data->>'client_id')::uuid, nullif(_data->>'project_id', '')::uuid, coalesce(_data->>'name', ''),
    coalesce(nullif(_data->>'format', ''), 'imagem'), coalesce(nullif(_data->>'platform', ''), 'instagram'), _status,
    nullif(_data->>'owner_id', '')::uuid, nullif(_data->>'publish_at', '')::timestamptz, nullif(_data->>'approval_due', '')::date,
    coalesce((_data->>'client_approval')::boolean, true), coalesce(_data->>'internal_notes', ''))
  RETURNING id INTO _id;
  INSERT INTO public.creative_versions(organization_id, creative_id, number, caption, headline, cta, link_url, change_note, created_by, created_by_name)
  VALUES (_org, _id, 1, coalesce(_version->>'caption', ''), coalesce(_version->>'headline', ''), coalesce(_version->>'cta', ''),
    coalesce(_version->>'link_url', ''), coalesce(_version->>'change_note', ''), auth.uid(), public.actor_name())
  RETURNING id INTO _v;
  PERFORM public.attach_creative_files(_org, _id, _v, _files);
  UPDATE public.creatives SET current_version = 1 WHERE id = _id;
  RETURN _id;
END $$;

-- Nova versão: imutável, numerada em sequência; volta para a revisão interna.
-- _keep_files: copia os arquivos da versão anterior (e soma os novos).
-- _expected: número da versão que a pessoa estava vendo (evita sobrescrever o trabalho de outro).
CREATE FUNCTION public.new_creative_version(_creative uuid, _expected integer, _version jsonb, _files jsonb DEFAULT '[]', _keep_files boolean DEFAULT true) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.creatives; _v uuid; _prev uuid; _n integer; _copiados integer := 0;
BEGIN
  SELECT * INTO c FROM public.creatives WHERE id = _creative FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit(c.organization_id) THEN RAISE EXCEPTION 'Sem permissão para editar este criativo.' USING ERRCODE = '42501'; END IF;
  IF c.status = 'publicado' THEN RAISE EXCEPTION 'Criativo publicado não recebe novas versões.' USING ERRCODE = '22023'; END IF;
  IF _expected IS DISTINCT FROM c.current_version THEN
    RAISE EXCEPTION 'Outra pessoa criou uma versão nova enquanto você editava. Recarregue antes de salvar.' USING ERRCODE = '40001';
  END IF;
  _n := c.current_version + 1;
  SELECT id INTO _prev FROM public.creative_versions WHERE creative_id = c.id AND number = c.current_version;
  INSERT INTO public.creative_versions(organization_id, creative_id, number, caption, headline, cta, link_url, change_note, created_by, created_by_name)
  VALUES (c.organization_id, c.id, _n, coalesce(_version->>'caption', ''), coalesce(_version->>'headline', ''), coalesce(_version->>'cta', ''),
    coalesce(_version->>'link_url', ''), coalesce(_version->>'change_note', ''), auth.uid(), public.actor_name())
  RETURNING id INTO _v;
  IF coalesce(_keep_files, true) AND _prev IS NOT NULL THEN
    INSERT INTO public.creative_files(organization_id, creative_id, version_id, storage_path, name, mime_type, size_bytes, position)
    SELECT organization_id, creative_id, _v, storage_path, name, mime_type, size_bytes, position FROM public.creative_files WHERE version_id = _prev ORDER BY position;
    GET DIAGNOSTICS _copiados = ROW_COUNT;
  END IF;
  PERFORM public.attach_creative_files(c.organization_id, c.id, _v, _files, _copiados);
  UPDATE public.creatives SET current_version = _n, status = 'revisao_interna' WHERE id = c.id;
  PERFORM public.log_creative(c.organization_id, c.id, 'Versão ' || _n || ' criada' || CASE WHEN coalesce(_version->>'change_note', '') <> '' THEN ': ' || left(_version->>'change_note', 300) ELSE '' END);
  RETURN _n;
END $$;

-- Mudanças manuais de etapa (as decisões de aprovação têm funções próprias).
CREATE FUNCTION public.move_creative(_creative uuid, _status text, _url text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.creatives; ok boolean;
BEGIN
  SELECT * INTO c FROM public.creatives WHERE id = _creative FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit(c.organization_id) THEN RAISE EXCEPTION 'Sem permissão para mover este criativo.' USING ERRCODE = '42501'; END IF;
  ok := CASE _status
    WHEN 'briefing' THEN c.status IN ('criacao','ajustes')
    WHEN 'criacao' THEN c.status IN ('briefing','ajustes','revisao_interna')
    WHEN 'revisao_interna' THEN c.status IN ('briefing','criacao','ajustes')
    WHEN 'agendado' THEN c.status = 'aprovado'
    WHEN 'aprovado' THEN c.status = 'agendado'
    WHEN 'publicado' THEN c.status IN ('aprovado','agendado')
    ELSE false END;
  IF NOT ok THEN
    RAISE EXCEPTION 'Não é possível ir de "%" para "%". Aprovações e ajustes são registrados pela revisão.',
      public.creative_status_label(c.status), public.creative_status_label(_status) USING ERRCODE = '22023';
  END IF;
  IF _status = 'agendado' AND c.publish_at IS NULL THEN RAISE EXCEPTION 'Informe a data de publicação antes de agendar.' USING ERRCODE = '22023'; END IF;
  IF _status = 'publicado' THEN
    IF _url IS NULL OR _url !~ '^https?://[^\s]+$' THEN RAISE EXCEPTION 'Informe o endereço (link) da publicação.' USING ERRCODE = '22023'; END IF;
    UPDATE public.creatives SET status = 'publicado', published_url = _url, published_at = now() WHERE id = c.id;
  ELSE
    UPDATE public.creatives SET status = _status WHERE id = c.id;
  END IF;
END $$;

-- Revisão interna (admin/revisor) da versão atual.
CREATE FUNCTION public.review_creative_internal(_creative uuid, _version integer, _decision text, _comment text DEFAULT '') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.creatives; _v uuid; destino text;
BEGIN
  SELECT * INTO c FROM public.creatives WHERE id = _creative FOR UPDATE;
  IF NOT FOUND OR NOT public.has_role(c.organization_id, ARRAY['admin','revisor']) THEN
    RAISE EXCEPTION 'Só administradores e revisores aprovam internamente.' USING ERRCODE = '42501';
  END IF;
  IF c.status <> 'revisao_interna' THEN RAISE EXCEPTION 'O criativo não está em revisão interna.' USING ERRCODE = '22023'; END IF;
  IF _version IS DISTINCT FROM c.current_version THEN RAISE EXCEPTION 'Existe uma versão mais nova. Recarregue e revise a versão atual.' USING ERRCODE = '40001'; END IF;
  IF _decision NOT IN ('aprovado','ajustes','reprovado') THEN RAISE EXCEPTION 'Decisão inválida.' USING ERRCODE = '22023'; END IF;
  IF _decision <> 'aprovado' AND length(trim(coalesce(_comment, ''))) = 0 THEN RAISE EXCEPTION 'Explique o que precisa mudar.' USING ERRCODE = '22023'; END IF;
  SELECT id INTO _v FROM public.creative_versions WHERE creative_id = c.id AND number = c.current_version;
  INSERT INTO public.creative_reviews(organization_id, creative_id, version_id, stage, decision, comment, reviewer_id, reviewer_name)
  VALUES (c.organization_id, c.id, _v, 'interna', _decision, trim(coalesce(_comment, '')), auth.uid(), public.actor_name());
  destino := CASE _decision WHEN 'aprovado' THEN CASE WHEN c.client_approval THEN 'aguardando_cliente' ELSE 'aprovado' END ELSE _decision END;
  UPDATE public.creatives SET status = destino WHERE id = c.id;
  RETURN destino;
END $$;

-- Gera o link de aprovação para um contato do cliente (até 30 criativos do mesmo cliente).
-- Devolve o token UMA vez; o banco guarda só o hash.
CREATE FUNCTION public.create_review_link(_approver uuid, _creatives uuid[], _days integer DEFAULT 7) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.creative_approvers; c public.creatives; _token text; _link uuid; _cid uuid; _exp timestamptz;
BEGIN
  SELECT * INTO p FROM public.creative_approvers WHERE id = _approver;
  IF NOT FOUND OR NOT public.can_edit(p.organization_id) THEN RAISE EXCEPTION 'Sem permissão para enviar ao cliente.' USING ERRCODE = '42501'; END IF;
  IF NOT p.active THEN RAISE EXCEPTION 'Este aprovador está desativado.' USING ERRCODE = '22023'; END IF;
  IF coalesce(cardinality(_creatives), 0) NOT BETWEEN 1 AND 30 OR cardinality(_creatives) <> (SELECT count(DISTINCT x) FROM unnest(_creatives) x) THEN
    RAISE EXCEPTION 'Escolha de 1 a 30 criativos, sem repetir.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(_days, 0) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'A validade do link vai de 1 a 60 dias.' USING ERRCODE = '22023'; END IF;
  _token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  _exp := now() + make_interval(days => _days);
  INSERT INTO public.creative_links(organization_id, client_id, approver_id, token_hash, expires_at, created_by)
  VALUES (p.organization_id, p.client_id, p.id, public.token_hash(_token), _exp, auth.uid()) RETURNING id INTO _link;
  FOREACH _cid IN ARRAY _creatives LOOP
    SELECT * INTO c FROM public.creatives WHERE id = _cid FOR UPDATE;
    IF NOT FOUND OR c.organization_id <> p.organization_id OR c.client_id <> p.client_id THEN
      RAISE EXCEPTION 'Todos os criativos precisam ser do cliente deste aprovador.' USING ERRCODE = '22023';
    END IF;
    IF c.status <> 'aguardando_cliente' THEN
      RAISE EXCEPTION '"%" ainda não passou pela revisão interna.', c.name USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.creative_link_items(link_id, organization_id, creative_id, version_id)
    SELECT _link, c.organization_id, c.id, v.id FROM public.creative_versions v WHERE v.creative_id = c.id AND v.number = c.current_version;
    PERFORM public.log_creative(c.organization_id, c.id, 'Enviado para aprovação de ' || p.name || ' (v' || c.current_version || ', link válido até ' || to_char(_exp AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') || ')');
  END LOOP;
  RETURN jsonb_build_object('id', _link, 'token', _token, 'expires_at', _exp);
END $$;

CREATE FUNCTION public.revoke_review_link(_link uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links;
BEGIN
  SELECT * INTO l FROM public.creative_links WHERE id = _link FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit(l.organization_id) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  IF l.revoked_at IS NULL THEN
    UPDATE public.creative_links SET revoked_at = now() WHERE id = _link;
    PERFORM public.log_creative(l.organization_id, i.creative_id, 'Link de aprovação revogado') FROM public.creative_link_items i WHERE i.link_id = _link;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- RPCs públicas (link do cliente) — validam o token em cada chamada
-- ---------------------------------------------------------------------
CREATE FUNCTION public.valid_review_link(_token text) RETURNS public.creative_links
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links;
BEGIN
  IF _token IS NULL OR _token !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
  SELECT k.* INTO l FROM public.creative_links k JOIN public.creative_approvers a ON a.id = k.approver_id
   WHERE k.token_hash = public.token_hash(_token) AND k.revoked_at IS NULL AND k.expires_at > now() AND a.active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN l;
END $$;

CREATE FUNCTION public.review_item_state(_creative uuid, _version uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT decision FROM public.creative_reviews WHERE version_id = _version AND stage = 'cliente'),
    CASE WHEN c.current_version <> v.number THEN 'substituido'
         WHEN c.status <> 'aguardando_cliente' THEN 'indisponivel'
         ELSE 'pendente' END)
  FROM public.creatives c JOIN public.creative_versions v ON v.id = _version WHERE c.id = _creative;
$$;

-- Pacote para o cliente (null se o link for inválido, expirado ou revogado).
CREATE FUNCTION public.review_open(_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links; r jsonb;
BEGIN
  l := public.valid_review_link(_token);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.creative_links SET views = views + 1, last_viewed_at = now(), first_viewed_at = coalesce(first_viewed_at, now()) WHERE id = l.id;
  IF l.first_viewed_at IS NULL THEN
    PERFORM public.log_creative(l.organization_id, i.creative_id, 'Cliente abriu o link de aprovação', (SELECT name FROM public.creative_approvers WHERE id = l.approver_id))
      FROM public.creative_link_items i WHERE i.link_id = l.id;
  END IF;
  SELECT jsonb_build_object(
    'agencia', (SELECT name FROM public.organizations WHERE id = l.organization_id),
    'cliente', (SELECT company FROM public.clients WHERE id = l.client_id),
    'aprovador', (SELECT name FROM public.creative_approvers WHERE id = l.approver_id),
    'expira_em', l.expires_at,
    'itens', coalesce(jsonb_agg(jsonb_build_object(
      'creative_id', c.id, 'nome', c.name, 'formato', c.format, 'plataforma', c.platform, 'publicacao', c.publish_at, 'prazo', c.approval_due,
      'versao', jsonb_build_object('id', v.id, 'numero', v.number, 'legenda', v.caption, 'titulo', v.headline, 'cta', v.cta, 'link', v.link_url),
      'situacao', public.review_item_state(c.id, v.id),
      'decisao', (SELECT jsonb_build_object('decisao', d.decision, 'comentario', d.comment, 'em', d.created_at) FROM public.creative_reviews d WHERE d.version_id = v.id AND d.stage = 'cliente'),
      'arquivos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.name, 'tipo', f.mime_type) ORDER BY f.position) FROM public.creative_files f WHERE f.version_id = v.id), '[]'),
      'comentarios', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'autor', m.author_name, 'texto', m.body, 'arquivo', m.file_id, 'x', m.x, 'y', m.y, 'em', m.created_at, 'resolvido', m.resolved, 'cliente', m.approver_id IS NOT NULL) ORDER BY m.created_at)
                              FROM public.creative_comments m WHERE m.version_id = v.id AND NOT m.internal), '[]')
    ) ORDER BY c.name), '[]'))
  INTO r
  FROM public.creative_link_items i
  JOIN public.creatives c ON c.id = i.creative_id
  JOIN public.creative_versions v ON v.id = i.version_id
  WHERE i.link_id = l.id;
  RETURN r;
END $$;

CREATE FUNCTION public.review_decide(_token text, _creative uuid, _decision text, _comment text DEFAULT '') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links; c public.creatives; it public.creative_link_items; _nome text; destino text;
BEGIN
  l := public.valid_review_link(_token);
  IF l.id IS NULL THEN RAISE EXCEPTION 'Link inválido ou expirado.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO it FROM public.creative_link_items WHERE link_id = l.id AND creative_id = _creative;
  IF NOT FOUND THEN RAISE EXCEPTION 'Material não faz parte deste link.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.creatives WHERE id = _creative FOR UPDATE;
  IF public.review_item_state(c.id, it.version_id) <> 'pendente' THEN
    RAISE EXCEPTION 'Este material não está mais aguardando a sua decisão.' USING ERRCODE = '22023';
  END IF;
  IF _decision NOT IN ('aprovado','ajustes','reprovado') THEN RAISE EXCEPTION 'Decisão inválida.' USING ERRCODE = '22023'; END IF;
  IF _decision <> 'aprovado' AND length(trim(coalesce(_comment, ''))) = 0 THEN RAISE EXCEPTION 'Conte o que precisa mudar.' USING ERRCODE = '22023'; END IF;
  SELECT name INTO _nome FROM public.creative_approvers WHERE id = l.approver_id;
  INSERT INTO public.creative_reviews(organization_id, creative_id, version_id, stage, decision, comment, approver_id, link_id, reviewer_name)
  VALUES (c.organization_id, c.id, it.version_id, 'cliente', _decision, left(trim(coalesce(_comment, '')), 5000), l.approver_id, l.id, _nome);
  destino := _decision; -- aprovado / ajustes / reprovado
  UPDATE public.creatives SET status = destino WHERE id = c.id;
  RETURN destino;
END $$;

CREATE FUNCTION public.review_comment(_token text, _creative uuid, _body text, _file uuid DEFAULT NULL, _x real DEFAULT NULL, _y real DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links; it public.creative_link_items; _nome text; _id uuid;
BEGIN
  l := public.valid_review_link(_token);
  IF l.id IS NULL THEN RAISE EXCEPTION 'Link inválido ou expirado.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO it FROM public.creative_link_items WHERE link_id = l.id AND creative_id = _creative;
  IF NOT FOUND THEN RAISE EXCEPTION 'Material não faz parte deste link.' USING ERRCODE = '42501'; END IF;
  IF (SELECT count(*) FROM public.creative_comments WHERE link_id = l.id) >= 300 THEN RAISE EXCEPTION 'Limite de comentários deste link atingido.' USING ERRCODE = '22023'; END IF;
  SELECT name INTO _nome FROM public.creative_approvers WHERE id = l.approver_id;
  INSERT INTO public.creative_comments(organization_id, creative_id, version_id, file_id, x, y, body, internal, approver_id, link_id, author_name)
  VALUES (l.organization_id, _creative, it.version_id, _file, _x, _y, left(trim(coalesce(_body, '')), 5000), false, l.approver_id, l.id, _nome)
  RETURNING id INTO _id;
  RETURN _id;
END $$;

-- Caminhos dos arquivos liberados para o link (usado pela função que assina as URLs temporárias).
CREATE FUNCTION public.review_file_paths(_token text) RETURNS TABLE (file_id uuid, storage_path text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.creative_links;
BEGIN
  l := public.valid_review_link(_token);
  IF l.id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT f.id, f.storage_path FROM public.creative_link_items i JOIN public.creative_files f ON f.version_id = i.version_id WHERE i.link_id = l.id;
END $$;

-- ---------------------------------------------------------------------
-- Armazenamento privado (bucket "criativos", pasta = id da agência)
-- ---------------------------------------------------------------------
INSERT INTO storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
VALUES ('criativos', 'criativos', false, 52428800,
  ARRAY['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/webm','application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY criativos_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'criativos' AND public.can_edit(public.try_uuid((storage.foldername(name))[1])));
CREATE POLICY criativos_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'criativos' AND public.is_member(public.try_uuid((storage.foldername(name))[1])));

-- ---------------------------------------------------------------------
-- RLS e privilégios mínimos
-- ---------------------------------------------------------------------
ALTER TABLE public.creative_approvers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_link_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creative_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.creative_approvers, public.creatives, public.creative_versions, public.creative_files, public.creative_links,
  public.creative_link_items, public.creative_reviews, public.creative_comments, public.creative_history FROM anon, authenticated;
GRANT ALL ON public.creative_approvers, public.creatives, public.creative_versions, public.creative_files, public.creative_links,
  public.creative_link_items, public.creative_reviews, public.creative_comments, public.creative_history TO service_role;

GRANT SELECT, DELETE ON public.creative_approvers TO authenticated;
GRANT INSERT (organization_id, client_id, name, email, phone, role_title, active) ON public.creative_approvers TO authenticated;
GRANT UPDATE (name, email, phone, role_title, active) ON public.creative_approvers TO authenticated;
CREATE POLICY approvers_read ON public.creative_approvers FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY approvers_insert ON public.creative_approvers FOR INSERT TO authenticated WITH CHECK (public.can_edit(organization_id));
CREATE POLICY approvers_update ON public.creative_approvers FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY approvers_delete ON public.creative_approvers FOR DELETE TO authenticated USING (public.can_edit(organization_id));

GRANT SELECT, DELETE ON public.creatives TO authenticated;
GRANT UPDATE (project_id, name, format, platform, owner_id, publish_at, approval_due, client_approval, internal_notes) ON public.creatives TO authenticated;
CREATE POLICY creatives_read ON public.creatives FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY creatives_update ON public.creatives FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));
CREATE POLICY creatives_delete ON public.creatives FOR DELETE TO authenticated USING (public.is_org_admin(organization_id));

GRANT SELECT ON public.creative_versions, public.creative_files, public.creative_link_items, public.creative_reviews, public.creative_history TO authenticated;
CREATE POLICY versions_read ON public.creative_versions FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY files_read ON public.creative_files FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY link_items_read ON public.creative_link_items FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY reviews_read ON public.creative_reviews FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY creative_history_read ON public.creative_history FOR SELECT TO authenticated USING (public.is_member(organization_id));

-- o hash do token nunca é exposto
GRANT SELECT (id, organization_id, client_id, approver_id, expires_at, revoked_at, created_by, created_at, first_viewed_at, last_viewed_at, views)
  ON public.creative_links TO authenticated;
CREATE POLICY links_read ON public.creative_links FOR SELECT TO authenticated USING (public.is_member(organization_id));

GRANT SELECT ON public.creative_comments TO authenticated;
GRANT INSERT (organization_id, creative_id, version_id, file_id, x, y, body, internal) ON public.creative_comments TO authenticated;
GRANT UPDATE (resolved) ON public.creative_comments TO authenticated;
CREATE POLICY comments_read ON public.creative_comments FOR SELECT TO authenticated USING (public.is_member(organization_id));
CREATE POLICY comments_insert ON public.creative_comments FOR INSERT TO authenticated WITH CHECK (public.is_member(organization_id));
CREATE POLICY comments_update ON public.creative_comments FOR UPDATE TO authenticated USING (public.can_edit(organization_id)) WITH CHECK (public.can_edit(organization_id));

REVOKE ALL ON FUNCTION public.try_uuid(text), public.token_hash(text), public.creative_status_label(text), public.decision_label(text),
  public.log_creative(uuid, uuid, text, text), public.attach_creative_files(uuid, uuid, uuid, jsonb, integer), public.creatives_before(),
  public.creatives_history(), public.creatives_before_delete(), public.creative_reviews_history(), public.creative_comments_before(),
  public.create_creative(uuid, jsonb, jsonb, jsonb), public.new_creative_version(uuid, integer, jsonb, jsonb, boolean),
  public.move_creative(uuid, text, text), public.review_creative_internal(uuid, integer, text, text),
  public.create_review_link(uuid, uuid[], integer), public.revoke_review_link(uuid), public.valid_review_link(text),
  public.review_item_state(uuid, uuid), public.review_open(text), public.review_decide(text, uuid, text, text),
  public.review_comment(text, uuid, text, uuid, real, real), public.review_file_paths(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.try_uuid(text), public.creative_status_label(text),
  public.create_creative(uuid, jsonb, jsonb, jsonb), public.new_creative_version(uuid, integer, jsonb, jsonb, boolean),
  public.move_creative(uuid, text, text), public.review_creative_internal(uuid, integer, text, text),
  public.create_review_link(uuid, uuid[], integer), public.revoke_review_link(uuid) TO authenticated;
-- link do cliente: acessível sem login, protegido pelo token
GRANT EXECUTE ON FUNCTION public.review_open(text), public.review_decide(text, uuid, text, text),
  public.review_comment(text, uuid, text, uuid, real, real) TO anon, authenticated, service_role;
-- caminhos dos arquivos: só a função do servidor (que devolve URLs assinadas)
GRANT EXECUTE ON FUNCTION public.review_file_paths(text) TO service_role;
