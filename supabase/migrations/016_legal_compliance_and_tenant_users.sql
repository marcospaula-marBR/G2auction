-- Migration: 016_legal_compliance_and_tenant_users.sql
-- Compliance LGPD (aceite auditável legal_consents), gestão de usuários por tenant e cota IA em BEST_OFFERS_IA

-- =====================================================================
-- 1. EXPANDIR PUBLIC.TENANT_MEMBERS (STATUS, CONTATO E ACEITE LEGAL)
-- =====================================================================
ALTER TABLE public.tenant_members
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'BLOCKED')),
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS full_name TEXT,
    ADD COLUMN IF NOT EXISTS phone TEXT,
    ADD COLUMN IF NOT EXISTS terms_version TEXT,
    ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_tenant_members_tenant_status
    ON public.tenant_members (tenant_id, status, created_at DESC);

ALTER TABLE public.tenant_members ENABLE ROW LEVEL SECURITY;

-- Impede usuário bloqueado de alterar ou reativar a si mesmo
DROP POLICY IF EXISTS "user_update_own_non_admin_role" ON public.tenant_members;
CREATE POLICY "user_update_own_non_admin_role" ON public.tenant_members
    FOR UPDATE
    USING (auth.uid() = user_id AND role IN ('investor', 'partner') AND status = 'ACTIVE')
    WITH CHECK (auth.uid() = user_id AND role IN ('investor', 'partner') AND status = 'ACTIVE');

-- Gestores da plataforma (superadmin) ou do próprio tenant (tenant_admin) podem ler membros do tenant
DROP POLICY IF EXISTS "manager_read_tenant_members" ON public.tenant_members;
CREATE POLICY "manager_read_tenant_members" ON public.tenant_members
    FOR SELECT
    TO authenticated
    USING (public.is_platform_manager() OR public.is_tenant_manager(tenant_id));

-- Superadmin gerencia tudo; tenant_admin gerencia apenas clientes/parceiros (investor/partner) da sua empresa
DROP POLICY IF EXISTS "manager_update_tenant_members" ON public.tenant_members;
CREATE POLICY "manager_update_tenant_members" ON public.tenant_members
    FOR UPDATE
    TO authenticated
    USING (
        public.is_platform_manager()
        OR (public.is_tenant_manager(tenant_id) AND role IN ('investor', 'partner'))
    )
    WITH CHECK (
        public.is_platform_manager()
        OR (public.is_tenant_manager(tenant_id) AND role IN ('investor', 'partner'))
    );

-- =====================================================================
-- 2. TABELA AUDITÁVEL DE CONSENTIMENTOS LEGAIS / LGPD
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.legal_consents (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL,
    tenant_id        UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
    email            TEXT,
    document_type    TEXT NOT NULL CHECK (document_type IN ('TERMS_OF_USE', 'PRIVACY_LGPD', 'AI_RISK_DISCLAIMER', 'WHITELABEL_DPA')),
    document_version TEXT NOT NULL,
    accepted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    user_agent       TEXT
);

CREATE INDEX IF NOT EXISTS idx_legal_consents_user_accepted
    ON public.legal_consents (user_id, accepted_at DESC);

CREATE INDEX IF NOT EXISTS idx_legal_consents_tenant_accepted
    ON public.legal_consents (tenant_id, accepted_at DESC);

ALTER TABLE public.legal_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_read_own_legal_consents" ON public.legal_consents;
CREATE POLICY "user_read_own_legal_consents" ON public.legal_consents
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_insert_own_legal_consents" ON public.legal_consents;
CREATE POLICY "user_insert_own_legal_consents" ON public.legal_consents
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "manager_read_tenant_legal_consents" ON public.legal_consents;
CREATE POLICY "manager_read_tenant_legal_consents" ON public.legal_consents
    FOR SELECT
    TO authenticated
    USING (
        public.is_platform_manager()
        OR (tenant_id IS NOT NULL AND public.is_tenant_manager(tenant_id))
    );

-- =====================================================================
-- 3. AUDITORIA & COTA DE IA: INCLUIR 'BEST_OFFERS_IA'
-- =====================================================================
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.tenant_ai_usage_logs'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%feature%'
    LOOP
        EXECUTE format('ALTER TABLE public.tenant_ai_usage_logs DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
END $$;

ALTER TABLE public.tenant_ai_usage_logs
    ADD CONSTRAINT tenant_ai_usage_logs_feature_check
    CHECK (feature IN ('LOCATION_AI', 'MATRICULA_AI', 'INVESTMENT_REPORT', 'BEST_OFFERS_IA', 'OTHER'));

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
    IF v_feature NOT IN ('LOCATION_AI', 'MATRICULA_AI', 'INVESTMENT_REPORT', 'BEST_OFFERS_IA', 'OTHER') THEN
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
