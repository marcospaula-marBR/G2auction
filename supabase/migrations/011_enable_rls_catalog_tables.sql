-- Migration: 011_enable_rls_catalog_tables.sql
-- Ativa Row-Level Security (RLS) nas 4 tabelas do catálogo que estavam abertas em public:
--   properties, property_photos, property_documents, caixa_imports
-- Leitura (SELECT) pública mantida; escrita/exclusão via cliente restrita a public.is_platform_manager().
-- Endpoints serverless (com SUPABASE_SERVICE_ROLE_KEY) e worker Python (DIRECT_URL) operam normalmente.

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['properties', 'property_photos', 'property_documents', 'caixa_imports']
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);

        EXECUTE format('DROP POLICY IF EXISTS "public_select_%s" ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "public_select_%s" ON public.%I FOR SELECT USING (true);',
            tbl, tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS "manager_insert_%s" ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "manager_insert_%s" ON public.%I FOR INSERT WITH CHECK (public.is_platform_manager());',
            tbl, tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS "manager_update_%s" ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "manager_update_%s" ON public.%I FOR UPDATE USING (public.is_platform_manager()) WITH CHECK (public.is_platform_manager());',
            tbl, tbl
        );

        EXECUTE format('DROP POLICY IF EXISTS "manager_delete_%s" ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY "manager_delete_%s" ON public.%I FOR DELETE USING (public.is_platform_manager());',
            tbl, tbl
        );
    END LOOP;
END $$;
