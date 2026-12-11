import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Flame, Pencil, Plus, Search, Tag, Trash2, UtensilsCrossed, X } from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { ResilientImage } from '../../components/ResilientImage';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { formatFcfa } from '../../utils/format';
import {
  MenuItemSheetModal,
  type MenuItemSheetSubmitPayload,
} from './MenuItemSheetModal';
import { MenuCombosTab } from './MenuCombosTab';
import { MenuPromotionsTab } from './MenuPromotionsTab';
import {
  EditCategoryModal,
  RecipeEditorModal,
  type DraftRecipeLine,
} from './MenuCategoryAndRecipeModals';
import type {
  MenuCategory,
  MenuCombo,
  MenuItem,
  MenuItemRecipeLine,
  Promotion,
  StockItem,
} from '../../types';

type MenuTab = 'catalog' | 'combos' | 'promotions';

export function MenuCatalogPage() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can } = useAuth();
  const canWriteMenu = can('menu:write');
  const [activeTab, setActiveTab] = useState<MenuTab>('catalog');
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [combos, setCombos] = useState<MenuCombo[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCategoryFilter, setSelectedCategoryFilter] =
    useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [showCatForm, setShowCatForm] = useState(false);

  const [catForm, setCatForm] = useState({ name: '', station: 'KITCHEN' });
  const [editingCat, setEditingCat] = useState<MenuCategory | null>(null);
  const [editCatForm, setEditCatForm] = useState({ name: '', station: 'KITCHEN' });
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);

  const [recipeModalItem, setRecipeModalItem] = useState<MenuItem | null>(null);
  const [draftLines, setDraftLines] = useState<DraftRecipeLine[]>([]);
  const [addStockId, setAddStockId] = useState('');
  const [addQty, setAddQty] = useState<number>(0.2);
  const [savingRecipe, setSavingRecipe] = useState(false);

  const [showComboForm, setShowComboForm] = useState(false);
  const [showPromoForm, setShowPromoForm] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>(
        '/api/restaurant/menu',
      ),
      apiFetch<{ stocks: StockItem[] }>('/api/restaurant/stocks').catch(
        (stkErr) => {
          console.warn('[Menu] Stocks indisponibles:', stkErr);
          return { stocks: [] as StockItem[] };
        },
      ),
      apiFetch<{ combos: MenuCombo[] }>('/api/restaurant/combos').catch(
        (cmbErr) => {
          console.warn('[Menu] Formules indisponibles:', cmbErr);
          return { combos: [] as MenuCombo[] };
        },
      ),
      apiFetch<{ promotions: Promotion[] }>('/api/restaurant/promotions').catch(
        (prmErr) => {
          console.warn('[Menu] Promotions indisponibles:', prmErr);
          return { promotions: [] as Promotion[] };
        },
      ),
    ])
      .then(([res, sRes, cRes, pRes]) => {
        setCategories(res.categories);
        setItems(res.items);
        setStocks(sRes.stocks);
        setCombos(cRes.combos);
        setPromotions(pRes.promotions);
        if (sRes.stocks.length > 0 && !addStockId) {
          setAddStockId(sRes.stocks[0].id);
        }
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement du menu.',
        );
      });
  }, [addStockId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/menu/categories', {
        method: 'POST',
        body: JSON.stringify(catForm),
      });
      notify(t('menu.catAdded'), 'success');
      setCatForm({ name: '', station: 'KITCHEN' });
      setShowCatForm(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleUpdateCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat) return;
    try {
      await apiFetch(`/api/restaurant/menu/categories/${editingCat.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editCatForm),
      });
      notify('Catégorie mise à jour.', 'success');
      setEditingCat(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteCat = async (catId: string) => {
    try {
      await apiFetch(`/api/restaurant/menu/categories/${catId}`, {
        method: 'DELETE',
      });
      notify('Catégorie supprimée.', 'info');
      setConfirmDeleteCatId(null);
      if (selectedCategoryFilter === catId) {
        setSelectedCategoryFilter('ALL');
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await apiFetch(`/api/restaurant/menu/items/${itemId}`, {
        method: 'DELETE',
      });
      notify('Article supprimé du catalogue.', 'info');
      setConfirmDeleteItemId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleSaveItemSheet = async (
    payload: MenuItemSheetSubmitPayload,
    editingItemId?: string,
  ) => {
    try {
      const { recipeLines, ...itemPayload } = payload;
      const requestPayload = { ...itemPayload, recipeLines };

      if (editingItemId) {
        await apiFetch(`/api/restaurant/menu/items/${editingItemId}`, {
          method: 'PATCH',
          body: JSON.stringify(requestPayload),
        });
      } else {
        await apiFetch<{ id: string }>(
          '/api/restaurant/menu/items',
          {
            method: 'POST',
            body: JSON.stringify(requestPayload),
          },
        );
      }


      notify(
        editingItemId
          ? t('menu.itemUpdated', { name: payload.name })
          : t('menu.itemAdded'),
        'success',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
      throw err;
    }
  };

  const handleAddMenuItemStock = async (itemId: string, quantity: number, reason: string) => {
    try {
      const result = await apiFetch<{ ok: boolean; stockQuantity: number }>(
        `/api/restaurant/menu/items/${itemId}/stock`,
        { method: 'POST', body: JSON.stringify({ quantity, reason }) },
      );
      notify('Réapprovisionnement ajouté au stock.', 'success');
      load();
      return result.stockQuantity;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur de réapprovisionnement.', 'error');
      throw err;
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (
        selectedCategoryFilter !== 'ALL' &&
        it.categoryId !== selectedCategoryFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        (it.description || '').toLowerCase().includes(q) ||
        (it.categoryName || '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, selectedCategoryFilter]);

  const toggleAvailable = async (item: MenuItem) => {
    try {
      await apiFetch(`/api/restaurant/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ available: !item.available }),
      });
      notify(
        !item.available
          ? t('menu.markedAvailable', { name: item.name })
          : t('menu.markedUnavailable', { name: item.name }),
        'info',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openRecipeModal = (item: MenuItem) => {
    setRecipeModalItem(item);
    const existing: DraftRecipeLine[] = (item.recipeLines || []).map(
      (l: MenuItemRecipeLine) => ({
        stockId: l.stockId,
        stockName: l.stockName,
        unit: l.unit,
        quantityPerUnit: l.quantityPerUnit,
        unitCostXof: l.unitCostXof,
        currentStockQty: l.currentStockQty,
      }),
    );
    setDraftLines(existing);
    if (stocks.length > 0) {
      const unused = stocks.find(
        (s) => !existing.some((line) => line.stockId === s.id),
      );
      setAddStockId((unused || stocks[0]).id);
    }
    setAddQty(0.2);
  };

  const handleAddDraftLine = () => {
    const stock = stocks.find((s) => s.id === addStockId);
    if (!stock || addQty <= 0) return;
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.stockId === stock.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          quantityPerUnit: Number(addQty),
        };
        return next;
      }
      return [
        ...prev,
        {
          stockId: stock.id,
          stockName: stock.name,
          unit: stock.unit,
          quantityPerUnit: Number(addQty),
          unitCostXof: stock.unitCostXof,
          currentStockQty: stock.quantity,
        },
      ];
    });
  };

  const handleSaveRecipe = async () => {
    if (!recipeModalItem) return;
    setSavingRecipe(true);
    try {
      await apiFetch(`/api/restaurant/menu/items/${recipeModalItem.id}/recipe`, {
        method: 'PUT',
        body: JSON.stringify({
          lines: draftLines.map((l) => ({
            stockId: l.stockId,
            quantityPerUnit: l.quantityPerUnit,
          })),
        }),
      });
      notify(t('menu.recipeSavedToast'), 'success');
      setRecipeModalItem(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingRecipe(false);
    }
  };

  const computedFoodCost = Math.round(
    draftLines.reduce(
      (sum, l) => sum + l.quantityPerUnit * (l.unitCostXof || 0),
      0,
    ),
  );

  return (
    <RestaurantLayout
      title={t('pages.menuTitle')}
      actions={
        <div className="flex items-center gap-2">
          {canWriteMenu && activeTab === 'catalog' && (
            <>
              <button
                type="button"
                onClick={() => setShowCatForm((v) => !v)}
                className="px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer transition-colors"
              >
                {t('pages.newCategory')}
              </button>
              <button
                type="button"
                data-testid="menu-new-item-btn"
                onClick={() => {
                  setEditingItem(null);
                  setSheetOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('pages.newItem')}</span>
              </button>
            </>
          )}
          {canWriteMenu && activeTab === 'combos' && (
            <button
              type="button"
              data-testid="new-combo-btn"
              onClick={() => setShowComboForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouvelle formule / Menu du jour</span>
            </button>
          )}
          {canWriteMenu && activeTab === 'promotions' && (
            <button
              type="button"
              data-testid="new-promo-btn"
              onClick={() => setShowPromoForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouveau Happy Hour / Code Promo</span>
            </button>
          )}
        </div>
      }
    >
      {loadError && (
        <LoadErrorBanner
          message={loadError}
          onRetry={load}
          className="mb-5"
        />
      )}
      <div className="space-y-6">
        <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'catalog'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>Carte & Articles ({items.length})</span>
          </button>
          <button
            type="button"
            data-testid="menu-tab-combos"
            onClick={() => setActiveTab('combos')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'combos'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            <span>Formules & Menus du jour ({combos.length})</span>
          </button>
          <button
            type="button"
            data-testid="menu-tab-promotions"
            onClick={() => setActiveTab('promotions')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'promotions'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Happy Hour & Codes Promo ({promotions.length})</span>
          </button>
        </div>

        {activeTab === 'combos' && (
          <MenuCombosTab
            combos={combos}
            items={items}
            showComboForm={showComboForm}
            onCloseForm={() => setShowComboForm(false)}
            onReload={load}
            errorGenericText={t('menu.errorGeneric')}
            canWrite={canWriteMenu}
          />
        )}

        {activeTab === 'promotions' && (
          <MenuPromotionsTab
            promotions={promotions}
            categories={categories}
            showPromoForm={showPromoForm}
            onCloseForm={() => setShowPromoForm(false)}
            onReload={load}
            errorGenericText={t('menu.errorGeneric')}
            canWrite={canWriteMenu}
          />
        )}

        {canWriteMenu && activeTab === 'catalog' && showCatForm && (
          <form
            onSubmit={handleCreateCat}
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-wrap gap-4 items-end"
          >
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('menu.catNameLabel')}
              </label>
              <input
                required
                type="text"
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('menu.kdsStationLabel')}
              </label>
              <select
                value={catForm.station}
                onChange={(e) =>
                  setCatForm({ ...catForm, station: e.target.value })
                }
                className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="KITCHEN">{t('common.kitchen')}</option>
                <option value="BAR">{t('common.bar')}</option>
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer"
            >
              {t('common.save')}
            </button>
          </form>
        )}

        {activeTab === 'catalog' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="menu-catalog-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un plat, une boisson, une description..."
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] focus:outline-none focus:border-[#FF8738]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Effacer la recherche"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <span className="text-xs font-semibold text-[var(--rm-ink-muted)] tabular-nums">
              {filteredItems.length} article{filteredItems.length > 1 ? 's' : ''}
            </span>
          </div>
        )}

        {activeTab === 'catalog' && categories.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategoryFilter('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                selectedCategoryFilter === 'ALL'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-[#182333] dark:border-[#FF8738]'
                  : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)] hover:text-[var(--rm-ink)]'
              }`}
            >
              {t('menu.allCategoriesFilter')} ({items.length})
            </button>
            {categories.map((c) => {
              const count = items.filter((it) => it.categoryId === c.id).length;
              const active = selectedCategoryFilter === c.id;
              return (
                <div
                  key={c.id}
                  className={`inline-flex items-center rounded-lg border transition-colors ${
                    active
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-[#182333] dark:border-[#FF8738]'
                      : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryFilter(c.id)}
                    className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      active ? 'text-white' : 'hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    {c.name} ({count})
                  </button>
                  {canWriteMenu && (
                    <>
                  <button
                    type="button"
                    aria-label={`Modifier catégorie ${c.name}`}
                    onClick={() => {
                      setEditingCat(c);
                      setEditCatForm({ name: c.name, station: c.station });
                    }}
                    className={`p-1.5 cursor-pointer ${
                      active
                        ? 'text-white/80 hover:text-white'
                        : 'text-[var(--rm-ink-muted)] hover:text-[#FF8738]'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  {confirmDeleteCatId === c.id ? (
                    <div className="inline-flex items-center gap-1 pr-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteCat(c.id)}
                        className="px-1.5 py-0.5 rounded bg-[#E05252] text-white text-[10px] font-bold cursor-pointer"
                      >
                        OK
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(null)}
                        className="px-1.5 py-0.5 rounded bg-[var(--rm-surface-muted)] text-[var(--rm-ink)] text-[10px] cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Supprimer catégorie ${c.name}`}
                      onClick={() => setConfirmDeleteCatId(c.id)}
                      className={`p-1.5 pr-2 cursor-pointer ${
                        active
                          ? 'text-white/80 hover:text-white'
                          : 'text-[var(--rm-ink-muted)] hover:text-[#E05252]'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activeTab === 'catalog' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => {
              const recipeCount = item.recipeLines?.length ?? 0;
              return (
                <div
                  key={item.id}
                  className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="h-40 w-full overflow-hidden bg-[var(--rm-surface-muted)] flex items-center justify-center p-2">
                      <ResilientImage
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-contain"
                        fallbackTitle={item.name}
                      />
                    </div>
                    <div className="p-5">
                      <div className="flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                        <span>
                          {item.categoryName} ·{' '}
                          {item.station === 'BAR'
                            ? t('common.bar')
                            : t('common.kitchen')}
                        </span>
                        <span
                          className={`font-semibold ${
                            item.available ? 'text-[#14B8A6]' : 'text-[#E05252]'
                          }`}
                        >
                          {item.available
                            ? t('menu.availableStatus')
                            : t('menu.unavailableStatus')}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-base font-bold text-[var(--rm-ink)]">
                        {item.name}
                      </h3>
                      <p className="mt-1 text-xs text-[var(--rm-ink-muted)] line-clamp-2">
                        {item.description || t('menu.noDescription')}
                      </p>
                      {item.stockTrackingEnabled && (
                        <p className={`mt-2 text-[11px] font-semibold ${Number(item.stockQuantity || 0) <= Number(item.stockMinQuantity || 0) ? 'text-[#E05252]' : 'text-[var(--rm-ink-muted)]'}`}>
                          Quantité disponible : {Number(item.stockQuantity || 0)} · seuil : {Number(item.stockMinQuantity || 0)}
                        </p>
                      )}
                      <p className="mt-2.5 text-[11px] font-medium text-[var(--rm-ink-muted)]">
                        {recipeCount > 0 ? (
                          <span className="text-[#14B8A6] font-semibold">
                            {t('menu.recipeCountBadge', { count: recipeCount })}
                          </span>
                        ) : (
                          t('menu.recipeUnlinkedBadge')
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="px-5 py-3.5 border-t border-[var(--rm-border-subtle)] flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-[var(--rm-ink)] text-sm tabular-nums">
                      {formatFcfa(item.priceXof)}
                    </span>
                    {canWriteMenu && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`edit-item-btn-${item.id}`}
                        onClick={() => {
                          setEditingItem(item);
                          setSheetOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[var(--rm-ink-muted)]" />
                        <span>{t('menu.editItemBtn')}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`recipe-btn-${item.id}`}
                        onClick={() => openRecipeModal(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-[#FF8738]" />
                        <span>{t('menu.recipeBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAvailable(item)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          item.available
                            ? 'border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[#E05252]'
                            : 'bg-[#14B8A6] text-white'
                        }`}
                      >
                        {item.available
                          ? t('menu.setOutBtn')
                          : t('menu.setAvailableBtn')}
                      </button>
                      {confirmDeleteItemId === item.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem(item.id)}
                            className="px-2 py-1 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Confirmer
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteItemId(null)}
                            className="px-2 py-1 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[11px] cursor-pointer"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid={`delete-item-btn-${item.id}`}
                          onClick={() => setConfirmDeleteItemId(item.id)}
                          aria-label={`Supprimer ${item.name}`}
                          className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {canWriteMenu && (
      <>
      <EditCategoryModal
        editingCat={editingCat}
        editCatForm={editCatForm}
        setEditCatForm={setEditCatForm}
        onClose={() => setEditingCat(null)}
        onSubmit={handleUpdateCat}
      />

      <RecipeEditorModal
        recipeModalItem={recipeModalItem}
        stocks={stocks}
        draftLines={draftLines}
        setDraftLines={setDraftLines}
        addStockId={addStockId}
        setAddStockId={setAddStockId}
        addQty={addQty}
        setAddQty={setAddQty}
        savingRecipe={savingRecipe}
        computedFoodCost={computedFoodCost}
        onAddDraftLine={handleAddDraftLine}
        onSaveRecipe={() => void handleSaveRecipe()}
        onClose={() => setRecipeModalItem(null)}
      />

      <MenuItemSheetModal
        open={sheetOpen}
        editingItem={editingItem}
        categories={categories}
        stocks={stocks}
        onClose={() => {
          setSheetOpen(false);
          setEditingItem(null);
        }}
        onSubmit={handleSaveItemSheet}
        onAddStock={handleAddMenuItemStock}
      />
      </>
      )}
    </RestaurantLayout>
  );
}
