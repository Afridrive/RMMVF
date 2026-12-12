import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarCheck, ImagePlus, Trash2 } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { optimizeImageFileToDataUrl } from '../menu/imageUpload';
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
  const { notify } = useToast();
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const handleLogoChange = async (file?: File) => {
    if (!file) return;
    setUploadingLogo(true);
    try {
      const logoUrl = await optimizeImageFileToDataUrl(file, 500, 500, 0.82);
      if (logoUrl.length > 580_000) {
        throw new Error('Le logo reste trop volumineux après compression. Choisissez une image plus légère.');
      }
      onChangeResto({ ...resto, logoUrl });
      notify('Logo ajouté. Enregistrez les paramètres pour le réutiliser sur vos supports.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Impossible de charger le logo.', 'error');
    } finally {
      setUploadingLogo(false);
    }
  };

  return (
    <>
      <h2 className="text-base font-bold text-[var(--rm-ink)]">
        {t('settings.profileSectionTitle')}
      </h2>

      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ImagePlus className="w-4 h-4 text-[#FF8738]" />
          <div>
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">Identité visuelle</h3>
            <p className="text-xs text-[var(--rm-ink-muted)]">Un seul logo pour vos reçus, menus, QR codes et supports de communication.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-24 h-24 rounded-xl border border-[var(--rm-border)] bg-white flex items-center justify-center overflow-hidden">
            {resto.logoUrl ? <img src={resto.logoUrl} alt="Logo du restaurant" className="max-w-full max-h-full object-contain" /> : <span className="text-xs text-slate-400">Aucun logo</span>}
          </div>
          <div className="flex-1 min-w-[190px] space-y-2">
            <label className="block text-xs font-semibold text-[var(--rm-ink)]">Logo du restaurant (PNG, JPG ou WebP)</label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploadingLogo}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                void handleLogoChange(file);
              }}
              className="block w-full text-xs text-[var(--rm-ink-muted)] file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-[#182333] file:text-white file:text-xs file:font-semibold"
            />
            <p className="text-[11px] text-[var(--rm-ink-muted)]">{uploadingLogo ? 'Optimisation du logo…' : '8 Mo maximum avant compression · 580 Ko après compression.'}</p>
            {resto.logoUrl && (
              <button type="button" onClick={() => onChangeResto({ ...resto, logoUrl: '' })} className="inline-flex items-center gap-1 text-xs font-semibold text-[#E05252]">
                <Trash2 className="w-3 h-3" /> Retirer le logo
              </button>
            )}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">Slogan / signature</label>
          <input
            type="text"
            maxLength={180}
            value={resto.slogan || ''}
            onChange={(event) => onChangeResto({ ...resto, slogan: event.target.value })}
            placeholder="Ex. Le goût de l'authenticité, à chaque bouchée."
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
      </div>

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
