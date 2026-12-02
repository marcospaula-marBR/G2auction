import React, { useState, useEffect } from 'react';
import type { Property, RenovationItem, RenovationPhoto } from '../types/auction';
import { Camera, Plus, Edit3, Trash2, Check, X, Upload, Wrench } from 'lucide-react';
import { formatCurrencyBRL } from '../utils/financial';
import { useTenant } from '../config/tenant';
import { useAuth } from '../config/auth';
import {
  compressImageFileToDataUrl,
  loadTenantRenovationItems,
  createTenantRenovationItem,
  updateTenantRenovationItem,
  deleteTenantRenovationItem,
  loadTenantRenovationPhotos,
  createTenantRenovationPhoto,
  deleteTenantRenovationPhoto,
} from '../utils/tenantWorkspaceService';

interface RenovationManagerProps {
  property: Property;
}

const RENOVATION_CATEGORIES = [
  'Pintura',
  'Elétrica',
  'Hidráulica',
  'Banheiro',
  'Piso & Revestimento',
  'Marcenaria',
  'Serralheria & Vidros',
  'Limpeza & Entulho',
  'Outros',
];

const STAGE_META: Record<RenovationPhoto['stage'], { label: string; cls: string }> = {
  ANTES: { label: 'ANTES', cls: 'bg-slate-900/85 text-white' },
  EM_REFORMA: { label: 'EM REFORMA', cls: 'bg-orange-600 text-white' },
  DEPOIS: { label: 'DEPOIS / PROJETO', cls: 'bg-emerald-600 text-white' },
};

