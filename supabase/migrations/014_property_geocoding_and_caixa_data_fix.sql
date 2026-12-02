-- Migration: 014_property_geocoding_and_caixa_data_fix.sql
-- 1. Adiciona colunas de geocodificação permanente em public.properties
-- 2. Corrige tipos incorretos ('Terreno') em imóveis CAIXA comerciais/galpões/salas/lojas/prédios
-- 3. Corrige URLs de foto CAIXA com IDs < 13 dígitos (zero-padding F00000...21.jpg)

-- =====================================================================
-- 1. COLUNAS DE GEOCODIFICAÇÃO PERMANENTE
-- =====================================================================
ALTER TABLE public.properties
    ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS geocode_precision TEXT
        CHECK (geocode_precision IN ('EXACT_ADDRESS', 'STREET', 'NEIGHBORHOOD', 'CITY_CENTER')),
    ADD COLUMN IF NOT EXISTS geocoded_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_properties_lat_lng
    ON public.properties (latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- =====================================================================
-- 2. CORREÇÃO DE TIPOS CORROMPIDOS NA BASE CAIXA ('Terreno' FALSO)
-- =====================================================================
WITH repaired_types AS (
    SELECT
        id,
        CASE
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) IN ('prédio', 'predio') THEN 'Prédio'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) = 'comercial' THEN 'Comercial'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) = 'sala' THEN 'Sala'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) = 'loja' THEN 'Loja'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) IN ('galpão', 'galpao') THEN 'Galpão'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) IN ('imóvel rural', 'imovel rural') THEN 'Rural'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) = 'outros'
                 AND (coalesce(private_area, 0) > 0 OR coalesce(parking_spaces, 0) > 0) THEN 'Comercial'
            WHEN lower(trim(split_part(coalesce(description, ''), ',', 1))) = 'outros' THEN 'Imóvel'
            ELSE NULL
        END AS corrected_type
    FROM public.properties
    WHERE source = 'CAIXA'
      AND property_type = 'Terreno'
)
UPDATE public.properties p
SET
    property_type = r.corrected_type,
    title = CASE
        WHEN p.title LIKE 'Terreno —%' THEN regexp_replace(p.title, '^Terreno —', r.corrected_type || ' —')
        WHEN p.title LIKE 'Terreno -%' THEN regexp_replace(p.title, '^Terreno -', r.corrected_type || ' -')
        ELSE p.title
    END,
    updated_at = NOW()
FROM repaired_types r
WHERE p.id = r.id
  AND r.corrected_type IS NOT NULL;

-- =====================================================================
-- 3. CORREÇÃO DE FOTOS CAIXA PARA IDS COM MENOS DE 13 DÍGITOS
-- =====================================================================
UPDATE public.properties
SET
    main_photo_url = 'https://venda-imoveis.caixa.gov.br/fotos/F'
        || lpad(regexp_replace(source_property_id, '\D', '', 'g'), 13, '0')
        || '21.jpg',
    updated_at = NOW()
WHERE source = 'CAIXA'
  AND length(regexp_replace(source_property_id, '\D', '', 'g')) BETWEEN 1 AND 12
  AND (
      main_photo_url IS NULL
      OR main_photo_url LIKE '%venda-imoveis.caixa.gov.br/fotos/F%21.jpg'
  );

NOTIFY pgrst, 'reload schema';
