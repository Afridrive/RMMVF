import { withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import { escapeCsvCell, parseDateFilter } from './shared.ts';
import { autoPostOperationalSourceInTx } from './accountingService.ts';
import { recordTreasuryMovementTx } from './managementService.ts';

export async function getFinanceSummary(
  rid: string,
  query?: { startDate?: unknown; endDate?: unknown },
) {
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);
  const {
    sales,
    todayDate,
    todaySales,
    todayPayments,
    cogsRow,
    refundsXof,
    salesRefundsXof,
    expenses,
    byMethod,
  } = await restaurantRepository.findFinanceSummary(rid, startDate, endDate);
  const totalExpenses = expenses.reduce((acc, e) => acc + Number(e.amountXof || 0), 0);
  const grossSalesXof = Number(sales.gross_sales);
  const netSalesXof = grossSalesXof - Number(salesRefundsXof || 0);
  const cogsXof = Number(cogsRow.total_cogs);
  return {
    period: {
      startDate: startDate || null,
      endDate: endDate || null,
    },
    summary: {
      grossSalesXof,
      salesRefundsXof: Number(salesRefundsXof || 0),
      netSalesXof,
      refundsXof: Number(refundsXof || 0),
      collectedXof: Number(sales.collected),
      taxCollectedXof: Number(sales.total_tax),
      cogsXof,
      cogsEstimatedLegacyLines: Number(cogsRow.estimated_legacy_lines || 0),
      expensesXof: totalExpenses,
      netEstimatedMarginXof: netSalesXof - cogsXof - totalExpenses,
    },
    today: {
      date: todayDate,
      revenueXof: Number(todaySales.revenue_xof),
      collectedXof: Number(todayPayments.collected_xof),
      ordersCount: Number(todaySales.orders_count),
      avgBasketXof: Math.round(Number(todaySales.avg_basket)),
    },
    expenses,
    byMethod,
  };
}

export async function createExpense(
  ridOrAuth: string | AuthContext,
  body: Record<string, unknown>,
) {
  const rid = typeof ridOrAuth === 'string' ? ridOrAuth : ridOrAuth.restaurantId!;
  const actorUserId = typeof ridOrAuth === 'string' ? null : ridOrAuth.userId;
  const {
    category,
    description,
    label,
    amountXof,
    expenseDate,
    spentAt,
    treasuryAccountId,
    paymentMethod,
    supplierId,
    chargeType,
    status,
    reference,
    notes,
  } = body || {};
  const resolvedDescription =
    typeof description === 'string' && description.trim()
      ? description.trim()
      : typeof label === 'string' && label.trim()
        ? label.trim()
        : '';
  const resolvedCategory =
    typeof category === 'string' && category.trim() ? category.trim() : 'AUTRES';
  const resolvedDate =
    typeof expenseDate === 'string' && expenseDate.trim()
      ? expenseDate.trim()
      : typeof spentAt === 'string' && spentAt.trim()
        ? spentAt.trim()
        : undefined;
  const resolvedChargeType = chargeType === 'FIXED' ? 'FIXED' : 'VARIABLE';
  const resolvedStatus = status === 'PENDING' ? 'PENDING' : 'PAID';
  const resolvedPaymentMethod =
    typeof paymentMethod === 'string' && paymentMethod.trim()
      ? paymentMethod.trim().toUpperCase()
      : 'CASH';
  const resolvedTreasuryId =
    typeof treasuryAccountId === 'string' && treasuryAccountId.trim()
      ? treasuryAccountId.trim()
      : null;
  const resolvedSupplierId =
    typeof supplierId === 'string' && supplierId.trim() ? supplierId.trim() : null;
  const resolvedReference =
    typeof reference === 'string' ? reference.trim().slice(0, 80) : '';
  const resolvedNotes = typeof notes === 'string' ? notes.trim().slice(0, 400) : '';

  if (
    !resolvedDescription ||
    !Number.isFinite(Number(amountXof)) ||
    Number(amountXof) <= 0
  ) {
    throw new AppError(400, 'Dépense invalide.');
  }
  const cleanAmount = Math.round(Number(amountXof));

  return withTransaction(async (trx) => {
    let finalTreasuryId = resolvedTreasuryId;
    if (finalTreasuryId) {
      const trAcc = await trx('treasury_accounts')
        .select('id')
        .where({ id: finalTreasuryId, restaurant_id: rid })
        .first();
      if (!trAcc) {
        throw new AppError(404, 'Compte de trésorerie introuvable.');
      }
    }
    if (resolvedSupplierId) {
      const sup = await trx('suppliers')
        .select('id')
        .where({ id: resolvedSupplierId, restaurant_id: rid })
        .first();
      if (!sup) {
        throw new AppError(404, 'Fournisseur introuvable.');
      }
    }

    const expenseId = await restaurantRepository.createExpense(
      {
        rid,
        category: resolvedCategory,
        description: resolvedDescription,
        amountXof: cleanAmount,
        expenseDate: resolvedDate,
        treasuryAccountId: finalTreasuryId,
        paymentMethod: resolvedPaymentMethod,
        supplierId: resolvedSupplierId,
        chargeType: resolvedChargeType,
        status: resolvedStatus,
        reference: resolvedReference,
        notes: resolvedNotes,
      },
      trx,
    );

    if (resolvedStatus === 'PAID') {
      const mv = await recordTreasuryMovementTx(
        {
          rid,
          treasuryAccountId: finalTreasuryId,
          paymentMethod: resolvedPaymentMethod,
          direction: 'OUT',
          amountXof: cleanAmount,
          category: 'EXPENSE',
          label: `Charge · ${resolvedDescription}`,
          reference: resolvedReference || resolvedCategory,
          sourceType: 'EXPENSE',
          sourceId: expenseId,
          createdByUserId: actorUserId,
          movementDate: resolvedDate,
        },
        trx,
      );
      if (!finalTreasuryId) {
        await trx('expenses')
          .where({ id: expenseId, restaurant_id: rid })
          .update({ treasury_account_id: mv.accountId });
      }
    }

    await autoPostOperationalSourceInTx(
      {
        rid,
        actorUserId,
        sourceType: 'EXPENSE',
        sourceId: expenseId,
      },
      trx,
    );

    return expenseId;
  });
}

