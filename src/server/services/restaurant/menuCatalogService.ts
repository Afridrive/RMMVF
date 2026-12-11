import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { operationsRepository } from '../../repositories/operationsRepository.ts';
import { AppError } from '../errors.ts';
import {
  computeHappyHourForItem,
  loadActivePromotions,
  parseOptionGroups,
  sanitizeOptionGroups,
} from '../pricingEngine.ts';
import { roundStockQty } from '../../../shared/stockUnits.ts';
import { assertTenantId } from './shared.ts';

function sanitizeMenuItemImageUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new AppError(400, 'Format de photo invalide.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 600_000) {
    throw new AppError(400, 'Photo trop volumineuse (max 450 Ko).');
  }
  if (/^\/[a-zA-Z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/[^\s<>"]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  throw new AppError(
    400,
    'URL ou format de photo invalide (PNG, JPG, WebP, GIF ou lien HTTPS).',
  );
}

function sanitizeMenuOptions(
  rawOptions: unknown,
): Array<{ id: string; label: string; priceDeltaXof: number }> {
  if (!Array.isArray(rawOptions)) return [];
  return rawOptions
    .map((raw) => {
      const o = (raw || {}) as {
        id?: unknown;
        label?: unknown;
        priceDeltaXof?: unknown;
      };
      const label = String(o.label || '').trim();
      if (!label) return null;
      const existingId =
        typeof o.id === 'string' && o.id.trim().length > 0
          ? o.id.trim()
          : generateId('opt');
      return {
        id: existingId,
        label,
        priceDeltaXof: Math.max(0, Math.round(Number(o.priceDeltaXof || 0))),
      };
    })
    .filter(
      (opt): opt is { id: string; label: string; priceDeltaXof: number } =>
        opt !== null,
    );
}

export async function getMenu(auth: AuthContext) {
  const rid = auth.restaurantId!;
  const canReadCost =
    auth.permissions.includes('menu:write') ||
    auth.permissions.includes('superadmin:all');
  const categories = await restaurantRepository.findMenuCategories(rid);
  const itemsRaw = await restaurantRepository.findMenuItems(rid);
  const recipes = canReadCost ? await restaurantRepository.findMenuRecipes(rid) : [];
  const adjustments = await restaurantRepository.findMenuItemStockAdjustments(rid);
  const promos = await loadActivePromotions(getKnex(), rid);
  const combos = await operationsRepository.findCombos(rid, false);
  const recipesByItem = new Map<string, typeof recipes>();
  for (const r of recipes) {
    const list = recipesByItem.get(r.menuItemId) || [];
    list.push(r);
    recipesByItem.set(r.menuItemId, list);
  }
  const adjustmentsByItem = new Map<
    string,
    Array<{
      id: string;
      quantityDelta: number;
      reason: string;
      createdByUserId: string | null;
      createdAt: string;
    }>
  >();
  for (const adj of adjustments) {
    const list = adjustmentsByItem.get(adj.menuItemId) || [];
    list.push({
      id: adj.id,
      quantityDelta: adj.quantityDelta,
      reason: adj.reason,
      createdByUserId: adj.createdByUserId,
      createdAt: adj.createdAt,
    });
    adjustmentsByItem.set(adj.menuItemId, list);
  }
  return {
    categories: categories.map((c) => ({ ...c, active: Boolean(c.active) })),
    items: itemsRaw.map((r) => {
      const basePrice = Number(r.priceXof);
      const hh = computeHappyHourForItem({
        basePriceXof: basePrice,
        categoryId: String(r.categoryId),
        promotions: promos,
      });
      return {
        ...r,
        costPriceXof: canReadCost ? Number(r.costPriceXof || 0) : 0,
        available: Boolean(r.available),
        stockTrackingEnabled: Boolean(r.stockTrackingEnabled),
        stockQuantity:
          r.stockQuantity === null || r.stockQuantity === undefined
            ? null
            : Number(r.stockQuantity),
        stockMinQuantity: Number(r.stockMinQuantity || 0),
        stockId: r.stockId ? String(r.stockId) : null,
        stockAdjustments: adjustmentsByItem.get(String(r.id)) || [],
        options: JSON.parse(String(r.options_json || '[]')),
        optionGroups: parseOptionGroups(r.option_groups_json),
        effectivePriceXof: hh.effectivePriceXof,
        promoLabel: hh.promoLabel,
        recipeLines: canReadCost ? recipesByItem.get(String(r.id)) || [] : [],
      };
    }),
    combos,
    promotions: promos,
  };
}

export async function getRecipes(rid: string, menuItemId?: string) {
  assertTenantId(rid);
  return restaurantRepository.findMenuRecipes(rid, menuItemId);
}

export async function updateMenuItemRecipe(
  auth: AuthContext,
  menuItemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawLines = Array.isArray(body?.lines) ? body.lines : [];

  const saved = await withTransaction(async (trx) => {
    const item = await restaurantRepository.findMenuItemById(menuItemId, rid, trx);
    if (!item) {
      throw new AppError(404, 'Article du menu introuvable.');
    }

    const cleanMap = new Map<
      string,
      { quantityPerUnit: number; recipeUnit?: string | null }
    >();
    for (const raw of rawLines) {
      const row = raw as {
        stockId?: unknown;
        quantityPerUnit?: unknown;
        recipeUnit?: unknown;
      };
      const stockId = typeof row.stockId === 'string' ? row.stockId.trim() : '';
      const qty = Number(row.quantityPerUnit);
      if (!stockId || !Number.isFinite(qty) || qty <= 0) {
        continue;
      }
      const stock = await restaurantRepository.findStockById(stockId, rid, trx);
      if (!stock) {
        throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
      }
      const rawUnit =
        typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
          ? row.recipeUnit.trim().slice(0, 24)
          : null;
      cleanMap.set(stockId, {
        quantityPerUnit: roundStockQty(qty),
        recipeUnit: rawUnit,
      });
    }

    const cleanLines = Array.from(cleanMap.entries()).map(([stockId, val]) => ({
      stockId,
      quantityPerUnit: val.quantityPerUnit,
      recipeUnit: val.recipeUnit,
    }));
    const updated = await restaurantRepository.replaceMenuItemRecipe(
      rid,
      menuItemId,
      cleanLines,
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_RECIPE_UPDATED',
      targetType: 'MENU_ITEM',
      targetId: menuItemId,
      details: `${updated.length} ingrédient(s) lié(s)`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId: menuItemId });
  return saved;
}

export async function createCategory(rid: string, body: Record<string, unknown>) {
  const { name, station } = body || {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new AppError(400, 'Nom de catégorie requis.');
  }
  const st = station === 'BAR' ? 'BAR' : 'KITCHEN';
  const count = await restaurantRepository.countCategories(rid);
  const id = await restaurantRepository.createCategory(rid, name.trim(), st, count + 1);
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId: id });
  return {
    id,
    restaurantId: rid,
    name: name.trim(),
    station: st,
    sortOrder: count + 1,
    active: true,
  };
}

