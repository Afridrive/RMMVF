import {
  Clock,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import { ResilientImage } from '../../components/ResilientImage';
import type { MenuCombo } from '../../types';
import { formatFcfa } from '../../utils/format';
import {
  hasCustomizations,
  type StorefrontMenuItem,
  type StorefrontPayload,
} from './storefrontTypes';

interface StorefrontCatalogSectionProps {
  data: StorefrontPayload;
  orderType: 'CLICK_COLLECT' | 'DELIVERY';
  onChangeOrderType: (type: 'CLICK_COLLECT' | 'DELIVERY') => void;
  baseDeliveryFee: number;
  perKmDeliveryFee: number;
  activeCat: string;
  onChangeCat: (catId: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  visibleItems: StorefrontMenuItem[];
  onAddCombo: (combo: MenuCombo) => void;
  onOpenItemModal: (item: StorefrontMenuItem) => void;
  onQuickAddItem: (item: StorefrontMenuItem) => void;
  onOpenReviews: () => void;
  onOpenServiceRating: () => void;
  totalCount: number;
  estimatedTotalXof: number;
  onOpenCart: () => void;
}

export function StorefrontCatalogSection({
  data,
  orderType,
  onChangeOrderType,
  baseDeliveryFee,
  perKmDeliveryFee,
  activeCat,
  onChangeCat,
  searchQuery,
  onChangeSearchQuery,
  visibleItems,
  onAddCombo,
  onOpenItemModal,
  onQuickAddItem,
  onOpenReviews,
  onOpenServiceRating,
  totalCount,
  estimatedTotalXof,
  onOpenCart,
}: StorefrontCatalogSectionProps) {
  return (
    <>
      <div className="max-w-5xl mx-auto px-4 pt-5 space-y-5">
        {/* Channel Selector: Click & Collect vs Delivery */}
        <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeOrderType('CLICK_COLLECT')}
              data-testid="channel-click-collect-btn"
              className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                orderType === 'CLICK_COLLECT'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]'
              }`}
            >
              <Store className="w-4 h-4" />
              <span>Click & Collect (À emporter)</span>
            </button>
            {data.restaurant.deliveryEnabled && (
              <button
                type="button"
                onClick={() => onChangeOrderType('DELIVERY')}
                data-testid="channel-delivery-btn"
                className={`flex-1 sm:flex-initial px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  orderType === 'DELIVERY'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]'
                }`}
              >
                <Truck className="w-4 h-4" />
                <span>Livraison</span>
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-xs text-[var(--rm-ink-muted)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#14B8A6]" />
              {orderType === 'CLICK_COLLECT' ? (
                <span>Retrait express sur créneau horaire</span>
              ) : (
                <span className="tabular-nums">
                  Livraison selon distance · Base {formatFcfa(baseDeliveryFee)} +{' '}
                  {formatFcfa(perKmDeliveryFee)}/km
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenReviews}
              data-testid="storefront-open-reviews-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] hover:border-[#14B8A6] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
            >
              <span>
                {data.ratingSummary && data.ratingSummary.total > 0
                  ? `★ ${data.ratingSummary.avgRating.toFixed(1)} (${data.ratingSummary.total} avis)`
                  : 'Voir les avis'}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenServiceRating}
              data-testid="storefront-rate-service-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] hover:border-[#FF8738] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
            >
              <Star className="w-3.5 h-3.5 text-[#FF8738] fill-[#FF8738]" />
              <span>Noter le service</span>
            </button>
          </div>
        </div>

        {/* Formules / Combos */}
        {data.combos && data.combos.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FF8738]" />
              <h2 className="text-sm font-extrabold text-[var(--rm-ink)]">
                Formules & Menus du jour
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {data.combos.map((cmb) => (
                <div
                  key={cmb.id}
                  className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-4 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[var(--rm-ink)] truncate">
                      {cmb.name}
                    </h3>
                    <p className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                      {cmb.items.map((ci) => `${ci.quantity}× ${ci.label}`).join(' + ')}
                    </p>
                    <p className="text-sm font-extrabold text-[#14B8A6] tabular-nums mt-1.5">
                      {formatFcfa(cmb.priceXof)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddCombo(cmb)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Ajouter
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Search + Categories */}
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              placeholder="Rechercher un plat, une boisson…"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] text-xs text-[var(--rm-ink)]"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => onChangeCat('ALL')}
              className={`px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                activeCat === 'ALL'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'bg-[var(--rm-surface)] border border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
              }`}
            >
              Toute la carte ({data.items.length})
            </button>
            {data.categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChangeCat(c.id)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  activeCat === c.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'bg-[var(--rm-surface)] border border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>

        {/* Catalog Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleItems.map((it) => {
            const effPrice = Number(it.effectivePriceXof ?? it.priceXof);
            const hasPromo = effPrice < it.priceXof;
            const customizable = hasCustomizations(it);
            return (
              <div
                key={it.id}
                className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] overflow-hidden flex flex-col justify-between"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenItemModal(it)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenItemModal(it);
                    }
                  }}
                  className="cursor-pointer"
                >
                  <div className="h-40 w-full bg-[#182333] overflow-hidden">
                    <ResilientImage
                      src={it.imageUrl}
                      alt={it.name}
                      className="w-full h-full object-cover"
                      fallbackTitle={it.name}
                    />
                  </div>
                  <div className="p-4">
                    <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                      {it.name}
                    </h2>
                    <p className="mt-1 text-xs text-[var(--rm-ink-muted)] line-clamp-2">
                      {it.description}
                    </p>
                    {it.promoLabel && (
                      <p className="mt-1.5 text-[11px] font-bold text-[#14B8A6]">
                        {it.promoLabel}
                      </p>
                    )}
                  </div>
                </div>
                <div className="px-4 pb-4 pt-1 flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-sm font-extrabold text-[var(--rm-ink)] tabular-nums">
                      {formatFcfa(effPrice)}
                    </span>
                    {hasPromo && (
                      <span className="text-xs line-through text-[var(--rm-ink-muted)] tabular-nums">
                        {formatFcfa(it.priceXof)}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (customizable) onOpenItemModal(it);
                      else onQuickAddItem(it);
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
                  >
                    {customizable ? 'Choisir' : 'Ajouter'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {totalCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 p-3 bg-[var(--rm-surface)]/95 backdrop-blur-md border-t border-[var(--rm-border)]">
          <div className="max-w-5xl mx-auto">
            <button
              type="button"
              onClick={onOpenCart}
              data-testid="storefront-open-cart-btn"
              className="w-full h-12 rounded-xl bg-[#182333] dark:bg-[#FF8738] text-white px-5 flex items-center justify-between text-sm font-bold cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-[#FF8738] dark:text-white" />
                <span>Voir mon panier ({totalCount})</span>
              </span>
              <span className="tabular-nums">{formatFcfa(estimatedTotalXof)}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
