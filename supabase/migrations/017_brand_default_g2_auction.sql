-- Migration: 017_brand_default_g2_auction.sql
-- Padronização do nome/marca padrão da plataforma para G2 Auction

UPDATE public.tenants
SET
    brand_name = 'G2 Auction',
    logo_url = '/logo/g2-auction-icon.svg',
    support_email = 'suporte@g2auction.com.br',
    updated_at = NOW()
WHERE slug = 'whitelabel';

NOTIFY pgrst, 'reload schema';
