import type { StockSection } from '../../types';

export interface MovementRow {
  id: string;
  stockId: string;
  stockName: string;
  stockSection?: StockSection;
  stockUnit?: string;
  movementType: string;
  wasteCategory?: string;
  quantityDelta: number;
  reason: string;
  createdAt: string;
}

export type StocksTab = 'workspace' | 'inventory' | 'counts' | 'purchase-orders';

export interface PoDraftLine {
  stockId: string;
  quantity: number;
  unitCostXof: number;
}

export const STOCK_UNIT_GROUPS: Array<{
  label: string;
  options: Array<{ value: string; label: string }>;
}> = [
  {
    label: 'Poids',
    options: [
      { value: 'kg', label: 'Kilogramme (kg)' },
      { value: 'g', label: 'Gramme (g)' },
    ],
  },
  {
    label: 'Volume & Liquides',
    options: [
      { value: 'L', label: 'Litre (L)' },
      { value: 'cl', label: 'Centilitre (cl)' },
      { value: 'ml', label: 'Millilitre (ml)' },
    ],
  },
  {
    label: 'Contenants & Bar',
    options: [
      { value: 'bouteille', label: 'Bouteille' },
      { value: 'canette', label: 'Canette' },
      { value: 'fût', label: 'Fût' },
      { value: 'verre', label: 'Verre' },
      { value: 'pack', label: 'Pack' },
      { value: 'carton', label: 'Carton' },
      { value: 'caisse', label: 'Caisse' },
    ],
  },
  {
    label: 'Cuisine & Unités',
    options: [
      { value: 'pièce', label: 'Pièce' },
      { value: 'portion', label: 'Portion' },
      { value: 'boîte', label: 'Boîte' },
      { value: 'sachet', label: 'Sachet' },
      { value: 'botte', label: 'Botte' },
      { value: 'régime', label: 'Régime' },
      { value: 'plateau', label: 'Plateau' },
    ],
  },
];

export const ALL_PRESET_UNITS = new Set(
  STOCK_UNIT_GROUPS.flatMap((g) => g.options.map((o) => o.value)),
);
