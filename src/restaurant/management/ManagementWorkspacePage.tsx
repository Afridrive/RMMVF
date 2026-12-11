import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  Calendar,
  LayoutDashboard,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  TrendingDown,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { CardsGridSkeleton, TableSkeleton } from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { FinanceZReportsTab } from '../finance/FinanceZReportsTab';
import { RevenueCalendar } from '../pos/RevenueCalendar';
import { StocksPage } from '../stocks/StocksPage';
import {
  MANAGEMENT_SECTIONS,
  VALID_MANAGEMENT_SECTIONS,
  formatDateIso,
  type FinanceSummaryExpenseResponse,
  type ManagementSectionKey,
} from './managementTypes';
import {
  ManagementDashboardSection,
  ManagementExpensesSection,
  ManagementTreasurySection,
} from './ManagementDashboardAndTreasury';
import {
  ManagementCustomersCreditsSection,
  ManagementPayrollSection,
  ManagementSuppliersSection,
  type StaffCompensationRow,
  type UnpaidPoRow,
} from './ManagementSuppliersPayrollCredits';
import {
  ManagementAccountingProfitabilitySection,
  ManagementControlsSection,
  ManagementFinancialSettingsSection,
  ManagementReportsSection,
} from './ManagementInsightsControlsSettings';
import type {
  CashRegisterSession,
  CustomerCreditTransaction,
  CustomerProfile,
  FinancialSettings,
  ManagementOverview,
  PayrollEntry,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
  TreasuryMovement,
} from '../../types';

const SECTION_ICON: Record<ManagementSectionKey, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  treasury: Wallet,
  register: Receipt,
  expenses: TrendingDown,
  suppliers: Truck,
  stocks: Package,
  payroll: Users,
  customers: UserCheck,
  accounting: BookOpen,
  reports: BarChart3,
  controls: ShieldCheck,
  settings: Settings,
};

