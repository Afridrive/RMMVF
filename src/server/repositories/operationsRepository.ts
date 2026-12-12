import type { Knex } from 'knex';
import { generateId } from '../db.ts';
import { getDbClientType } from '../knex.ts';
import { AppError } from '../services/errors.ts';
import { BaseRepository, createScopedRepositoryProxy } from './BaseRepository.ts';
import type {
  B2bInvoice,
  CashRegisterSession,
  CustomerReview,
  InventoryCount,
  MenuCombo,
  PaymentMethod,
  Promotion,
  RegisterDailySummary,
  RegisterGlobalSummary,
  RevenueCalendarDay,
  RevenueCalendarDayPayment,
  RevenueCalendarResponse,
  StaffShift,
  StaffTimeClock,
  TableCall,
} from '../../types/index.ts';
import { mapPromotionRow } from '../services/pricingEngine.ts';

export class OperationsRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'restaurants', tenantColumn: 'restaurant_id' });
  }

  // ── 1. Combos / Formules ─────────────────────────────────────────────────
  async findCombos(
    rid: string,
    onlyActive = false,
    trx?: Knex | Knex.Transaction,
  ): Promise<MenuCombo[]> {
    const qb = this.kx(trx)('menu_combos')
      .select('*')
      .where('restaurant_id', rid);
    if (onlyActive) {
      qb.andWhere('active', 1);
    }
    const rows = (await qb
      .orderBy('is_daily_special', 'desc')
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      name: String(r.name),
      description: String(r.description || ''),
      priceXof: Number(r.price_xof),
      imageUrl: r.image_url ? String(r.image_url) : null,
      isDailySpecial: Boolean(r.is_daily_special),
      active: Boolean(r.active),
      items: JSON.parse(String(r.items_json || '[]')),
      createdAt: String(r.created_at),
    }));
  }

  async findComboById(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<MenuCombo | null> {
    const r = (await this.kx(trx)('menu_combos')
      .select('*')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      name: String(r.name),
      description: String(r.description || ''),
      priceXof: Number(r.price_xof),
      imageUrl: r.image_url ? String(r.image_url) : null,
      isDailySpecial: Boolean(r.is_daily_special),
      active: Boolean(r.active),
      items: JSON.parse(String(r.items_json || '[]')),
      createdAt: String(r.created_at),
    };
  }

  async createCombo(
    params: {
      rid: string;
      name: string;
      description: string;
      priceXof: number;
      imageUrl: string | null;
      isDailySpecial: boolean;
      active?: boolean;
      items: Array<{ label: string; quantity: number; menuItemId?: string }>;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const id = generateId('cmb');
    await this.kx(trx)('menu_combos').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      description: params.description,
      price_xof: params.priceXof,
      image_url: params.imageUrl,
      is_daily_special: params.isDailySpecial ? 1 : 0,
      items_json: JSON.stringify(params.items),
      active: params.active === false ? 0 : 1,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async updateCombo(
    id: string,
    rid: string,
    updates: {
      name?: string;
      description?: string;
      priceXof?: number;
      imageUrl?: string | null;
      isDailySpecial?: boolean;
      active?: boolean;
      items?: Array<{ label: string; quantity: number; menuItemId?: string }>;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.description !== undefined) patch.description = updates.description;
    if (updates.priceXof !== undefined) patch.price_xof = updates.priceXof;
    if (updates.imageUrl !== undefined) patch.image_url = updates.imageUrl;
    if (typeof updates.isDailySpecial === 'boolean') {
      patch.is_daily_special = updates.isDailySpecial ? 1 : 0;
    }
    if (typeof updates.active === 'boolean') {
      patch.active = updates.active ? 1 : 0;
    }
    if (updates.items !== undefined) {
      patch.items_json = JSON.stringify(updates.items);
    }
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('menu_combos')
        .where({ id, restaurant_id: rid })
        .update(patch);
    }
  }

  async deleteCombo(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('menu_combos').where({ id, restaurant_id: rid }).del(),
    );
  }

  // ── 2. Promotions & Happy Hour ───────────────────────────────────────────
  async findPromotions(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<Promotion[]> {
    const rows = (await this.kx(trx)('promotions')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    return rows.map(mapPromotionRow);
  }

  async createPromotion(
    params: {
      rid: string;
      name: string;
      code: string | null;
      promoType: 'HAPPY_HOUR' | 'PROMO_CODE';
      discountType: 'PERCENT' | 'FIXED_XOF';
      discountValue: number;
      minOrderXof: number;
      days: number[];
      startTime: string;
      endTime: string;
      categoryId: string | null;
      maxUses: number | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const id = generateId('prm');
    await this.kx(trx)('promotions').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      code: params.code,
      promo_type: params.promoType,
      discount_type: params.discountType,
      discount_value: params.discountValue,
      min_order_xof: params.minOrderXof,
      days_json: JSON.stringify(params.days),
      start_time: params.startTime,
      end_time: params.endTime,
      category_id: params.categoryId,
      max_uses: params.maxUses,
      uses_count: 0,
      active: 1,
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async updatePromotion(
    id: string,
    rid: string,
    updates: {
      name?: string;
      active?: boolean;
      discountValue?: number;
      startTime?: string;
      endTime?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (typeof updates.active === 'boolean') patch.active = updates.active ? 1 : 0;
    if (updates.discountValue !== undefined) patch.discount_value = updates.discountValue;
    if (updates.startTime !== undefined) patch.start_time = updates.startTime;
    if (updates.endTime !== undefined) patch.end_time = updates.endTime;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('promotions')
        .where({ id, restaurant_id: rid })
        .update(patch);
    }
  }

  async deletePromotion(
    id: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('promotions').where({ id, restaurant_id: rid }).del(),
    );
  }

  // ── 3. Cash Register & Z-Reports ─────────────────────────────────────────
  private mapRegisterRow(r: Record<string, unknown>): CashRegisterSession {
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      zNumber: String(r.z_number || ''),
      openedByUserId: r.opened_by_user_id ? String(r.opened_by_user_id) : null,
      openedByName: String(r.opened_by_name),
      openingFloatXof: Number(r.opening_float_xof || 0),
      openedAt: String(r.opened_at),
      closedByUserId: r.closed_by_user_id ? String(r.closed_by_user_id) : null,
      closedByName: r.closed_by_name ? String(r.closed_by_name) : null,
      closedAt: r.closed_at ? String(r.closed_at) : null,
      status: r.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
      expectedCashXof: Number(r.expected_cash_xof || 0),
      expectedMobileXof: Number(r.expected_mobile_xof || 0),
      expectedCardXof: Number(r.expected_card_xof || 0),
      countedCashXof: Number(r.counted_cash_xof || 0),
      countedMobileXof: Number(r.counted_mobile_xof || 0),
      countedCardXof: Number(r.counted_card_xof || 0),
      varianceXof: Number(r.variance_xof || 0),
      totalSalesXof: Number(r.total_sales_xof || 0),
      refundsXof: Number(r.refunds_xof || 0),
      ordersCount: Number(r.orders_count || 0),
      notes: String(r.notes || ''),
    };
  }

  async findOpenRegister(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession | null> {
    const conn = this.kx(trx);
    const qb = conn('cash_register_sessions')
      .select('*')
      .where({ restaurant_id: rid, status: 'OPEN' })
      .orderBy('opened_at', 'desc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as Record<string, unknown> | undefined;
    return row ? this.mapRegisterRow(row) : null;
  }

  async findClosedRegisters(
    rid: string,
    limit = 30,
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession[]> {
    const rows = (await this.kx(trx)('cash_register_sessions')
      .select('*')
      .where({ restaurant_id: rid, status: 'CLOSED' })
      .orderBy('closed_at', 'desc')
      .limit(limit)) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRegisterRow(r));
  }

  async computeRegisterLiveTotals(
    rid: string,
    sinceIso: string,
    openingFloatXof: number,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    // Collections belong to the session in which the payment was recorded.
    // Refunds belong to the session in which the refund actually occurred.
    const payRows = (await conn('payments')
      .select(
        'method',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
      )
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .andWhereRaw('COALESCE(CASE WHEN provider = 'POS' THEN created_at ELSE confirmed_at END, created_at) >= ?', [sinceIso])
      .groupBy('method')) as Array<{
      method: string;
      total: number | string;
    }>;

    let cashSales = 0;
    let mobileSales = 0;
    let cardSales = 0;
    for (const row of payRows) {
      const amount = Number(row.total || 0);
      if (row.method === 'CASH') cashSales += amount;
      else if (row.method === 'CARD') cardSales += amount;
      else mobileSales += amount;
    }

    const refundRows = (await conn('payment_refunds as pr')
      .join('payments as p', function () {
        this.on('p.id', '=', 'pr.payment_id').andOn(
          'p.restaurant_id',
          '=',
          'pr.restaurant_id',
        );
      })
      .select(
        'p.method',
        conn.raw('COALESCE(SUM(pr.amount_xof), 0) as total'),
      )
      .where('pr.restaurant_id', rid)
      .andWhere('pr.created_at', '>=', sinceIso)
      .groupBy('p.method')) as Array<{
      method: string;
      total: number | string;
    }>;

    let cashRefunds = 0;
    let mobileRefunds = 0;
    let cardRefunds = 0;
    let totalRefunds = 0;
    for (const row of refundRows) {
      const amount = Number(row.total || 0);
      totalRefunds += amount;
      if (row.method === 'CASH') cashRefunds += amount;
      else if (row.method === 'CARD') cardRefunds += amount;
      else mobileRefunds += amount;
    }

    const ordersRow = await conn('orders')
      .where('restaurant_id', rid)
      .andWhere('created_at', '>=', sinceIso)
      .andWhereNot('status', 'CANCELLED')
      .count<{ c: string | number }>('* as c')
      .first();

    return {
      expectedCashXof: openingFloatXof + cashSales - cashRefunds,
      expectedMobileXof: mobileSales - mobileRefunds,
      expectedCardXof: cardSales - cardRefunds,
      totalSalesXof: cashSales + mobileSales + cardSales,
      refundsXof: totalRefunds,
      ordersCount: Number(ordersRow?.c || 0),
    };
  }

  async computeDailyAndGlobalRevenue(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<{
    dailySummary: RegisterDailySummary;
    globalSummary: RegisterGlobalSummary;
  }> {
    const conn = this.kx(trx);
    const todayDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Abidjan',
    }).format(new Date());

    const dailyPayRows = (await conn('payments')
      .select(
        'method',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .whereRaw('substr(COALESCE(CASE WHEN provider = 'POS' THEN created_at ELSE confirmed_at END, created_at), 1, 10) = ?', [todayDate])
      .groupBy('method')) as Array<{
      method: string;
      total: number | string;
      cnt: number | string;
    }>;

    let dailyCash = 0;
    let dailyMobile = 0;
    let dailyCard = 0;
    let dailyPaymentsCount = 0;
    for (const row of dailyPayRows) {
      const amount = Number(row.total || 0);
      dailyPaymentsCount += Number(row.cnt || 0);
      if (row.method === 'CASH') dailyCash += amount;
      else if (row.method === 'CARD') dailyCard += amount;
      else dailyMobile += amount;
    }

    const dailyRefundRow = await conn('payment_refunds')
      .where('restaurant_id', rid)
      .whereRaw('substr(created_at, 1, 10) = ?', [todayDate])
      .sum({ total: 'amount_xof' })
      .first() as { total: number | string | null } | undefined;
    const dailyRefunds = Number(dailyRefundRow?.total || 0);

    const dailyOrdersRow = (await conn('orders')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as c'),
      )
      .where('restaurant_id', rid)
      .whereRaw('substr(created_at, 1, 10) = ?', [todayDate])
      .andWhereNot('status', 'CANCELLED')
      .first()) as unknown as { sales_xof: number | string; c: number | string };

    const dailyCollected = dailyCash + dailyMobile + dailyCard;

    const globalPayRows = (await conn('payments')
      .select(
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])) as unknown as Array<{
      total: number | string;
      cnt: number | string;
    }>;

    const globalCollected = globalPayRows.reduce(
      (sum, row) => sum + Number(row.total || 0),
      0,
    );
    const globalPaymentsCount = globalPayRows.reduce(
      (sum, row) => sum + Number(row.cnt || 0),
      0,
    );
    const globalRefundRow = await conn('payment_refunds')
      .where('restaurant_id', rid)
      .sum({ total: 'amount_xof' })
      .first() as { total: number | string | null } | undefined;
    const globalRefunds = Number(globalRefundRow?.total || 0);

    const globalOrdersRow = (await conn('orders')
      .select(
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as c'),
      )
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .first()) as unknown as { sales_xof: number | string; c: number | string };

    return {
      dailySummary: {
        date: todayDate,
        collectedXof: dailyCollected,
        refundsXof: dailyRefunds,
        netCollectedXof: dailyCollected - dailyRefunds,
        cashXof: dailyCash,
        mobileXof: dailyMobile,
        cardXof: dailyCard,
        salesXof: Number(dailyOrdersRow?.sales_xof || 0),
        ordersCount: Number(dailyOrdersRow?.c || 0),
        paymentsCount: dailyPaymentsCount,
      },
      globalSummary: {
        collectedXof: globalCollected,
        refundsXof: globalRefunds,
        netCollectedXof: globalCollected - globalRefunds,
        salesXof: Number(globalOrdersRow?.sales_xof || 0),
        ordersCount: Number(globalOrdersRow?.c || 0),
        paymentsCount: globalPaymentsCount,
      },
    };
  }

  async findRevenueCalendarMonth(
    rid: string,
    yearMonth: string,
    selectedDay: string | null = null,
    trx?: Knex | Knex.Transaction,
  ): Promise<RevenueCalendarResponse> {
    const conn = this.kx(trx);

    const payRows = (await conn('payments')
      .select(
        conn.raw('substr(COALESCE(CASE WHEN provider = 'POS' THEN created_at ELSE confirmed_at END, created_at), 1, 10) as day'),
        'method',
        conn.raw('COALESCE(SUM(amount_xof), 0) as total'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .whereIn('status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
      .whereRaw('substr(COALESCE(CASE WHEN provider = 'POS' THEN created_at ELSE confirmed_at END, created_at), 1, 7) = ?', [yearMonth])
      .groupByRaw('substr(COALESCE(CASE WHEN provider = 'POS' THEN created_at ELSE confirmed_at END, created_at), 1, 10), method')) as Array<{
      day: string;
      method: string;
      total: number | string;
      cnt: number | string;
    }>;

    const refundRows = (await conn('payment_refunds as pr')
      .join('payments as p', function () {
        this.on('p.id', '=', 'pr.payment_id').andOn(
          'p.restaurant_id',
          '=',
          'pr.restaurant_id',
        );
      })
      .select(
        conn.raw('substr(pr.created_at, 1, 10) as day'),
        conn.raw('COALESCE(SUM(pr.amount_xof), 0) as total'),
      )
      .where('pr.restaurant_id', rid)
      .whereRaw('substr(pr.created_at, 1, 7) = ?', [yearMonth])
      .groupByRaw('substr(pr.created_at, 1, 10)')) as Array<{
      day: string;
      total: number | string;
    }>;

    const orderRows = (await conn('orders')
      .select(
        conn.raw('substr(created_at, 1, 10) as day'),
        conn.raw('COALESCE(SUM(total_xof), 0) as sales_xof'),
        conn.raw('COUNT(*) as cnt'),
      )
      .where('restaurant_id', rid)
      .andWhereNot('status', 'CANCELLED')
      .whereRaw('substr(created_at, 1, 7) = ?', [yearMonth])
      .groupByRaw('substr(created_at, 1, 10)')) as Array<{
      day: string;
      sales_xof: number | string;
      cnt: number | string;
    }>;

    const byDay = new Map<string, RevenueCalendarDay>();
    const ensureDay = (date: string): RevenueCalendarDay => {
      let existing = byDay.get(date);
      if (!existing) {
        existing = {
          date,
          collectedXof: 0,
          refundsXof: 0,
          netXof: 0,
          cashXof: 0,
          mobileXof: 0,
          cardXof: 0,
          ordersSalesXof: 0,
          ordersCount: 0,
          paymentsCount: 0,
        };
        byDay.set(date, existing);
      }
      return existing;
    };

    // Keep the original collection on the payment date, even if it is refunded later.
    for (const row of payRows) {
      const entry = ensureDay(String(row.day));
      const amount = Number(row.total || 0);
      entry.collectedXof += amount;
      entry.paymentsCount += Number(row.cnt || 0);
      if (row.method === 'CASH') entry.cashXof += amount;
      else if (row.method === 'CARD') entry.cardXof += amount;
      else entry.mobileXof += amount;
    }

    // Attribute each refund to the date on which the refund was actually recorded.
    for (const row of refundRows) {
      const entry = ensureDay(String(row.day));
      entry.refundsXof += Number(row.total || 0);
    }

    for (const row of orderRows) {
      const entry = ensureDay(String(row.day));
      entry.ordersSalesXof = Number(row.sales_xof || 0);
      entry.ordersCount = Number(row.cnt || 0);
    }

    const days = Array.from(byDay.values())
      .map((day) => ({ ...day, netXof: day.collectedXof - day.refundsXof }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const monthTotalCollectedXof = days.reduce((sum, day) => sum + day.collectedXof, 0);
    const monthTotalRefundsXof = days.reduce((sum, day) => sum + day.refundsXof, 0);
    const monthOrdersCount = days.reduce((sum, day) => sum + day.ordersCount, 0);
    const monthPaymentsCount = days.reduce((sum, day) => sum + day.paymentsCount, 0);

    let dayPayments: RevenueCalendarDayPayment[] = [];
    if (selectedDay) {
      const rawPayments = (await conn('payments as p')
        .leftJoin('orders as o', function () {
          this.on('o.id', '=', 'p.order_id').andOn(
            'o.restaurant_id',
            '=',
            'p.restaurant_id',
          );
        })
        .leftJoin('dining_tables as dt', function () {
          this.on('dt.id', '=', 'o.table_id').andOn(
            'dt.restaurant_id',
            '=',
            'p.restaurant_id',
          );
        })
        .select(
          'p.id',
          'p.order_id as orderId',
          conn.raw("COALESCE(o.order_number, '—') as \"orderNumber\""),
          conn.raw("COALESCE(o.customer_name, 'Client') as \"customerName\""),
          'dt.label as tableLabel',
          'p.amount_xof as amountXof',
          'p.method',
          'p.status',
          'p.reference',
          conn.raw('COALESCE(CASE WHEN p.provider = 'POS' THEN p.created_at ELSE p.confirmed_at END, p.created_at) as "createdAt"'),
        )
        .where('p.restaurant_id', rid)
        .whereIn('p.status', ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
        .whereRaw('substr(COALESCE(CASE WHEN p.provider = 'POS' THEN p.created_at ELSE p.confirmed_at END, p.created_at), 1, 10) = ?', [selectedDay])
        .orderByRaw('COALESCE(CASE WHEN p.provider = 'POS' THEN p.created_at ELSE p.confirmed_at END, p.created_at) DESC')) as Array<Record<string, unknown>>;

      dayPayments = rawPayments.map((row) => ({
        id: String(row.id),
        orderId: String(row.orderId || ''),
        orderNumber: String(row.orderNumber || '—'),
        customerName: String(row.customerName || 'Client'),
        tableLabel: row.tableLabel ? String(row.tableLabel) : null,
        amountXof: Number(row.amountXof || 0),
        method: String(row.method || 'CASH') as PaymentMethod,
        status: String(row.status || 'PAID') as RevenueCalendarDayPayment['status'],
        reference: String(row.reference || ''),
        createdAt: String(row.createdAt),
      }));
    }

    return {
      month: yearMonth,
      monthTotalCollectedXof,
      monthTotalRefundsXof,
      monthNetXof: monthTotalCollectedXof - monthTotalRefundsXof,
      monthOrdersCount,
      monthPaymentsCount,
      days,
      selectedDay,
      dayPayments,
    };
  }

  async openRegisterSession(
    params: {
      rid: string;
      userId: string;
      userName: string;
      openingFloatXof: number;
      notes: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession> {
    const id = generateId('reg');
    const now = new Date().toISOString();
    await this.kx(trx)('cash_register_sessions').insert({
      id,
      restaurant_id: params.rid,
      z_number: '',
      opened_by_user_id: params.userId,
      opened_by_name: params.userName,
      opening_float_xof: params.openingFloatXof,
      opened_at: now,
      status: 'OPEN',
      notes: params.notes,
    });
    const session = await this.findOpenRegister(params.rid, trx);
    return session!;
  }

  async closeRegisterSession(
    params: {
      id: string;
      rid: string;
      zNumber: string;
      userId: string;
      userName: string;
      expectedCashXof: number;
      expectedMobileXof: number;
      expectedCardXof: number;
      countedCashXof: number;
      countedMobileXof: number;
      countedCardXof: number;
      varianceXof: number;
      totalSalesXof: number;
      refundsXof: number;
      ordersCount: number;
      notes: string;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<CashRegisterSession> {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const updated = Number(
      await conn('cash_register_sessions')
        .where({ id: params.id, restaurant_id: params.rid, status: 'OPEN' })
        .update({
          status: 'CLOSED',
          z_number: params.zNumber,
          closed_by_user_id: params.userId,
          closed_by_name: params.userName,
          closed_at: now,
          expected_cash_xof: params.expectedCashXof,
          expected_mobile_xof: params.expectedMobileXof,
          expected_card_xof: params.expectedCardXof,
          counted_cash_xof: params.countedCashXof,
          counted_mobile_xof: params.countedMobileXof,
          counted_card_xof: params.countedCardXof,
          variance_xof: params.varianceXof,
          total_sales_xof: params.totalSalesXof,
          refunds_xof: params.refundsXof,
          orders_count: params.ordersCount,
          notes: params.notes,
        }),
    );
    if (updated === 0) {
      throw new AppError(409, 'Cette session de caisse vient déjà d’être clôturée.');
    }
    const row = (await conn('cash_register_sessions')
      .select('*')
      .where({ id: params.id, restaurant_id: params.rid })
      .first()) as Record<string, unknown>;
    return this.mapRegisterRow(row);
  }

  // ── 4. Table Calls (Appeler serveur / Addition) ──────────────────────────
  async findTableCalls(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<TableCall[]> {
    const rows = (await this.kx(trx)('table_calls')
      .select('*')
      .where('restaurant_id', rid)
      .orderByRaw("CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END")
      .orderBy('created_at', 'desc')
      .limit(50)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      tableId: String(r.table_id),
      tableLabel: String(r.table_label),
      callType: r.call_type === 'BILL' ? 'BILL' : 'WAITER',
      note: String(r.note || ''),
      status: r.status === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'PENDING',
      acknowledgedByName: r.acknowledged_by_name ? String(r.acknowledged_by_name) : null,
      acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  async acknowledgeTableCall(
    id: string,
    rid: string,
    userName: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const now = new Date().toISOString();
    return Number(
      await this.kx(trx)('table_calls')
        .where({ id, restaurant_id: rid })
        .update({
          status: 'ACKNOWLEDGED',
          acknowledged_by_name: userName,
          acknowledged_at: now,
        }),
    );
  }

  // ── 5. Loyalty History & Adjustment ──────────────────────────────────────
  async findLoyaltyTransactions(
    rid: string,
    customerId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return await this.kx(trx)('loyalty_transactions')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'customer_id as customerId',
        'order_id as orderId',
        'points_delta as pointsDelta',
        'reason',
        'created_at as createdAt',
      )
      .where({ restaurant_id: rid, customer_id: customerId })
      .orderBy('created_at', 'desc')
      .limit(50);
  }

  // ── 6. Customer Reviews ──────────────────────────────────────────────────
  async findCustomerReviews(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<CustomerReview[]> {
    const rows = (await this.kx(trx)('customer_reviews')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const rating = Number(r.rating);
      return {
        id: String(r.id),
        restaurantId: String(r.restaurant_id),
        orderId: r.order_id ? String(r.order_id) : null,
        orderNumber: String(r.order_number || ''),
        tableLabel: String(r.table_label || ''),
        customerName: String(r.customer_name || 'Client'),
        rating,
        serviceRating: Number(r.service_rating || rating),
        foodRating: Number(r.food_rating || rating),
        speedRating: Number(r.speed_rating || rating),
        waiterName: String(r.waiter_name || ''),
        channel: String(r.channel || 'QR_ORDER'),
        comment: String(r.comment || ''),
        reply: String(r.reply || ''),
        createdAt: String(r.created_at),
      };
    });
  }

  async replyToReview(
    id: string,
    rid: string,
    reply: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    return Number(
      await this.kx(trx)('customer_reviews')
        .where({ id, restaurant_id: rid })
        .update({ reply }),
    );
  }

  // ── 7. Inventory Counts & Waste ──────────────────────────────────────────
  async findInventoryCounts(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<InventoryCount[]> {
    const conn = this.kx(trx);
    const headers = (await conn('inventory_counts')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(30)) as Array<Record<string, unknown>>;

    if (headers.length === 0) return [];

    const headerIds = headers.map((h) => String(h.id));
    const allLines = (await conn('inventory_count_lines as l')
      .leftJoin('stocks as s', 's.id', 'l.stock_id')
      .select(
        'l.id',
        'l.inventory_count_id as inventoryCountId',
        'l.stock_id as stockId',
        'l.stock_name as stockName',
        conn.raw("COALESCE(s.stock_section, 'KITCHEN') as \"stockSection\""),
        'l.unit',
        'l.expected_qty as expectedQty',
        'l.counted_qty as countedQty',
        'l.variance_qty as varianceQty',
        'l.unit_cost_xof as unitCostXof',
        'l.variance_xof as varianceXof',
      )
      .whereIn('l.inventory_count_id', headerIds)
      .orderBy('l.stock_name', 'asc')) as Array<Record<string, unknown>>;

    const linesByHeader = new Map<string, InventoryCount['lines']>();
    for (const line of allLines) {
      const hid = String(line.inventoryCountId);
      const bucket = linesByHeader.get(hid) || [];
      bucket.push(line as unknown as InventoryCount['lines'][number]);
      linesByHeader.set(hid, bucket);
    }

    return headers.map((h) => ({
      id: String(h.id),
      restaurantId: String(h.restaurant_id),
      title: String(h.title),
      stockSection:
        h.stock_section === 'KITCHEN' || h.stock_section === 'BEVERAGE'
          ? h.stock_section
          : 'ALL',
      status: 'VALIDATED',
      notes: String(h.notes || ''),
      totalVarianceXof: Number(h.total_variance_xof || 0),
      createdByName: String(h.created_by_name || ''),
      validatedAt: h.validated_at ? String(h.validated_at) : null,
      createdAt: String(h.created_at),
      lines: linesByHeader.get(String(h.id)) || [],
    }));
  }

  // ── 8. Staff Shifts & PIN Time Clock ─────────────────────────────────────
  async findStaffShifts(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<StaffShift[]> {
    return (await this.kx(trx)('staff_shifts')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'user_id as userId',
        'staff_name as staffName',
        'role',
        'shift_date as shiftDate',
        'start_time as startTime',
        'end_time as endTime',
        'notes',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('shift_date', 'desc')
      .orderBy('start_time', 'asc')
      .limit(120)) as StaffShift[];
  }

  async findStaffTimeClocks(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<StaffTimeClock[]> {
    return (await this.kx(trx)('staff_time_clocks')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'user_id as userId',
        'staff_name as staffName',
        'role',
        'clock_in_at as clockInAt',
        'clock_out_at as clockOutAt',
        'duration_minutes as durationMinutes',
        'notes',
      )
      .where('restaurant_id', rid)
      .orderBy('clock_in_at', 'desc')
      .limit(120)) as StaffTimeClock[];
  }

  // ── 9. B2B Proforma & Invoices ───────────────────────────────────────────
  private mapB2bInvoiceRow(r: Record<string, unknown>): B2bInvoice {
    return {
      id: String(r.id),
      restaurantId: String(r.restaurant_id),
      invoiceNumber: String(r.invoice_number),
      docType: r.doc_type === 'INVOICE' ? 'INVOICE' : 'PROFORMA',
      clientName: String(r.client_name),
      clientCompany: String(r.client_company || ''),
      clientTaxId: String(r.client_tax_id || ''),
      clientEmail: String(r.client_email || ''),
      clientPhone: String(r.client_phone || ''),
      clientAddress: String(r.client_address || ''),
      items: JSON.parse(String(r.items_json || '[]')),
      subtotalHtXof: Number(r.subtotal_ht_xof || 0),
      taxRatePercent: Number(r.tax_rate_percent || 18),
      taxXof: Number(r.tax_xof || 0),
      totalTtcXof: Number(r.total_ttc_xof || 0),
      status: String(r.status || 'DRAFT') as B2bInvoice['status'],
      dueDate: r.due_date ? String(r.due_date) : null,
      notes: String(r.notes || ''),
      convertedInvoiceId: r.converted_invoice_id
        ? String(r.converted_invoice_id)
        : null,
      sourceProformaId: r.source_proforma_id
        ? String(r.source_proforma_id)
        : null,
      createdAt: String(r.created_at),
    };
  }

  async findB2bInvoices(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<B2bInvoice[]> {
    const rows = (await this.kx(trx)('b2b_invoices')
      .select('*')
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapB2bInvoiceRow(r));
  }

  async findB2bInvoiceById(
    rid: string,
    id: string,
    trx?: Knex | Knex.Transaction,
    lockForUpdate = false,
  ): Promise<B2bInvoice | undefined> {
    const conn = this.kx(trx);
    const qb = conn('b2b_invoices')
      .select('*')
      .where({ id, restaurant_id: rid });
    if (lockForUpdate && trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as Record<string, unknown> | undefined;
    return row ? this.mapB2bInvoiceRow(row) : undefined;
  }
}

export const operationsRepository = createScopedRepositoryProxy(new OperationsRepository());
