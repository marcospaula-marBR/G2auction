/**
 * Helper compartilhado de controle de cota de IA e trava financeira por empresa.
 * Invoca a função SQL atômica `public.consume_tenant_ai_credit` antes de rodar Gemini.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function checkAndConsumeTenantAiCredit(
  supabase,
  { tenantId, feature = 'OTHER', propertyId = null, userId = null } = {}
) {
  const cleanTenantId = typeof tenantId === 'string' ? tenantId.trim() : '';
  const cleanUserId = typeof userId === 'string' && UUID_REGEX.test(userId.trim()) ? userId.trim() : null;

  if (!supabase || !UUID_REGEX.test(cleanTenantId)) {
    return { allowed: true, skipped: true };
  }

  try {
    const { data, error } = await supabase.rpc('consume_tenant_ai_credit', {
      p_tenant_id: cleanTenantId,
      p_feature: feature,
      p_property_id: propertyId ? String(propertyId) : null,
      p_user_id: cleanUserId,
    });

    if (error || !data || typeof data !== 'object') {
      console.warn('[TenantQuota] Falha ao consultar consume_tenant_ai_credit:', error?.message);
      return { allowed: true, skipped: true };
    }

    if (data.allowed === false) {
      if (data.reason === 'TENANT_BLOCKED') {
        return {
          allowed: false,
          status: 402,
          code: 'TENANT_BLOCKED',
          error:
            data.subscription_status === 'TRIAL'
              ? 'Período de degustação encerrado. Ative sua assinatura para continuar utilizando a Inteligência Artificial.'
              : 'Acesso da empresa suspenso ou inativo. Regularize a assinatura para continuar utilizando a Inteligência Artificial.',
          quota: data,
        };
      }

      if (data.reason === 'QUOTA_EXCEEDED') {
        const limit = Number(data.limit ?? 0);
        const used = Number(data.used ?? limit);
        const resetDate = data.reset_at ? new Date(data.reset_at).toLocaleDateString('pt-BR') : 'o próximo mês';
        return {
          allowed: false,
          status: 429,
          code: 'QUOTA_EXCEEDED',
          error: `Limite mensal de análises IA do seu plano atingido (${used}/${limit}). Faça upgrade de plano ou aguarde a renovação em ${resetDate}.`,
          quota: data,
        };
      }
    }

    return {
      allowed: true,
      quota: data,
    };
  } catch (err) {
    console.warn('[TenantQuota] Exceção ao validar cota de IA:', err?.message);
    return { allowed: true, skipped: true };
  }
}