export const RenovationManager: React.FC<RenovationManagerProps> = ({ property }) => {
  const { tenant } = useTenant();
  const { user } = useAuth();

  const [items, setItems] = useState<RenovationItem[]>([]);
  const [photos, setPhotos] = useState<RenovationPhoto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Nova tarefa
  const [showNewTask, setShowNewTask] = useState<boolean>(false);
  const [newTaskForm, setNewTaskForm] = useState({
    category: 'Pintura',
    task: '',
    estimatedCost: '',
    assignedContractor: '',
    status: 'Pendente' as RenovationItem['status'],
  });

  // Edição tarefa
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemForm, setEditItemForm] = useState({
    category: 'Pintura',
    task: '',
    estimatedCost: '0',
    assignedContractor: '',
    status: 'Pendente' as RenovationItem['status'],
  });

  // Nova foto
  const [showNewPhoto, setShowNewPhoto] = useState<boolean>(false);
  const [newPhotoLabel, setNewPhotoLabel] = useState<string>('');
  const [newPhotoStage, setNewPhotoStage] = useState<RenovationPhoto['stage']>('ANTES');
  const [newPhotoDataUrl, setNewPhotoDataUrl] = useState<string>('');
  const [photoError, setPhotoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      loadTenantRenovationItems(tenant.id, property.id, user?.isDemoSession),
      loadTenantRenovationPhotos(tenant.id, property.id, user?.isDemoSession),
    ]).then(([loadedItems, loadedPhotos]) => {
      if (!active) return;
      setItems(loadedItems);
      setPhotos(loadedPhotos);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [tenant.id, property.id, user?.isDemoSession]);

  const completedCount = items.filter((i) => i.status === 'Concluído').length;
  const progressPercent = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;
  const totalCost = items.reduce((acc, curr) => acc + curr.estimatedCost, 0);

  const toggleStatus = async (item: RenovationItem) => {
    const nextStatus: RenovationItem['status'] =
      item.status === 'Pendente'
        ? 'Em Andamento'
        : item.status === 'Em Andamento'
        ? 'Concluído'
        : 'Pendente';
    const updated = await updateTenantRenovationItem(
      tenant.id,
      { ...item, status: nextStatus },
      user?.isDemoSession
    );
    setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskForm.task.trim()) return;
    const created = await createTenantRenovationItem(
      tenant.id,
      {
        propertyId: property.id,
        category: newTaskForm.category,
        task: newTaskForm.task.trim(),
        estimatedCost: Math.max(0, Number(newTaskForm.estimatedCost) || 0),
        status: newTaskForm.status,
        assignedContractor: newTaskForm.assignedContractor.trim() || 'A definir',
      },
      user?.id,
      user?.isDemoSession
    );
    setItems((prev) => [created, ...prev]);
    setNewTaskForm({
      category: 'Pintura',
      task: '',
      estimatedCost: '',
      assignedContractor: '',
      status: 'Pendente',
    });
    setShowNewTask(false);
  };

  const startEditItem = (e: React.MouseEvent, item: RenovationItem) => {
    e.stopPropagation();
    setEditingItemId(item.id);
    setEditItemForm({
      category: item.category,
      task: item.task,
      estimatedCost: String(item.estimatedCost),
      assignedContractor: item.assignedContractor,
      status: item.status,
    });
  };

  const handleSaveEditItem = async (original: RenovationItem) => {
    if (!editItemForm.task.trim()) return;
    const updated = await updateTenantRenovationItem(
      tenant.id,
      {
        ...original,
        category: editItemForm.category,
        task: editItemForm.task.trim(),
        estimatedCost: Math.max(0, Number(editItemForm.estimatedCost) || 0),
        assignedContractor: editItemForm.assignedContractor.trim() || 'A definir',
        status: editItemForm.status,
      },
      user?.isDemoSession
    );
    setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    setEditingItemId(null);
  };

  const handleDeleteItem = async (e: React.MouseEvent, item: RenovationItem) => {
    e.stopPropagation();
    const confirmed = window.confirm(`Excluir a tarefa "${item.task}"?`);
    if (!confirmed) return;
    await deleteTenantRenovationItem(tenant.id, property.id, item.id, user?.isDemoSession);
    setItems((prev) => prev.filter((i) => i.id !== item.id));
  };

  const handleSelectPhotoFile = async (file?: File) => {
    if (!file) return;
    setPhotoError(null);
    try {
      const compressed = await compressImageFileToDataUrl(file, 960, 0.8);
      setNewPhotoDataUrl(compressed);
    } catch (err: any) {
      setPhotoError(err?.message || 'Não foi possível ler a imagem.');
    }
  };

  const handleCreatePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhotoDataUrl) {
      setPhotoError('Escolha uma foto do imóvel/obra antes de salvar.');
      return;
    }
    const created = await createTenantRenovationPhoto(
      tenant.id,
      {
        propertyId: property.id,
        label: newPhotoLabel.trim() || 'Registro de Vistoria',
        stage: newPhotoStage,
        imageDataUrl: newPhotoDataUrl,
      },
      user?.id,
      user?.isDemoSession
    );
    setPhotos((prev) => [created, ...prev]);
    setNewPhotoLabel('');
    setNewPhotoStage('ANTES');
    setNewPhotoDataUrl('');
    setPhotoError(null);
    setShowNewPhoto(false);
  };

  const handleDeletePhoto = async (photo: RenovationPhoto) => {
    const confirmed = window.confirm(`Excluir a foto "${photo.label}"?`);
    if (!confirmed) return;
    await deleteTenantRenovationPhoto(tenant.id, property.id, photo.id, user?.isDemoSession);
    setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
  };

  return (
    <div className="space-y-6">
      {/* Header com Progresso da Reforma */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-orange-600 bg-orange-50 px-2.5 py-1 rounded-full border border-orange-200">
            Campo &amp; Gestão de Obra · Base Exclusiva {tenant.brandName}
          </span>
          <h2 className="text-xl font-black text-slate-900 mt-2">
            Cronograma de Reforma — {property.address.neighborhood || property.address.city}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Acompanhamento real isolado para este imóvel em {tenant.brandName}, sem dados fictícios pré-populados.
          </p>
        </div>

        <div className="w-full md:w-64 space-y-2 bg-slate-50 p-4 rounded-2xl border border-slate-200">
          <div className="flex justify-between items-center text-xs font-bold text-slate-800">
            <span>Progresso da Obra:</span>
            <span className="text-orange-600 font-extrabold">{progressPercent}%</span>
          </div>
          <div className="w-full bg-slate-200 rounded-full h-3 overflow-hidden">
            <div
              className="bg-gradient-to-r from-orange-500 to-emerald-500 h-full rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] text-slate-500 font-semibold">
            <span>Orçamento Obra: {formatCurrencyBRL(totalCost)}</span>
            <span>{completedCount}/{items.length} tarefas</span>
          </div>
        </div>
      </div>

      {/* Galeria de Fotos Antes vs Depois */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <Camera className="w-5 h-5 text-orange-600" />
            <h3 className="font-extrabold text-sm text-slate-900">Vistoria de Campo &amp; Fotos Antes/Depois</h3>
          </div>
          <button
            type="button"
            onClick={() => setShowNewPhoto((v) => !v)}
            className="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-2xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showNewPhoto ? 'Cancelar Foto' : 'Nova Foto da Obra'}</span>
          </button>
        </div>

        {showNewPhoto && (
          <form
            onSubmit={handleCreatePhoto}
            className="bg-slate-50 border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end"
          >
            <div>
              <label className="font-bold text-slate-700 block mb-1">Ambiente / Legenda *</label>
              <input
                required
                type="text"
                value={newPhotoLabel}
                onChange={(e) => setNewPhotoLabel(e.target.value)}
                placeholder="Ex: Sala - Antes da pintura"
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-medium"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Etapa</label>
              <select
                value={newPhotoStage}
                onChange={(e) => setNewPhotoStage(e.target.value as RenovationPhoto['stage'])}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
              >
                <option value="ANTES">Antes</option>
                <option value="EM_REFORMA">Em Reforma</option>
                <option value="DEPOIS">Depois / Projeto</option>
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Arquivo da Foto *</label>
              <label className="w-full bg-white hover:bg-slate-100 border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 cursor-pointer flex items-center justify-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>{newPhotoDataUrl ? 'Foto carregada ✓' : 'Selecionar Imagem'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectPhotoFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <button
              type="submit"
              className="bg-orange-600 hover:bg-orange-700 text-white font-black px-4 py-2 rounded-xl"
            >
              Salvar Foto
            </button>

            {photoError && <p className="sm:col-span-4 text-red-600 font-bold">{photoError}</p>}
          </form>
        )}

        {photos.length === 0 ? (
          <div className="border-2 border-dashed border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            <Camera className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-bold text-slate-700">Nenhuma foto da obra registrada ainda.</p>
            <p>Clique em &ldquo;Nova Foto da Obra&rdquo; para documentar o antes, o andamento e o depois.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {photos.map((photo) => {
              const badge = STAGE_META[photo.stage] || STAGE_META.ANTES;
              return (
                <div key={photo.id} className="relative rounded-2xl overflow-hidden border border-slate-200 group">
                  <img src={photo.imageDataUrl} alt={photo.label} className="w-full h-44 object-cover" />
                  <span className={`absolute top-2 left-2 text-[10px] font-bold px-2.5 py-0.5 rounded-full ${badge.cls}`}>
                    {badge.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeletePhoto(photo)}
                    className="absolute top-2 right-2 p-1.5 rounded-lg bg-red-600/90 hover:bg-red-700 text-white shadow-sm"
                    title="Excluir foto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="px-3 py-2 bg-white text-xs font-bold text-slate-800 border-t border-slate-100 truncate">
                    {photo.label}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabela / Checklist de Tarefas */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2 text-xs font-bold text-slate-700">
          <span>Checklist de Obras &amp; Empreiteiros ({items.length})</span>
          <button
            type="button"
            onClick={() => setShowNewTask((v) => !v)}
            className="bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showNewTask ? 'Fechar Formulário' : 'Nova Tarefa'}</span>
          </button>
        </div>

        {showNewTask && (
          <form
            onSubmit={handleCreateTask}
            className="p-4 bg-orange-50/50 border-b border-orange-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs items-end"
          >
            <div>
              <label className="font-bold text-slate-700 block mb-1">Categoria</label>
              <select
                value={newTaskForm.category}
                onChange={(e) => setNewTaskForm((f) => ({ ...f, category: e.target.value }))}
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
              >
                {RENOVATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <label className="font-bold text-slate-700 block mb-1">Descrição da Tarefa *</label>
              <input
                required
                type="text"
                value={newTaskForm.task}
                onChange={(e) => setNewTaskForm((f) => ({ ...f, task: e.target.value }))}
                placeholder="Ex: Pintura interna completa e reparo de gesso"
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-medium"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Responsável / Parceiro</label>
              <input
                type="text"
                value={newTaskForm.assignedContractor}
                onChange={(e) => setNewTaskForm((f) => ({ ...f, assignedContractor: e.target.value }))}
                placeholder="Ex: Equipe contratada"
                className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2"
              />
            </div>

            <div className="flex gap-2 items-end">
              <div className="flex-1">
                <label className="font-bold text-slate-700 block mb-1">Orçamento (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newTaskForm.estimatedCost}
                  onChange={(e) => setNewTaskForm((f) => ({ ...f, estimatedCost: e.target.value }))}
                  placeholder="0"
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                />
              </div>
              <button
                type="submit"
                className="bg-slate-900 hover:bg-slate-800 text-white font-black px-4 py-2 rounded-xl shrink-0"
              >
                Adicionar
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Carregando tarefas da obra...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-1">
            <Wrench className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-bold text-slate-700">Nenhuma tarefa cadastrada para este imóvel em {tenant.brandName}.</p>
            <p>Clique em &ldquo;Nova Tarefa&rdquo; acima para criar seu cronograma real de reforma.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {items.map((item) => {
              const isEditing = editingItemId === item.id;
              if (isEditing) {
                return (
                  <div key={item.id} className="p-4 bg-amber-50/70 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <select
                        value={editItemForm.category}
                        onChange={(e) => setEditItemForm((f) => ({ ...f, category: e.target.value }))}
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      >
                        {RENOVATION_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={editItemForm.task}
                        onChange={(e) => setEditItemForm((f) => ({ ...f, task: e.target.value }))}
                        placeholder="Descrição *"
                        className="lg:col-span-2 bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                      <select
                        value={editItemForm.status}
                        onChange={(e) =>
                          setEditItemForm((f) => ({ ...f, status: e.target.value as RenovationItem['status'] }))
                        }
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-bold"
                      >
                        <option value="Pendente">Pendente</option>
                        <option value="Em Andamento">Em Andamento</option>
                        <option value="Concluído">Concluído</option>
                      </select>
                      <input
                        type="text"
                        value={editItemForm.assignedContractor}
                        onChange={(e) =>
                          setEditItemForm((f) => ({ ...f, assignedContractor: e.target.value }))
                        }
                        placeholder="Responsável"
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={editItemForm.estimatedCost}
                        onChange={(e) => setEditItemForm((f) => ({ ...f, estimatedCost: e.target.value }))}
                        placeholder="Valor R$"
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 font-black"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveEditItem(item)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Salvar
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingItemId(null)}
                        className="px-3 py-1.5 rounded-xl bg-slate-200 text-slate-800 font-bold flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" /> Cancelar
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={item.id}
                  onClick={() => toggleStatus(item)}
                  className="p-4 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start space-x-3">
                    <div
                      className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center font-bold text-xs shrink-0 ${
                        item.status === 'Concluído'
                          ? 'bg-emerald-500 border-emerald-600 text-white'
                          : item.status === 'Em Andamento'
                          ? 'bg-orange-500 border-orange-600 text-white'
                          : 'bg-white border-slate-300 text-transparent'
                      }`}
                    >
                      ✓
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-slate-900">{item.task}</span>
                        <span className="bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-md">
                          {item.category}
                        </span>
                      </div>
                      <p className="text-slate-500 text-[11px] mt-0.5">Responsável: {item.assignedContractor}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto">
                    <span className="font-black text-slate-900 mr-1">{formatCurrencyBRL(item.estimatedCost)}</span>
                    <span
                      className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full ${
                        item.status === 'Concluído'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.status === 'Em Andamento'
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {item.status}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => startEditItem(e, item)}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                      title="Editar tarefa"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteItem(e, item)}
                      className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700"
                      title="Excluir tarefa"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
