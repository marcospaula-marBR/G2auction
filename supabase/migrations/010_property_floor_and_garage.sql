-- Migration: 010_property_floor_and_garage.sql
-- Colunas estruturadas de Andar/Pavimento e Garagem (tamanho/tipo via descrição ou Matrícula IA)

ALTER TABLE public.properties
    ADD COLUMN IF NOT EXISTS floor INTEGER,
    ADD COLUMN IF NOT EXISTS floor_label TEXT,
    ADD COLUMN IF NOT EXISTS garage_area_m2 NUMERIC(8,2),
    ADD COLUMN IF NOT EXISTS garage_size_category TEXT,
    ADD COLUMN IF NOT EXISTS garage_type TEXT,
    ADD COLUMN IF NOT EXISTS garage_details TEXT,
    ADD COLUMN IF NOT EXISTS matricula_url TEXT,
    ADD COLUMN IF NOT EXISTS matricula_analyzed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_properties_parking_spaces
    ON public.properties(parking_spaces);

CREATE INDEX IF NOT EXISTS idx_properties_floor
    ON public.properties(floor);

CREATE INDEX IF NOT EXISTS idx_properties_garage_size
    ON public.properties(garage_size_category);
