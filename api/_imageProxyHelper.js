/**
 * Helper interno (prefixo `_` — NÃO conta como Serverless Function separada na Vercel).
 * Proxy de imagens cross-origin com validação SSRF para permitir que o html2canvas
 * renderize fotos reais dos bancos (CAIXA, Portal Zuk, Mega Leilões, etc.) dentro dos PDFs.
 */

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const FETCH_TIMEOUT_MS = 8000;

function isPrivateOrBlockedHostname(hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 private/link-local literal check
  if (host.startsWith('[') || host.includes(':')) {
    const bare = host.replace(/^\[|\]$/g, '');
    if (
      bare === '::1' ||
      bare === '::' ||
      bare.startsWith('fc') ||
      bare.startsWith('fd') ||
      bare.startsWith('fe80')
    ) {
      return true;
    }
  }

  return false;
}

function extractRequestedImageUrl(req) {
  const direct = req.query?.url;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  if (Array.isArray(direct) && direct[0]) {
    return String(direct[0]).trim();
  }
  if (typeof req.url === 'string') {
    try {
      const parsed = new URL(req.url, 'https://local.invalid');
      const param = parsed.searchParams.get('url');
      if (param && param.trim()) return param.trim();
    } catch {
      // ignora erro de parse
    }
  }
  return '';
}

export async function handleImageProxy(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  const rawUrl = extractRequestedImageUrl(req);
  if (!rawUrl) {
    return res.status(400).json({ ok: false, error: 'Parâmetro url é obrigatório.' });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return res.status(400).json({ ok: false, error: 'URL de imagem inválida.' });
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return res.status(400).json({ ok: false, error: 'Protocolo não permitido.' });
  }

  if (isPrivateOrBlockedHostname(parsedUrl.hostname)) {
    return res.status(403).json({ ok: false, error: 'Host de destino bloqueado.' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetch(parsedUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: `${parsedUrl.origin}/`,
      },
    });

    if (!upstream.ok) {
      return res.status(404).json({
        ok: false,
        error: `Imagem indisponível na origem (HTTP ${upstream.status}).`,
      });
    }

    // Revalida URL final após eventuais redirects contra SSRF
    if (upstream.url) {
      try {
        const finalParsed = new URL(upstream.url);
        if (
          (finalParsed.protocol !== 'http:' && finalParsed.protocol !== 'https:') ||
          isPrivateOrBlockedHostname(finalParsed.hostname)
        ) {
          return res.status(403).json({ ok: false, error: 'Destino de redirect bloqueado.' });
        }
      } catch {
        // segue caso upstream.url não seja parseável
      }
    }

    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    const mimeOnly = contentType.split(';')[0].trim();
    const allowedMime = mimeOnly.startsWith('image/');
    if (!allowedMime) {
      return res.status(502).json({
        ok: false,
        error: `Tipo de conteúdo não é imagem (${mimeOnly || 'desconhecido'}).`,
      });
    }

    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      return res.status(502).json({ ok: false, error: 'Imagem excede o limite de 5 MB.' });
    }

    const arrayBuf = await upstream.arrayBuffer();
    if (!arrayBuf || arrayBuf.byteLength === 0) {
      return res.status(404).json({ ok: false, error: 'Imagem vazia retornada pela origem.' });
    }
    if (arrayBuf.byteLength > MAX_IMAGE_BYTES) {
      return res.status(502).json({ ok: false, error: 'Imagem excede o limite de 5 MB.' });
    }

    const buffer = Buffer.from(arrayBuf);
    res.statusCode = 200;
    res.setHeader('Content-Type', mimeOnly || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.setHeader('Content-Length', String(buffer.length));
    return res.end(buffer);
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    return res.status(isAbort ? 504 : 502).json({
      ok: false,
      error: isAbort ? 'Timeout ao baixar imagem.' : 'Falha ao carregar imagem externa.',
    });
  } finally {
    clearTimeout(timer);
  }
}
