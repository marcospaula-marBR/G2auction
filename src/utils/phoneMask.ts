export function extractDigits(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

/**
 * Aplica máscara brasileira de telefone/WhatsApp:
 * (DD) XXXX-XXXX para 10 dígitos ou (DD) XXXXX-XXXX para 11 dígitos.
 */
export function formatBrazilianPhone(value: string): string {
  const digits = extractDigits(value).slice(0, 11);
  if (!digits) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

/**
 * Monta link clicável do WhatsApp (wa.me/55...) se houver DDD + número válido.
 */
export function buildWhatsAppUrl(phone?: string | null, message?: string): string | null {
  const digits = extractDigits(phone || '');
  if (!digits) return null;
  const fullDigits =
    digits.startsWith('55') && (digits.length === 12 || digits.length === 13)
      ? digits
      : digits.length === 10 || digits.length === 11
      ? `55${digits}`
      : null;
  if (!fullDigits) return null;
  const base = `https://wa.me/${fullDigits}`;
  return message && message.trim()
    ? `${base}?text=${encodeURIComponent(message.trim())}`
    : base;
}

/**
 * Monta link clicável mailto: se houver e-mail válido.
 */
export function buildMailtoUrl(email?: string | null, subject?: string): string | null {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@') || !clean.includes('.')) return null;
  return subject && subject.trim()
    ? `mailto:${clean}?subject=${encodeURIComponent(subject.trim())}`
    : `mailto:${clean}`;
}
