import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ChefHat,
  ClipboardList,
  Package,
  Pencil,
  Plus,
  Scale,
  Settings2,
  Trash2,
  Wine,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import {
  formatDateTimeFr,
  formatFcfa,
  formatTimeFr,
} from '../../utils/format';
import type {
  MovementRow,
  PoDraftLine,
  StocksTab,
} from './stockTypes';
import { StockUnitField } from './StockUnitField';
import { StockInventoryAuditSection } from './StockInventoryAuditSection';
import { StockPurchasesSection } from './StockPurchasesSection';
import { StockAlertsSection } from './StockAlertsSection';
import { StockModals } from './StockModals';
import { StockManagementWorkspace } from './StockManagementWorkspace';
import type {
  InventoryCount,
  PurchaseOrder,
  RestaurantNotification,
  StockAlertSettings,
  StockItem,
  StockSection,
} from '../../types';

export function StocksPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can } = useAuth();
  const canWriteStocks = can('stocks:write');
  const canReportManualDecrease = can('stocks:report-decrease');

  const [activeTab, setActiveTab] = useState<StocksTab>('workspace');
  const [sectionFilter, setSectionFilter] = useState<'ALL' | StockSection>('ALL');
  const [splitSectionsView, setSplitSectionsView] = useState(true);
  const [poSectionFilter, setPoSectionFilter] = useState<'ALL' | StockSection>('ALL');
  const [stocks, setStocks] = useState<StockItem[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [alertSettings, setAlertSettings] = useState<StockAlertSettings | null>(
    null,
  );
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [recentAlerts, setRecentAlerts] = useState<RestaurantNotification[]>([]);

  const [showAdd, setShowAdd] = useState(false);
  const [showAlertConfig, setShowAlertConfig] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [dispatchingCritical, setDispatchingCritical] = useState(false);

  const [newStock, setNewStock] = useState<{
    name: string;
    unit: string;
    stockSection: StockSection;
    quantity: number;
    minThreshold: number;
    unitCostXof: number;
    supplierName: string;
    manualTracking: boolean;
    initialPurchase: boolean;
  }>({
    name: '',
    unit: 'kg',
    stockSection: 'KITCHEN',
    quantity: 10,
    minThreshold: 5,
    unitCostXof: 2000,
    supplierName: '',
    manualTracking: false,
    initialPurchase: true,
  });
  const [editingStock, setEditingStock] = useState<StockItem | null>(null);
  const [editStockForm, setEditStockForm] = useState<{
    name: string;
    unit: string;
    stockSection: StockSection;
    minThreshold: number;
    unitCostXof: number;
    supplierName: string;
    manualTracking: boolean;
  }>({
    name: '',
    unit: 'kg',
    stockSection: 'KITCHEN',
    minThreshold: 5,
    unitCostXof: 2000,
    supplierName: '',
    manualTracking: false,
  });
  const [confirmDeleteStockId, setConfirmDeleteStockId] = useState<string | null>(
    null,
  );

  const [moveTarget, setMoveTarget] = useState<StockItem | null>(null);
  const [reportTarget, setReportTarget] = useState<StockItem | null>(null);
  const [reportForm, setReportForm] = useState({ quantity: 1, reason: '' });
  const [moveForm, setMoveForm] = useState({
    movementType: 'IN',
    quantity: 5,
    reason: '',
  });

  const [showPoForm, setShowPoForm] = useState(false);
  const [poForm, setPoForm] = useState({
    supplierName: '',
    expectedDate: '',
    notes: '',
    markOrdered: true,
  });
  const [poLines, setPoLines] = useState<PoDraftLine[]>([]);
  const [savingPo, setSavingPo] = useState(false);

  const [inventoryCounts, setInventoryCounts] = useState<InventoryCount[]>([]);
  const [showCountForm, setShowCountForm] = useState(false);
  const [countSection, setCountSection] = useState<'ALL' | StockSection>('ALL');
  const [countTitle, setCountTitle] = useState('');
  const [countNotes, setCountNotes] = useState('');
  const [countDraftQty, setCountDraftQty] = useState<Record<string, string>>({});
  const [savingCount, setSavingCount] = useState(false);

  const [wasteTarget, setWasteTarget] = useState<StockItem | null>(null);
  const [wasteForm, setWasteForm] = useState<{
    wasteCategory: 'EXPIRED' | 'BROKEN' | 'COMPLIMENTARY';
    quantity: number;
    reason: string;
  }>({
    wasteCategory: 'EXPIRED',
    quantity: 1,
    reason: '',
  });
  const [savingWaste, setSavingWaste] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{ stocks: StockItem[]; movements: MovementRow[] }>(
        '/api/restaurant/stocks',
      ),
      canWriteStocks
        ? apiFetch<{
            settings: StockAlertSettings;
            recentAlerts: RestaurantNotification[];
          }>('/api/restaurant/stocks/alerts/config')
        : Promise.resolve({ settings: null, recentAlerts: [] as RestaurantNotification[] }),
      canWriteStocks
        ? apiFetch<{ purchaseOrders: PurchaseOrder[] }>(
            '/api/restaurant/purchase-orders',
          )
        : Promise.resolve({ purchaseOrders: [] as PurchaseOrder[] }),
      canWriteStocks
        ? apiFetch<{ counts: InventoryCount[] }>(
            '/api/restaurant/inventory-counts',
          )
        : Promise.resolve({ counts: [] as InventoryCount[] }),
    ])
      .then(([s, a, po, cnt]) => {
        setStocks(s.stocks);
        setMovements(s.movements);
        setAlertSettings(a.settings);
        setRecentAlerts(a.recentAlerts);
        setPurchaseOrders(po.purchaseOrders);
        setInventoryCounts(cnt.counts);
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des stocks.',
        );
      })
      .finally(() => setLoading(false));
  }, [canWriteStocks]);

  useEffect(() => {
    load();
    const pollTimer = window.setInterval(() => load(), 20000);
    return () => window.clearInterval(pollTimer);
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/stocks', {
        method: 'POST',
        body: JSON.stringify(newStock),
      });
      notify(
        newStock.quantity <= newStock.minThreshold
          ? t('stocks.createdCriticalToast')
          : t('stocks.createdSuccessToast'),
        newStock.quantity <= newStock.minThreshold ? 'info' : 'success',
      );
      setShowAdd(false);
      setNewStock({
        name: '',
        unit: sectionFilter === 'BEVERAGE' ? 'bouteille' : 'kg',
        stockSection: sectionFilter === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
        quantity: 10,
        minThreshold: 5,
        unitCostXof: 2000,
        supplierName: '',
        manualTracking: false,
        initialPurchase: true,
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openEditStock = (st: StockItem) => {
    setEditingStock(st);
    setEditStockForm({
      name: st.name,
      unit: st.unit,
      stockSection: st.stockSection || 'KITCHEN',
      minThreshold: st.minThreshold,
      unitCostXof: st.unitCostXof,
      supplierName: st.supplierName || '',
      manualTracking: Boolean(st.manualTracking),
    });
  };

  const handleUpdateStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStock) return;
    try {
      const res = await apiFetch<{
        ok: boolean;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(`/api/restaurant/stocks/${editingStock.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editStockForm),
      });
      if (res.alertTriggered) {
        if (res.emailStatus === 'FAILED') {
          notify(
            `Seuil critique atteint pour ${editStockForm.name}, mais échec SMTP : ${res.emailError || 'vérifiez les paramètres SMTP.'}`,
            'error',
          );
        } else {
          notify(
            `Ingrédient mis à jour — alerte seuil critique déclenchée (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })}).`,
            'info',
          );
        }
      } else {
        notify('Ingrédient mis à jour.', 'success');
      }
      setEditingStock(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteStock = async (stockId: string) => {
    try {
      await apiFetch(`/api/restaurant/stocks/${stockId}`, {
        method: 'DELETE',
      });
      notify('Ingrédient supprimé.', 'info');
      setConfirmDeleteStockId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleOpenCreatePo = () => {
    setShowPoForm((v) => !v);
    if (!showPoForm && poLines.length === 0 && stocks.length > 0) {
      const first = stocks[0];
      setPoLines([
        {
          stockId: first.id,
          quantity: 10,
          unitCostXof: first.unitCostXof || 1000,
        },
      ]);
      if (!poForm.supplierName && first.supplierName) {
        setPoForm((p) => ({ ...p, supplierName: first.supplierName }));
      }
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (poLines.length === 0) {
      notify('Ajoutez au moins un ingrédient au bon de commande.', 'error');
      return;
    }
    setSavingPo(true);
    try {
      await apiFetch('/api/restaurant/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          ...poForm,
          items: poLines,
        }),
      });
      notify('Bon de commande fournisseur créé.', 'success');
      setShowPoForm(false);
      setPoForm({ supplierName: '', expectedDate: '', notes: '', markOrdered: true });
      setPoLines([]);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const handlePoStatus = async (
    poId: string,
    status: 'ORDERED' | 'RECEIVED' | 'CANCELLED',
  ) => {
    try {
      await apiFetch(`/api/restaurant/purchase-orders/${poId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(
        status === 'RECEIVED'
          ? 'Livraison réceptionnée : les stocks ont été incrémentés.'
          : status === 'ORDERED'
            ? 'Bon marqué comme commandé.'
            : 'Bon de commande annulé.',
        status === 'RECEIVED' ? 'success' : 'info',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleReportManualDecrease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await apiFetch(`/api/restaurant/stocks/${reportTarget.id}/report-decrease`, {
        method: 'POST',
        body: JSON.stringify({ movementType: 'OUT', quantity: reportForm.quantity, reason: reportForm.reason }),
      });
      notify('Baisse de stock signalée et enregistrée.', 'success');
      setReportTarget(null);
      setReportForm({ quantity: 1, reason: '' });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lors du signalement.', 'error');
    }
  };

  const handleMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    try {
      const res = await apiFetch<{
        quantity: number;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(
        `/api/restaurant/stocks/${moveTarget.id}/move`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...moveForm,
            reason: moveForm.reason || t('stocks.moveDefaultReason'),
          }),
        },
      );
      if (res.alertTriggered && res.emailStatus === 'FAILED') {
        notify(
          `Seuil critique atteint pour ${moveTarget.name}, mais échec d'envoi SMTP : ${res.emailError || 'vérifiez la configuration SMTP.'}`,
          'error',
        );
      } else {
        notify(
          res.alertTriggered
            ? `${t('stocks.moveCriticalToast', { name: moveTarget.name })} (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })})`
            : t('stocks.moveSuccessToast'),
          res.alertTriggered ? 'info' : 'success',
        );
      }
      setMoveTarget(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const buildCountTitleForSection = (sec: 'ALL' | StockSection) => {
    const d = new Date().toLocaleDateString('fr-FR');
    if (sec === 'KITCHEN') return `Inventaire Cuisine — ${d}`;
    if (sec === 'BEVERAGE') return `Inventaire Boissons & Bar — ${d}`;
    return `Inventaire complet — ${d}`;
  };

  const handleOpenCountForm = () => {
    setShowCountForm((prev) => {
      const next = !prev;
      if (next) {
        const defaultSection: 'ALL' | StockSection =
          sectionFilter !== 'ALL' ? sectionFilter : 'ALL';
        setCountSection(defaultSection);
        const init: Record<string, string> = {};
        for (const st of stocks) {
          init[st.id] = String(st.quantity);
        }
        setCountDraftQty(init);
        setCountTitle(buildCountTitleForSection(defaultSection));
        setCountNotes('');
      }
      return next;
    });
  };

  const handleSelectCountSection = (sec: 'ALL' | StockSection) => {
    setCountSection(sec);
    setCountTitle(buildCountTitleForSection(sec));
  };

  const startScopedInventoryCount = (sec: 'KITCHEN' | 'BEVERAGE') => {
    const init: Record<string, string> = {};
    for (const st of stocks) {
      init[st.id] = String(st.quantity);
    }
    setActiveTab('counts');
    setShowCountForm(true);
    setCountSection(sec);
    setCountDraftQty(init);
    setCountTitle(buildCountTitleForSection(sec));
    setCountNotes('');
  };

  const startAddStockInSection = (sec: StockSection) => {
    setShowAdd(true);
    setNewStock((prev) => ({
      ...prev,
      stockSection: sec,
      unit: sec === 'BEVERAGE' ? 'bouteille' : 'kg',
    }));
  };

  const scopedCountStocks =
    countSection === 'ALL'
      ? stocks
      : stocks.filter((st) => (st.stockSection || 'KITCHEN') === countSection);

  const handleSubmitInventoryCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (scopedCountStocks.length === 0) {
      notify('Aucun article dans cette section à inventorier.', 'error');
      return;
    }
    setSavingCount(true);
    try {
      const lines = scopedCountStocks.map((st) => ({
        stockId: st.id,
        countedQty: Math.max(0, Number(countDraftQty[st.id] ?? st.quantity) || 0),
      }));
      await apiFetch('/api/restaurant/inventory-counts', {
        method: 'POST',
        body: JSON.stringify({
          title: countTitle.trim() || buildCountTitleForSection(countSection),
          stockSection: countSection,
          notes: countNotes.trim(),
          lines,
        }),
      });
      notify('Session d’inventaire validée : stocks théoriques réajustés.', 'success');
      setShowCountForm(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingCount(false);
    }
  };

  const handleRecordWaste = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wasteTarget) return;
    setSavingWaste(true);
    try {
      const res = await apiFetch<{
        quantity: number;
        alertTriggered?: boolean;
        emailStatus?: string;
        emailError?: string;
      }>(`/api/restaurant/stocks/${wasteTarget.id}/waste`, {
        method: 'POST',
        body: JSON.stringify(wasteForm),
      });
      if (res.alertTriggered) {
        if (res.emailStatus === 'FAILED') {
          notify(
            `Perte enregistrée sur ${wasteTarget.name}. Seuil critique atteint, mais échec SMTP : ${res.emailError || 'vérifiez les paramètres SMTP.'}`,
            'error',
          );
        } else {
          notify(
            `Perte enregistrée sur ${wasteTarget.name}. Alerte stock critique déclenchée (${t(`stocks.emailStatuses.${res.emailStatus || 'SKIPPED'}`, { defaultValue: res.emailStatus || '' })}).`,
            'info',
          );
        }
      } else {
        notify(`Perte enregistrée sur ${wasteTarget.name}.`, 'info');
      }
      setWasteTarget(null);
      setWasteForm({ wasteCategory: 'EXPIRED', quantity: 1, reason: '' });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingWaste(false);
    }
  };

  const persistAlertSettings = async () => {
    if (!alertSettings) return null;
    const payload: Record<string, unknown> = {
      inAppEnabled: alertSettings.inAppEnabled,
      emailEnabled: alertSettings.emailEnabled,
      recipientEmails: alertSettings.recipientEmails,
      smtpHost: alertSettings.smtpHost || '',
      smtpPort: alertSettings.smtpPort || 587,
      smtpSecure: Boolean(alertSettings.smtpSecure),
      smtpUser: alertSettings.smtpUser || '',
      smtpFrom: alertSettings.smtpFrom || '',
    };
    if (smtpPassInput.trim().length > 0) {
      payload.smtpPass = smtpPassInput;
    }
    const res = await apiFetch<{ settings: StockAlertSettings }>(
      '/api/restaurant/stocks/alerts/config',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    setAlertSettings(res.settings);
    setSmtpPassInput('');
    return res.settings;
  };

  const handleSaveAlertConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alertSettings) return;
    setSavingAlerts(true);
    try {
      await persistAlertSettings();
      notify(t('stocks.alertsSavedToast'), 'success');
      setShowAlertConfig(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleTestSmtpEmail = async () => {
    if (!alertSettings) return;
    setTestingSmtp(true);
    try {
      await persistAlertSettings();
      const res = await apiFetch<{
        dispatched: boolean;
        status: string;
        recipients: string[];
        errorMessage?: string;
      }>('/api/restaurant/stocks/alerts/test-email', {
        method: 'POST',
      });
      if (res.dispatched) {
        notify(
          t('stocks.testEmailSentToast', {
            recipients: res.recipients.join(', '),
          }),
          'success',
        );
      } else if (res.status === 'QUEUED_NO_SMTP') {
        notify(t('stocks.testEmailQueuedToast'), 'info');
      } else {
        notify(
          res.errorMessage
            ? `${t('stocks.testEmailErrorToast')} (${res.errorMessage})`
            : t('stocks.testEmailErrorToast'),
          'error',
        );
      }
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('stocks.testEmailErrorToast'),
        'error',
      );
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleDispatchCriticalSummary = async () => {
    setDispatchingCritical(true);
    try {
      const res = await apiFetch<{
        criticalCount: number;
        dispatched: boolean;
        status: string;
        recipients: string[];
        errorMessage?: string;
        message?: string;
      }>('/api/restaurant/stocks/alerts/dispatch-critical', {
        method: 'POST',
      });
      if (res.dispatched) {
        notify(
          `Bilan critique (${res.criticalCount} article(s)) envoyé par e-mail à ${res.recipients.join(', ')}.`,
          'success',
        );
      } else if (res.status === 'QUEUED_NO_SMTP') {
        notify(
          `SMTP non configuré : alerte interne enregistrée pour ${res.criticalCount} article(s) critique(s).`,
          'info',
        );
      } else if (res.status === 'FAILED') {
        notify(
          `Échec d'envoi SMTP : ${res.errorMessage || 'Vérifiez vos paramètres SMTP.'}`,
          'error',
        );
      } else {
        notify(res.message || 'Aucune alerte critique envoyée.', 'info');
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setDispatchingCritical(false);
    }
  };

  const handleManualAlert = async (st: StockItem) => {
    try {
      const res = await apiFetch<{
        emailStatus: string;
        recipients: string[];
        errorMessage?: string;
      }>(`/api/restaurant/stocks/${st.id}/alert-test`, {
        method: 'POST',
      });
      const translatedStatus = t(`stocks.emailStatuses.${res.emailStatus}`, {
        defaultValue: res.emailStatus,
      });
      if (res.emailStatus === 'FAILED') {
        notify(
          `Échec d'envoi SMTP pour ${st.name} : ${res.errorMessage || 'Vérifiez la configuration SMTP.'}`,
          'error',
        );
      } else {
        notify(
          t('stocks.manualAlertToast', {
            name: st.name,
            status: translatedStatus,
          }),
          'success',
        );
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const criticalItems = stocks.filter((st) => st.quantity <= st.minThreshold);
  const manualComponentStocks = stocks.filter((s) => Boolean(s.manualTracking));
  const kitchenStocks = stocks.filter(
    (s) => (s.stockSection || 'KITCHEN') === 'KITCHEN' && !s.manualTracking,
  );
  const beverageStocks = stocks.filter((s) => s.stockSection === 'BEVERAGE' && !s.manualTracking);
  const kitchenValuationXof = kitchenStocks.reduce(
    (sum, s) => sum + Math.round(s.quantity * s.unitCostXof),
    0,
  );
  const beverageValuationXof = beverageStocks.reduce(
    (sum, s) => sum + Math.round(s.quantity * s.unitCostXof),
    0,
  );
  const kitchenCriticalCount = kitchenStocks.filter(
    (s) => s.quantity <= s.minThreshold,
  ).length;
  const beverageCriticalCount = beverageStocks.filter(
    (s) => s.quantity <= s.minThreshold,
  ).length;

  const renderStockTable = (
    items: StockItem[],
    emptyLabel: string,
  ) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
          <tr>
            <th className="px-5 py-3 font-semibold">
              {t('stocks.colIngredient')}
            </th>
            <th className="px-5 py-3 font-semibold">
              {t('stocks.colSection')}
            </th>
            <th className="px-5 py-3 font-semibold">Unité</th>
            {canWriteStocks && <th className="px-5 py-3 font-semibold">
              {t('stocks.colSupplier')}
            </th>}
            <th className="px-5 py-3 font-semibold text-right">
              {t('stocks.colCurrentStock')}
            </th>
            <th className="px-5 py-3 font-semibold text-right">
              {t('stocks.colMinThreshold')}
            </th>
            {canWriteStocks && <th className="px-5 py-3 font-semibold text-right">
              {t('stocks.colUnitCost')}
            </th>}
            <th className="px-5 py-3 font-semibold text-right">
              {t('stocks.colActions')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--rm-border-subtle)]">
          {items.length === 0 ? (
            <tr>
              <td
                colSpan={canWriteStocks ? 8 : 6}
                className="px-5 py-6 text-center text-xs text-[var(--rm-ink-muted)]"
              >
                {emptyLabel}
              </td>
            </tr>
          ) : (
            items.map((st) => {
              const critical = st.quantity <= st.minThreshold;
              const isBeverage = st.stockSection === 'BEVERAGE';
              return (
                <tr
                  key={st.id}
                  className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                >
                  <td className="px-5 py-3 font-semibold text-[var(--rm-ink)]">
                    <div className="flex items-center gap-2 flex-wrap">
                      {critical && (
                        <AlertTriangle className="w-4 h-4 text-[#E05252] shrink-0" />
                      )}
                      <span>{st.name}</span>
                      {st.manualTracking && <span className="rounded bg-[#FFF2E8] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]">Suivi manuel</span>}
                      {(st.usedInRecipesCount ?? 0) > 0 && (
                        <span className="text-[11px] font-semibold text-[#14B8A6]">
                          ·{' '}
                          {t('stocks.recipesBadge', {
                            count: st.usedInRecipesCount,
                          })}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)] whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--rm-ink)]">
                      {isBeverage ? (
                        <Wine className="w-3.5 h-3.5 text-[#14B8A6]" />
                      ) : (
                        <ChefHat className="w-3.5 h-3.5 text-[#FF8738]" />
                      )}
                      <span>
                        {isBeverage
                          ? t('stocks.sectionBeverage')
                          : t('stocks.sectionKitchen')}
                      </span>
                    </span>
                  </td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    <span className="inline-flex px-2 py-0.5 rounded bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] font-mono text-xs text-[var(--rm-ink)]">
                      {st.unit}
                    </span>
                  </td>
                  {canWriteStocks && <td className="px-5 py-3 text-xs text-[var(--rm-ink-muted)]">
                    {st.supplierName || '—'}
                  </td>}
                  <td
                    className={`px-5 py-3 text-right font-bold tabular-nums ${
                      critical ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                    }`}
                  >
                    {st.quantity} {st.unit}
                  </td>
                  <td className="px-5 py-3 text-right text-xs text-[var(--rm-ink-muted)] tabular-nums">
                    {st.minThreshold} {st.unit}
                  </td>
                  {canWriteStocks && <td className="px-5 py-3 text-right text-xs text-[var(--rm-ink)] tabular-nums">
                    {formatFcfa(st.unitCostXof)}
                  </td>}
                  <td className="px-5 py-3 text-right space-x-2.5 whitespace-nowrap">
                    {canReportManualDecrease && st.manualTracking && (
                      <button
                        type="button"
                        onClick={() => { setReportTarget(st); setReportForm({ quantity: 1, reason: '' }); }}
                        className="text-xs font-semibold text-[#E5A32A] hover:underline cursor-pointer"
                      >
                        Signaler baisse
                      </button>
                    )}
                    {canWriteStocks && critical && (
                      <button
                        type="button"
                        onClick={() => handleManualAlert(st)}
                        className="text-xs font-semibold text-[var(--rm-ink)] hover:text-[#FF8738] cursor-pointer"
                      >
                        {t('stocks.notifyBtn')}
                      </button>
                    )}
                    {canWriteStocks && (
                      <>
                        <button
                          type="button"
                          onClick={() => setMoveTarget(st)}
                          className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
                        >
                          {t('stocks.moveBtn')}
                        </button>
                        <button
                          type="button"
                          data-testid={`waste-stock-${st.id}`}
                          onClick={() => {
                            setWasteTarget(st);
                            setWasteForm({
                              wasteCategory: 'EXPIRED',
                              quantity: 1,
                              reason: '',
                            });
                          }}
                          className="text-xs font-semibold text-[#E5A32A] hover:underline cursor-pointer"
                        >
                          Perte
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStock(st)}
                          aria-label={`Modifier ${st.name}`}
                          className="inline-flex items-center text-xs font-semibold text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteStockId === st.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeleteStock(st.id)}
                              className="px-2 py-0.5 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirmer
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStockId(null)}
                              className="px-2 py-0.5 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[11px] cursor-pointer"
                            >
                              Annuler
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteStockId(st.id)}
                            aria-label={`Supprimer ${st.name}`}
                            className="inline-flex items-center text-xs font-semibold text-[#E05252] hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  const content = (
    <>
      {loading ? (
        <TableSkeleton
          rows={6}
          columns={6}
          testId="stocks-loading-skeleton"
        />
      ) : (
        <div className="space-y-6">
          {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
          <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('workspace')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'workspace'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Vue générale & deux stocks</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'inventory'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Mouvements & alertes ({stocks.length})</span>
            </button>
            {canWriteStocks && <button
              type="button"
              data-testid="stocks-tab-counts"
              onClick={() => setActiveTab('counts')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'counts'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Inventaires physiques ({inventoryCounts.length})</span>
            </button>}
            {canWriteStocks && <button
              type="button"
              data-testid="stocks-tab-po"
              onClick={() => setActiveTab('purchase-orders')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === 'purchase-orders'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Bons de commande fournisseurs ({purchaseOrders.length})</span>
            </button>}
          </div>

          {activeTab === 'workspace' ? (
            <div className="space-y-5">
              <StockAlertsSection
                alertSettings={alertSettings}
                setAlertSettings={setAlertSettings}
                criticalItems={criticalItems}
                canWriteStocks={canWriteStocks}
                showAlertConfig={showAlertConfig}
                setShowAlertConfig={setShowAlertConfig}
                smtpPassInput={smtpPassInput}
                setSmtpPassInput={setSmtpPassInput}
                savingAlerts={savingAlerts}
                testingSmtp={testingSmtp}
                dispatchingCritical={dispatchingCritical}
                onSaveAlertConfig={handleSaveAlertConfig}
                onTestSmtpEmail={handleTestSmtpEmail}
                onDispatchCriticalSummary={() => void handleDispatchCriticalSummary()}
              />
              <StockManagementWorkspace
                stocks={stocks}
                movements={movements}
                purchaseOrders={purchaseOrders}
                canWriteStocks={canWriteStocks}
                onReload={load}
              />
            </div>
          ) : activeTab === 'counts' ? (
            <StockInventoryAuditSection
              stocks={stocks}
              inventoryCounts={inventoryCounts}
              canWriteStocks={canWriteStocks}
              showCountForm={showCountForm}
              setShowCountForm={setShowCountForm}
              countSection={countSection}
              onSelectCountSection={handleSelectCountSection}
              countTitle={countTitle}
              setCountTitle={setCountTitle}
              countNotes={countNotes}
              setCountNotes={setCountNotes}
              countDraftQty={countDraftQty}
              setCountDraftQty={setCountDraftQty}
              savingCount={savingCount}
              onSubmitCount={handleSubmitInventoryCount}
            />
          ) : activeTab === 'purchase-orders' ? (
            <StockPurchasesSection
              stocks={stocks}
              purchaseOrders={purchaseOrders}
              canWriteStocks={canWriteStocks}
              poSectionFilter={poSectionFilter}
              setPoSectionFilter={setPoSectionFilter}
              showPoForm={showPoForm}
              poForm={poForm}
              setPoForm={setPoForm}
              poLines={poLines}
              setPoLines={setPoLines}
              savingPo={savingPo}
              onCreatePo={handleCreatePo}
              onPoStatus={handlePoStatus}
            />
          ) : (
            <div className="space-y-6">
              <StockAlertsSection
                alertSettings={alertSettings}
                setAlertSettings={setAlertSettings}
                criticalItems={criticalItems}
                canWriteStocks={canWriteStocks}
                showAlertConfig={showAlertConfig}
                setShowAlertConfig={setShowAlertConfig}
                smtpPassInput={smtpPassInput}
                setSmtpPassInput={setSmtpPassInput}
                savingAlerts={savingAlerts}
                testingSmtp={testingSmtp}
                dispatchingCritical={dispatchingCritical}
                onSaveAlertConfig={handleSaveAlertConfig}
                onTestSmtpEmail={handleTestSmtpEmail}
                onDispatchCriticalSummary={() => void handleDispatchCriticalSummary()}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-8 h-8 rounded-lg bg-[#FF8738]/12 text-[#FF8738] flex items-center justify-center shrink-0">
                        <ChefHat className="w-4 h-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                          Stock Cuisine
                        </h3>
                        <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                          {kitchenStocks.length} article(s){canWriteStocks ? ` · ${formatFcfa(kitchenValuationXof)}` : ''} ·{' '}
                          <span
                            className={
                              kitchenCriticalCount > 0
                                ? 'text-[#E05252] font-semibold'
                                : 'text-[#14B8A6] font-semibold'
                            }
                          >
                            {kitchenCriticalCount} alerte(s)
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSectionFilter('KITCHEN')}
                      className="px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
                    >
                      Filtrer
                    </button>
                    {canWriteStocks && (
                      <button
                        type="button"
                        onClick={() => startScopedInventoryCount('KITCHEN')}
                        className="px-3 py-1.5 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
                      >
                        Inventaire Cuisine
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-8 h-8 rounded-lg bg-[#14B8A6]/12 text-[#14B8A6] flex items-center justify-center shrink-0">
                        <Wine className="w-4 h-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                          Stock Boissons & Bar
                        </h3>
                        <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                          {beverageStocks.length} article(s){canWriteStocks ? ` · ${formatFcfa(beverageValuationXof)}` : ''} ·{' '}
                          <span
                            className={
                              beverageCriticalCount > 0
                                ? 'text-[#E05252] font-semibold'
                                : 'text-[#14B8A6] font-semibold'
                            }
                          >
                            {beverageCriticalCount} alerte(s)
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSectionFilter('BEVERAGE')}
                      className="px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#14B8A6] cursor-pointer"
                    >
                      Filtrer
                    </button>
                    {canWriteStocks && (
                      <button
                        type="button"
                        onClick={() => startScopedInventoryCount('BEVERAGE')}
                        className="px-3 py-1.5 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
                      >
                        Inventaire Boissons
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
                  <button
                    type="button"
                    data-testid="stocks-section-all"
                    onClick={() => setSectionFilter('ALL')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      sectionFilter === 'ALL'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>{t('stocks.sectionAll')} ({stocks.length})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="stocks-section-kitchen"
                    onClick={() => {
                      setSectionFilter('KITCHEN');
                      setNewStock((prev) => ({
                        ...prev,
                        stockSection: 'KITCHEN',
                        unit: prev.unit === 'bouteille' ? 'kg' : prev.unit,
                      }));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      sectionFilter === 'KITCHEN'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    <ChefHat className="w-3.5 h-3.5" />
                    <span>
                      {t('stocks.sectionKitchen')} ({kitchenStocks.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="stocks-section-beverage"
                    onClick={() => {
                      setSectionFilter('BEVERAGE');
                      setNewStock((prev) => ({
                        ...prev,
                        stockSection: 'BEVERAGE',
                        unit: prev.unit === 'kg' ? 'bouteille' : prev.unit,
                      }));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      sectionFilter === 'BEVERAGE'
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    <Wine className="w-3.5 h-3.5" />
                    <span>
                      {t('stocks.sectionBeverage')} ({beverageStocks.length})
                    </span>
                  </button>
                </div>

                {sectionFilter === 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSplitSectionsView((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      splitSectionsView
                        ? 'border-[#14B8A6] bg-[#14B8A6]/10 text-[#14B8A6]'
                        : 'border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink-muted)]'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5" />
                    <span>
                      {splitSectionsView
                        ? 'Vue séparée Cuisine / Boissons activée'
                        : 'Activer vue séparée Cuisine / Boissons'}
                    </span>
                  </button>
                )}
              </div>

              {showAdd && canWriteStocks && (
                <form
                  onSubmit={handleCreate}
                  className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start"
                >
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('stocks.nameLabel')}
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ex: Jus de mangue, Huile d'arachide..."
                      value={newStock.name}
                      onChange={(e) =>
                        setNewStock({ ...newStock, name: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('stocks.sectionLabel')}
                    </label>
                    <select
                      data-testid="new-stock-section"
                      value={newStock.stockSection}
                      onChange={(e) =>
                        setNewStock({
                          ...newStock,
                          stockSection: e.target.value as StockSection,
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                    >
                      <option value="KITCHEN">{t('stocks.sectionKitchen')}</option>
                      <option value="BEVERAGE">{t('stocks.sectionBeverage')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('stocks.unitLabel')}
                    </label>
                    <StockUnitField
                      testId="new-stock-unit"
                      value={newStock.unit}
                      onChange={(unit) => setNewStock({ ...newStock, unit })}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      Coût unitaire (FCFA)
                    </label>
                    <input
                      required
                      type="number"
                      min={0}
                      value={newStock.unitCostXof}
                      onChange={(e) =>
                        setNewStock({
                          ...newStock,
                          unitCostXof: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('stocks.initQtyLabel')}
                    </label>
                    <input
                      required
                      type="number"
                      step="0.1"
                      value={newStock.quantity}
                      onChange={(e) =>
                        setNewStock({ ...newStock, quantity: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                      {t('stocks.thresholdLabel')}
                    </label>
                    <input
                      required
                      type="number"
                      step="0.1"
                      value={newStock.minThreshold}
                      onChange={(e) =>
                        setNewStock({
                          ...newStock,
                          minThreshold: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                    />
                  </div>
                  <label className="sm:col-span-2 flex items-start gap-2 text-xs text-[var(--rm-ink)]">
                    <input
                      type="checkbox"
                      checked={newStock.manualTracking}
                      onChange={(e) => setNewStock({ ...newStock, manualTracking: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Suivi manuel du composant</strong>
                      <span className="block text-[var(--rm-ink-muted)]">Ne pas déduire automatiquement ce composant selon les recettes. Les baisses seront déclarées par la cuisine.</span>
                    </span>
                  </label>
                  {newStock.manualTracking && (
                    <label className="sm:col-span-2 flex items-start gap-2 text-xs text-[var(--rm-ink)]">
                      <input
                        type="checkbox"
                        checked={newStock.initialPurchase}
                        onChange={(e) => setNewStock({ ...newStock, initialPurchase: e.target.checked })}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>Comptabiliser le stock initial comme un achat</strong>
                        <span className="block text-[var(--rm-ink-muted)]">Une dépense sera créée pour quantité initiale × coût unitaire.</span>
                      </span>
                    </label>
                  )}
                  <div className="sm:col-span-2 flex gap-2 items-end">
                    <div className="flex-1 min-w-0">
                      <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                        {t('stocks.supplierLabel')}
                      </label>
                      <input
                        type="text"
                        value={newStock.supplierName}
                        onChange={(e) =>
                          setNewStock({ ...newStock, supplierName: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                      />
                    </div>
                    <button
                      type="submit"
                      data-testid="submit-new-stock-btn"
                      className="py-2.5 px-5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      {t('common.add')}
                    </button>
                  </div>
                </form>
              )}

              {sectionFilter === 'ALL' && manualComponentStocks.length > 0 && (
                <div className="mb-6 rounded-xl border border-[#F0C48A] bg-[var(--rm-surface)] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[var(--rm-border)] flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[var(--rm-ink)]">Composants à suivi manuel ({manualComponentStocks.length})</h2>
                      <p className="text-xs text-[var(--rm-ink-muted)]">Piment, huile et autres composants dont la consommation est déclarée par la cuisine.</p>
                    </div>
                  </div>
                  {renderStockTable(manualComponentStocks, 'Aucun composant en suivi manuel.')}
                </div>
              )}

              {sectionFilter === 'ALL' && splitSectionsView ? (
                <div className="space-y-6">
                  <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ChefHat className="w-4 h-4 text-[#FF8738]" />
                        <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                          Stock Cuisine ({kitchenStocks.length})
                        </h2>
                        <span className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                          {canWriteStocks && <>· {formatFcfa(kitchenValuationXof)}</>}
                        </span>
                      </div>
                      {canWriteStocks && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startAddStockInSection('KITCHEN')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#FF8738]" />
                            <span>Ajouter Cuisine</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => startScopedInventoryCount('KITCHEN')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
                          >
                            <Scale className="w-3.5 h-3.5" />
                            <span>Inventaire Cuisine</span>
                          </button>
                        </div>
                      )}
                    </div>
                    {renderStockTable(
                      kitchenStocks,
                      'Aucun article enregistré en stock Cuisine.',
                    )}
                  </div>

                  <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-[var(--rm-border)] bg-[var(--rm-surface-muted)] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Wine className="w-4 h-4 text-[#14B8A6]" />
                        <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                          Stock Boissons & Bar ({beverageStocks.length})
                        </h2>
                        <span className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                          {canWriteStocks && <>· {formatFcfa(beverageValuationXof)}</>}
                        </span>
                      </div>
                      {canWriteStocks && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startAddStockInSection('BEVERAGE')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#14B8A6] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#14B8A6]" />
                            <span>Ajouter Boisson</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => startScopedInventoryCount('BEVERAGE')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
                          >
                            <Scale className="w-3.5 h-3.5" />
                            <span>Inventaire Boissons</span>
                          </button>
                        </div>
                      )}
                    </div>
                    {renderStockTable(
                      beverageStocks,
                      'Aucune boisson enregistrée en stock Boissons & Bar.',
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
                  {renderStockTable(
                    stocks.filter(
                      (st) =>
                        sectionFilter === 'ALL' ||
                        (st.stockSection || 'KITCHEN') === sectionFilter,
                    ),
                    'Aucun article enregistré pour cette section.',
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6">
                  <h2 className="text-base font-bold text-[var(--rm-ink)] mb-4">
                    {t('stocks.recentMovementsTitle')}
                  </h2>
                  {movements.filter(
                    (m) =>
                      sectionFilter === 'ALL' ||
                      (m.stockSection || 'KITCHEN') === sectionFilter,
                  ).length === 0 ? (
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      {t('stocks.noMovementsYet')}
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {movements
                        .filter(
                          (m) =>
                            sectionFilter === 'ALL' ||
                            (m.stockSection || 'KITCHEN') === sectionFilter,
                        )
                        .map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between py-2 border-b border-[var(--rm-border-subtle)] last:border-0 gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[var(--rm-ink)]">
                              {m.stockName}
                            </span>
                            <span className="ml-1.5 text-[11px] text-[var(--rm-ink-muted)]">
                              · {m.stockSection === 'BEVERAGE' ? 'Boissons' : 'Cuisine'}
                            </span>
                            {m.movementType === 'AUTO_ORDER' && (
                              <span className="ml-2 text-[11px] font-semibold text-[#FF8738]">
                                [{t('stocks.autoOrderBadge')}]
                              </span>
                            )}
                            {m.movementType === 'WASTE' && m.wasteCategory && (
                              <span className="ml-2 text-[11px] font-semibold text-[#E05252]">
                                [
                                {m.wasteCategory === 'EXPIRED'
                                  ? 'Péremption'
                                  : m.wasteCategory === 'COMPLIMENTARY'
                                    ? 'Offert'
                                    : 'Casse'}
                                ]
                              </span>
                            )}{' '}
                            ·{' '}
                            <span className="text-[var(--rm-ink-muted)]">
                              {m.reason}
                            </span>
                          </div>
                          <div className="flex items-center gap-4 tabular-nums shrink-0">
                            <span
                              className={`font-bold ${
                                m.quantityDelta >= 0
                                  ? 'text-[#14B8A6]'
                                  : 'text-[#E05252]'
                              }`}
                            >
                              {m.quantityDelta >= 0
                                ? `+${m.quantityDelta}`
                                : m.quantityDelta}
                              {m.stockUnit ? ` ${m.stockUnit}` : ''}
                            </span>
                            <span className="text-[var(--rm-ink-muted)]">
                              {formatTimeFr(m.createdAt)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6">
                  <h2 className="text-base font-bold text-[var(--rm-ink)] mb-4">
                    {t('stocks.recentAlertsTitle')}
                  </h2>
                  {recentAlerts.length === 0 ? (
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      {t('stocks.noAlertsYet')}
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {recentAlerts.map((al) => (
                        <div
                          key={al.id}
                          className="p-3 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[var(--rm-ink)]">
                              {al.title}
                            </span>
                            <span className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums shrink-0">
                              {formatDateTimeFr(al.createdAt)}
                            </span>
                          </div>
                          <p className="text-[var(--rm-ink-muted)]">{al.message}</p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                            <span
                              className={`font-semibold ${
                                al.emailStatus === 'SENT'
                                  ? 'text-[#14B8A6]'
                                  : al.emailStatus === 'FAILED'
                                    ? 'text-[#E05252]'
                                    : al.emailStatus === 'QUEUED_NO_SMTP'
                                      ? 'text-[#E5A32A]'
                                      : 'text-[var(--rm-ink-muted)]'
                              }`}
                            >
                              {t(`stocks.emailStatuses.${al.emailStatus}`, {
                                defaultValue: al.emailStatus,
                              })}
                              {al.emailRecipients ? ` → ${al.emailRecipients}` : ''}
                            </span>
                            <span
                              className={
                                al.isRead
                                  ? 'text-[var(--rm-ink-muted)]'
                                  : 'font-semibold text-[#FF8738]'
                              }
                            >
                              {al.isRead
                                ? t('stocks.readState')
                                : t('stocks.unreadState')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form onSubmit={handleReportManualDecrease} className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-[var(--rm-ink)]">Signaler une baisse — {reportTarget.name}</h3>
            <p className="text-xs text-[var(--rm-ink-muted)]">Déclarez la quantité réellement constatée par la cuisine. Aucune consommation de recette ne sera calculée.</p>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">Quantité observée ({reportTarget.unit})
              <input required type="number" min="0.1" step="0.1" value={reportForm.quantity} onChange={(e) => setReportForm({ ...reportForm, quantity: Number(e.target.value) })} className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm" />
            </label>
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">Observation / motif
              <textarea required value={reportForm.reason} onChange={(e) => setReportForm({ ...reportForm, reason: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm" rows={3} placeholder="Ex. baisse constatée pendant la préparation" />
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setReportTarget(null)} className="flex-1 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs">Annuler</button>
              <button type="submit" className="flex-1 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold">Enregistrer la baisse</button>
            </div>
          </form>
        </div>
      )}
      <StockModals
        editingStock={editingStock}
        editStockForm={editStockForm}
        setEditStockForm={setEditStockForm}
        onCloseEditStock={() => setEditingStock(null)}
        onUpdateStock={handleUpdateStock}
        moveTarget={moveTarget}
        moveForm={moveForm}
        setMoveForm={setMoveForm}
        onCloseMoveTarget={() => setMoveTarget(null)}
        onMove={handleMove}
        wasteTarget={wasteTarget}
        wasteForm={wasteForm}
        setWasteForm={setWasteForm}
        savingWaste={savingWaste}
        onCloseWasteTarget={() => setWasteTarget(null)}
        onRecordWaste={handleRecordWaste}
      />
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {canWriteStocks && (activeTab === 'inventory' || activeTab === 'workspace') && (
            <>
              <button
                type="button"
                onClick={() => setShowAlertConfig((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer transition-colors"
              >
                <Settings2 className="w-4 h-4 text-[#FF8738]" />
                <span>{t('pages.autoAlertsBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'workspace') {
                    setActiveTab('inventory');
                    setShowAdd(true);
                  } else {
                    setShowAdd((v) => !v);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('pages.newIngredientBtn')}</span>
              </button>
            </>
          )}
          {canWriteStocks && activeTab === 'counts' && (
            <button
              type="button"
              data-testid="new-inventory-count-btn"
              onClick={handleOpenCountForm}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouvelle session de comptage</span>
            </button>
          )}
          {canWriteStocks && activeTab === 'purchase-orders' && (
            <button
              type="button"
              data-testid="new-po-btn"
              onClick={handleOpenCreatePo}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouveau bon de commande</span>
            </button>
          )}
        </div>
        {content}
      </div>
    );
  }

  return (
    <RestaurantLayout
      title={t('pages.stocksTitle')}
      onRealtimeEvent={load}
      actions={
        <div className="flex items-center gap-2">
          {canWriteStocks && (activeTab === 'inventory' || activeTab === 'workspace') && (
            <>
              <button
                type="button"
                onClick={() => setShowAlertConfig((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer transition-colors"
              >
                <Settings2 className="w-4 h-4 text-[#FF8738]" />
                <span>{t('pages.autoAlertsBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'workspace') {
                    setActiveTab('inventory');
                    setShowAdd(true);
                  } else {
                    setShowAdd((v) => !v);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('pages.newIngredientBtn')}</span>
              </button>
            </>
          )}
          {canWriteStocks && activeTab === 'counts' && (
            <button
              type="button"
              data-testid="new-inventory-count-btn"
              onClick={handleOpenCountForm}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouvelle session de comptage</span>
            </button>
          )}
          {canWriteStocks && activeTab === 'purchase-orders' && (
            <button
              type="button"
              data-testid="new-po-btn"
              onClick={handleOpenCreatePo}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouveau bon de commande</span>
            </button>
          )}
        </div>
      }
    >
      {content}
    </RestaurantLayout>
  );
}