export async function updateCategory(
  rid: string,
  categoryId: string,
  body: Record<string, unknown>,
) {
  const existing = await restaurantRepository.findCategory(categoryId, rid);
  if (!existing) {
    throw new AppError(404, 'Catégorie introuvable.');
  }
  const { name, station, sortOrder, active } = body || {};
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2)) {
    throw new AppError(400, 'Nom de catégorie invalide.');
  }
  await restaurantRepository.updateCategory(categoryId, rid, {
    name: typeof name === 'string' ? name.trim() : undefined,
    station: station === 'BAR' ? 'BAR' : station === 'KITCHEN' ? 'KITCHEN' : undefined,
    sortOrder:
      sortOrder !== undefined && Number.isFinite(Number(sortOrder))
        ? Math.max(0, Math.round(Number(sortOrder)))
        : undefined,
    active: typeof active === 'boolean' ? active : undefined,
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId });
}

export async function deleteCategory(auth: AuthContext, categoryId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findCategory(categoryId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Catégorie introuvable.');
    }
    const itemsCount = await restaurantRepository.countItemsInCategory(categoryId, rid, trx);
    if (itemsCount > 0) {
      throw new AppError(
        409,
        `Impossible de supprimer cette catégorie : elle contient encore ${itemsCount} article(s). Déplacez ou supprimez ces articles d’abord.`,
      );
    }
    await restaurantRepository.deleteCategory(categoryId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_CATEGORY_DELETED',
      targetType: 'MENU_CATEGORY',
      targetId: categoryId,
      details: existing.name,
    });
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { categoryId });
}

