-- Migration 015: Controle server-side de links compartilháveis e proteção anti-viralização
-- Ideal para divulgação em cursos, turmas e acesso anônimo sem login.

CREATE TABLE IF NOT EXISTS public.share_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text UNIQUE NOT NULL,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE SET NULL,
  tenant_slug text NOT NULL DEFAULT 'whitelabel',
  scope text NOT NULL DEFAULT 'TENANT_DEMO'
    CHECK (scope IN ('TENANT_DEMO', 'PROPERTY', 'COURSE_CAMPAIGN', 'PLANS')),
  label text,
  property_id text,
  trial_days integer,
  expires_at timestamptz,
  max_views integer,
  views_count integer NOT NULL DEFAULT 0,
  unique_visitors_count integer NOT NULL DEFAULT 0,
  revoked boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  created_by uuid,
  last_accessed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.share_token_hits (
  id bigserial PRIMARY KEY,
  token_id uuid NOT NULL REFERENCES public.share_tokens(id) ON DELETE CASCADE,
  visitor_hash text NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_share_tokens_token
  ON public.share_tokens(token);

CREATE INDEX IF NOT EXISTS idx_share_tokens_tenant_created
  ON public.share_tokens(tenant_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_share_token_hits_token_visitor
  ON public.share_token_hits(token_id, visitor_hash);

ALTER TABLE public.share_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.share_token_hits ENABLE ROW LEVEL SECURITY;

-- Segurança: nenhum acesso direto anônimo via REST nas tabelas.
-- Toda validação pública passa pela função RPC SECURITY DEFINER `redeem_share_token`.
CREATE OR REPLACE FUNCTION public.redeem_share_token(
  p_token text,
  p_visitor_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.share_tokens%ROWTYPE;
  v_hash text := NULLIF(trim(COALESCE(p_visitor_hash, '')), '');
  v_seen boolean := false;
  v_new_views integer;
  v_new_unique integer;
BEGIN
  IF NULLIF(trim(COALESCE(p_token, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  END IF;

  SELECT *
    INTO v_row
    FROM public.share_tokens
   WHERE token = trim(p_token)
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_row.revoked THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'REVOKED',
      'label', v_row.label,
      'tenant_slug', v_row.tenant_slug,
      'revoked_at', v_row.revoked_at
    );
  END IF;

  IF v_row.expires_at IS NOT NULL AND now() > v_row.expires_at THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'EXPIRED',
      'label', v_row.label,
      'tenant_slug', v_row.tenant_slug,
      'expires_at', v_row.expires_at
    );
  END IF;

  IF v_row.max_views IS NOT NULL AND v_row.views_count >= v_row.max_views THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'MAX_VIEWS_REACHED',
      'label', v_row.label,
      'tenant_slug', v_row.tenant_slug,
      'max_views', v_row.max_views,
      'views_count', v_row.views_count
    );
  END IF;

  v_new_views := v_row.views_count + 1;
  v_new_unique := v_row.unique_visitors_count;

  IF v_hash IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.share_token_hits
       WHERE token_id = v_row.id
         AND visitor_hash = v_hash
    )
    INTO v_seen;

    IF NOT v_seen THEN
      INSERT INTO public.share_token_hits(token_id, visitor_hash)
      VALUES (v_row.id, v_hash);
      v_new_unique := v_new_unique + 1;
    END IF;
  END IF;

  UPDATE public.share_tokens
     SET views_count = v_new_views,
         unique_visitors_count = v_new_unique,
         last_accessed_at = now()
   WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'ok', true,
    'reason', 'VALID',
    'token', v_row.token,
    'tenant_slug', v_row.tenant_slug,
    'scope', v_row.scope,
    'label', v_row.label,
    'property_id', v_row.property_id,
    'trial_days', v_row.trial_days,
    'expires_at', v_row.expires_at,
    'max_views', v_row.max_views,
    'views_count', v_new_views,
    'unique_visitors_count', v_new_unique
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.redeem_share_token(text, text) TO anon, authenticated, service_role;
