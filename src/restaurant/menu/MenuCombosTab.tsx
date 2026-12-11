import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { formatFcfa } from '../../utils/format';
import type { MenuCombo, MenuItem } from '../../types';

interface MenuCombosTabProps {
  combos: MenuCombo[];
  items: MenuItem[];
  showComboForm: boolean;
  onCloseForm: () => void;
  onReload: () => void;
  errorGenericText: string;
  canWrite: boolean;
}

export function MenuCombosTab({
  combos,
  items,
  showComboForm,
  onCloseForm,
  onReload,
  errorGenericText,
  canWrite,
}: MenuCombosTabProps) {
  const { notify } = useToast();
  const [comboForm, setComboForm] = useState({
    name: '',
    description: '',
    priceXof: 9500,
    isDailySpecial: true,
    items: [
      { label: 'Plat du jour', quantity: 1, menuItemId: '' },
      { label: 'Boisson fraîche', quantity: 1, menuItemId: '' },
    ],
  });

  const handleCreateCombo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/combos', {
        method: 'POST',
        body: JSON.stringify({
          name: comboForm.name,
          description: comboForm.description,
          priceXof: comboForm.priceXof,
          isDailySpecial: comboForm.isDailySpecial,
          items: comboForm.items
            .filter((i) => i.label.trim())
            .map((i) => ({
              label: i.label.trim(),
              quantity: Math.max(1, i.quantity),
              ...(i.menuItemId ? { menuItemId: i.menuItemId } : {}),
            })),
        }),
      });
      notify('Formule créée et publiée sur la carte.', 'success');
      onCloseForm();
      setComboForm({
        name: '',
        description: '',
        priceXof: 9500,
        isDailySpecial: true,
        items: [
          { label: 'Plat du jour', quantity: 1, menuItemId: '' },
          { label: 'Boisson fraîche', quantity: 1, menuItemId: '' },
        ],
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    }
  };

  const toggleComboActive = async (c: MenuCombo) => {
    try {
      await apiFetch(`/api/restaurant/combos/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !c.active }),
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    }
  };

  const deleteCombo = async (id: string) => {
    try {
      await apiFetch(`/api/restaurant/combos/${id}`, { method: 'DELETE' });
      notify('Formule supprimée.', 'info');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : errorGenericText, 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="combos-panel">
      {canWrite && showComboForm && (
        <form
          onSubmit={handleCreateCombo}
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4"
        >
          <h2 className="text-sm font-bold text-[var(--rm-ink)]">
            Créer une formule ou un menu du jour
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nom *</label>
              <input
                required
                type="text"
                placeholder="Ex: Formule Midi Express"
                value={comboForm.name}
                onChange={(e) => setComboForm({ ...comboForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Prix forfait (FCFA) *</label>
              <input
                required
                type="number"
                min={0}
                value={comboForm.priceXof}
                onChange={(e) =>
                  setComboForm({ ...comboForm, priceXof: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm tabular-nums"
              />
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={comboForm.isDailySpecial}
                onChange={(e) =>
                  setComboForm({ ...comboForm, isDailySpecial: e.target.checked })
                }
              />
              <span>Mettre en avant comme Menu du jour</span>
            </label>
          </div>
          <input
            type="text"
            placeholder="Description courte (Entrée + Plat + Boisson…)"
            value={comboForm.description}
            onChange={(e) =>
              setComboForm({ ...comboForm, description: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
          />
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Éléments inclus</span>
              <button
                type="button"
                onClick={() =>
                  setComboForm((prev) => ({
                    ...prev,
                    items: [...prev.items, { label: '', quantity: 1, menuItemId: '' }],
                  }))
                }
                className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
              >
                + Ajouter un élément
              </button>
            </div>
            {comboForm.items.map((ci, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  placeholder="Libellé (ex: Poulet Braisé)"
                  value={ci.label}
                  onChange={(e) =>
                    setComboForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) =>
                        i === idx ? { ...row, label: e.target.value } : row,
                      ),
                    }))
                  }
                  className="sm:col-span-5 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                />
                <select
                  value={ci.menuItemId}
                  onChange={(e) => {
                    const found = items.find((it) => it.id === e.target.value);
                    setComboForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) =>
                        i === idx
                          ? {
                              ...row,
                              menuItemId: e.target.value,
                              label: row.label || found?.name || '',
                            }
                          : row,
                      ),
                    }));
                  }}
                  className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                >
                  <option value="">(Lien recette stock optionnel)</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={ci.quantity}
                  onChange={(e) =>
                    setComboForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) =>
                        i === idx
                          ? { ...row, quantity: Math.max(1, Number(e.target.value) || 1) }
                          : row,
                      ),
                    }))
                  }
                  className="sm:col-span-2 px-2 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs tabular-nums"
                />
                <button
                  type="button"
                  onClick={() =>
                    setComboForm((prev) => ({
                      ...prev,
                      items: prev.items.filter((_, i) => i !== idx),
                    }))
                  }
                  className="sm:col-span-1 p-1.5 text-[#E05252] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-bold cursor-pointer"
          >
            Enregistrer la formule
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {combos.map((c) => (
          <div
            key={c.id}
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-col justify-between gap-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#FF8738]">
                  {c.isDailySpecial ? 'Menu du jour' : 'Formule'}
                </span>
                <span className={c.active ? 'text-[#14B8A6] font-semibold' : 'text-[#E05252] font-semibold'}>
                  {c.active ? 'Actif' : 'Inactif'}
                </span>
              </div>
              <h3 className="mt-1 text-base font-bold text-[var(--rm-ink)]">{c.name}</h3>
              {c.description && (
                <p className="text-xs text-[var(--rm-ink-muted)] mt-1">{c.description}</p>
              )}
              <ul className="mt-2 space-y-0.5 text-xs text-[var(--rm-ink-muted)]">
                {c.items.map((ci, idx) => (
                  <li key={idx}>• {ci.quantity}× {ci.label}</li>
                ))}
              </ul>
            </div>
            <div className="pt-3 border-t border-[var(--rm-border-subtle)] flex items-center justify-between gap-2">
              <span className="font-extrabold text-sm tabular-nums text-[var(--rm-ink)]">
                {formatFcfa(c.priceXof)}
              </span>
              {canWrite && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleComboActive(c)}
                  className="px-2.5 py-1 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
                >
                  {c.active ? 'Désactiver' : 'Activer'}
                </button>
                <button
                  type="button"
                  onClick={() => void deleteCombo(c.id)}
                  className="p-1.5 text-[#E05252] cursor-pointer"
                  aria-label={`Supprimer ${c.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
