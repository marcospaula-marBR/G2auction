function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getEnvCaseInsensitive(name) {
  if (process.env[name]) return process.env[name];
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === low && v) return v;
  }
  return '';
}

export function buildPartnerNotificationEmail({
  event,
  partner = {},
  tenantBrandName = 'G2 AUCTION',
  tenantSupportEmail = '',
  appUrl = 'https://g2auction.vercel.app',
}) {
  const brand = escapeHtml(tenantBrandName || 'G2 AUCTION');
  const partnerName = escapeHtml(partner.name || 'Parceiro');
  const category = escapeHtml(partner.category || partner.role || 'Especialista');
  const cityState = escapeHtml([partner.city, partner.state].filter(Boolean).join('/') || 'Brasil');
  const regCode = escapeHtml(partner.registrationCode || partner.registration_code || 'Não informado');
  const phone = escapeHtml(partner.phone || 'Não informado');
  const partnerEmail = String(partner.email || '').trim();
  const supportEmail = String(
    tenantSupportEmail ||
      getEnvCaseInsensitive('ADMIN_NOTIFICATION_EMAIL') ||
      'marcos.paula@marbr.com.br'
  ).trim();
  const cleanAppUrl = escapeHtml(appUrl || 'https://g2auction.vercel.app');

  if (event === 'PARTNER_SUBMITTED') {
    return {
      to: supportEmail,
      subject: `[${tenantBrandName}] Novo parceiro aguardando homologação: ${partner.name || 'Cadastro'}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
          <h2 style="margin-bottom:8px;">Novo Cadastro de Parceiro (${brand})</h2>
          <p>Um especialista acabou de enviar cadastro para validação na plataforma <strong>${brand}</strong>:</p>
          <ul style="line-height:1.7;">
            <li><strong>Nome/Empresa:</strong> ${partnerName}</li>
            <li><strong>Categoria:</strong> ${category}</li>
            <li><strong>Registro:</strong> ${regCode}</li>
            <li><strong>Cidade/UF:</strong> ${cityState}</li>
            <li><strong>WhatsApp:</strong> ${phone}</li>
            <li><strong>E-mail:</strong> ${escapeHtml(partnerEmail || 'Não informado')}</li>
          </ul>
          <p>Acesse a aba <strong>Parceiros</strong> ou o painel <strong>Admin Sync Bancos &rarr; Parceiros</strong> em <a href="${cleanAppUrl}">${cleanAppUrl}</a> para revisar foto, dados e clicar em <strong>Homologar</strong>.</p>
        </div>
      `,
    };
  }

  if (event === 'PARTNER_APPROVED') {
    return {
      to: partnerEmail,
      subject: `[${tenantBrandName}] Seu cadastro de parceiro foi HOMOLOGADO!`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
          <h2 style="color:#059669;margin-bottom:8px;">Cadastro Homologado — ${brand}</h2>
          <p>Olá, <strong>${partnerName}</strong>!</p>
          <p>Seu cadastro como <strong>${category}</strong> em <strong>${cityState}</strong> foi validado e homologado pela equipe <strong>${brand}</strong>.</p>
          <p>Seu perfil já está visível para contratação na aba <strong>Parceiros</strong> em <a href="${cleanAppUrl}">${cleanAppUrl}</a>.</p>
          <p style="font-size:12px;color:#475569;">Dúvidas ou atualização de foto/dados: responda para ${escapeHtml(supportEmail)}.</p>
        </div>
      `,
    };
  }

  if (event === 'PARTNER_SUSPENDED') {
    return {
      to: partnerEmail,
      subject: `[${tenantBrandName}] Atualização cadastral de parceiro`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
          <h2 style="color:#b45309;margin-bottom:8px;">Cadastro em Revisão / Suspenso — ${brand}</h2>
          <p>Olá, <strong>${partnerName}</strong>.</p>
          <p>Seu cadastro na plataforma <strong>${brand}</strong> foi colocado em revisão/suspenso temporariamente.</p>
          <p>Entre em contato com o suporte (${escapeHtml(supportEmail)}) ou atualize seus dados na aba <strong>Parceiros</strong> em <a href="${cleanAppUrl}">${cleanAppUrl}</a>.</p>
        </div>
      `,
    };
  }

  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Método não permitido. Use POST.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const event = String(body.event || '').trim();
    const partner = body.partner || {};

    if (!event || !partner?.name) {
      return res.status(400).json({ ok: false, error: 'Informe "event" e "partner.name".' });
    }

    const emailPayload = buildPartnerNotificationEmail({
      event,
      partner,
      tenantBrandName: body.tenantBrandName || 'G2 AUCTION',
      tenantSupportEmail: body.tenantSupportEmail || '',
      appUrl: body.appUrl || 'https://g2auction.vercel.app',
    });

    if (!emailPayload || !emailPayload.to) {
      return res.status(200).json({
        ok: true,
        emailed: false,
        channel: 'in_app_only',
        reason: 'Nenhum e-mail de destinatário informado (notificação registrada no painel).',
      });
    }

    const resendKey = getEnvCaseInsensitive('RESEND_API_KEY').trim();
    if (!resendKey) {
      return res.status(200).json({
        ok: true,
        emailed: false,
        channel: 'in_app_only',
        reason: 'RESEND_API_KEY não configurada no servidor (notificação ativa no painel).',
      });
    }

    const fromEmail =
      getEnvCaseInsensitive('RESEND_FROM_EMAIL').trim() || 'G2 Auction <onboarding@resend.dev>';

    const resendResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [emailPayload.to],
        subject: emailPayload.subject,
        html: emailPayload.html,
      }),
    });

    if (!resendResp.ok) {
      const errText = await resendResp.text().catch(() => '');
      return res.status(200).json({
        ok: true,
        emailed: false,
        channel: 'in_app_only',
        reason: `Resend HTTP ${resendResp.status}: ${errText.slice(0, 180)}`,
      });
    }

    return res.status(200).json({
      ok: true,
      emailed: true,
      channel: 'email',
      to: emailPayload.to,
    });
  } catch (err) {
    return res.status(200).json({
      ok: true,
      emailed: false,
      channel: 'in_app_only',
      reason: err?.message || 'Erro ao enviar e-mail; status salvo no painel.',
    });
  }
}