export async function updateExpense(
  ridOrAuth: string | AuthContext,
  expenseId: string,
  body: Record<string, unknown>,
) {
  const rid = typeof ridOrAuth === 'string' ? ridOrAuth : ridOrAuth.restaurantId!;
  const actorUserId = typeof ridOrAuth === 'string' ? null : ridOrAuth.userId;

  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findExpenseById(expenseId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Dépense introuvable.');
    }
    const {
      category,
      description,
      label,
      amountXof,
      expenseDate,
      spentAt,
      treasuryAccountId,
      paymentMethod,
      supplierId,
      chargeType,
      status,
      reference,
      notes,
    } = body || {};
    if (
      amountXof !== undefined &&
      (!Number.isFinite(Number(amountXof)) || Number(amountXof) <= 0)
    ) {
      throw new AppError(400, 'Montant de dépense invalide.');
    }
    const resolvedDescription =
      typeof description === 'string' && description.trim()
        ? description.trim()
        : typeof label === 'string' && label.trim()
          ? label.trim()
          : undefined;
    const resolvedDate =
      typeof expenseDate === 'string' && expenseDate.trim()
        ? expenseDate.trim()
        : typeof spentAt === 'string' && spentAt.trim()
          ? spentAt.trim()
          : undefined;

    const nextStatus =
      status === 'PAID' || status === 'PENDING' ? status : undefined;
    const nextTreasuryId =
      treasuryAccountId === null
        ? null
        : typeof treasuryAccountId === 'string' && treasuryAccountId.trim()
          ? treasuryAccountId.trim()
          : undefined;

    await restaurantRepository.updateExpense(
      expenseId,
      rid,
      {
        category: typeof category === 'string' && category.trim() ? category.trim() : undefined,
        description: resolvedDescription,
        amountXof: amountXof !== undefined ? Math.round(Number(amountXof)) : undefined,
        expenseDate: resolvedDate,
        treasuryAccountId: nextTreasuryId,
        paymentMethod:
          typeof paymentMethod === 'string' && paymentMethod.trim()
            ? paymentMethod.trim().toUpperCase()
            : undefined,
        supplierId:
          supplierId === null
            ? null
            : typeof supplierId === 'string' && supplierId.trim()
              ? supplierId.trim()
              : undefined,
        chargeType:
          chargeType === 'FIXED' || chargeType === 'VARIABLE' ? chargeType : undefined,
        status: nextStatus,
        reference:
          typeof reference === 'string' ? reference.trim().slice(0, 80) : undefined,
        notes: typeof notes === 'string' ? notes.trim().slice(0, 400) : undefined,
      },
      trx,
    );

    // If transitioning from PENDING to PAID, settle from treasury
    if (existing.status === 'PENDING' && nextStatus === 'PAID' && !existing.purchaseOrderId) {
      const settledAmount =
        amountXof !== undefined ? Math.round(Number(amountXof)) : Number(existing.amountXof);
      const settledMethod =
        typeof paymentMethod === 'string' && paymentMethod.trim()
          ? paymentMethod.trim().toUpperCase()
          : existing.paymentMethod || 'CASH';
      const mv = await recordTreasuryMovementTx(
        {
          rid,
          treasuryAccountId:
            nextTreasuryId !== undefined ? nextTreasuryId : existing.treasuryAccountId,
          paymentMethod: settledMethod,
          direction: 'OUT',
          amountXof: settledAmount,
          category: 'EXPENSE',
          label: `Règlement charge · ${resolvedDescription || existing.description}`,
          reference:
            typeof reference === 'string' ? reference.trim() : existing.reference || '',
          sourceType: 'EXPENSE',
          sourceId: expenseId,
          createdByUserId: actorUserId,
          movementDate: resolvedDate || existing.expenseDate,
        },
        trx,
      );
      await trx('expenses')
        .where({ id: expenseId, restaurant_id: rid })
        .update({ treasury_account_id: mv.accountId });
    }
  });
}

