export function slugifyFilename(base: string): string {
  const clean = String(base || 'relatorio')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const stamp = new Date().toISOString().slice(0, 10);
  const finalBase = clean || 'relatorio';
  return finalBase.endsWith('.pdf') ? finalBase : `${finalBase}-${stamp}.pdf`;
}

function stripScriptsForRender(html: string): string {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(
      /<\/head>/i,
      `<style>.no-print{display:none!important;} html,body{background:#ffffff!important;width:794px!important;max-width:794px!important;margin:0!important;padding:18px 22px!important;box-sizing:border-box!important;}</style></head>`
    );
}

function isMobileShareDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);
}

function rewriteCrossOriginImagesToProxy(doc: Document): void {
  if (typeof window === 'undefined' || !window.location?.origin) return;
  const origin = window.location.origin;
  const imgs = Array.from(doc.querySelectorAll('img'));
  for (const img of imgs) {
    const rawSrc = (img.getAttribute('src') || '').trim();
    if (!rawSrc || rawSrc.startsWith('data:') || rawSrc.startsWith('blob:')) continue;
    if (rawSrc.includes('/api/location-intelligence') && rawSrc.includes('img-proxy')) continue;

    let resolvedUrl: URL | null = null;
    try {
      resolvedUrl = new URL(rawSrc, origin);
    } catch {
      resolvedUrl = null;
    }
    if (!resolvedUrl) continue;
    if (
      (resolvedUrl.protocol === 'http:' || resolvedUrl.protocol === 'https:') &&
      resolvedUrl.origin !== origin
    ) {
      img.setAttribute('crossorigin', 'anonymous');
      const proxied = `${origin}/api/location-intelligence?action=img-proxy&url=${encodeURIComponent(
        resolvedUrl.toString()
      )}`;
      img.setAttribute('src', proxied);
    }
  }
}

function removeBrokenImages(doc: Document): void {
  const imgs = Array.from(doc.querySelectorAll('img'));
  for (const img of imgs) {
    if (!img.complete || img.naturalWidth === 0) {
      img.remove();
    }
  }
}

function stripExternalImages(doc: Document): void {
  const imgs = Array.from(doc.querySelectorAll('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src') || '';
    if (src.startsWith('http://') || src.startsWith('https://')) {
      if (!src.startsWith(window.location.origin)) {
        img.remove();
      }
    }
  }
}

async function waitImagesReady(doc: Document, timeoutMs = 2500): Promise<void> {
  const imgs = Array.from(doc.querySelectorAll('img'));
  if (imgs.length === 0) return;

  await Promise.race([
    Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve();
              return;
            }
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          })
      )
    ),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return url;
}

export async function generatePdfBlobFromHtml(
  html: string,
  baseFilename: string,
  options?: { originLinkUrl?: string }
): Promise<{ blob: Blob; file: File; filename: string }> {
  const filename = slugifyFilename(baseFilename);
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '794px';
  iframe.style.height = '1123px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      throw new Error('Não foi possível inicializar o renderizador de PDF.');
    }

    doc.open();
    doc.write(stripScriptsForRender(html));
    doc.close();

    rewriteCrossOriginImagesToProxy(doc);
    await waitImagesReady(doc, 6500);
    removeBrokenImages(doc);

    // Garante altura completa do conteúdo
    const contentHeight = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 1123);
    iframe.style.height = `${contentHeight}px`;

    let canvas: HTMLCanvasElement;
    try {
      canvas = await html2canvas(doc.body, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        windowWidth: 794,
        logging: false,
      });
    } catch {
      // Caso alguma imagem externa bloqueie canvas CORS, remove imagens cross-origin e gera novamente
      stripExternalImages(doc);
      canvas = await html2canvas(doc.body, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        windowWidth: 794,
        logging: false,
      });
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageWidthMm = pdf.internal.pageSize.getWidth();
    const pageHeightMm = pdf.internal.pageSize.getHeight();
    const marginMm = 8;
    const printableWidthMm = pageWidthMm - marginMm * 2;
    const printableHeightMm = pageHeightMm - marginMm * 2;

    const pxPerMm = canvas.width / printableWidthMm;
    const sliceHeightPx = Math.max(1, Math.floor(printableHeightMm * pxPerMm));

    let offsetY = 0;
    let pageIndex = 0;
    while (offsetY < canvas.height) {
      const remainingPx = canvas.height - offsetY;
      const currentSlicePx = Math.min(sliceHeightPx, remainingPx);

      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = canvas.width;
      pageCanvas.height = currentSlicePx;
      const ctx = pageCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(
          canvas,
          0,
          offsetY,
          canvas.width,
          currentSlicePx,
          0,
          0,
          canvas.width,
          currentSlicePx
        );
      }

      const imgData = pageCanvas.toDataURL('image/jpeg', 0.92);
      const renderedHeightMm = currentSlicePx / pxPerMm;

      if (pageIndex > 0) {
        pdf.addPage();
      }
      pdf.addImage(imgData, 'JPEG', marginMm, marginMm, printableWidthMm, renderedHeightMm);

      offsetY += currentSlicePx;
      pageIndex++;
    }

    if (options?.originLinkUrl && /^https?:\/\//i.test(options.originLinkUrl)) {
      try {
        pdf.link(marginMm, pageHeightMm - 20, printableWidthMm, 12, {
          url: options.originLinkUrl,
        });
      } catch {
        // link interativo opcional
      }
    }

    const blob = pdf.output('blob');
    const file = new File([blob], filename, { type: 'application/pdf' });
    return { blob, file, filename };
  } finally {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}

