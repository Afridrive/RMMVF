import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  ExternalLink,
  MapPin,
  MessageCircle,
  Printer,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { executeThermalPrint } from '../../utils/thermalPrint';
import {
  formatDateTimeFr,
  formatFcfa,
  formatTimeFr,
  getOrderStatusLabel,
} from '../../utils/format';
import type { Order } from '../../types';

const FILTER_IDS = [
  'ALL',
  'PENDING',
  'IN_PREPARATION',
  'READY',
  'PAID',
  'QR_TABLE',
  'TAKEAWAY',
  'CLICK_COLLECT',
  'DELIVERY',
] as const;

const PAGE_SIZE = 15;

export function OrdersPage() {
  const { t } = useTranslation();
  const { can, user } = useAuth();
  const canEncash = can('pos:pay');
  const { notify } = useToast();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Order | null>(null);
  const [waPhone, setWaPhone] = useState('');
  const [waLink, setWaLink] = useState<string | null>(null);
  const [sendingWa, setSendingWa] = useState(false);
  const [printing, setPrinting] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    apiFetch<{ orders: Order[] }>('/api/restaurant/orders')
      .then((res) => setOrders(res.orders))
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des commandes.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [filter, search, startDate, endDate]);

  const changeStatus = async (orderId: string, status: string) => {
    try {
      await apiFetch(`/api/restaurant/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(t('orders.statusUpdated'), 'success');
      setSelected((prev) =>
        prev && prev.id === orderId ? { ...prev, status: status as Order['status'] } : prev,
      );
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('orders.statusUpdateError'),
        'error',
      );
    }
  };

  const handlePrintReceipt = async (ord: Order) => {
    setPrinting(true);
    try {
      const res = await executeThermalPrint({
        kind: 'RECEIPT',
        orderNumber: ord.orderNumber,
        tableLabel: ord.tableLabel,
        customerName: ord.customerName,
        totalXof: ord.totalXof,
        paidAmountXof: ord.paidXof,
        items: ord.items.map((it) => ({
          name: it.name,
          quantity: it.quantity,
          lineTotalXof: it.lineTotalXof,
          optionsSummary: it.optionsSummary,
        })),
      });
      if (res.mode === 'BROWSER') {
        notify('Aperçu ticket prêt pour impression.', 'info');
      } else {
        notify('Ticket envoyé à l’imprimante thermique.', 'success');
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur impression du ticket.',
        'error',
      );
    } finally {
      setPrinting(false);
    }
  };

  const sendWhatsappReceipt = async () => {
    if (!selected || !waPhone.trim()) return;
    setSendingWa(true);
    try {
      const res = await apiFetch<{
        dispatched: boolean;
        waMeLink: string;
      }>(`/api/restaurant/orders/${selected.id}/whatsapp-receipt`, {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: waPhone }),
      });
      setWaLink(res.waMeLink);
      notify(
        res.dispatched
          ? 'Reçu digital envoyé par WhatsApp.'
          : 'Lien WhatsApp généré — cliquez pour envoyer au client.',
        res.dispatched ? 'success' : 'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSendingWa(false);
    }
  };

  const getChannelLabel = (orderType: Order['orderType']) => {
    if (orderType === 'QR_TABLE') return t('common.qrTable');
    if (orderType === 'TAKEAWAY') return t('common.takeaway');
    if (orderType === 'CLICK_COLLECT') return 'Click & Collect';
    if (orderType === 'DELIVERY') return 'Livraison';
    return t('common.dineIn');
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter !== 'ALL') {
        if (
          filter === 'QR_TABLE' ||
          filter === 'DINE_IN' ||
          filter === 'TAKEAWAY' ||
          filter === 'CLICK_COLLECT' ||
          filter === 'DELIVERY'
        ) {
          if (o.orderType !== filter) return false;
        } else if (o.status !== filter) {
          return false;
        }
      }
      if (startDate) {
        const day = o.createdAt.slice(0, 10);
        if (day < startDate) return false;
      }
      if (endDate) {
        const day = o.createdAt.slice(0, 10);
        if (day > endDate) return false;
      }
      if (q) {
        const haystack = [
          o.orderNumber,
          o.customerName,
          o.customerPhone || '',
          o.tableLabel || '',
          o.deliveryZone || '',
          o.promoCode || '',
          ...o.items.map((i) => i.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [orders, filter, search, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [visible, safePage],
  );

  return (
    <RestaurantLayout title={t('orders.title')} onRealtimeEvent={load}>
      {loading ? (
        <TableSkeleton
          showFilterPills
          rows={6}
          columns={8}
          testId="orders-loading-skeleton"
        />
      ) : (
        <div className="space-y-5">
          {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
          {/* Barre de recherche & période */}
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher par n° commande, client, téléphone, table ou plat..."
                data-testid="orders-search-input"
                className="w-full pl-9 pr-8 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Effacer la recherche"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Calendar className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] shrink-0" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Date de début"
                className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              />
              <span className="text-[var(--rm-ink-muted)]">au</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="Date de fin"
                className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] text-xs font-semibold cursor-pointer"
                >
                  Réinitialiser
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {FILTER_IDS.map((tabId) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setFilter(tabId)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    filter === tabId
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'bg-[var(--rm-surface)] border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  {t(`orders.filters.${tabId}`)}
                </button>
              ))}
            </div>
            <span className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
              {visible.length} commande{visible.length > 1 ? 's' : ''}
            </span>
          </div>

          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
                  <tr>
                    <th className="px-5 py-3 font-semibold">
                      {t('dashboard.orderNoCol')}
                    </th>
                    <th className="px-5 py-3 font-semibold">
                      {t('dashboard.customerTableCol')}
                    </th>
                    <th className="px-5 py-3 font-semibold">
                      {t('common.channel')}
                    </th>
                    <th className="px-5 py-3 font-semibold">
                      {t('orders.itemsCol')}
                    </th>
                    <th className="px-5 py-3 font-semibold">
                      {t('common.status')}
                    </th>
                    <th className="px-5 py-3 font-semibold text-right">
                      {t('common.total')}
                    </th>
                    <th className="px-5 py-3 font-semibold text-right">
                      {t('common.paid')}
                    </th>
                    <th className="px-5 py-3 font-semibold text-right">
                      {t('common.action')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                  {paginated.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-5 py-10 text-center text-sm text-[var(--rm-ink-muted)]"
                      >
                        {t('orders.emptyFiltered')}
                      </td>
                    </tr>
                  ) : (
                    paginated.map((ord) => (
                      <tr
                        key={ord.id}
                        className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                      >
                        <td className="px-5 py-3 font-mono font-bold text-[var(--rm-ink)]">
                          {ord.orderNumber}
                          <div className="text-[11px] font-normal text-[var(--rm-ink-muted)]">
                            {formatTimeFr(ord.createdAt)} · {ord.createdAt.slice(0, 10)}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-[var(--rm-ink)]">
                          <div>{ord.tableLabel || ord.customerName}</div>
                          {ord.customerPhone && (
                            <div className="text-[11px] text-[var(--rm-ink-muted)] font-mono">
                              {ord.customerPhone}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)]">
                          <div>{getChannelLabel(ord.orderType)}</div>
                          {ord.orderType === 'DELIVERY' && ord.deliveryZone && (
                            <div className="text-[10px] text-[#FF8738] font-medium">
                              {ord.deliveryZone}
                            </div>
                          )}
                          {ord.orderType === 'CLICK_COLLECT' && ord.scheduledSlot && (
                            <div className="text-[10px] text-[#14B8A6] font-medium">
                              {ord.scheduledSlot}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)] max-w-xs truncate">
                          {ord.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                        </td>
                        <td className="px-5 py-3 text-xs font-semibold">
                          <span
                            className={
                              ord.status === 'PAID'
                                ? 'text-[#14B8A6]'
                                : ord.status === 'CANCELLED'
                                  ? 'text-[#E05252]'
                                  : 'text-[#FF8738]'
                            }
                          >
                            {getOrderStatusLabel(ord.status)}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-[var(--rm-ink)] tabular-nums">
                          {formatFcfa(ord.totalXof)}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-[var(--rm-ink-muted)]">
                          {formatFcfa(ord.paidXof)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelected(ord);
                              setWaPhone(ord.customerPhone || '');
                              setWaLink(null);
                            }}
                            className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
                          >
                            {t('common.details')}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-5 py-3 border-t border-[var(--rm-border-subtle)] flex items-center justify-between text-xs text-[var(--rm-ink-muted)]">
                <span className="tabular-nums">
                  Page {safePage} / {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Précédent</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <span>Suivant</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-lg w-full p-6 space-y-4 my-8">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-[var(--rm-ink)] font-mono">
                    {selected.orderNumber}
                  </h3>
                  <span className="text-xs font-semibold text-[#FF8738]">
                    {getOrderStatusLabel(selected.status)}
                  </span>
                </div>
                <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                  {selected.tableLabel || selected.customerName} ·{' '}
                  {getChannelLabel(selected.orderType)} ·{' '}
                  {formatDateTimeFr(selected.createdAt)}
                </p>
                {selected.customerPhone && (
                  <p className="text-xs font-mono text-[var(--rm-ink)] mt-0.5">
                    Tél : {selected.customerPhone}
                    {selected.customerEmail ? ` · ${selected.customerEmail}` : ''}
                  </p>
                )}
                {!selected.customerPhone && selected.customerEmail && (
                  <p className="text-xs text-[var(--rm-ink)] mt-0.5">
                    E-mail : {selected.customerEmail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-xs text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>

            {(selected.deliveryAddress ||
              selected.deliveryZone ||
              selected.scheduledSlot ||
              selected.notes ||
              selected.promoCode ||
              (selected.loyaltyPointsUsed ?? 0) > 0 ||
              (selected.loyaltyPointsEarned ?? 0) > 0 ||
              (typeof selected.deliveryLat === 'number' &&
                typeof selected.deliveryLng === 'number')) && (
              <div className="rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border-subtle)] p-3.5 space-y-1.5 text-xs">
                {selected.deliveryZone && (
                  <p className="flex items-center gap-1.5 text-[var(--rm-ink)]">
                    <MapPin className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
                    <span>
                      <strong>Zone :</strong> {selected.deliveryZone}
                      {selected.deliveryFeeXof ? ` (${formatFcfa(selected.deliveryFeeXof)})` : ''}
                    </span>
                  </p>
                )}
                {typeof selected.deliveryDistanceKm === 'number' && (
                  <p className="text-[var(--rm-ink-muted)] tabular-nums">
                    <strong>Distance estimée :</strong>{' '}
                    {selected.deliveryDistanceKm.toFixed(1)} km
                    {typeof selected.deliveryDurationMin === 'number'
                      ? ` · ~${selected.deliveryDurationMin} min`
                      : ''}
                  </p>
                )}
                {selected.deliveryAddress && (
                  <p className="text-[var(--rm-ink)]">
                    <strong>Adresse de livraison :</strong> {selected.deliveryAddress}
                  </p>
                )}
                {typeof selected.deliveryLat === 'number' &&
                  typeof selected.deliveryLng === 'number' && (
                    <p className="flex flex-wrap items-center gap-2.5 text-[11px]">
                      <span className="font-mono tabular-nums text-[#14B8A6] font-semibold">
                        GPS : {selected.deliveryLat.toFixed(5)},{' '}
                        {selected.deliveryLng.toFixed(5)}
                      </span>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                          `${selected.deliveryLat},${selected.deliveryLng}`,
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold text-[#FF8738] hover:underline"
                      >
                        Ouvrir l’adresse sur Google Maps ↗
                      </a>
                    </p>
                  )}
                {selected.scheduledSlot && (
                  <p className="text-[var(--rm-ink)]">
                    <strong>Créneau de retrait :</strong> {selected.scheduledSlot}
                  </p>
                )}
                {selected.promoCode && (
                  <p className="flex items-center gap-1.5 text-[#14B8A6] font-semibold">
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span>Code promo appliqué : {selected.promoCode}</span>
                  </p>
                )}
                {((selected.loyaltyPointsUsed ?? 0) > 0 ||
                  (selected.loyaltyPointsEarned ?? 0) > 0) && (
                  <p className="text-[var(--rm-ink-muted)]">
                    Fidélité :{' '}
                    {(selected.loyaltyPointsUsed ?? 0) > 0
                      ? `${selected.loyaltyPointsUsed} pts utilisés`
                      : ''}
                    {(selected.loyaltyPointsUsed ?? 0) > 0 &&
                    (selected.loyaltyPointsEarned ?? 0) > 0
                      ? ' · '
                      : ''}
                    {(selected.loyaltyPointsEarned ?? 0) > 0
                      ? `+${selected.loyaltyPointsEarned} pts gagnés`
                      : ''}
                  </p>
                )}
                {selected.notes && (
                  <p className="text-[var(--rm-ink)] italic">
                    <strong>Notes :</strong> {selected.notes}
                  </p>
                )}
              </div>
            )}

            <div className="border-t border-b border-[var(--rm-border-subtle)] py-3 space-y-2 text-xs text-[var(--rm-ink)] max-h-56 overflow-y-auto">
              {selected.items.map((it) => (
                <div key={it.id} className="flex justify-between gap-2">
                  <div>
                    <span>
                      <strong>{it.quantity}×</strong> {it.name}
                    </span>
                    {it.optionsSummary && (
                      <p className="text-[11px] text-[var(--rm-ink-muted)]">
                        {it.optionsSummary}
                      </p>
                    )}
                    {it.notes && (
                      <p className="text-[11px] italic text-[#FF8738]">{it.notes}</p>
                    )}
                  </div>
                  <span className="tabular-nums font-semibold shrink-0">
                    {formatFcfa(it.lineTotalXof)}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-1 text-xs">
              {(selected.discountXof ?? 0) > 0 && (
                <div className="flex justify-between text-[#14B8A6]">
                  <span>Remise / Fidélité</span>
                  <span className="tabular-nums font-semibold">
                    -{formatFcfa(selected.discountXof)}
                  </span>
                </div>
              )}
              {(selected.deliveryFeeXof ?? 0) > 0 && (
                <div className="flex justify-between text-[var(--rm-ink-muted)]">
                  <span>Frais de livraison</span>
                  <span className="tabular-nums">
                    {formatFcfa(selected.deliveryFeeXof || 0)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-[var(--rm-ink)] pt-1">
                <span>{t('common.totalTtc')}</span>
                <span className="tabular-nums">{formatFcfa(selected.totalXof)}</span>
              </div>
              <div className="flex justify-between text-xs text-[var(--rm-ink-muted)]">
                <span>Encaissé</span>
                <span className="tabular-nums">{formatFcfa(selected.paidXof)}</span>
              </div>
            </div>

            {/* Progression de statut + POS + Impression */}
            <div className="flex flex-wrap gap-2 pt-2">
              {selected.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => changeStatus(selected.id, 'IN_PREPARATION')}
                  className="px-3 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
                >
                  En préparation
                </button>
              )}
              {(selected.status === 'PENDING' ||
                selected.status === 'IN_PREPARATION') && (
                <button
                  type="button"
                  onClick={() => changeStatus(selected.id, 'READY')}
                  className="px-3 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-semibold cursor-pointer"
                >
                  Marquer Prête
                </button>
              )}
              {selected.status !== 'PAID' &&
                selected.status !== 'CANCELLED' &&
                selected.status !== 'SERVED' && (
                  <button
                    type="button"
                    onClick={() => changeStatus(selected.id, 'SERVED')}
                    className="px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t('orders.markServed')}
                  </button>
                )}
              {canEncash && selected.status !== 'PAID' && selected.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => {
                    const oid = selected.id;
                    setSelected(null);
                    navigate(`/app/pos?orderId=${oid}`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-white text-xs font-bold cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Encaisser au POS</span>
                </button>
              )}
              <button
                type="button"
                disabled={printing}
                onClick={() => void handlePrintReceipt(selected)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{printing ? 'Impression...' : 'Imprimer ticket'}</span>
              </button>
              {user?.role !== 'WAITER' && selected.status !== 'PAID' &&
                selected.status !== 'CANCELLED' &&
                selected.status !== 'SERVED' &&
                Number(selected.paidXof || 0) <= 0 && (
                <button
                  type="button"
                  onClick={() => changeStatus(selected.id, 'CANCELLED')}
                  className="px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-[#E05252] text-xs font-semibold cursor-pointer ml-auto"
                >
                  {t('common.cancel')}
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-[var(--rm-border-subtle)] space-y-2">
              <p className="text-xs font-semibold text-[var(--rm-ink)] flex items-center gap-1.5">
                <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                <span>Reçu digital WhatsApp</span>
              </p>
              <div className="flex gap-2">
                <input
                  type="tel"
                  placeholder="Ex: 0700000000"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                <button
                  type="button"
                  disabled={sendingWa || !waPhone.trim()}
                  onClick={() => void sendWhatsappReceipt()}
                  className="px-3 py-1.5 rounded-lg bg-[#25D366] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {sendingWa ? '...' : 'Envoyer'}
                </button>
              </div>
              {waLink && (
                <a
                  href={waLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#25D366] hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Ouvrir WhatsApp avec le ticket prêt</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </RestaurantLayout>
  );
}

