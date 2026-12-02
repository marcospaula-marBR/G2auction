-- Migration: 013_tenant_plans_trial_and_billing_gate.sql
-- Multi-Tenant Domain Resolution, Trial/Plan Management, Financial Block Gate & AI Credit Metering

-- =====================================================================
-- 1. NOVAS COLUNAS EM PUBLIC.TENANTS (TRIAL, STATUS FINANCEIRO, COTA IA)
-- =====================================================================
ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (subscription_status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED')),
    ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS ai_credits_limit INTEGER NOT NULL DEFAULT 150 CHECK (ai_credits_limit >= 0),
    ADD COLUMN IF NOT EXISTS ai_credits_used INTEGER NOT NULL DEFAULT 0 CHECK (ai_credits_used >= 0),
    ADD COLUMN IF NOT EXISTS ai_credits_reset_at TIMESTAMPTZ NOT NULL DEFAULT (date_trunc('month', NOW()) + INTERVAL '1 month'),
    ADD COLUMN IF NOT EXISTS billing_note TEXT,
    ADD COLUMN IF NOT EXISTS billing_cta_url TEXT,
    ADD COLUMN IF NOT EXISTS monthly_price_brl NUMERIC(10,2);

-- =====================================================================
-- 2. ATUALIZAÇÃO DAS EMPRESAS BASE (WHITELABEL ARREMATEOS & G2 AUCTION)
-- =====================================================================
UPDATE public.tenants
SET
    brand_name = 'ArremateOS',
    tagline = 'Plataforma Inteligente de Leilões Imobiliários',
    logo_url = '/logo/arremate-os-logo.svg',
    show_logo = TRUE,
    primary_color = '#0f172a',
    accent_color = '#0284c7',
    support_email = 'suporte@arremateos.com.br',
    plan = 'ENTERPRISE',
    subscription_status = 'ACTIVE',
    ai_credits_limit = 1000,
    active = TRUE,
    updated_at = NOW()
WHERE slug = 'whitelabel';

UPDATE public.tenants
SET
    plan = 'ENTERPRISE',
    subscription_status = 'ACTIVE',
    ai_credits_limit = 1000,
    active = TRUE,
    updated_at = NOW()
WHERE slug = 'g2';

-- =====================================================================
-- 3. AUDITORIA DE CONSUMO DE CRÉDITOS DE IA POR EMPRESA
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.tenant_ai_usage_logs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id          UUID,
    feature          TEXT NOT NULL CHECK (feature IN ('LOCATION_AI', 'MATRICULA_AI', 'INVESTMENT_REPORT', 'OTHER')),
    property_id      TEXT,
    credits_consumed INTEGER NOT NULL DEFAULT 1,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_ai_usage_logs_tenant_created
    ON public.tenant_ai_usage_logs (tenant_id, created_at DESC);

ALTER TABLE public.tenant_ai_usage_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "managers_read_tenant_ai_usage_logs" ON public.tenant_ai_usage_logs;
CREATE POLICY "managers_read_tenant_ai_usage_logs"
    ON public.tenant_ai_usage_logs
    FOR SELECT
    TO authenticated
    USING (public.is_platform_manager() OR public.is_tenant_manager(tenant_id));

-- =====================================================================
-- 4. RESOLUÇÃO PÚBLICA HÍBRIDA DE EMPRESA (DOMÍNIO / SUBDOMÍNIO / SLUG)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.resolve_tenant_public(
    p_slug TEXT DEFAULT NULL,
    p_hostname TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_host TEXT := lower(regexp_replace(coalesce(trim(p_hostname), ''), '^www\.', ''));
    v_slug TEXT := lower(trim(coalesce(p_slug, '')));
    v_parts TEXT[];
    v_sub_slug TEXT;
    v_row public.tenants%ROWTYPE;
    v_found BOOLEAN := FALSE;
    v_effective_used INTEGER := 0;
    v_effective_reset TIMESTAMPTZ;
BEGIN
    -- 1. Domínio 100% próprio (ex: leiloes.imobiliaria.com.br)
    IF v_host <> '' THEN
        SELECT * INTO v_row
        FROM public.tenants
        WHERE custom_domain IS NOT NULL
          AND lower(regexp_replace(trim(custom_domain), '^www\.', '')) = v_host
        LIMIT 1;
        IF FOUND THEN
            v_found := TRUE;
        END IF;
    END IF;

    -- 2. Subdomínio no domínio principal (ex: empresa.arremateos.com.br)
    IF NOT v_found
       AND v_host <> ''
       AND v_host NOT IN ('localhost', '127.0.0.1')
       AND v_host NOT LIKE '%.vercel.app'
       AND v_host NOT LIKE '%.localhost'
    THEN
        v_parts := string_to_array(v_host, '.');
        IF array_length(v_parts, 1) >= 3 THEN
            v_sub_slug := lower(trim(v_parts[1]));
            IF v_sub_slug <> '' AND v_sub_slug NOT IN ('www', 'app', 'api') THEN
                SELECT * INTO v_row
                FROM public.tenants
                WHERE lower(slug) = v_sub_slug
                LIMIT 1;
                IF FOUND THEN
                    v_found := TRUE;
                END IF;
            END IF;
        END IF;
    END IF;

    -- 3. Link compartilhado por parâmetro ?tenant=<slug>
    IF NOT v_found AND v_slug <> '' THEN
        SELECT * INTO v_row
        FROM public.tenants
        WHERE lower(slug) = v_slug
        LIMIT 1;
        IF FOUND THEN
            v_found := TRUE;
        END IF;
    END IF;

    -- 4. Fallback para marca padrão White-Label (ArremateOS)
    IF NOT v_found THEN
        SELECT * INTO v_row
        FROM public.tenants
        WHERE slug = 'whitelabel'
        LIMIT 1;
        IF NOT FOUND THEN
            RETURN NULL;
        END IF;
    END IF;

    IF v_row.ai_credits_reset_at <= NOW() THEN
        v_effective_used := 0;
        v_effective_reset := date_trunc('month', NOW()) + INTERVAL '1 month';
    ELSE
        v_effective_used := coalesce(v_row.ai_credits_used, 0);
        v_effective_reset := v_row.ai_credits_reset_at;
    END IF;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'slug', v_row.slug,
        'custom_domain', v_row.custom_domain,
        'brand_name', v_row.brand_name,
        'tagline', v_row.tagline,
        'logo_url', v_row.logo_url,
        'show_logo', v_row.show_logo,
        'primary_color', v_row.primary_color,
        'accent_color', v_row.accent_color,
        'support_email', v_row.support_email,
        'show_intro_splash', v_row.show_intro_splash,
        'platform_fee_pct', v_row.platform_fee_pct,
        'tenant_fee_pct', v_row.tenant_fee_pct,
        'features', v_row.features,
        'plan', v_row.plan,
        'active', v_row.active,
        'subscription_status', v_row.subscription_status,
        'trial_ends_at', v_row.trial_ends_at,
        'ai_credits_limit', v_row.ai_credits_limit,
        'ai_credits_used', v_effective_used,
        'ai_credits_reset_at', v_effective_reset,
        'billing_note', v_row.billing_note,
        'billing_cta_url', v_row.billing_cta_url,
        'monthly_price_brl', v_row.monthly_price_brl
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_tenant_public(TEXT, TEXT) TO anon, authenticated, service_role;

-- =====================================================================
-- 5. CONSUMO ATÔMICO E AUDITORIA DE CRÉDITOS DE IA
-- =====================================================================
CREATE OR REPLACE FUNCTION public.consume_tenant_ai_credit(
    p_tenant_id UUID,
    p_feature TEXT DEFAULT 'OTHER',
    p_property_id TEXT DEFAULT NULL,
    p_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.tenants%ROWTYPE;
    v_used INTEGER;
    v_reset_at TIMESTAMPTZ;
    v_new_used INTEGER;
    v_feature TEXT;
BEGIN
    SELECT * INTO v_row
    FROM public.tenants
    WHERE id = p_tenant_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'allowed', FALSE,
            'reason', 'TENANT_NOT_FOUND'
        );
    END IF;

    IF NOT v_row.active
       OR v_row.subscription_status IN ('SUSPENDED', 'CANCELED')
       OR (v_row.subscription_status = 'TRIAL' AND v_row.trial_ends_at IS NOT NULL AND v_row.trial_ends_at < NOW())
    THEN
        RETURN jsonb_build_object(
            'allowed', FALSE,
            'reason', 'TENANT_BLOCKED',
            'subscription_status', v_row.subscription_status,
            'active', v_row.active,
            'trial_ends_at', v_row.trial_ends_at
        );
    END IF;

    IF v_row.ai_credits_reset_at <= NOW() THEN
        v_used := 0;
        v_reset_at := date_trunc('month', NOW()) + INTERVAL '1 month';
    ELSE
        v_used := coalesce(v_row.ai_credits_used, 0);
        v_reset_at := v_row.ai_credits_reset_at;
    END IF;

    IF v_used >= v_row.ai_credits_limit THEN
        IF v_row.ai_credits_reset_at <= NOW() THEN
            UPDATE public.tenants
            SET ai_credits_used = 0,
                ai_credits_reset_at = v_reset_at,
                updated_at = NOW()
            WHERE id = p_tenant_id;
        END IF;

        RETURN jsonb_build_object(
            'allowed', FALSE,
            'reason', 'QUOTA_EXCEEDED',
            'used', v_used,
            'limit', v_row.ai_credits_limit,
            'remaining', 0,
            'plan', v_row.plan,
            'reset_at', v_reset_at
        );
    END IF;

    v_new_used := v_used + 1;

    UPDATE public.tenants
    SET ai_credits_used = v_new_used,
        ai_credits_reset_at = v_reset_at,
        updated_at = NOW()
    WHERE id = p_tenant_id;

    v_feature := upper(trim(coalesce(p_feature, 'OTHER')));
    IF v_feature NOT IN ('LOCATION_AI', 'MATRICULA_AI', 'INVESTMENT_REPORT', 'OTHER') THEN
        v_feature := 'OTHER';
    END IF;

    INSERT INTO public.tenant_ai_usage_logs (
        tenant_id,
        user_id,
        feature,
        property_id,
        credits_consumed
    ) VALUES (
        p_tenant_id,
        p_user_id,
        v_feature,
        p_property_id,
        1
    );

    RETURN jsonb_build_object(
        'allowed', TRUE,
        'used', v_new_used,
        'limit', v_row.ai_credits_limit,
        'remaining', GREATEST(0, v_row.ai_credits_limit - v_new_used),
        'plan', v_row.plan,
        'reset_at', v_reset_at
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.consume_tenant_ai_credit(UUID, TEXT, TEXT, UUID) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
