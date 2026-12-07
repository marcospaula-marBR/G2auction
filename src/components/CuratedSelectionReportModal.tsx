import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Heart,
  CheckSquare,
  Download,
  MessageCircle,
  Printer,
  Sparkles,
  Loader2,
  MapPin,
  ExternalLink,
  Share2,
  AlertCircle,
} from 'lucide-react';
import { useTenant } from '../config/tenant';
import { useFavorites } from '../config/favorites';
import { fetchFreshFavoriteProperties, getFavoritePropertyKey } from '../utils/favoritesService';
import { formatCurrencyBRL } from '../utils/financial';
import { getAuctionValues, extractCleanPropertyAddress } from '../utils/propertyAuctionHelper';
import { buildPropertyShareUrl, buildPropertyWhatsAppUrl } from '../utils/propertyShare';
import {
  mergeFavoritesAndSelected,
  originStatusLabel,
  openCuratedReportPreview,
  downloadAndOpenCuratedReportPdf,
  shareCuratedReportPdfOnWhatsApp,
  type CuratedReportItem,
} from '../utils/curatedSelectionReportPdf';

interface CuratedSelectionReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProperties: any[];
  onOpenAiCommittee: (properties: any[]) => void;
  onSelectDetail?: (property: any) => void;
}

type OriginFilter = 'ALL' | 'FAVORITES' | 'SELECTED_ONLY';

