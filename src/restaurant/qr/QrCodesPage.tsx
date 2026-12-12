import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import { Copy, ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import type { DiningTable, Restaurant } from '../../types';

function QrCodeImage({ token, alt }: { token: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setSrc(null);
    setFailed(false);
    const targetUrl = `${window.location.origin}/q/${encodeURIComponent(token)}`;
    QRCode.toDataURL(targetUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#182333', light: '#FFFFFF' },
    }).then((dataUrl) => {
      if (active) setSrc(dataUrl);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [token]);

  if (failed) {
    return (
      <div role="alert" className="w-40 h-40 flex items-center justify-center rounded-lg bg-rose-50 text-rose-700 text-xs p-3">
        Impossible de générer ce QR code. Copiez le lien du menu pour le partager.
      </div>
    );
  }

  if (!src) {
    return (
      <div role="status" className="w-40 h-40 flex items-center justify-center rounded-lg bg-slate-50 text-slate-500 text-xs">
        Génération du QR code…
      </div>
    );
  }

  return <img src={src} alt={alt} width={160} height={160} className="w-40 h-40" />;
}

export function QrCodesPanel({
  tables,
  restaurant,
  unassignedQrCodes,
  onReload,
  onConfigureTables,
  canManageQr = true,
}: {
  tables: DiningTable[];
  restaurant?: Restaurant | null;
  unassignedQrCodes: Array<{ id: string; token: string; version: number; createdAt: string }>;
  onReload: () => void;
  onConfigureTables?: () => void;
  canManageQr?: boolean;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [assignmentByQr, setAssignmentByQr] = useState<Record<string, string>>({});
  const [creatingQr, setCreatingQr] = useState(false);
  const [assigningQrId, setAssigningQrId] = useState<string | null>(null);

  const createUnassignedQr = async () => {
    if (creatingQr) return;
    setCreatingQr(true);
    try {
      await apiFetch('/api/restaurant/tables/qr', { method: 'POST' });
      notify('QR code créé. Vous pourrez lui affecter une table plus tard.', 'success');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setCreatingQr(false);
    }
  };

  const assignQr = async (qrId: string) => {
    const tableId = assignmentByQr[qrId];
    if (!tableId) {
      notify('Sélectionnez une table avant de confirmer l’affectation.', 'error');
      return;
    }
    if (assigningQrId) return;
    setAssigningQrId(qrId);
    try {
      await apiFetch('/api/restaurant/tables/' + tableId + '/qr-assign', {
        method: 'PATCH',
        body: JSON.stringify({ qrId }),
      });
      notify('QR code affecté à la table.', 'success');
      setAssignmentByQr((current) => ({ ...current, [qrId]: '' }));
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setAssigningQrId(null);
    }
  };

  const copyUnassignedLink = async (token: string) => {
    const url = window.location.origin + '/q/' + encodeURIComponent(token);
    try {
      await navigator.clipboard.writeText(url);
      notify('Lien QR copié.', 'success');
    } catch {
      notify(url, 'info');
    }
  };


  const regenerate = async (table: DiningTable) => {
    try {
      const res = await apiFetch<{ token: string; version: number }>(
        `/api/restaurant/tables/${table.id}/qr-regenerate`,
        { method: 'POST' },
      );
      notify(
        t('qr.regeneratedToast', { label: table.label, version: res.version }),
        'success',
      );
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const copyLink = async (table: DiningTable) => {
    if (!table.qrToken) return;
    const url = `${window.location.origin}/q/${encodeURIComponent(table.qrToken)}`;
    try {
      await navigator.clipboard.writeText(url);
      notify(t('qr.copiedToast', { label: table.label }), 'success');
    } catch {
      notify(url, 'info');
    }
  };

  return (
    <div className="space-y-6" data-testid="qr-codes-panel">
      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--rm-ink-muted)] no-print">
        <span>{t('qr.introBanner')} Vous pouvez aussi créer un QR code avant de définir les tables.</span>
        {canManageQr && (
          <button type="button" onClick={createUnassignedQr} disabled={creatingQr} aria-busy={creatingQr} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-wait">
            <Plus className="w-3.5 h-3.5" /> {creatingQr ? 'Création…' : 'Créer un QR code'}
          </button>
        )}
      </div>

      <div className="qr-print-document" aria-hidden="true">
        {tables.filter((table) => Boolean(table.qrToken)).map((table) => {
          const logoUrl = restaurant?.logoUrl;
          const slogan = restaurant?.slogan || 'Une belle expérience commence à table.';
          const contacts = [restaurant?.phone ? 'Tél. : ' + restaurant.phone : '', restaurant?.email || '', [restaurant?.address, restaurant?.city].filter(Boolean).join(' · ')].filter(Boolean);
          return (
            <article className="qr-tent-page" key={table.id} data-testid="qr-tent-print-card">
              <div className="qr-tent-transfer">
                <section className="qr-tent-face qr-tent-face-front">
                  <div className="qr-tent-brand">
                    {logoUrl ? <img className="qr-tent-logo" src={logoUrl} alt="" /> : <span className="qr-tent-monogram">{(restaurant?.name || "R").trim().slice(0, 2).toUpperCase()}</span>}
                    <div className="qr-tent-brand-copy"><strong>{restaurant?.name || "Votre restaurant"}</strong><span>{slogan}</span></div>
                  </div>
                  <div className="qr-tent-table-label">{table.zone} · {table.label}</div>
                  <div className="qr-tent-main"><QrCodeImage token={table.qrToken!} alt={"Menu QR " + table.label} /><strong>SCANNEZ & DÉCOUVREZ</strong><span>Notre menu · Commandez directement à table</span></div>
                  <div className="qr-tent-contact"><strong>Bienvenue chez nous !</strong>{contacts.map((contact) => <span key={contact}>{contact}</span>)}{restaurant?.phone && <span>WhatsApp : {restaurant.phone}</span>}</div>
                </section>
                <div className="qr-tent-fold-line"><span>PLI</span></div>
                <section className="qr-tent-face qr-tent-face-back">
                  <div className="qr-tent-brand">
                    {logoUrl ? <img className="qr-tent-logo" src={logoUrl} alt="" /> : <span className="qr-tent-monogram">{(restaurant?.name || "R").trim().slice(0, 2).toUpperCase()}</span>}
                    <div className="qr-tent-brand-copy"><strong>{restaurant?.name || "Votre restaurant"}</strong><span>{slogan}</span></div>
                  </div>
                  <div className="qr-tent-table-label">{table.zone} · {table.label}</div>
                  <div className="qr-tent-main"><QrCodeImage token={table.qrToken!} alt={"Menu QR " + table.label} /><strong>SCANNEZ & DÉCOUVREZ</strong><span>Notre menu · Commandez directement à table</span></div>
                  <div className="qr-tent-contact"><strong>Bienvenue chez nous !</strong>{contacts.map((contact) => <span key={contact}>{contact}</span>)}{restaurant?.phone && <span>WhatsApp : {restaurant.phone}</span>}</div>
                </section>
              </div>
            </article>
          );
        })}
      </div>
      {tables.length === 0 ? (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[var(--rm-ink)]">
            {t('qr.emptyTitle')}
          </p>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            {t('qr.emptyDesc')}
          </p>
          {onConfigureTables ? (
            <button
              type="button"
              onClick={onConfigureTables}
              className="inline-flex items-center px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              {t('qr.configureTablesBtn')}
            </button>
          ) : (
            <Link
              to="/app/floor"
              className="inline-flex items-center px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold"
            >
              {t('qr.configureTablesBtn')}
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {tables.map((tbl) => (
            <div
              key={tbl.id}
              className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 flex flex-col items-center text-center"
            >
              <p className="text-xs text-[var(--rm-ink-muted)]">{tbl.zone}</p>
              <h3 className="text-lg font-bold text-[var(--rm-ink)] mt-0.5">
                {tbl.label}
              </h3>
              <p className="text-[11px] font-mono text-[var(--rm-ink-muted)] mt-1">
                {t('qr.versionActive', { version: tbl.qrVersion || 1 })}
              </p>

              {tbl.qrToken && (
                <div className="my-5 p-3 rounded-xl border border-slate-200 bg-white">
                  <QrCodeImage token={tbl.qrToken} alt={`QR Code ${tbl.label}`} />
                  <p className="mt-2 text-[10px] font-mono text-[#64748B] break-all max-w-[180px]">
                    /q/{tbl.qrToken}
                  </p>
                </div>
              )}

              <div className="w-full flex flex-col gap-2 no-print">
                {tbl.qrToken && (
                  <>
                    <Link
                      to={`/q/${encodeURIComponent(tbl.qrToken)}`}
                      target="_blank"
                      className="w-full py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t('qr.testCustomerFlowBtn')}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => copyLink(tbl)}
                      className="w-full py-2 rounded-lg border border-[var(--rm-border)] hover:border-[#FF8738] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t('qr.copyMenuLinkBtn')}</span>
                    </button>
                  </>
                )}
                {canManageQr && (
                  <button
                    type="button"
                    onClick={() => regenerate(tbl)}
                    className="w-full py-2 rounded-lg border border-[var(--rm-border)] hover:border-[var(--rm-border-input)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('qr.regenerateBtn')}</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {unassignedQrCodes.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-[var(--rm-ink)]">QR codes à affecter</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {unassignedQrCodes.map((qr) => (
              <div key={qr.id} className="bg-[var(--rm-surface)] rounded-xl border border-dashed border-[var(--rm-border)] p-5 flex flex-col items-center text-center gap-3">
                <span className="text-xs font-semibold text-[var(--rm-ink-muted)]">Non affecté · v{qr.version}</span>
                <div className="p-3 rounded-xl border border-slate-200 bg-white">
                  <QrCodeImage token={qr.token} alt="QR code à affecter" />
                </div>
                <button type="button" onClick={() => copyUnassignedLink(qr.token)} className="text-xs font-semibold text-[var(--rm-ink)] underline">Copier le lien</button>
                {canManageQr && tables.length > 0 && (
                  <div className="w-full flex gap-2 no-print">
                    <select value={assignmentByQr[qr.id] || ''} onChange={(e) => setAssignmentByQr((current) => ({ ...current, [qr.id]: e.target.value }))} className="min-w-0 flex-1 px-2 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs">
                      <option value="">Choisir une table…</option>
                      {tables.map((table) => <option key={table.id} value={table.id}>{table.zone} · {table.label}</option>)}
                    </select>
                    <button type="button" onClick={() => assignQr(qr.id)} disabled={!assignmentByQr[qr.id] || assigningQrId !== null} aria-busy={assigningQrId === qr.id} className="px-3 py-2 rounded-lg bg-[#182333] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed">{assigningQrId === qr.id ? 'Affectation…' : 'Affecter'}</button>
                  </div>
                )}
                {tables.length === 0 && <p className="text-xs text-[var(--rm-ink-muted)]">Créez les tables plus tard, puis affectez ce QR code depuis cette page.</p>}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function QrCodesPage() {
  return <Navigate to="/app/floor?tab=qr" replace />;
}