export function ManagementWorkspacePage() {
  const { section: sectionParam } = useParams<{ section?: string }>();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canWriteFinance = can('finance:write');
  const canWriteStocks = can('stocks:write');
  const canManageStaff = can('staff:manage');
  const canExportReports = can('reports:read');

  const activeSection: ManagementSectionKey =
    sectionParam && VALID_MANAGEMENT_SECTIONS.has(sectionParam as ManagementSectionKey)
      ? (sectionParam as ManagementSectionKey)
      : 'dashboard';

  const setActiveSection = useCallback(
    (next: ManagementSectionKey) => {
      navigate(next === 'dashboard' ? '/app/gestion' : `/app/gestion/${next}`);
    },
    [navigate],
  );

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [payrollMonth, setPayrollMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [overview, setOverview] = useState<ManagementOverview | null>(null);
  const [treasuryAccounts, setTreasuryAccounts] = useState<TreasuryAccount[]>([]);
  const [treasuryMovements, setTreasuryMovements] = useState<TreasuryMovement[]>([]);
  const [financeData, setFinanceData] = useState<FinanceSummaryExpenseResponse | null>(null);
  const [registerState, setRegisterState] = useState<{
    activeSession: CashRegisterSession | null;
    zReports: CashRegisterSession[];
  } | null>(null);
  const [suppliersData, setSuppliersData] = useState<{
    suppliers: Supplier[];
    supplierPayments: SupplierPayment[];
    unpaidPurchaseOrders: UnpaidPoRow[];
    totalPayablesXof: number;
  }>({
    suppliers: [],
    supplierPayments: [],
    unpaidPurchaseOrders: [],
    totalPayablesXof: 0,
  });
  const [payrollData, setPayrollData] = useState<{
    entries: PayrollEntry[];
    staffCompensation: StaffCompensationRow[];
  }>({ entries: [], staffCompensation: [] });
  const [creditsData, setCreditsData] = useState<{
    customers: CustomerProfile[];
    transactions: CustomerCreditTransaction[];
    totalReceivablesXof: number;
  }>({ customers: [], transactions: [], totalReceivablesXof: 0 });
  const [financialSettings, setFinancialSettings] = useState<FinancialSettings | null>(null);

  const applyDatePreset = (preset: 'ALL' | 'TODAY' | '7D' | '30D' | 'MONTH') => {
    const today = new Date();
    const todayStr = formatDateIso(today);
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'TODAY') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 6);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else if (preset === '30D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 29);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    }
  };

  const loadAll = useCallback(async () => {
    setLoadError(null);
    const qs = new URLSearchParams();
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';

    try {
      const [ov, tr, fin, reg, sup, pay, cred, sett] = await Promise.all([
        apiFetch<ManagementOverview>(`/api/restaurant/management/overview${suffix}`),
        apiFetch<{ accounts: TreasuryAccount[]; movements: TreasuryMovement[] }>(
          `/api/restaurant/management/treasury${suffix}`,
        ),
        apiFetch<FinanceSummaryExpenseResponse>(`/api/restaurant/finance${suffix}`),
        apiFetch<{ activeSession: CashRegisterSession | null; zReports: CashRegisterSession[] }>(
          '/api/restaurant/pos/register',
        ).catch(() => ({ activeSession: null, zReports: [] })),
        apiFetch<{
          suppliers: Supplier[];
          supplierPayments: SupplierPayment[];
          unpaidPurchaseOrders: UnpaidPoRow[];
          totalPayablesXof: number;
        }>('/api/restaurant/management/suppliers'),
        apiFetch<{
          entries: PayrollEntry[];
          staffCompensation: StaffCompensationRow[];
        }>(`/api/restaurant/management/payroll?periodMonth=${encodeURIComponent(payrollMonth)}`),
        apiFetch<{
          customers: CustomerProfile[];
          transactions: CustomerCreditTransaction[];
          totalReceivablesXof: number;
        }>('/api/restaurant/management/customer-credits'),
        apiFetch<{ settings: FinancialSettings }>('/api/restaurant/management/settings'),
      ]);

      setOverview(ov);
      setTreasuryAccounts(tr.accounts || []);
      setTreasuryMovements(tr.movements || []);
      setFinanceData(fin);
      setRegisterState(reg);
      setSuppliersData(sup);
      setPayrollData(pay);
      setCreditsData(cred);
      setFinancialSettings(sett.settings);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Erreur de chargement de l’Espace de Gestion.',
      );
    } finally {
      setLoading(false);
    }
  }, [endDate, payrollMonth, startDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeMeta = MANAGEMENT_SECTIONS.find((s) => s.id === activeSection) || MANAGEMENT_SECTIONS[0];

  return (
    <RestaurantLayout
      title={`Espace de Gestion · ${activeMeta.label}`}
      onRealtimeEvent={() => void loadAll()}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Synchroniser</span>
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 12-Section Persistent Navigation Rail */}
        <aside
          aria-label="Sections de l’Espace de Gestion"
          className="lg:col-span-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-2.5 lg:sticky lg:top-4 space-y-1"
        >
          <div className="px-2.5 py-2 border-b border-[var(--rm-border-subtle)] mb-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
              Gestion intégrée (12 modules)
            </p>
          </div>
          <nav className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
            {MANAGEMENT_SECTIONS.map((sec) => {
              const Icon = SECTION_ICON[sec.id];
              const isActive = activeSection === sec.id;
              const badgeCount =
                sec.id === 'controls' && overview && overview.anomaliesCount > 0
                  ? overview.anomaliesCount
                  : null;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`mgmt-nav-${sec.id}`}
                  onClick={() => setActiveSection(sec.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left text-xs font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:bg-[var(--rm-surface-hover)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{sec.label}</span>
                  </span>
                  {badgeCount !== null && (
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                        isActive ? 'bg-white/20 text-white' : 'bg-[#D93F31]/15 text-[#D93F31]'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Module Workspace */}
        <div className="lg:col-span-9 space-y-5 min-w-0">
          {/* Global Period Filter Bar */}
          <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[var(--rm-ink)]">{activeMeta.label}</h1>
              <p className="text-xs text-[var(--rm-ink-muted)]">{activeMeta.shortDesc}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Calendar className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
              {(
                [
                  { id: 'ALL', label: 'Tout' },
                  { id: 'TODAY', label: 'Aujourd’hui' },
                  { id: '7D', label: '7 j' },
                  { id: '30D', label: '30 j' },
                  { id: 'MONTH', label: 'Ce mois' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyDatePreset(preset.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                    preset.id === 'ALL' && !startDate && !endDate
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                      : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <input
                type="date"
                aria-label="Date de début"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2 py-1 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
              />
              <input
                type="date"
                aria-label="Date de fin"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2 py-1 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
              />
            </div>
          </div>

          {loadError && !overview ? (
            <LoadErrorBanner message={loadError} onRetry={() => void loadAll()} />
          ) : loading && !overview ? (
            <div className="space-y-4">
              <CardsGridSkeleton cards={4} />
              <TableSkeleton rows={5} columns={5} />
            </div>
          ) : (
            overview && (
              <>
                {loadError && <LoadErrorBanner message={loadError} onRetry={() => void loadAll()} />}

                {activeSection === 'dashboard' && (
                  <ManagementDashboardSection
                    overview={overview}
                    onNavigate={setActiveSection}
                  />
                )}

                {activeSection === 'treasury' && (
                  <ManagementTreasurySection
                    accounts={treasuryAccounts}
                    movements={treasuryMovements}
                    canWriteFinance={canWriteFinance}
                    onReload={() => void loadAll()}
                  />
                )}

                {activeSection === 'register' && (
                  <div className="space-y-6" data-testid="mgmt-section-register">
                    <FinanceZReportsTab registerState={registerState} />
                    <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5">
                      <RevenueCalendar />
                    </div>
                  </div>
                )}

                {activeSection === 'expenses' && financeData && (
                  <ManagementExpensesSection
                    expenses={financeData.expenses}
                    accounts={treasuryAccounts}
                    suppliers={suppliersData.suppliers}
                    canWriteFinance={canWriteFinance}
                    onReload={() => void loadAll()}
                  />
                )}

                {activeSection === 'suppliers' && (
                  <ManagementSuppliersSection
                    suppliers={suppliersData.suppliers}
                    supplierPayments={suppliersData.supplierPayments}
                    unpaidPurchaseOrders={suppliersData.unpaidPurchaseOrders}
                    totalPayablesXof={suppliersData.totalPayablesXof}
                    accounts={treasuryAccounts}
                    canWriteFinance={canWriteFinance}
                    canWriteStocks={canWriteStocks}
                    onReload={() => void loadAll()}
                    onNavigate={setActiveSection}
                  />
                )}

                {activeSection === 'stocks' && (
                  <div data-testid="mgmt-section-stocks">
                    <StocksPage embedded />
                  </div>
                )}

                {activeSection === 'payroll' && (
                  <ManagementPayrollSection
                    periodMonth={payrollMonth}
                    onChangePeriodMonth={setPayrollMonth}
                    entries={payrollData.entries}
                    staffCompensation={payrollData.staffCompensation}
                    accounts={treasuryAccounts}
                    canManageStaff={canManageStaff}
                    canWriteFinance={canWriteFinance}
                    onReload={() => void loadAll()}
                  />
                )}

                {activeSection === 'customers' && (
                  <ManagementCustomersCreditsSection
                    customers={creditsData.customers}
                    transactions={creditsData.transactions}
                    totalReceivablesXof={creditsData.totalReceivablesXof}
                    accounts={treasuryAccounts}
                    canWriteFinance={canWriteFinance}
                    onReload={() => void loadAll()}
                  />
                )}

                {activeSection === 'accounting' && (
                  <ManagementAccountingProfitabilitySection
                    profitability={overview.profitability}
                    canWriteFinance={canWriteFinance}
                    startDate={startDate}
                    endDate={endDate}
                  />
                )}

                {activeSection === 'reports' && (
                  <ManagementReportsSection
                    profitability={overview.profitability}
                    byMethod={financeData?.byMethod || []}
                    startDate={startDate}
                    endDate={endDate}
                    canExportReports={canExportReports}
                  />
                )}

                {activeSection === 'controls' && (
                  <ManagementControlsSection
                    anomalies={overview.anomalies}
                    onNavigate={setActiveSection}
                    onRefresh={() => void loadAll()}
                  />
                )}

                {activeSection === 'settings' && financialSettings && (
                  <ManagementFinancialSettingsSection
                    settings={financialSettings}
                    canWriteFinance={canWriteFinance}
                    onUpdated={(next) => setFinancialSettings(next)}
                  />
                )}
              </>
            )
          )}
        </div>
      </div>
    </RestaurantLayout>
  );
}