export const CuratedSelectionReportModal: React.FC<CuratedSelectionReportModalProps> = ({
  isOpen,
  onClose,
  selectedProperties,
  onOpenAiCommittee,
  onSelectDetail,
}) => {
  const { tenant } = useTenant();
  const { favorites, toggleFavorite } = useFavorites();

  const [favoriteItemsData, setFavoriteItemsData] = useState<any[]>([]);
  const [loadingFavs, setLoadingFavs] = useState(false);
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL');
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(new Set());
  const [pdfBusy, setPdfBusy] = useState<'download' | 'whatsapp' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setNotice(null);
    let active = true;
    if (favorites.length === 0) {
      setFavoriteItemsData([]);
      return;
    }
    setLoadingFavs(true);
    fetchFreshFavoriteProperties(favorites)
      .then((items) => {
        if (active) setFavoriteItemsData(Array.isArray(items) ? items : []);
      })
      .finally(() => {
        if (active) setLoadingFavs(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, favorites]);

  const mergedItems: CuratedReportItem[] = useMemo(
    () => mergeFavoritesAndSelected(favoriteItemsData, selectedProperties, getFavoritePropertyKey),
    [favoriteItemsData, selectedProperties]
  );

  const counts = useMemo(() => {
    const favCount = mergedItems.filter(
      (i) => i.origin === 'FAVORITE_ONLY' || i.origin === 'FAVORITE_AND_SELECTED'
    ).length;
    const selectedOnlyCount = mergedItems.filter((i) => i.origin === 'SELECTED_ONLY').length;
    return {
      total: mergedItems.length,
      favorites: favCount,
      selectedOnly: selectedOnlyCount,
    };
  }, [mergedItems]);

  const visibleItems = useMemo(() => {
    if (originFilter === 'FAVORITES') {
      return mergedItems.filter(
        (i) => i.origin === 'FAVORITE_ONLY' || i.origin === 'FAVORITE_AND_SELECTED'
      );
    }
    if (originFilter === 'SELECTED_ONLY') {
      return mergedItems.filter((i) => i.origin === 'SELECTED_ONLY');
    }
    return mergedItems;
  }, [mergedItems, originFilter]);

  const activeItemsForExport = useMemo(
    () => visibleItems.filter((i) => !excludedKeys.has(i.key)),
    [visibleItems, excludedKeys]
  );

  if (!isOpen) return null;

  const toggleIncluded = (key: string) => {
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm p-2 sm:p-4 flex items-center justify-center overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center text-white shadow-md"
              style={{
                background: `linear-gradient(135deg, ${tenant.primaryColor}, ${tenant.accentColor})`,
              }}
            >
              <Heart className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black">
                Relatório Consolidado: Favoritos &amp; Selecionados
              </h2>
              <p className="text-[11px] text-slate-300">
                Identificação explícita do que já foi favoritado e do que está apenas selecionado na sessão
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Toolbar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', label: `Todos (${counts.total})` },
              { id: 'FAVORITES', label: `Favoritados (${counts.favorites})` },
              { id: 'SELECTED_ONLY', label: `Selecionados (não favoritados) (${counts.selectedOnly})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOriginFilter(tab.id as OriginFilter)}
                className={`px-3 py-1.5 rounded-xl font-bold transition-colors ${
                  originFilter === tab.id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={activeItemsForExport.length === 0 || pdfBusy !== null}
              onClick={async () => {
                setPdfBusy('download');
                setNotice(null);
                try {
                  const res = await downloadAndOpenCuratedReportPdf(activeItemsForExport, tenant);
                  setNotice(
                    res.opened
                      ? `PDF "${res.filename}" baixado e aberto em nova aba!`
                      : `PDF "${res.filename}" baixado com sucesso.`
                  );
                } catch (err: any) {
                  setNotice(err?.message || 'Falha ao gerar PDF.');
                } finally {
                  setPdfBusy(null);
                }
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black flex items-center gap-1.5 shadow-xs disabled:opacity-50"
            >
              {pdfBusy === 'download' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{pdfBusy === 'download' ? 'Gerando PDF...' : `Baixar e Abrir PDF (${activeItemsForExport.length})`}</span>
            </button>

            <button
              type="button"
              disabled={activeItemsForExport.length === 0 || pdfBusy !== null}
              onClick={async () => {
                setPdfBusy('whatsapp');
                setNotice(null);
                try {
                  const res = await shareCuratedReportPdfOnWhatsApp(activeItemsForExport, tenant);
                  if (res.ok) {
                    setNotice(
                      res.method === 'native_file_share'
                        ? `PDF "${res.filename}" compartilhado via WhatsApp!`
                        : `PDF "${res.filename}" baixado e WhatsApp aberto — anexe o arquivo na conversa.`
                    );
                  }
                } catch (err: any) {
                  setNotice(err?.message || 'Falha ao enviar para WhatsApp.');
                } finally {
                  setPdfBusy(null);
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black flex items-center gap-1.5 shadow-xs disabled:opacity-50"
            >
              {pdfBusy === 'whatsapp' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MessageCircle className="w-3.5 h-3.5" />}
              <span>{pdfBusy === 'whatsapp' ? 'Preparando...' : 'Enviar PDF WhatsApp'}</span>
            </button>

            <button
              type="button"
              disabled={activeItemsForExport.length === 0}
              onClick={() => openCuratedReportPreview(activeItemsForExport, tenant)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold flex items-center gap-1 disabled:opacity-50"
              title="Visualizar para impressão"
            >
              <Printer className="w-3.5 h-3.5" />
            </button>

            {activeItemsForExport.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAiCommittee(activeItemsForExport.slice(0, 6).map((i) => i.property));
                }}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Analisar com IA</span>
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-3 text-xs">
          {notice && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl px-4 py-2.5 font-bold flex items-center justify-between">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="font-black px-1">
                ✕
              </button>
            </div>
          )}

          {counts.selectedOnly > 0 && (
            <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-2xl p-3 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Você possui <strong>{counts.selectedOnly} imóvel(is) marcado(s) como "Selecionado (não favoritado)"</strong>. Eles serão destacados no PDF para você não perder oportunidades que ainda não salvou nos favoritos.
              </span>
            </div>
          )}

          {loadingFavs ? (
            <div className="py-12 text-center text-slate-500 flex items-center justify-center gap-2 font-bold">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Carregando seus imóveis favoritados e selecionados...</span>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-slate-500">
              <Heart className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="font-black text-slate-700 text-sm">Nenhum imóvel encontrado nesta visão</p>
              <p>Favorite imóveis no coração ou clique em "+ Comparar no Relatório IA" nos cards do catálogo.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleItems.map((item) => {
                const p = item.property;
                const included = !excludedKeys.has(item.key);
                const auction = getAuctionValues(p);
                const minVal =
                  Number(auction.lowestPrice || p.current_minimum_value || p.sale_value || 0) || 0;
                const appVal =
                  Number(auction.firstAuctionValue || p.appraisal_value || 0) || 0;
                const addr = extractCleanPropertyAddress(p);
                const isSelectedOnly = item.origin === 'SELECTED_ONLY';

                return (
                  <div
                    key={item.key}
                    className={`rounded-2xl border p-3.5 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      !included
                        ? 'bg-slate-50 border-slate-200 opacity-60'
                        : isSelectedOnly
                        ? 'bg-amber-50/40 border-amber-300'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={() => toggleIncluded(item.key)}
                        className="w-4 h-4 mt-1 accent-emerald-600 cursor-pointer shrink-0"
                        title="Incluir no PDF"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="bg-slate-900 text-white text-[9px] font-black px-2 py-0.5 rounded-full uppercase">
                            {p.source || 'CAIXA'}
                          </span>
                          <span className="font-black text-slate-900">
                            {p.property_type || 'Imóvel'} · {p.city}/{p.state}
                          </span>
                          <span
                            className={`text-[10px] font-black px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                              item.origin === 'SELECTED_ONLY'
                                ? 'bg-amber-100 text-amber-900 border-amber-300'
                                : item.origin === 'FAVORITE_AND_SELECTED'
                                ? 'bg-rose-100 text-rose-900 border-rose-300'
                                : 'bg-pink-50 text-pink-800 border-pink-200'
                            }`}
                          >
                            {item.origin === 'SELECTED_ONLY' ? (
                              <CheckSquare className="w-3 h-3" />
                            ) : (
                              <Heart className="w-3 h-3 fill-current" />
                            )}
                            <span>{originStatusLabel(item.origin)}</span>
                          </span>
                        </div>
                        <p className="text-slate-700 font-bold truncate flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">
                            {addr}
                            {p.neighborhood ? ` — ${p.neighborhood}` : ''}
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                          <span>
                            Mínimo:{' '}
                            <strong className="text-emerald-700">
                              {minVal > 0 ? formatCurrencyBRL(minVal) : 'Sob consulta'}
                            </strong>
                          </span>
                          {appVal > 0 && <span>Avaliação: {formatCurrencyBRL(appVal)}</span>}
                          <span>{p.accepts_financing ? 'Aceita Financiamento' : 'À vista / Edital'}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isSelectedOnly && (
                        <button
                          type="button"
                          onClick={() => toggleFavorite(p)}
                          className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold flex items-center gap-1"
                          title="Salvar este imóvel também nos seus Favoritos"
                        >
                          <Heart className="w-3.5 h-3.5" />
                          <span>Favoritar</span>
                        </button>
                      )}
                      <a
                        href={buildPropertyWhatsAppUrl(p, tenant)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold flex items-center gap-1"
                        title="Compartilhar este imóvel no WhatsApp"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                      <a
                        href={buildPropertyShareUrl(p, tenant)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          if (onSelectDetail) {
                            e.preventDefault();
                            onClose();
                            onSelectDetail(p);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