export async function downloadAndOpenPdfFromHtml(
  html: string,
  baseFilename: string,
  options?: { originLinkUrl?: string }
): Promise<{ ok: boolean; filename: string; opened: boolean }> {
  const { blob, filename } = await generatePdfBlobFromHtml(html, baseFilename, options);
  const blobUrl = triggerBlobDownload(blob, filename);

  // Abre o PDF recém-gerado em nova aba para visualização imediata em 1 clique
  let opened = false;
  try {
    const tab = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    opened = Boolean(tab);
  } catch {
    opened = false;
  }

  return { ok: true, filename, opened };
}

export async function sharePdfViaWhatsApp(params: {
  html: string;
  filename: string;
  shareText: string;
  originLinkUrl?: string;
}): Promise<{ ok: boolean; method: 'native_file_share' | 'download_and_wa_web'; filename: string }> {
  const { blob, file, filename } = await generatePdfBlobFromHtml(params.html, params.filename, {
    originLinkUrl: params.originLinkUrl,
  });
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;

  if (
    isMobileShareDevice() &&
    nav &&
    typeof nav.share === 'function' &&
    typeof nav.canShare === 'function'
  ) {
    try {
      if (nav.canShare({ files: [file] })) {
        await nav.share({
          files: [file],
          title: filename.replace(/\.pdf$/i, ''),
          text: params.shareText,
        });
        return { ok: true, method: 'native_file_share', filename };
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, method: 'native_file_share', filename };
      }
      // Segue para fallback de download + WhatsApp Web
    }
  }

  triggerBlobDownload(blob, filename);
  const waUrl = `https://wa.me/?text=${encodeURIComponent(params.shareText)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
  return { ok: true, method: 'download_and_wa_web', filename };
}

export function openCleanHtmlPreview(html: string, whatsappText?: string): void {
  const waButtonHtml = whatsappText
    ? `<a href="https://wa.me/?text=${encodeURIComponent(
        whatsappText
      )}" target="_blank" rel="noopener noreferrer" style="background:#16a34a;color:#fff;text-decoration:none;border-radius:8px;padding:7px 12px;font-size:11px;font-weight:800;display:inline-flex;align-items:center;gap:5px;">Enviar resumo no WhatsApp</a>`
    : '';

  let prepared = String(html || '').replace(
    /<script>\s*window\.addEventListener\('load'[\s\S]*?<\/script>/gi,
    ''
  );
  if (waButtonHtml && prepared.includes('<div class="print-toolbar-actions">')) {
    prepared = prepared.replace(
      '<div class="print-toolbar-actions">',
      `<div class="print-toolbar-actions">${waButtonHtml}`
    );
  }

  const win = window.open('', '_blank', 'width=1060,height=800');
  if (!win) {
    window.alert('Libere pop-ups no navegador para visualizar ou imprimir o relatório.');
    return;
  }
  win.document.open();
  win.document.write(prepared);
  win.document.close();
}