export async function createMenuItem(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  const {
    categoryId,
    name,
    description,
    priceXof,
    costPriceXof,
    costXof,
    imageUrl,
    available,
    sortOrder,
    stockTrackingEnabled,
    stockQuantity,
    stockMinQuantity,
    stockId,
    options,
    optionGroups,
    recipeLines,
  } = body || {};
  if (
    typeof categoryId !== 'string' ||
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    !Number.isFinite(Number(priceXof)) ||
    Number(priceXof) < 0
  ) {
    throw new AppError(400, 'Données du produit invalides.');
  }

  const sanitizedImageUrl = sanitizeMenuItemImageUrl(imageUrl);
  const cleanOptions = sanitizeMenuOptions(options);
  const cleanOptionGroups = sanitizeOptionGroups(optionGroups);
  const roundedPrice = Math.round(Number(priceXof));
  const resolvedCost = Math.max(0, Math.round(Number(costPriceXof ?? costXof ?? 0)));
  const parsedSortOrder = Number.isFinite(Number(sortOrder))
    ? Math.max(0, Math.round(Number(sortOrder)))
    : 99;
  const tracking = Boolean(stockTrackingEnabled);
  const initialQty = tracking
    ? roundStockQty(Math.max(0, Number(stockQuantity ?? 0)))
    : null;
  const minQty = tracking ? roundStockQty(Math.max(0, Number(stockMinQuantity ?? 0))) : 0;
  const requestedStockId =
    typeof stockId === 'string' && stockId.trim() ? stockId.trim() : null;

  const id = await withTransaction(async (trx) => {
    const cat = await restaurantRepository.findCategory(categoryId, rid, trx);
    if (!cat) {
      throw new AppError(404, 'Catégorie introuvable.');
    }

    let linkedStockId: string | null = requestedStockId;
    if (tracking) {
      if (linkedStockId) {
        const existingStock = await restaurantRepository.findStockById(linkedStockId, rid, trx);
        if (!existingStock) {
          throw new AppError(404, 'Stock lié introuvable.');
        }
        await restaurantRepository.syncProductStockMetadata(
          linkedStockId,
          rid,
          {
            quantity: initialQty ?? 0,
            minThreshold: minQty,
            unitCostXof: resolvedCost,
          },
          trx,
        );
      } else {
        linkedStockId = await restaurantRepository.createProductStockForMenuItem(
          {
            rid,
            name: name.trim(),
            station: cat.station === 'BAR' ? 'BAR' : 'KITCHEN',
            quantity: initialQty ?? 0,
            minThreshold: minQty,
            unitCostXof: resolvedCost,
            userId: auth.userId,
          },
          trx,
        );
      }
    }

    const effectiveAvailable =
      tracking && (initialQty ?? 0) <= 0
        ? false
        : typeof available === 'boolean'
          ? available
          : true;

    const createdId = await restaurantRepository.createMenuItem(
      {
        rid,
        categoryId,
        name: name.trim(),
        description: String(description || '').trim(),
        priceXof: roundedPrice,
        costPriceXof: resolvedCost,
        imageUrl: sanitizedImageUrl,
        available: effectiveAvailable,
        sortOrder: parsedSortOrder,
        stockTrackingEnabled: tracking,
        stockQuantity: initialQty,
        stockMinQuantity: minQty,
        stockId: linkedStockId,
        optionsJson: JSON.stringify(cleanOptions),
        optionGroupsJson: JSON.stringify(cleanOptionGroups),
      },
      trx,
    );

    if (tracking) {
      await restaurantRepository.insertMenuItemStockAdjustment(
        {
          rid,
          menuItemId: createdId,
          quantityDelta: initialQty ?? 0,
          reason: 'Stock initial catalogue',
          userId: auth.userId,
        },
        trx,
      );
    }

    if (Array.isArray(recipeLines) && recipeLines.length > 0) {
      const cleanMap = new Map<string, { quantityPerUnit: number; recipeUnit?: string | null }>();
      for (const raw of recipeLines) {
        const row = raw as { stockId?: unknown; quantityPerUnit?: unknown; recipeUnit?: unknown };
        const sid = typeof row.stockId === 'string' ? row.stockId.trim() : '';
        const qty = Number(row.quantityPerUnit);
        if (!sid || !Number.isFinite(qty) || qty <= 0) continue;
        const stock = await restaurantRepository.findStockById(sid, rid, trx);
        if (!stock) {
          throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
        }
        const rawUnit =
          typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
            ? row.recipeUnit.trim().slice(0, 24)
            : null;
        cleanMap.set(sid, { quantityPerUnit: roundStockQty(qty), recipeUnit: rawUnit });
      }
      if (cleanMap.size > 0) {
        await restaurantRepository.replaceMenuItemRecipe(
          rid,
          createdId,
          Array.from(cleanMap.entries()).map(([sid, val]) => ({
            stockId: sid,
            quantityPerUnit: val.quantityPerUnit,
            recipeUnit: val.recipeUnit,
          })),
          trx,
        );
      }
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_CREATED',
      targetType: 'MENU_ITEM',
      targetId: createdId,
      details: `${name.trim()} (${roundedPrice} FCFA)`,
    });

    return createdId;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId: id });
  if (tracking) {
    broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: id });
  }
  return id;
}

