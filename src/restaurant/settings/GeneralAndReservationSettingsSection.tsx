import { useTranslation } from 'react-i18next';
import { CalendarCheck } from 'lucide-react';
import type { Restaurant } from '../../types';

interface GeneralProfileSectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
}

export function GeneralProfileSection({
  resto,
  onChangeResto,
}: GeneralProfileSectionProps) {
  const { t } = useTranslation();

  return (
    <>
      <h2 className="text-base font-bold text-[var(--rm-ink)]">
        {t('settings.profileSectionTitle')}
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.nameLabel')}
          </label>
          <input
            type="text"
            value={resto.name}
            onChange={(e) => onChangeResto({ ...resto, name: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.phoneLabel')}
          </label>
          <input
            type="text"
            value={resto.phone}
            onChange={(e) => onChangeResto({ ...resto, phone: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.hoursLabel')}
          </label>
          <input
            type="text"
            value={resto.openingHours}
            onChange={(e) =>
              onChangeResto({ ...resto, openingHours: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.vatRateLabel')}
          </label>
          <input
            type="number"
            step="0.5"
            value={resto.taxRatePercent}
            onChange={(e) =>
              onChangeResto({
                ...resto,
                taxRatePercent: Number(e.target.value) || 0,
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
          />
        </div>
      </div>
    </>
  );
}

interface ReservationAndStockPolicySectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
}

export function ReservationAndStockPolicySection({
  resto,
  onChangeResto,
}: ReservationAndStockPolicySectionProps) {
  return (
    <>
      {/* Public Reservations & Base Deposit Section */}
      <div
        className="pt-4 border-t border-[var(--rm-border)] space-y-3"
        data-testid="settings-reservation-rules"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-[#FF8738]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Réservations publiques & Montant de base
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Définissez l’acompte requis et vos conditions affichées sur l’écran d’accueil.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={resto.reservationEnabled ?? true}
              onChange={(e) =>
                onChangeResto({ ...resto, reservationEnabled: e.target.checked })
              }
            />
            <span>Actif</span>
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Montant de base requis (FCFA)
            </label>
            <input
              type="number"
              min={0}
              max={1000000}
              step={500}
              value={resto.reservationDepositXof ?? 5000}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  reservationDepositXof: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Conditions de réservation du restaurant
            </label>
            <textarea
              rows={2}
              value={resto.reservationConditions ?? ''}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  reservationConditions: e.target.value,
                })
              }
              placeholder="Ex: Acompte déduit de votre addition finale. Annulation gratuite jusqu'à 2h avant."
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
            />
          </div>
        </div>
      </div>

      {/* Stock Out Policy */}
      <div
        className="pt-4 border-t border-[var(--rm-border)] space-y-2"
        data-testid="settings-stock-policy"
      >
        <label className="block text-sm font-bold text-[var(--rm-ink)]">
          Politique en cas de rupture de stock
        </label>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          Choisissez si les commandes et sorties doivent être bloquées lorsque le stock atteint zéro ou autoriser un solde négatif traçable.
        </p>
        <select
          data-testid="stock-out-policy-select"
          value={resto.stockOutPolicy || 'ALLOW_NEGATIVE'}
          onChange={(e) =>
            onChangeResto({
              ...resto,
              stockOutPolicy:
                e.target.value === 'BLOCK_ON_INSUFFICIENT'
                  ? 'BLOCK_ON_INSUFFICIENT'
                  : 'ALLOW_NEGATIVE',
            })
          }
          className="w-full sm:w-96 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-medium"
        >
          <option value="ALLOW_NEGATIVE">
            Autoriser la vente (solde négatif exact tracé au journal)
          </option>
          <option value="BLOCK_ON_INSUFFICIENT">
            Bloquer la commande / sortie si stock insuffisant (409)
          </option>
        </select>
      </div>
    </>
  );
}
