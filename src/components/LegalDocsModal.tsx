import React, { useState, useEffect } from 'react';
import { X, FileText, ShieldCheck, Building2, AlertTriangle, Printer, Mail } from 'lucide-react';
import { useTenant } from '../config/tenant';
import {
  buildLegalDocuments,
  LEGAL_TERMS_VERSION,
  type LegalDocTab,
} from '../data/legalDocuments';

interface LegalDocsModalProps {
  isOpen: boolean;
  initialTab?: LegalDocTab;
  onClose: () => void;
}

const TAB_META: { id: LegalDocTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'terms', label: 'Termos de Uso', icon: FileText },
  { id: 'privacy', label: 'Privacidade (LGPD)', icon: ShieldCheck },
  { id: 'dpa', label: 'White-Label / DPA', icon: Building2 },
  { id: 'risk', label: 'Aviso de Risco & IA', icon: AlertTriangle },
];

export const LegalDocsModal: React.FC<LegalDocsModalProps> = ({
  isOpen,
  initialTab = 'terms',
  onClose,
}) => {
  const { tenant } = useTenant();
  const [activeTab, setActiveTab] = useState<LegalDocTab>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const docs = buildLegalDocuments(tenant.brandName, tenant.supportEmail);
  const currentDoc = docs[activeTab] || docs.terms;
  const supportEmail = (tenant.supportEmail || 'suporte@arremateos.com.br').trim();

  const lgpdMailHref = `mailto:${supportEmail}?subject=${encodeURIComponent(
    `Solicitação LGPD (Acesso / Portabilidade / Exclusão) - ${tenant.brandName}`
  )}&body=${encodeURIComponent(
    `Olá equipe de Privacidade/DPO (${tenant.brandName}),\n\nGostaria de exercer meu direito previsto na LGPD (Art. 18) referente a:\n( ) Acesso aos dados\n( ) Correção cadastral\n( ) Exclusão da conta / anonimização\n\nE-mail cadastrado na plataforma:\nObservações:`
  )}`;

  const handlePrint = () => {
    const htmlSections = currentDoc.sections
      .map(
        (sec) => `
          <div style="margin-bottom:18px;">
            <h2 style="font-size:14px;color:#0f172a;margin:0 0 6px 0;">${sec.heading}</h2>
            ${sec.paragraphs
              .map((p) => `<p style="font-size:12px;line-height:1.55;color:#334155;margin:0 0 6px 0;">${p}</p>`)
              .join('')}
          </div>
        `
      )
      .join('');

    const win = window.open('', '_blank', 'width=860,height=720');
    if (!win) {
      window.print();
      return;
    }
    win.document.write(`<!DOCTYPE html>
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <title>${currentDoc.title}</title>
        </head>
        <body style="font-family:Arial,Helvetica,sans-serif;padding:32px;max-width:780px;margin:0 auto;color:#0f172a;">
          <div style="border-bottom:2px solid #e2e8f0;padding-bottom:14px;margin-bottom:20px;">
            <div style="font-size:11px;font-weight:bold;color:#0284c7;text-transform:uppercase;">${tenant.brandName} · Documento Oficial · Versão ${LEGAL_TERMS_VERSION}</div>
            <h1 style="font-size:20px;margin:6px 0 4px 0;">${currentDoc.title}</h1>
            <p style="font-size:12px;color:#64748b;margin:0;">${currentDoc.subtitle}</p>
          </div>
          ${htmlSections}
          <div style="border-top:1px solid #e2e8f0;padding-top:12px;margin-top:24px;font-size:11px;color:#64748b;">
            Emitido via ${tenant.brandName} · Contato LGPD/Suporte: ${supportEmail}
          </div>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>`);
    win.document.close();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5">
      <div className="bg-white w-full max-w-3xl max-h-[90vh] rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-sky-300 block">
              Compliance, LGPD &amp; Termos · {tenant.brandName}
            </span>
            <h2 className="text-base sm:text-lg font-black text-white">{currentDoc.title}</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full bg-white/10 text-[10px] font-bold text-slate-200">
              Versão {LEGAL_TERMS_VERSION}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
              aria-label="Fechar documentos legais"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex flex-wrap gap-1.5">
          {TAB_META.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Document Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs sm:text-sm text-slate-700 leading-relaxed">
          <div className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5 text-xs text-sky-900">
            <strong className="block font-black">{currentDoc.subtitle}</strong>
            <span className="text-[11px] text-sky-800">
              Versão vigente registrada no aceite eletrônico: <code>{currentDoc.version}</code>
            </span>
          </div>

          {currentDoc.sections.map((section) => (
            <div key={section.heading} className="space-y-2">
              <h3 className="font-black text-slate-900 text-sm">{section.heading}</h3>
              {section.paragraphs.map((p, idx) => (
                <p key={idx} className="text-slate-700 leading-relaxed">
                  {p}
                </p>
              ))}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="p-4 sm:px-6 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir / Salvar PDF</span>
            </button>
            <a
              href={lgpdMailHref}
              className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 font-bold inline-flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Exercer Direitos LGPD</span>
            </a>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-white font-black"
            style={{ backgroundColor: tenant.primaryColor }}
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
