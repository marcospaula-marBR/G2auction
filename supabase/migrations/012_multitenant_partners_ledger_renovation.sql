-- Migration: 012_multitenant_partners_ledger_renovation.sql
-- Isolamento Multi-Tenant para Parceiros (com avatar_url), Livro Caixa e Campo & Obra

-- =====================================================================
-- 1. FUNÇÃO HELPER DE GESTÃO POR TENANT
-- =====================================================================
CREATE OR REPLACE FUNCTION public.is_tenant_manager(p_tenant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.tenant_members tm
        WHERE tm.user_id = auth.uid()
          AND (
              tm.role = 'superadmin'
              OR (tm.role = 'tenant_admin' AND tm.tenant_id = p_tenant_id)
          )
    );
$$;

GRANT EXECUTE ON FUNCTION public.is_tenant_manager(UUID) TO authenticated;

-- =====================================================================
-- 2. PARCEIROS: AVATAR_URL + ISOLAMENTO STRICT POR TENANT
-- =====================================================================
ALTER TABLE public.partners
    ADD COLUMN IF NOT EXISTS avatar_url TEXT;

UPDATE public.partners
SET tenant_id = '00000000-0000-4000-8000-000000000002'::uuid
WHERE tenant_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_partners_tenant_status
    ON public.partners(tenant_id, approval_status, created_at DESC);

ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "manager_all_partners" ON public.partners;
CREATE POLICY "manager_all_partners" ON public.partners
    FOR ALL
    USING (public.is_tenant_manager(tenant_id))
    WITH CHECK (public.is_tenant_manager(tenant_id));

DROP POLICY IF EXISTS "public_read_approved_partners" ON public.partners;
CREATE POLICY "public_read_approved_partners" ON public.partners
    FOR SELECT
    USING (approval_status = 'APPROVED');

DROP POLICY IF EXISTS "partner_read_own_profile" ON public.partners;
CREATE POLICY "partner_read_own_profile" ON public.partners
    FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "partner_insert_own_profile" ON public.partners;
CREATE POLICY "partner_insert_own_profile" ON public.partners
    FOR INSERT
    WITH CHECK (
        auth.uid() = user_id
        AND approval_status = 'PENDING'
        AND tenant_id IS NOT NULL
    );

DROP POLICY IF EXISTS "partner_update_own_profile" ON public.partners;
CREATE POLICY "partner_update_own_profile" ON public.partners
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- =====================================================================
-- 3. LIVRO CAIXA MULTI-TENANT (TENANT_LEDGER_ENTRIES)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.tenant_ledger_entries (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id     UUID,
    property_id TEXT NOT NULL,
    category    TEXT NOT NULL,
    amount      NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
    entry_date  DATE NOT NULL DEFAULT CURRENT_DATE,
    supplier    TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    provenance  TEXT NOT NULL DEFAULT 'MANUAL',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_ledger_scope
    ON public.tenant_ledger_entries(tenant_id, property_id, entry_date DESC);

ALTER TABLE public.tenant_ledger_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_members_manage_ledger" ON public.tenant_ledger_entries;
CREATE POLICY "tenant_members_manage_ledger" ON public.tenant_ledger_entries
    FOR ALL
    USING (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_ledger_entries.tenant_id
              AND tm.user_id = auth.uid()
        )
    )
    WITH CHECK (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_ledger_entries.tenant_id
              AND tm.user_id = auth.uid()
        )
    );

-- =====================================================================
-- 4. CAMPO & OBRA MULTI-TENANT (ITENS + FOTOS)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.tenant_renovation_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id             UUID,
    property_id         TEXT NOT NULL,
    category            TEXT NOT NULL,
    task                TEXT NOT NULL,
    estimated_cost      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
    status              TEXT NOT NULL DEFAULT 'Pendente' CHECK (status IN ('Pendente', 'Em Andamento', 'Concluído')),
    assigned_contractor TEXT NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_renovation_items_scope
    ON public.tenant_renovation_items(tenant_id, property_id, created_at DESC);

ALTER TABLE public.tenant_renovation_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_members_manage_renovation_items" ON public.tenant_renovation_items;
CREATE POLICY "tenant_members_manage_renovation_items" ON public.tenant_renovation_items
    FOR ALL
    USING (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_renovation_items.tenant_id
              AND tm.user_id = auth.uid()
        )
    )
    WITH CHECK (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_renovation_items.tenant_id
              AND tm.user_id = auth.uid()
        )
    );

CREATE TABLE IF NOT EXISTS public.tenant_renovation_photos (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    user_id        UUID,
    property_id    TEXT NOT NULL,
    label          TEXT NOT NULL,
    stage          TEXT NOT NULL DEFAULT 'ANTES' CHECK (stage IN ('ANTES', 'EM_REFORMA', 'DEPOIS')),
    image_data_url TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_renovation_photos_scope
    ON public.tenant_renovation_photos(tenant_id, property_id, created_at DESC);

ALTER TABLE public.tenant_renovation_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_members_manage_renovation_photos" ON public.tenant_renovation_photos;
CREATE POLICY "tenant_members_manage_renovation_photos" ON public.tenant_renovation_photos
    FOR ALL
    USING (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_renovation_photos.tenant_id
              AND tm.user_id = auth.uid()
        )
    )
    WITH CHECK (
        public.is_tenant_manager(tenant_id)
        OR auth.uid() = user_id
        OR EXISTS (
            SELECT 1 FROM public.tenant_members tm
            WHERE tm.tenant_id = tenant_renovation_photos.tenant_id
              AND tm.user_id = auth.uid()
        )
    );