export async function addMenuItemStock(
  auth: AuthContext,
  itemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const qty = roundStockQty(Number(body?.quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AppError(400, 'La quantité à ajouter doit être positive.');
  }
  const reason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 240)
      : 'Réapprovisionnement catalogue';

  const result = await withTransaction(async (trx) => {
    const updated = await restaurantRepository.adjustMenuItemCommercialStock(
      {
        rid,
        itemId,
        delta: qty,
        reason,
        movementType: 'PURCHASE',
        userId: auth.userId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_RESTOCKED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: `+${qty} (${updated.stockQuantity}) · ${reason}`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
  return result;
}

export async function adjustMenuItemStock(
  auth: AuthContext,
  itemId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const rawDelta =
    body?.quantityDelta !== undefined
      ? Number(body.quantityDelta)
      : body?.direction === 'OUT'
        ? -Math.abs(Number(body?.quantity))
        : Math.abs(Number(body?.quantity));
  const delta = roundStockQty(rawDelta);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new AppError(400, 'Variation de stock non nulle requise.');
  }
  const reason =
    typeof body?.reason === 'string' && body.reason.trim().length >= 2
      ? body.reason.trim().slice(0, 240)
      : '';
  if (!reason) {
    throw new AppError(400, 'Motif d’ajustement requis.');
  }

  const result = await withTransaction(async (trx) => {
    const updated = await restaurantRepository.adjustMenuItemCommercialStock(
      {
        rid,
        itemId,
        delta,
        reason,
        movementType: delta > 0 ? 'IN' : 'OUT',
        userId: auth.userId,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_STOCK_ADJUSTED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: `${delta > 0 ? `+${delta}` : delta} -> ${updated.stockQuantity} · ${reason}`,
    });

    return updated;
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
  return result;
}

export async function updateMenuItem(
  rid: string,
  itemId: string,
  body: Record<string, unknown>,
) {
  const existing = await restaurantRepository.findMenuItemById(itemId, rid);
  if (!existing) {
    throw new AppError(404, 'Article introuvable.');
  }

  const {
    categoryId,
    available,
    priceXof,
    costPriceXof,
    costXof,
    name,
    description,
    imageUrl,
    sortOrder,
    stockTrackingEnabled,
    stockQuantity,
    stockMinQuantity,
    options,
    optionGroups,
    recipeLines,
  } = body || {};

  let validatedCategoryId: string | undefined;
  let nextCategoryStation: string | undefined;
  if (typeof categoryId === 'string' && categoryId.trim()) {
    const cat = await restaurantRepository.findCategory(categoryId.trim(), rid);
    if (!cat) {
      throw new AppError(404, 'Catégorie introuvable.');
    }
    validatedCategoryId = categoryId.trim();
    nextCategoryStation = cat.station;
  }

  const hasImageUrl =
    body !== null &&
    typeof body === 'object' &&
    Object.prototype.hasOwnProperty.call(body, 'imageUrl');

  const resolvedCost =
    costPriceXof !== undefined &&
    Number.isFinite(Number(costPriceXof)) &&
    Number(costPriceXof) >= 0
      ? Math.round(Number(costPriceXof))
      : costXof !== undefined &&
          Number.isFinite(Number(costXof)) &&
          Number(costXof) >= 0
        ? Math.round(Number(costXof))
        : undefined;

  const cleanName =
    typeof name === 'string' && name.trim().length >= 2 ? name.trim() : undefined;
  const cleanStockTracking =
    typeof stockTrackingEnabled === 'boolean' ? stockTrackingEnabled : undefined;
  const cleanStockQty =
    stockQuantity !== undefined &&
    stockQuantity !== null &&
    Number.isFinite(Number(stockQuantity)) &&
    Number(stockQuantity) >= 0
      ? roundStockQty(Number(stockQuantity))
      : undefined;
  const cleanStockMin =
    stockMinQuantity !== undefined &&
    Number.isFinite(Number(stockMinQuantity)) &&
    Number(stockMinQuantity) >= 0
      ? roundStockQty(Number(stockMinQuantity))
      : undefined;

  await withTransaction(async (trx) => {
    let ensuredStockId: string | undefined;
    const willTrack =
      cleanStockTracking !== undefined
        ? cleanStockTracking
        : Boolean(existing.stock_tracking_enabled);

    if (willTrack && !existing.stock_id) {
      const cat = validatedCategoryId
        ? { station: nextCategoryStation || 'KITCHEN' }
        : await restaurantRepository.findCategory(existing.category_id, rid, trx);
      ensuredStockId = await restaurantRepository.createProductStockForMenuItem(
        {
          rid,
          name: cleanName ?? existing.name,
          station: cat?.station === 'BAR' ? 'BAR' : 'KITCHEN',
          quantity: cleanStockQty ?? Number(existing.stock_quantity || 0),
          minThreshold: cleanStockMin ?? Number(existing.stock_min_quantity || 0),
          unitCostXof: resolvedCost ?? Number(existing.cost_price_xof || 0),
          userId: null,
        },
        trx,
      );
    } else if (existing.stock_id && willTrack) {
      await restaurantRepository.syncProductStockMetadata(
        existing.stock_id,
        rid,
        {
          name: cleanName,
          quantity: cleanStockQty,
          minThreshold: cleanStockMin,
          unitCostXof: resolvedCost,
        },
        trx,
      );
    }

    await restaurantRepository.updateMenuItem(
      itemId,
      rid,
      {
        categoryId: validatedCategoryId,
        available: typeof available === 'boolean' ? available : undefined,
        priceXof:
          priceXof !== undefined && Number.isFinite(Number(priceXof)) && Number(priceXof) >= 0
            ? Math.round(Number(priceXof))
            : undefined,
        costPriceXof: resolvedCost,
        name: cleanName,
        description: typeof description === 'string' ? description.trim() : undefined,
        imageUrl: hasImageUrl ? sanitizeMenuItemImageUrl(imageUrl) : undefined,
        sortOrder:
          sortOrder !== undefined && Number.isFinite(Number(sortOrder))
            ? Math.max(0, Math.round(Number(sortOrder)))
            : undefined,
        stockTrackingEnabled: cleanStockTracking,
        stockQuantity: cleanStockQty,
        stockMinQuantity: cleanStockMin,
        stockId: ensuredStockId,
        optionsJson: Array.isArray(options)
          ? JSON.stringify(sanitizeMenuOptions(options))
          : undefined,
        optionGroupsJson: Array.isArray(optionGroups)
          ? JSON.stringify(sanitizeOptionGroups(optionGroups))
          : undefined,
      },
      trx,
    );

    if (Array.isArray(recipeLines)) {
      const cleanMap = new Map<string, { quantityPerUnit: number; recipeUnit?: string | null }>();
      for (const raw of recipeLines) {
        const row = raw as { stockId?: unknown; quantityPerUnit?: unknown; recipeUnit?: unknown };
        const sid = typeof row.stockId === 'string' ? row.stockId.trim() : '';
        const qty = Number(row.quantityPerUnit);
        if (!sid || !Number.isFinite(qty) || qty <= 0) continue;
        const stock = await restaurantRepository.findStockById(sid, rid, trx);
        if (!stock) {
          throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
        }
        const rawUnit =
          typeof row.recipeUnit === 'string' && row.recipeUnit.trim()
            ? row.recipeUnit.trim().slice(0, 24)
            : null;
        cleanMap.set(sid, { quantityPerUnit: roundStockQty(qty), recipeUnit: rawUnit });
      }
      await restaurantRepository.replaceMenuItemRecipe(
        rid,
        itemId,
        Array.from(cleanMap.entries()).map(([sid, val]) => ({
          stockId: sid,
          quantityPerUnit: val.quantityPerUnit,
          recipeUnit: val.recipeUnit,
        })),
        trx,
      );
    }
  });

  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
  broadcastRestaurantEvent(rid, 'stock:updated', { menuItemId: itemId });
}

export async function deleteMenuItem(auth: AuthContext, itemId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findMenuItemById(itemId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Article introuvable.');
    }
    const refCount = await restaurantRepository.countOrderReferencesForMenuItem(itemId, trx);
    if (refCount > 0) {
      throw new AppError(
        409,
        'Cet article est lié à des commandes existantes ; désactivez sa disponibilité plutôt que de le supprimer.',
      );
    }
    await restaurantRepository.deleteMenuItem(itemId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'MENU_ITEM_DELETED',
      targetType: 'MENU_ITEM',
      targetId: itemId,
      details: existing.name,
    });
  });
  broadcastRestaurantEvent(rid, 'menu:updated', { itemId });
}
