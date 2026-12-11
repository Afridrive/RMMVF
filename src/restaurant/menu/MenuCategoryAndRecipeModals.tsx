import React from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, X } from 'lucide-react';
import { formatFcfa } from '../../utils/format';
import type { MenuCategory, MenuItem, StockItem } from '../../types';

export interface DraftRecipeLine {
  stockId: string;
  stockName: string;
  unit: string;
  quantityPerUnit: number;
  unitCostXof: number;
  currentStockQty: number;
}

interface EditCategoryModalProps {
  editingCat: MenuCategory | null;
  editCatForm: { name: string; station: string };
  setEditCatForm: (next: { name: string; station: string }) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function EditCategoryModal({
  editingCat,
  editCatForm,
  setEditCatForm,
  onClose,
  onSubmit,
}: EditCategoryModalProps) {
  const { t } = useTranslation();
  if (!editingCat) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
      <form
        onSubmit={onSubmit}
        className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-sm w-full p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-[var(--rm-ink)]">
            Modifier la catégorie
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('menu.catNameLabel')}
          </label>
          <input
            required
            type="text"
            value={editCatForm.name}
            onChange={(e) =>
              setEditCatForm({ ...editCatForm, name: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('menu.kdsStationLabel')}
          </label>
          <select
            value={editCatForm.station}
            onChange={(e) =>
              setEditCatForm({ ...editCatForm, station: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          >
            <option value="KITCHEN">{t('common.kitchen')}</option>
            <option value="BAR">{t('common.bar')}</option>
          </select>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
          >
            {t('common.save')}
          </button>
        </div>
      </form>
    </div>
  );
}

interface RecipeEditorModalProps {
  recipeModalItem: MenuItem | null;
  stocks: StockItem[];
  draftLines: DraftRecipeLine[];
  setDraftLines: React.Dispatch<React.SetStateAction<DraftRecipeLine[]>>;
  addStockId: string;
  setAddStockId: (val: string) => void;
  addQty: number;
  setAddQty: (val: number) => void;
  savingRecipe: boolean;
  computedFoodCost: number;
  onAddDraftLine: () => void;
  onSaveRecipe: () => void;
  onClose: () => void;
}

export function RecipeEditorModal({
  recipeModalItem,
  stocks,
  draftLines,
  setDraftLines,
  addStockId,
  setAddStockId,
  addQty,
  setAddQty,
  savingRecipe,
  computedFoodCost,
  onAddDraftLine,
  onSaveRecipe,
  onClose,
}: RecipeEditorModalProps) {
  const { t } = useTranslation();
  if (!recipeModalItem) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
      <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-xl w-full p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[var(--rm-ink)]">
              {t('menu.recipeModalTitle', { name: recipeModalItem.name })}
            </h3>
            <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
              {t('menu.recipeModalSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {stocks.length > 0 && (
          <div className="flex flex-wrap gap-2 items-end p-3.5 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)]">
            <div className="flex-1 min-w-[180px]">
              <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.colIngredient')}
              </label>
              <select
                value={addStockId}
                onChange={(e) => setAddStockId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              >
                <option value="">
                  {t('menu.selectIngredientPlaceholder')}
                </option>
                {stocks.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.quantity} {st.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-28">
              <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                {t('menu.qtyPerPortionLabel')}
              </label>
              <input
                type="number"
                min={0.01}
                step="any"
                value={addQty}
                onChange={(e) => setAddQty(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={onAddDraftLine}
              className="px-3.5 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {t('menu.addIngredientLineBtn')}
            </button>
          </div>
        )}

        <div className="max-h-60 overflow-y-auto space-y-2">
          {draftLines.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)] py-4 text-center">
              {t('menu.noRecipeLinesYet')}
            </p>
          ) : (
            draftLines.map((line) => (
              <div
                key={line.stockId}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--rm-border-subtle)] bg-[var(--rm-surface)] text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--rm-ink)]">
                    {line.stockName}
                  </p>
                  <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
                    {t('menu.currentStockUnit', {
                      qty: line.currentStockQty,
                      unit: line.unit,
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    value={line.quantityPerUnit}
                    onChange={(e) => {
                      const val = Math.max(0.01, Number(e.target.value) || 0);
                      setDraftLines((prev) =>
                        prev.map((p) =>
                          p.stockId === line.stockId
                            ? { ...p, quantityPerUnit: val }
                            : p,
                        ),
                      );
                    }}
                    className="w-20 px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-right tabular-nums"
                  />
                  <span className="text-[var(--rm-ink-muted)] w-10">
                    {line.unit}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftLines((prev) =>
                        prev.filter((p) => p.stockId !== line.stockId),
                      )
                    }
                    className="p-1 text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 rounded cursor-pointer"
                    aria-label={t('common.delete')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-[var(--rm-ink-muted)]">
              {t('menu.estimatedFoodCost')}{' '}
            </span>
            <strong className="text-[var(--rm-ink)] tabular-nums">
              {formatFcfa(computedFoodCost)}
            </strong>
          </div>
          <div>
            <span className="text-[var(--rm-ink-muted)]">
              {t('menu.marginEstimate')}{' '}
            </span>
            <strong className="text-[#14B8A6] tabular-nums">
              {formatFcfa(
                Math.max(0, recipeModalItem.priceXof - computedFoodCost),
              )}
            </strong>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={savingRecipe}
            onClick={onSaveRecipe}
            className="flex-1 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {t('menu.saveRecipeBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
