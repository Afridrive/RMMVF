import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChefHat, RefreshCw, Search, Utensils, X } from 'lucide-react';
import { apiFetch } from '../../services/api';
import { formatFcfa } from '../../utils/format';
import { useToast } from '../../components/Toast';
import type { MenuItem, StockItem, PurchaseOrder } from '../../types';
import type { MovementRow } from './stockTypes';

type Panel = 'overview' | 'menu' | 'kitchen';

export function StockManagementWorkspace({ stocks, movements, purchaseOrders, canWriteStocks, onReload }: { stocks: StockItem[]; movements: MovementRow[]; purchaseOrders: PurchaseOrder[]; canWriteStocks: boolean; onReload: () => void }) {
  const { notify } = useToast();
  const [panel, setPanel] = useState<Panel>('overview');
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adjustItem, setAdjustItem] = useState<MenuItem | null>(null);
  const [adjustQty, setAdjustQty] = useState(1);
  const [adjustReason, setAdjustReason] = useState('Réapprovisionnement');
  const [adjustMode, setAdjustMode] = useState<'IN' | 'OUT'>('IN');
  const [kitchenView, setKitchenView] = useState<'inventory' | 'purchases' | 'usage'>('inventory');
  const [period, setPeriod] = useState<'7' | '30' | '90' | 'all'>('30');
  const [moveTarget, setMoveTarget] = useState<StockItem | null>(null);
  const [moveDirection, setMoveDirection] = useState<'IN' | 'OUT'>('OUT');
  const [moveQuantity, setMoveQuantity] = useState(1);
  const [moveReason, setMoveReason] = useState('Consommation cuisine');
  const [savingMove, setSavingMove] = useState(false);
  const loadMenu = useCallback(async () => {
    try { const result = await apiFetch<{ items: MenuItem[] }>('/api/restaurant/menu'); setMenuItems(result.items || []); }
    catch { setMenuItems([]); }
  }, []);
  useEffect(() => { void loadMenu(); }, [loadMenu]);
  const menu = useMemo(() => menuItems.filter(x => x.stockTrackingEnabled), [menuItems]);
  const kitchen = useMemo(() => stocks.filter(x => (x.stockSection || 'KITCHEN') === 'KITCHEN'), [stocks]);
  const menuAlerts = menu.filter(x => Number(x.stockQuantity || 0) <= Number(x.stockMinQuantity || 0));
  const kitchenAlerts = kitchen.filter(x => x.quantity <= x.minThreshold);
  const menuValue = menu.reduce((n,x) => n + Number(x.stockQuantity || 0) * Number(x.costPriceXof || 0), 0);
  const kitchenValue = kitchen.reduce((n,x) => n + x.quantity * x.unitCostXof, 0);
  const filteredMenu = menu.filter(x => x.name.toLowerCase().includes(search.toLowerCase()));
  const filteredKitchen = kitchen.filter(x => x.name.toLowerCase().includes(search.toLowerCase()));
  const submitMenuAdjustment = async (e: React.FormEvent) => {
    e.preventDefault(); if (!adjustItem || !adjustReason.trim() || adjustQty <= 0) return;
    setBusyId(adjustItem.id);
    try {
      await apiFetch('/api/restaurant/menu/items/' + adjustItem.id + '/stock-adjustment', { method: 'POST', body: JSON.stringify({ quantity: adjustQty, direction: adjustMode, reason: adjustReason.trim() }) });
      notify('Mouvement de stock enregistré.', 'success'); setAdjustItem(null); await loadMenu(); onReload();
    } catch (error) { notify(error instanceof Error ? error.message : 'Impossible d’enregistrer le mouvement.', 'error'); }
    finally { setBusyId(null); }
  };
  const moveKitchen = (item: StockItem, direction: 'IN' | 'OUT') => {
    setMoveTarget(item); setMoveDirection(direction); setMoveQuantity(1);
    setMoveReason(direction === 'IN' ? 'Réapprovisionnement cuisine' : 'Consommation cuisine');
  };
  const submitKitchenMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget || !Number.isFinite(moveQuantity) || moveQuantity <= 0 || !moveReason.trim()) return;
    setSavingMove(true);
    try {
      await apiFetch('/api/restaurant/stocks/' + moveTarget.id + '/move', {
        method: 'POST',
        body: JSON.stringify({ movementType: moveDirection, quantity: moveQuantity, reason: moveReason.trim() }),
      });
      notify('Mouvement cuisine enregistré.', 'success'); setMoveTarget(null); onReload();
    } catch (error) { notify(error instanceof Error ? error.message : 'Mouvement impossible.', 'error'); }
    finally { setSavingMove(false); }
  };
  const periodStart = period === 'all' ? null : new Date(Date.now() - Number(period) * 86400000);
  const inPeriod = (date: string) => !periodStart || new Date(date) >= periodStart;
  const kitchenMovements = movements.filter(m => (m.stockSection || 'KITCHEN') === 'KITCHEN' && inPeriod(m.createdAt));
  const kitchenPurchases = purchaseOrders.filter(po => po.status === 'RECEIVED' && po.receivedAt && inPeriod(po.receivedAt))
    .flatMap(po => po.items.map(line => ({ ...line, supplierName: po.supplierName, poNumber: po.poNumber, date: po.receivedAt || po.createdAt })))
    .filter(line => kitchen.some(s => s.id === line.stockId));
  const totalPurchaseSpend = kitchenPurchases.reduce((sum, line) => sum + Number(line.lineTotalXof || line.quantity * line.unitCostXof), 0);
  const usageByStock = kitchen.map(stock => {
    const rows = kitchenMovements.filter(m => m.stockId === stock.id && Number(m.quantityDelta) < 0 && !['INVENTORY'].includes(m.movementType));
    return { stock, quantity: rows.reduce((sum,m) => sum + Math.abs(Number(m.quantityDelta)),0), events: rows.length };
  }).filter(row => row.events > 0).sort((a,b) => b.quantity-a.quantity);
  const tabs: Array<{id: Panel; label: string}> = [{id:'overview',label:'Vue générale'},{id:'menu',label:'Plats et boissons'},{id:'kitchen',label:'Inventaire cuisine'}];
  return <div className="space-y-5" data-testid="stock-management-workspace">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Metric label="Articles du menu suivis" value={menu.length} note={menuAlerts.length + ' sous le seuil ou en rupture'} />
      <Metric label="Composants cuisine" value={kitchen.length} note={kitchenAlerts.length + ' sous le seuil ou en rupture'} />
      <Metric label="Valeur indicative suivie" value={formatFcfa(Math.round(menuValue + kitchenValue))} note="Menu + cuisine, selon les coûts renseignés" />
    </div>
    <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-1">
      {tabs.map(tab => <button key={tab.id} type="button" onClick={() => setPanel(tab.id)} className={`rounded-lg px-4 py-2 text-xs font-semibold ${panel===tab.id?'bg-[#182333] text-white dark:bg-[#FF8738]':'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'}`}>{tab.label}</button>)}
      <button type="button" onClick={() => {void loadMenu();onReload();}} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[var(--rm-ink-muted)]"><RefreshCw className="h-3.5 w-3.5"/>Actualiser</button>
    </div>
    {panel==='overview' && <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <button type="button" onClick={()=>setPanel('menu')} className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 hover:border-[#3982F6]"><div className="flex items-center gap-2 text-sm font-bold text-[var(--rm-ink)]"><Utensils className="h-5 w-5 text-[#3982F6]"/>Plats et boissons disponibles</div><p className="mt-2 text-xs text-[var(--rm-ink-muted)]">Produits finis vendables, reliés aux fiches du menu. Les ventes décrémentent automatiquement les quantités suivies.</p><p className="mt-4 text-2xl font-bold text-[var(--rm-ink)]">{menu.length} articles suivis</p><p className="text-xs text-red-600">{menuAlerts.length} alerte(s)</p></button>
      <button type="button" onClick={()=>setPanel('kitchen')} className="text-left rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 hover:border-[#16A36A]"><div className="flex items-center gap-2 text-sm font-bold text-[var(--rm-ink)]"><ChefHat className="h-5 w-5 text-[#16A36A]"/>Inventaire cuisine</div><p className="mt-2 text-xs text-[var(--rm-ink-muted)]">Farine, sucre, sel, huile et matières premières : quantités, prix d’achat et sorties déclarées.</p><p className="mt-4 text-2xl font-bold text-[var(--rm-ink)]">{kitchen.length} composants</p><p className="text-xs text-red-600">{kitchenAlerts.length} alerte(s)</p></button>
    </div>}
    {(panel==='menu'||panel==='kitchen') && <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-bold text-[var(--rm-ink)]">{panel==='menu'?'Stock des articles du menu':'Composants et matières premières'}</h2><p className="text-xs text-[var(--rm-ink-muted)]">{panel==='menu'?'Les ventes décrémentent les quantités suivies. Les entrées et sorties manuelles sont historisées.':'La cuisine déclare les consommations, sauf les composants configurés en consommation automatique par recette.'}</p></div><div className="relative min-w-[220px]"><Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--rm-ink-muted)]"/><input aria-label="Rechercher" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Rechercher un produit..." className="w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] py-2 pl-9 pr-3 text-sm text-[var(--rm-ink)]"/></div></div>
      {panel==='kitchen' && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-1">
        {[{id:'inventory',label:'Composants'},{id:'purchases',label:'Achats et dépenses'},{id:'usage',label:'Consommation et fréquence'}].map(tab=><button key={tab.id} type="button" onClick={()=>setKitchenView(tab.id as typeof kitchenView)} className={`rounded-lg px-3 py-2 text-xs font-semibold ${kitchenView===tab.id?'bg-[#182333] text-white dark:bg-[#FF8738]':'text-[var(--rm-ink-muted)]'}`}>{tab.label}</button>)}
        {kitchenView!=='inventory' && <select aria-label="Période d'analyse" value={period} onChange={e=>setPeriod(e.target.value as typeof period)} className="ml-auto rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] px-3 py-2 text-xs"><option value="7">7 derniers jours</option><option value="30">30 derniers jours</option><option value="90">90 derniers jours</option><option value="all">Toute la période chargée</option></select>}
      </div>}
      {panel==='kitchen' && kitchenView==='purchases' && <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><Metric label="Dépenses réceptionnées" value={formatFcfa(totalPurchaseSpend)} note="Achats cuisine sur la période sélectionnée"/><Metric label="Lignes d'achat" value={kitchenPurchases.length} note="Détail par composant et fournisseur"/></div>
        <div className="overflow-x-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)]"><table className="w-full text-left text-sm"><thead className="bg-[var(--rm-surface-muted)] text-xs"><tr><th className="px-3 py-3">Date</th><th className="px-3 py-3">Composant</th><th className="px-3 py-3">Fournisseur / Bon</th><th className="px-3 py-3">Quantité</th><th className="px-3 py-3">Prix unitaire</th><th className="px-3 py-3">Dépense</th></tr></thead><tbody className="divide-y divide-[var(--rm-border-subtle)]">{kitchenPurchases.map((line,i)=><tr key={line.id||i}><td className="px-3 py-3 text-xs">{new Date(line.date).toLocaleDateString('fr-FR')}</td><td className="px-3 py-3 font-semibold">{line.stockName}</td><td className="px-3 py-3 text-xs">{line.supplierName}<div className="text-[var(--rm-ink-muted)]">{line.poNumber}</div></td><td className="px-3 py-3">{line.quantity} {line.unit}</td><td className="px-3 py-3">{formatFcfa(line.unitCostXof)}</td><td className="px-3 py-3 font-semibold">{formatFcfa(line.lineTotalXof)}</td></tr>)}{kitchenPurchases.length===0&&<tr><td colSpan={6} className="p-8 text-center text-sm text-[var(--rm-ink-muted)]">Aucun achat cuisine réceptionné sur cette période.</td></tr>}</tbody></table></div>
      </div>}
      {panel==='kitchen' && kitchenView==='usage' && <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><Metric label="Quantité totale consommée" value={usageByStock.reduce((n,row)=>n+row.quantity,0).toLocaleString('fr-FR')} note="Somme des sorties enregistrées"/><Metric label="Opérations de consommation" value={usageByStock.reduce((n,row)=>n+row.events,0)} note="Fréquence des déclarations et mouvements"/></div>
        <div className="overflow-x-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)]"><table className="w-full text-left text-sm"><thead className="bg-[var(--rm-surface-muted)] text-xs"><tr><th className="px-3 py-3">Composant</th><th className="px-3 py-3">Consommé</th><th className="px-3 py-3">Fréquence</th><th className="px-3 py-3">Valeur indicative</th></tr></thead><tbody className="divide-y divide-[var(--rm-border-subtle)]">{usageByStock.map(row=><tr key={row.stock.id}><td className="px-3 py-3 font-semibold">{row.stock.name}</td><td className="px-3 py-3">{row.quantity} {row.stock.unit}</td><td className="px-3 py-3">{row.events} mouvements</td><td className="px-3 py-3">{formatFcfa(Math.round(row.quantity*row.stock.unitCostXof))}</td></tr>)}{usageByStock.length===0&&<tr><td colSpan={4} className="p-8 text-center text-sm text-[var(--rm-ink-muted)]">Aucune consommation enregistrée sur cette période.</td></tr>}</tbody></table></div>
        <p className="text-xs text-[var(--rm-ink-muted)]">La fréquence correspond au nombre de mouvements de sortie enregistrés, et non au nombre de plats vendus. Les corrections d'inventaire sont exclues.</p>
      </div>}
      <div className={`${panel === "kitchen" && kitchenView !== "inventory" ? "hidden " : ""}overflow-x-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)]`}><table className="w-full text-left text-sm"><thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]"><tr><th className="px-4 py-3">Article</th><th className="px-4 py-3">Quantité</th><th className="px-4 py-3">Seuil</th><th className="px-4 py-3">Coût unitaire</th><th className="px-4 py-3">État</th><th className="px-4 py-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-[var(--rm-border-subtle)]">
      {panel==='menu'?filteredMenu.map(item=>{const qty=Number(item.stockQuantity||0);const low=qty<=Number(item.stockMinQuantity||0);return <tr key={item.id}><td className="px-4 py-3"><p className="font-semibold text-[var(--rm-ink)]">{item.name}</p><p className="text-xs text-[var(--rm-ink-muted)]">{item.categoryName||'Menu'} · {item.station==='BAR'?'Bar':'Cuisine'}</p></td><td className="px-4 py-3 font-bold tabular-nums">{qty}</td><td className="px-4 py-3 text-[var(--rm-ink-muted)]">{item.stockMinQuantity||0}</td><td className="px-4 py-3 text-[var(--rm-ink-muted)]">{formatFcfa(item.costPriceXof||0)}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${qty<=0?'bg-red-100 text-red-700':low?'bg-amber-100 text-amber-800':'bg-green-100 text-green-800'}`}>{qty<=0?'Rupture':low?'À surveiller':item.available?'Disponible':'Indisponible manuellement'}</span></td><td className="px-4 py-3 text-right">{canWriteStocks&&<button type="button" onClick={()=>{setAdjustItem(item);setAdjustMode('IN');setAdjustQty(1);setAdjustReason('Réapprovisionnement');}} className="rounded-lg bg-[#3982F6] px-3 py-1.5 text-xs font-semibold text-white">Ajuster le stock</button>}</td></tr>;}):(kitchenView==='inventory'?filteredKitchen:[]).map(item=>{const low=item.quantity<=item.minThreshold;return <tr key={item.id}><td className="px-4 py-3"><p className="font-semibold text-[var(--rm-ink)]">{item.name}</p><p className="text-xs text-[var(--rm-ink-muted)]">{item.manualTracking?'Suivi manuel':'Suivi recette'} · {item.supplierName||'Fournisseur non renseigné'}</p></td><td className="px-4 py-3 font-bold tabular-nums">{item.quantity} {item.unit}</td><td className="px-4 py-3 text-[var(--rm-ink-muted)]">{item.minThreshold} {item.unit}</td><td className="px-4 py-3 text-[var(--rm-ink-muted)]">{formatFcfa(item.unitCostXof)} / {item.unit}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${item.quantity<=0?'bg-red-100 text-red-700':low?'bg-amber-100 text-amber-800':'bg-green-100 text-green-800'}`}>{item.quantity<=0?'Rupture':low?'À surveiller':'Disponible'}</span></td><td className="px-4 py-3 text-right"><span className="inline-flex gap-1">{canWriteStocks&&<><button type="button" aria-label={`Ajouter ${item.name}`} onClick={()=>void moveKitchen(item,'IN')} className="rounded-lg border border-[var(--rm-border)] p-2 text-green-700"><ArrowUp className="h-4 w-4"/></button><button type="button" aria-label={`Déclarer une sortie ${item.name}`} onClick={()=>void moveKitchen(item,'OUT')} className="rounded-lg border border-[var(--rm-border)] p-2 text-red-600"><ArrowDown className="h-4 w-4"/></button></>}</span></td></tr>;})}
      {((panel==='menu'&&filteredMenu.length===0)||(panel==='kitchen'&&filteredKitchen.length===0))&&<tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-[var(--rm-ink-muted)]">{panel==='menu'?'Aucun article du menu avec suivi de quantité. Activez le suivi sur sa fiche.':'Aucun composant cuisine enregistré.'}</td></tr>}
      </tbody></table></div>
    </div>}
    {moveTarget&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="presentation"><form onSubmit={submitKitchenMove} className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 shadow-2xl"><div className="flex items-center justify-between"><div><h3 className="text-base font-bold text-[var(--rm-ink)]">{moveDirection==='IN'?'Entrée de stock':'Sortie / consommation'} — {moveTarget.name}</h3><p className="text-xs text-[var(--rm-ink-muted)]">Disponible : {moveTarget.quantity} {moveTarget.unit}</p></div><button type="button" aria-label="Fermer" onClick={()=>setMoveTarget(null)} className="rounded-lg p-2"><X className="h-4 w-4"/></button></div><div className="grid grid-cols-2 gap-2"><button type="button" onClick={()=>{setMoveDirection('IN');setMoveReason('Réapprovisionnement cuisine');}} className={`rounded-lg py-2 text-sm font-semibold ${moveDirection==='IN'?'bg-green-600 text-white':'border border-[var(--rm-border)]'}`}><ArrowUp className="mr-1 inline h-4 w-4"/>Entrée</button><button type="button" onClick={()=>{setMoveDirection('OUT');setMoveReason('Consommation cuisine');}} className={`rounded-lg py-2 text-sm font-semibold ${moveDirection==='OUT'?'bg-red-600 text-white':'border border-[var(--rm-border)]'}`}><ArrowDown className="mr-1 inline h-4 w-4"/>Sortie</button></div><label className="block text-xs font-semibold">Quantité ({moveTarget.unit})<input autoFocus required type="number" min="0.001" step="0.001" value={moveQuantity} onChange={e=>setMoveQuantity(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-3 text-base"/></label><label className="block text-xs font-semibold">Motif<textarea required minLength={2} rows={3} value={moveReason} onChange={e=>setMoveReason(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-3 text-sm"/></label><div className="flex gap-2"><button type="button" onClick={()=>setMoveTarget(null)} className="flex-1 rounded-lg border border-[var(--rm-border)] py-2 text-sm">Annuler</button><button disabled={savingMove||moveQuantity<=0||!moveReason.trim()} type="submit" className="flex-1 rounded-lg bg-[#16A36A] py-2 text-sm font-semibold text-white disabled:opacity-50">{savingMove?'Enregistrement…':'Valider le mouvement'}</button></div></form></div>}
    {adjustItem&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"><form onSubmit={submitMenuAdjustment} className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5"><h3 className="text-base font-bold text-[var(--rm-ink)]">Mouvement — {adjustItem.name}</h3><div className="flex gap-2"><button type="button" onClick={()=>setAdjustMode('IN')} className={`flex-1 rounded-lg py-2 text-sm ${adjustMode==='IN'?'bg-green-600 text-white':'border border-[var(--rm-border)]'}`}>Entrée</button><button type="button" onClick={()=>setAdjustMode('OUT')} className={`flex-1 rounded-lg py-2 text-sm ${adjustMode==='OUT'?'bg-red-600 text-white':'border border-[var(--rm-border)]'}`}>Sortie</button></div><label className="block text-xs font-semibold text-[var(--rm-ink)]">Quantité<input required type="number" min="0.001" step="0.001" value={adjustQty} onChange={e=>setAdjustQty(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-2 text-sm"/></label><label className="block text-xs font-semibold text-[var(--rm-ink)]">Motif<input required minLength={2} value={adjustReason} onChange={e=>setAdjustReason(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] p-2 text-sm"/></label><div className="flex gap-2"><button type="button" onClick={()=>setAdjustItem(null)} className="flex-1 rounded-lg border border-[var(--rm-border)] py-2 text-sm">Annuler</button><button disabled={busyId===adjustItem.id} type="submit" className="flex-1 rounded-lg bg-[#3982F6] py-2 text-sm font-semibold text-white disabled:opacity-50">{busyId===adjustItem.id?'Enregistrement...':'Confirmer'}</button></div></form></div>}
  </div>;
}
function Metric({label,value,note}:{label:string;value:string|number;note:string}) { return <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4"><p className="text-xs text-[var(--rm-ink-muted)]">{label}</p><p className="mt-1 text-2xl font-bold text-[var(--rm-ink)]">{value}</p><p className="text-xs text-[var(--rm-ink-muted)]">{note}</p></div>; }
