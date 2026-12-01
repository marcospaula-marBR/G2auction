-- Migration: 009_user_favorites.sql
-- Imóveis favoritados por usuário (com snapshot para fallback offline/removidos)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.user_favorites (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL,
    tenant_id          UUID,
    property_key       TEXT NOT NULL,
    property_id        UUID,
    source             TEXT NOT NULL DEFAULT 'CAIXA',
    source_property_id TEXT NOT NULL,
    property_snapshot  JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, property_key)
);

CREATE INDEX IF NOT EXISTS idx_user_favorites_user_created
    ON public.user_favorites(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_favorites_key
    ON public.user_favorites(property_key);

ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_select_own_favorites" ON public.user_favorites;
CREATE POLICY "user_select_own_favorites" ON public.user_favorites
    FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_insert_own_favorites" ON public.user_favorites;
CREATE POLICY "user_insert_own_favorites" ON public.user_favorites
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_update_own_favorites" ON public.user_favorites;
CREATE POLICY "user_update_own_favorites" ON public.user_favorites
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_delete_own_favorites" ON public.user_favorites;
CREATE POLICY "user_delete_own_favorites" ON public.user_favorites
    FOR DELETE
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "manager_select_all_favorites" ON public.user_favorites;
CREATE POLICY "manager_select_all_favorites" ON public.user_favorites
    FOR SELECT
    USING (public.is_platform_manager());