export async function deleteExpense(auth: AuthContext, expenseId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findExpenseById(expenseId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Dépense introuvable.');
    }
    // Reverse treasury movement if this expense previously debited a wallet
    const prevMvs = (await trx('treasury_movements')
      .select('id', 'treasury_account_id', 'amount_xof', 'direction')
      .where({ restaurant_id: rid, source_type: 'EXPENSE', source_id: expenseId })) as Array<{
      id: string;
      treasury_account_id: string;
      amount_xof: number;
      direction: string;
    }>;
    for (const mv of prevMvs) {
      const reverseDelta = mv.direction === 'OUT' ? Number(mv.amount_xof) : -Number(mv.amount_xof);
      await trx('treasury_accounts')
        .where({ id: mv.treasury_account_id, restaurant_id: rid })
        .update({
          balance_xof: trx.raw('balance_xof + ?', [reverseDelta]),
          updated_at: new Date().toISOString(),
        });
      await trx('treasury_movements').where({ id: mv.id, restaurant_id: rid }).del();
    }

    await restaurantRepository.deleteExpense(expenseId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'EXPENSE_DELETED',
      targetType: 'EXPENSE',
      targetId: expenseId,
    });
  });
}

export async function exportOrdersCsv(
  rid: string,
  query?: { startDate?: unknown; endDate?: unknown },
): Promise<string> {
  const startDate = parseDateFilter(query?.startDate);
  const endDate = parseDateFilter(query?.endDate);
  const rows = await restaurantRepository.findOrdersForCsvExport(rid, startDate, endDate);
  const header =
    'Numero,Type,Client,Telephone,Statut,Remise_FCFA,Livraison_FCFA,Total_FCFA,Paye_FCFA,Date';
  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.order_number),
      escapeCsvCell(r.order_type),
      escapeCsvCell(r.customer_name),
      escapeCsvCell(r.customer_phone || ''),
      escapeCsvCell(r.status),
      Number(r.discount_xof || 0),
      Number(r.delivery_fee_xof || 0),
      Number(r.total_xof || 0),
      Number(r.paid_xof || 0),
      escapeCsvCell(r.created_at),
    ].join(','),
  );
  return `\uFEFF${[header, ...lines].join('\n')}`;
}
