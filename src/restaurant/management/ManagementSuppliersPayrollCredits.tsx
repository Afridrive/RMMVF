import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Plus,
  RefreshCw,
  Truck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatDateFr,
  formatFcfa,
  getRoleLabel,
} from '../../utils/format';
import type {
  CustomerCreditTransaction,
  CustomerProfile,
  PayrollEntry,
  Role,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
} from '../../types';
import type { ManagementSectionKey } from './managementTypes';

export interface UnpaidPoRow {
  id: string;
  poNumber: string;
  supplierId: string | null;
  supplierName: string;
  totalCostXof: number;
  paidAmountXof: number;
  remainingXof: number;
  dueDate: string | null;
  receivedAt: string | null;
}

export interface StaffCompensationRow {
  id: string;
  userId: string;
  fullName: string;
  role: Role;
  status: string;
  employmentType: 'MONTHLY' | 'SALARIED' | 'HOURLY' | 'HYBRID';
  baseSalaryXof: number;
  hourlyRateXof: number;
  defaultBonusXof: number;
}

export function ManagementSuppliersSection({
  suppliers,
  supplierPayments,
  unpaidPurchaseOrders,
  totalPayablesXof,
  accounts,
  canWriteFinance,
  canWriteStocks,
  onReload,
  onNavigate,
}: {
  suppliers: Supplier[];
  supplierPayments: SupplierPayment[];
  unpaidPurchaseOrders: UnpaidPoRow[];
  totalPayablesXof: number;
  accounts: TreasuryAccount[];
  canWriteFinance: boolean;
  canWriteStocks: boolean;
  onReload: () => void;
  onNavigate: (sec: ManagementSectionKey) => void;
}) {
  const { notify } = useToast();
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contactName: '',
    phone: '',
    email: '',
    category: 'ALIMENTAIRE',
    paymentTermsDays: 15,
  });
  const [payTarget, setPayTarget] = useState<UnpaidPoRow | null>(null);
  const [payForm, setPayForm] = useState({
    idempotencyKey: globalThis.crypto.randomUUID(),
    amountXof: 0,
    treasuryAccountId: accounts[0]?.id || '',
    paymentMethod: 'CASH',
    reference: '',
    notes: '',
  });
  const [showDirectPay, setShowDirectPay] = useState(false);
  const [directPayForm, setDirectPayForm] = useState({
    idempotencyKey: globalThis.crypto.randomUUID(),
    supplierId: suppliers[0]?.id || '',
    amountXof: 10000,
    treasuryAccountId: accounts[0]?.id || '',
    paymentMethod: 'CASH',
    reference: '',
    notes: '',
  });

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers', {
        method: 'POST',
        body: JSON.stringify(supForm),
      });
      notify('Fournisseur ajouté au répertoire.', 'success');
      setShowAddSupplier(false);
      setSupForm({
        name: '',
        contactName: '',
        phone: '',
        email: '',
        category: 'ALIMENTAIRE',
        paymentTermsDays: 15,
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création fournisseur.', 'error');
    }
  };

  const handlePayPo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: payForm.idempotencyKey,
          purchaseOrderId: payTarget.id,
          supplierId: payTarget.supplierId,
          supplierName: payTarget.supplierName,
          treasuryAccountId: payForm.treasuryAccountId || accounts[0]?.id || null,
          paymentMethod: payForm.paymentMethod,
          amountXof: payForm.amountXof,
          reference: payForm.reference,
          notes: payForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré, trésorerie débitée et compte 401 apuré.', 'success');
      setPayTarget(null);
      setPayForm((p) => ({ ...p, idempotencyKey: globalThis.crypto.randomUUID() }));
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  const handleDirectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: directPayForm.idempotencyKey,
          supplierId: directPayForm.supplierId || null,
          treasuryAccountId: directPayForm.treasuryAccountId || accounts[0]?.id || null,
          paymentMethod: directPayForm.paymentMethod,
          amountXof: directPayForm.amountXof,
          reference: directPayForm.reference,
          notes: directPayForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré et comptabilisé.', 'success');
      setShowDirectPay(false);
      setDirectPayForm((p) => ({ ...p, idempotencyKey: globalThis.crypto.randomUUID() }));
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="mgmt-section-suppliers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Achats, fournisseurs & dettes (compte 401)
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Les réceptions de bons de commande créent une dette fournisseur et alimentent les stocks ; chaque règlement débite la trésorerie.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('stocks')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
          >
            <Truck className="w-3.5 h-3.5 text-[#FF8738]" />
            <span>Bons de commande (Stocks)</span>
          </button>
          {canWriteFinance && suppliers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDirectPayForm((p) => ({
                  ...p,
                  idempotencyKey: globalThis.crypto.randomUUID(),
                  supplierId: p.supplierId || suppliers[0]?.id || '',
                  treasuryAccountId: p.treasuryAccountId || accounts[0]?.id || '',
                }));
                setShowDirectPay((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Règlement direct</span>
            </button>
          )}
          {(canWriteFinance || canWriteStocks) && (
            <button
              type="button"
              onClick={() => setShowAddSupplier((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau fournisseur</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Fournisseurs référencés</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {suppliers.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Bons réceptionnés à régler</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {unpaidPurchaseOrders.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Encours total à payer</p>
          <p className="mt-1 text-xl font-bold text-[#E05252] tabular-nums">
            {formatFcfa(totalPayablesXof)}
          </p>
        </div>
      </div>

      {showAddSupplier && (
        <form
          onSubmit={(e) => void handleCreateSupplier(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Raison sociale
            <input
              required
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              placeholder="Ex. Sodiprix / Marché Adjamé"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Contact
            <input
              value={supForm.contactName}
              onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Téléphone
            <input
              value={supForm.phone}
              onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <input
              value={supForm.category}
              onChange={(e) => setSupForm({ ...supForm, category: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai (jours)
            <input
              type="number"
              min="0"
              max="365"
              value={supForm.paymentTermsDays}
              onChange={(e) => setSupForm({ ...supForm, paymentTermsDays: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
          >
            Créer fournisseur
          </button>
        </form>
      )}

      {showDirectPay && canWriteFinance && (
        <form
          onSubmit={(e) => void handleDirectPayment(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Fournisseur
            <select
              required
              value={directPayForm.supplierId}
              onChange={(e) => setDirectPayForm({ ...directPayForm, supplierId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              min="1"
              value={directPayForm.amountXof}
              onChange={(e) => setDirectPayForm({ ...directPayForm, amountXof: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte débité
            <select
              value={directPayForm.treasuryAccountId}
              onChange={(e) => setDirectPayForm({ ...directPayForm, treasuryAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence / Note
            <input
              value={directPayForm.notes}
              onChange={(e) => setDirectPayForm({ ...directPayForm, notes: e.target.value })}
              placeholder="Acompte ou solde"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
          >
            Régler
          </button>
        </form>
      )}

      {payTarget && canWriteFinance && (
        <form
          onSubmit={(e) => void handlePayPo(e)}
          className="rounded-xl border border-[#14B8A6]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Règlement bon de commande
            </p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">
              {payTarget.poNumber} · {payTarget.supplierName}
            </p>
            <p className="text-[11px] text-[#E05252] tabular-nums">
              Reste dû : {formatFcfa(payTarget.remainingXof)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant versé (FCFA)
            <input
              required
              type="number"
              min="1"
              max={payTarget.remainingXof}
              value={payForm.amountXof}
              onChange={(e) => setPayForm({ ...payForm, amountXof: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte trésorerie
            <select
              value={payForm.treasuryAccountId}
              onChange={(e) => setPayForm({ ...payForm, treasuryAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence virement / reçu
            <input
              value={payForm.reference}
              onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayTarget(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Valider
            </button>
          </div>
        </form>
      )}

      {/* Unpaid received POs */}
      {unpaidPurchaseOrders.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Réceptions de stock en attente de règlement ({unpaidPurchaseOrders.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">N° Bon</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Échéance</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Payé</th>
                  <th className="px-4 py-2.5 text-right">Reste dû</th>
                  {canWriteFinance && <th className="px-4 py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {unpaidPurchaseOrders.map((po) => (
                  <tr key={po.id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-[var(--rm-ink)]">
                      {po.poNumber}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--rm-ink)]">
                      {po.supplierName}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {po.dueDate ? formatDateFr(po.dueDate) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(po.totalCostXof)}</td>
                    <td className="px-4 py-2.5 text-right text-[#14B8A6]">
                      {formatFcfa(po.paidAmountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[#E05252]">
                      {formatFcfa(po.remainingXof)}
                    </td>
                    {canWriteFinance && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setPayTarget(po);
                            setPayForm({
                              idempotencyKey: globalThis.crypto.randomUUID(),
                              amountXof: po.remainingXof,
                              treasuryAccountId: accounts[0]?.id || '',
                              paymentMethod: 'CASH',
                              reference: '',
                              notes: '',
                            });
                          }}
                          className="px-3 py-1 rounded-md bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Régler
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Suppliers directory */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
          Répertoire fournisseurs ({suppliers.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Fournisseur</th>
                <th className="px-4 py-2.5">Catégorie</th>
                <th className="px-4 py-2.5">Contact</th>
                <th className="px-4 py-2.5 text-right">Délai</th>
                <th className="px-4 py-2.5 text-right">Facturé</th>
                <th className="px-4 py-2.5 text-right">Solde dû</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[var(--rm-ink-muted)]">
                    Aucun fournisseur enregistré.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{s.name}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{s.category}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {[s.contactName, s.phone].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{s.paymentTermsDays} j</td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(s.totalBilledXof)}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        s.balanceDueXof > 0 ? 'text-[#E05252]' : 'text-[#14B8A6]'
                      }`}
                    >
                      {formatFcfa(s.balanceDueXof)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Supplier payments history */}
      {supplierPayments.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Historique des règlements fournisseurs ({supplierPayments.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Bon lié</th>
                  <th className="px-4 py-2.5">Compte débité</th>
                  <th className="px-4 py-2.5 text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {supplierPayments.slice(0, 20).map((sp) => (
                  <tr key={sp.id}>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{formatDateFr(sp.paidAt)}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{sp.supplierName}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--rm-ink-muted)]">{sp.poNumber || 'Direct'}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{sp.accountLabel || sp.paymentMethod}</td>
                    <td className="px-4 py-2.5 text-right font-bold text-[var(--rm-ink)]">{formatFcfa(sp.amountXof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function ManagementPayrollSection({
  periodMonth,
  onChangePeriodMonth,
  entries,
  staffCompensation,
  accounts,
  canManageStaff,
  canWriteFinance,
  onReload,
}: {
  periodMonth: string;
  onChangePeriodMonth: (m: string) => void;
  entries: PayrollEntry[];
  staffCompensation: StaffCompensationRow[];
  accounts: TreasuryAccount[];
  canManageStaff: boolean;
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const [generating, setGenerating] = useState(false);
  const [compEdits, setCompEdits] = useState<Record<string, Partial<StaffCompensationRow>>>({});
  const [payingEntry, setPayingEntry] = useState<PayrollEntry | null>(null);
  const [payWalletId, setPayWalletId] = useState(accounts[0]?.id || '');

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await apiFetch<{ generatedCount: number }>(
        '/api/restaurant/management/payroll/generate',
        {
          method: 'POST',
          body: JSON.stringify({ periodMonth }),
        },
      );
      notify(`Paie calculée pour ${res.generatedCount} collaborateur(s) à partir des pointages PIN.`, 'success');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur calcul paie.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveComp = async (m: StaffCompensationRow) => {
    const patch = compEdits[m.id] || {};
    try {
      await apiFetch(`/api/restaurant/staff/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          employmentType: patch.employmentType ?? m.employmentType,
          baseSalaryXof: patch.baseSalaryXof ?? m.baseSalaryXof,
          hourlyRateXof: patch.hourlyRateXof ?? m.hourlyRateXof,
          defaultBonusXof: patch.defaultBonusXof ?? m.defaultBonusXof,
        }),
      });
      notify(`Barème salarial mis à jour pour ${m.fullName}.`, 'success');
      setCompEdits((prev) => {
        const next = { ...prev };
        delete next[m.id];
        return next;
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur sauvegarde barème.', 'error');
    }
  };

  const handleUpdateSlip = async (
    entry: PayrollEntry,
    patch: { bonusXof?: number; advanceDeductionXof?: number; status?: 'DRAFT' | 'APPROVED' },
  ) => {
    try {
      await apiFetch(`/api/restaurant/management/payroll/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      notify('Fiche de paie mise à jour.', 'success');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification fiche.', 'error');
    }
  };

  const handlePayEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingEntry) return;
    try {
      await apiFetch(`/api/restaurant/management/payroll/${payingEntry.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          treasuryAccountId: payWalletId || accounts[0]?.id || null,
          paymentMethod: 'CASH',
        }),
      });
      notify(`Salaire versé à ${payingEntry.staffName}, débité en trésorerie et comptabilisé (661).`, 'success');
      setPayingEntry(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur versement salaire.', 'error');
    }
  };

  const totalNet = entries.reduce((s, e) => s + e.netAmountXof, 0);
  const totalPaid = entries.filter((e) => e.status === 'PAID').reduce((s, e) => s + e.netAmountXof, 0);
  const totalHours = entries.reduce((s, e) => s + e.workedHours, 0);

  return (
    <div className="space-y-5" data-testid="mgmt-section-payroll">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Personnel, pointages & paie mensuelle
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Calcule automatiquement les heures travaillées depuis les pointages PIN, applique les barèmes et verse les salaires depuis la trésorerie.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={periodMonth}
            onChange={(e) => onChangePeriodMonth(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)]"
          />
          {(canManageStaff || canWriteFinance) && (
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
              <span>Calculer la paie du mois</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Heures pointées ({periodMonth})</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {totalHours.toFixed(1)} h
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Masse salariale nette</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(totalNet)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Déjà versé</p>
          <p className="mt-1 text-xl font-bold text-[#14B8A6] tabular-nums">
            {formatFcfa(totalPaid)}
          </p>
        </div>
      </div>

      {payingEntry && canWriteFinance && (
        <form
          onSubmit={(e) => void handlePayEntry(e)}
          className="rounded-xl border border-[#14B8A6]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">Versement salaire</p>
            <p className="text-sm font-bold text-[var(--rm-ink)]">{payingEntry.staffName}</p>
            <p className="text-xs font-bold text-[#14B8A6] tabular-nums">
              Net : {formatFcfa(payingEntry.netAmountXof)}
            </p>
          </div>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Portefeuille débité
            <select
              value={payWalletId}
              onChange={(e) => setPayWalletId(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayingEntry(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Verser
            </button>
          </div>
        </form>
      )}

      {/* Monthly payroll slips */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
          Fiches de paie ({periodMonth})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Collaborateur</th>
                <th className="px-4 py-2.5 text-right">Heures</th>
                <th className="px-4 py-2.5 text-right">Base + Heures</th>
                <th className="px-4 py-2.5 text-right">Prime</th>
                <th className="px-4 py-2.5 text-right">Retenues</th>
                <th className="px-4 py-2.5 text-right">Net à payer</th>
                <th className="px-4 py-2.5">Statut</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                    Aucune fiche générée pour {periodMonth}. Cliquez sur « Calculer la paie du mois ».
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-[var(--rm-ink)]">{entry.staffName}</span>
                      <span className="block text-[11px] text-[var(--rm-ink-muted)]">{getRoleLabel(entry.role)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right">{entry.workedHours.toFixed(1)} h</td>
                    <td className="px-4 py-2.5 text-right">
                      {formatFcfa(entry.baseAmountXof + entry.hoursAmountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#14B8A6]">
                      +{formatFcfa(entry.bonusXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#E05252]">
                      -{formatFcfa(entry.advanceDeductionXof + entry.otherDeductionXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[var(--rm-ink)]">
                      {formatFcfa(entry.netAmountXof)}
                    </td>
                    <td className="px-4 py-2.5">
                      {entry.status === 'PAID' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#14B8A6]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Versé</span>
                        </span>
                      ) : entry.status === 'APPROVED' ? (
                        <span className="font-semibold text-[#FF8738]">Validée</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--rm-ink-muted)]">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Brouillon</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                      {entry.status === 'DRAFT' && (canManageStaff || canWriteFinance) && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateSlip(entry, { status: 'APPROVED' })}
                          className="px-2.5 py-1 rounded-md border border-[var(--rm-border)] text-[11px] font-semibold hover:border-[#FF8738] cursor-pointer"
                        >
                          Valider
                        </button>
                      )}
                      {entry.status !== 'PAID' && canWriteFinance && entry.netAmountXof > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayingEntry(entry);
                            setPayWalletId(accounts[0]?.id || '');
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Payer
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Staff Compensation Matrix */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
          Grille des rémunérations de l’équipe ({staffCompensation.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Collaborateur</th>
                <th className="px-4 py-2.5">Régime</th>
                <th className="px-4 py-2.5 text-right">Salaire fixe (FCFA)</th>
                <th className="px-4 py-2.5 text-right">Taux horaire (FCFA)</th>
                <th className="px-4 py-2.5 text-right">Prime par défaut</th>
                {canManageStaff && <th className="px-4 py-2.5 text-right">Enregistrer</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {staffCompensation.map((m) => {
                const draft = compEdits[m.id] || {};
                const dirty = Boolean(compEdits[m.id]);
                return (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-[var(--rm-ink)]">{m.fullName}</span>
                      <span className="block text-[11px] text-[var(--rm-ink-muted)]">{getRoleLabel(m.role)}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        disabled={!canManageStaff}
                        value={draft.employmentType ?? m.employmentType}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: { ...p[m.id], employmentType: e.target.value as StaffCompensationRow['employmentType'] },
                          }))
                        }
                        className="px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      >
                        <option value="SALARIED">Fixe mensuel</option>
                        <option value="HOURLY">Horaire (pointages)</option>
                        <option value="HYBRID">Hybride (fixe + heures)</option>
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        min="0"
                        value={draft.baseSalaryXof ?? m.baseSalaryXof}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: { ...p[m.id], baseSalaryXof: Number(e.target.value) },
                          }))
                        }
                        className="w-28 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        min="0"
                        value={draft.hourlyRateXof ?? m.hourlyRateXof}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: { ...p[m.id], hourlyRateXof: Number(e.target.value) },
                          }))
                        }
                        className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        min="0"
                        value={draft.defaultBonusXof ?? m.defaultBonusXof}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: { ...p[m.id], defaultBonusXof: Number(e.target.value) },
                          }))
                        }
                        className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    {canManageStaff && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={!dirty}
                          onClick={() => void handleSaveComp(m)}
                          className="px-3 py-1 rounded-md bg-[#FF8738] text-white text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Enregistrer
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ManagementCustomersCreditsSection({
  customers,
  transactions,
  totalReceivablesXof,
  accounts,
  canWriteFinance,
  onReload,
}: {
  customers: CustomerProfile[];
  transactions: CustomerCreditTransaction[];
  totalReceivablesXof: number;
  accounts: TreasuryAccount[];
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [txForm, setTxForm] = useState({
    txType: 'REPAYMENT' as 'CHARGE' | 'REPAYMENT' | 'ADJUSTMENT',
    amountXof: 5000,
    treasuryAccountId: accounts[0]?.id || '',
    paymentMethod: 'CASH',
    reference: '',
    notes: '',
  });
  const [limitEdits, setLimitEdits] = useState<Record<string, number>>({});

  const handleTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    try {
      await apiFetch(
        `/api/restaurant/management/customer-credits/${selectedCustomer.id}/transactions`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...txForm,
            treasuryAccountId: txForm.treasuryAccountId || accounts[0]?.id || null,
          }),
        },
      );
      notify(
        txForm.txType === 'REPAYMENT'
          ? 'Remboursement encaissé en trésorerie et crédit client apuré.'
          : 'Mouvement d’ardoise client enregistré.',
        'success',
      );
      setSelectedCustomer(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur opération ardoise.', 'error');
    }
  };

  const handleSaveLimit = async (c: CustomerProfile) => {
    const val = limitEdits[c.id];
    if (val === undefined) return;
    try {
      await apiFetch(`/api/restaurant/management/customer-credits/${c.id}/limit`, {
        method: 'PATCH',
        body: JSON.stringify({ creditLimitXof: val }),
      });
      notify(`Plafond mis à jour pour ${c.fullName}.`, 'success');
      setLimitEdits((p) => {
        const n = { ...p };
        delete n[c.id];
        return n;
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour plafond.', 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="mgmt-section-customers">
      <div>
        <h2 className="text-base font-bold text-[var(--rm-ink)]">
          Clients, ardoises crédit & fidélité
        </h2>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          Chaque remboursement d’ardoise client crédite automatiquement le compte de trésorerie choisi et solde le compte 411.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Clients suivis</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {customers.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Encours total d’ardoises (411)</p>
          <p className="mt-1 text-xl font-bold text-[#E05252] tabular-nums">
            {formatFcfa(totalReceivablesXof)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Points de fidélité cumulés</p>
          <p className="mt-1 text-xl font-bold text-[#14B8A6] tabular-nums">
            {customers.reduce((s, c) => s + Number(c.loyaltyPoints || 0), 0).toLocaleString('fr-FR')} pts
          </p>
        </div>
      </div>

      {selectedCustomer && canWriteFinance && (
        <form
          onSubmit={(e) => void handleTx(e)}
          className="rounded-xl border border-[#FF8738]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] text-[var(--rm-ink-muted)]">Compte client</p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">{selectedCustomer.fullName}</p>
            <p className="text-[11px] text-[#E05252] tabular-nums">
              Solde actuel : {formatFcfa(selectedCustomer.creditBalanceXof || 0)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Opération
            <select
              value={txForm.txType}
              onChange={(e) => setTxForm({ ...txForm, txType: e.target.value as 'CHARGE' | 'REPAYMENT' | 'ADJUSTMENT' })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="REPAYMENT">Encaisser remboursement (+ trésorerie)</option>
              <option value="CHARGE">Imputer nouvelle ardoise</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              min="1"
              value={txForm.amountXof}
              onChange={(e) => setTxForm({ ...txForm, amountXof: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Portefeuille encaissement
            <select
              disabled={txForm.txType !== 'REPAYMENT'}
              value={txForm.treasuryAccountId}
              onChange={(e) => setTxForm({ ...txForm, treasuryAccountId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Motif / Réf.
            <input
              value={txForm.notes}
              onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSelectedCustomer(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Valider
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Client</th>
                <th className="px-4 py-2.5 text-right">Dépenses totales</th>
                <th className="px-4 py-2.5 text-right">Fidélité</th>
                <th className="px-4 py-2.5 text-right">Plafond ardoise</th>
                <th className="px-4 py-2.5 text-right">Solde dû</th>
                {canWriteFinance && <th className="px-4 py-2.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={canWriteFinance ? 6 : 5} className="px-4 py-6 text-center text-[var(--rm-ink-muted)]">
                    Aucun client enregistré.
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const bal = Number(c.creditBalanceXof || 0);
                  const lim = limitEdits[c.id] ?? Number(c.creditLimitXof ?? 50000);
                  const dirtyLimit = limitEdits[c.id] !== undefined;
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-[var(--rm-ink)] flex items-center gap-1.5">
                          <UserCheck className="w-3.5 h-3.5 text-[#FF8738]" />
                          {c.fullName}
                        </span>
                        <span className="text-[11px] text-[var(--rm-ink-muted)]">{c.phone}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">{formatFcfa(c.totalSpentXof)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-[#14B8A6]">
                        <span className="inline-flex items-center gap-1">
                          <Coins className="w-3 h-3" />
                          {c.loyaltyPoints} pts
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            disabled={!canWriteFinance}
                            value={lim}
                            onChange={(e) =>
                              setLimitEdits((p) => ({ ...p, [c.id]: Number(e.target.value) }))
                            }
                            className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                          />
                          {dirtyLimit && (
                            <button
                              type="button"
                              onClick={() => void handleSaveLimit(c)}
                              className="px-2 py-1 rounded bg-[#FF8738] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              OK
                            </button>
                          )}
                        </div>
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold ${
                          bal > 0 ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                        }`}
                      >
                        {formatFcfa(bal)}
                      </td>
                      {canWriteFinance && (
                        <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setTxForm({
                                txType: bal > 0 ? 'REPAYMENT' : 'CHARGE',
                                amountXof: bal > 0 ? bal : 5000,
                                treasuryAccountId: accounts[0]?.id || '',
                                paymentMethod: 'CASH',
                                reference: '',
                                notes: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] text-[11px] font-semibold hover:border-[#FF8738] cursor-pointer"
                          >
                            <CreditCard className="w-3 h-3" />
                            <span>{bal > 0 ? 'Encaisser / Ardoise' : 'Ouvrir ardoise'}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {transactions.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Derniers mouvements d’ardoises ({transactions.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Client</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Montant</th>
                  <th className="px-4 py-2.5 text-right">Solde après</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {transactions.slice(0, 20).map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{formatDateFr(t.createdAt)}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{t.customerName || t.customerId}</td>
                    <td className="px-4 py-2.5">
                      {t.txType === 'REPAYMENT' ? 'Remboursement' : t.txType === 'CHARGE' ? 'Imputation ardoise' : 'Ajustement'}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        t.txType === 'REPAYMENT' ? 'text-[#14B8A6]' : 'text-[#E05252]'
                      }`}
                    >
                      {t.txType === 'REPAYMENT' ? '-' : '+'}
                      {formatFcfa(t.amountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(t.balanceAfterXof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
