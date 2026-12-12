import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  Object.assign(headers, options.headers || {});
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawText: text };
  }
  return { status: response.status, data };
}

let prevEncryptionKey: string | undefined;

test.before(async () => {
  prevEncryptionKey = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (prevEncryptionKey === undefined) {
    delete process.env.APP_ENCRYPTION_KEY;
  } else {
    process.env.APP_ENCRYPTION_KEY = prevEncryptionKey;
  }
});

async function loginAs(email: string, password = 'RestoMax2026!') {
  const res = await req('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  return String(res.data.token);
}

test('1. Treasury default wallets, manual movement, inter-account transfer & SYSCOHADA TR posting', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const initRes = await req('/api/restaurant/management/treasury', { token });
  assert.equal(initRes.status, 200);
  const accounts = initRes.data.accounts as Array<{
    id: string;
    code: string;
    balanceXof: number;
    syscohadaCode: string;
  }>;
  const codes = accounts.map((a) => a.code);
  assert.ok(codes.includes('CASH_MAIN'));
  assert.ok(codes.includes('SAFE'));
  assert.ok(codes.includes('BANK_MAIN'));
  assert.ok(codes.includes('MOBILE_MONEY'));

  const cashAcc = accounts.find((a) => a.code === 'CASH_MAIN')!;
  const safeAcc = accounts.find((a) => a.code === 'SAFE')!;
  const cashBefore = cashAcc.balanceXof;
  const safeBefore = safeAcc.balanceXof;

  const manualIn = await req('/api/restaurant/management/treasury/movements', {
    method: 'POST',
    token,
    body: {
      treasuryAccountId: cashAcc.id,
      direction: 'IN',
      amountXof: 50000,
      category: 'MANUAL',
      label: 'Apport fonds de caisse test',
      reference: 'MAN-001',
    },
  });
  assert.equal(manualIn.status, 201);

  const transferRes = await req('/api/restaurant/management/treasury/transfer', {
    method: 'POST',
    token,
    body: {
      fromAccountId: cashAcc.id,
      toAccountId: safeAcc.id,
      amountXof: 20000,
      reference: 'VIR-TEST-01',
      notes: 'Remise au coffre',
    },
  });
  assert.equal(transferRes.status, 201);
  const transferPairId = String(transferRes.data.transferPairId);

  const afterRes = await req('/api/restaurant/management/treasury', { token });
  assert.equal(afterRes.status, 200);
  const afterAccounts = afterRes.data.accounts as Array<{ id: string; balanceXof: number }>;
  const cashAfter = afterAccounts.find((a) => a.id === cashAcc.id)!.balanceXof;
  const safeAfter = afterAccounts.find((a) => a.id === safeAcc.id)!.balanceXof;
  assert.equal(cashAfter, cashBefore + 50000 - 20000);
  assert.equal(safeAfter, safeBefore + 20000);

  const db = getKnex();
  const trEntry = (await db('accounting_entries')
    .where({ source_type: 'TREASURY_TRANSFER', source_id: transferPairId })
    .first()) as { id: string; journal_code: string; total_debit_xof: number; total_credit_xof: number } | undefined;
  assert.ok(trEntry, 'Expected SYSCOHADA TR entry for treasury transfer');
  assert.equal(trEntry.journal_code, 'TR');
  assert.equal(Number(trEntry.total_debit_xof), 20000);
  assert.equal(Number(trEntry.total_credit_xof), 20000);
});

test('1b. Cash register enforces one open session and closes a consistent Z report', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const opened = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token,
    body: { openingFloatXof: 5000, notes: 'Ouverture caisse test' },
  });
  assert.equal(opened.status, 201, JSON.stringify(opened.data));
  const activeSession = opened.data.session as { id: string; status: string };
  assert.ok(activeSession.id);
  assert.equal(activeSession.status, 'OPEN');

  const duplicateOpen = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token,
    body: { openingFloatXof: 1000 },
  });
  assert.equal(duplicateOpen.status, 409);

  const closed = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token,
    body: { countedCashXof: 5000, countedMobileXof: 0, countedCardXof: 0 },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  const report = closed.data.report as { id: string; status: string; expectedCashXof: number; varianceXof: number; zNumber: string };
  assert.equal(report.status, 'CLOSED');
  assert.equal(report.expectedCashXof, 5000);
  assert.equal(report.varianceXof, 0);
  assert.ok(String(report.zNumber).startsWith('Z-'));

  const state = await req('/api/restaurant/pos/register', { token });
  assert.equal(state.status, 200);
  assert.equal(state.data.activeSession, null);
  assert.ok(
    (state.data.zReports as Array<{ id: string }>).some((report) => report.id === activeSession.id),
  );
});


test('1c. Online payment is attributed to the cash session and revenue day when it is confirmed', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');
  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const items = menuRes.data.items as Array<{ id: string; priceXof: number; available: boolean }>;
  const dish = items.find((item) => item.available && item.priceXof >= 1000) || items[0];
  assert.ok(dish);

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Client paiement différé caisse',
      items: [{ menuItemId: dish.id, quantity: 1 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.data.order as { id: string; totalXof: number };
  const amountXof = Math.max(1, Math.floor(Number(order.totalXof) / 2));
  const db = getKnex();
  const restaurant = await db('restaurants')
    .where({ slug: 'le-sillage-lagune' })
    .first('id') as { id: string } | undefined;
  const restaurantId = String(restaurant?.id || '');
  assert.ok(restaurantId);

  const paymentId = 'pay_register_delayed_confirmation_001';
  const checkoutCreatedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await db('payments').insert({
    id: paymentId,
    restaurant_id: restaurantId,
    order_id: order.id,
    amount_xof: amountXof,
    method: 'WAVE',
    status: 'PENDING',
    mode: 'LIVE',
    reference: 'WAVE-DELAYED-REGISTER-TEST',
    idempotency_key: null,
    created_by_user_id: null,
    created_at: checkoutCreatedAt,
    currency: 'XOF',
    provider: 'WAVE',
    provider_token: 'cos_delayed_register_test',
    checkout_url: 'https://pay.wave.com/c/cos_delayed_register_test',
    refunded_amount_xof: 0,
    refund_reason: '',
    confirmed_at: null,
    updated_at: checkoutCreatedAt,
  });

  const opened = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token,
    body: { openingFloatXof: 0 },
  });
  assert.equal(opened.status, 201, JSON.stringify(opened.data));
  const beforeConfirmation = await req('/api/restaurant/pos/register', { token });
  const beforeDailySummary = beforeConfirmation.data.dailySummary as { mobileXof: number };

  const confirmedAt = new Date().toISOString();
  await db('payments')
    .where({ id: paymentId, restaurant_id: restaurantId })
    .update({ status: 'PAID', confirmed_at: confirmedAt, updated_at: confirmedAt });

  const state = await req('/api/restaurant/pos/register', { token });
  assert.equal(state.status, 200);
  const liveTotals = state.data.liveTotals as { expectedMobileXof: number };
  const dailySummary = state.data.dailySummary as { mobileXof: number };
  assert.equal(liveTotals.expectedMobileXof, amountXof);
  assert.equal(dailySummary.mobileXof, beforeDailySummary.mobileXof + amountXof);
  const calendar = state.data.calendar as {
    dayPayments: Array<{ id: string; amountXof: number; createdAt: string }>;
  };
  const dayPayment = calendar.dayPayments.find((payment) => payment.id === paymentId);
  assert.ok(dayPayment);
  assert.equal(dayPayment.amountXof, amountXof);
  assert.equal(dayPayment.createdAt, confirmedAt);

  const closed = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token,
    body: { countedMobileXof: amountXof },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  assert.equal((closed.data.report as { expectedMobileXof: number }).expectedMobileXof, amountXof);
});

test('2. POS order -> split payment (CASH + WAVE) -> auto Treasury IN & SYSCOHADA -> refund -> Treasury OUT', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const items = menuRes.data.items as Array<{ id: string; priceXof: number; available: boolean }>;
  const dish = items.find((i) => i.available && i.priceXof >= 1000) || items[0];
  assert.ok(dish);

  const treasBeforeRes = await req('/api/restaurant/management/treasury', { token });
  const accBefore = treasBeforeRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  const cashBefore = accBefore.find((a) => a.code === 'CASH_MAIN')!.balanceXof;
  const momoBefore = accBefore.find((a) => a.code === 'MOBILE_MONEY')!.balanceXof;

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Client Integration POS',
      items: [{ menuItemId: dish.id, quantity: 2 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const createdOrder = orderRes.data.order as { id: string; totalXof: number };
  const orderId = String(createdOrder.id);
  const totalXof = Number(createdOrder.totalXof);
  assert.ok(totalXof > 0);

  const cashPart = Math.floor(totalXof / 2);
  const wavePart = totalXof - cashPart;

  const payRes = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token,
    body: {
      payments: [
        { method: 'CASH', amountXof: cashPart },
        { method: 'WAVE', amountXof: wavePart },
      ],
    },
  });
  assert.equal(payRes.status, 201);

  const treasAfterPayRes = await req('/api/restaurant/management/treasury', { token });
  const accAfterPay = treasAfterPayRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  assert.equal(
    accAfterPay.find((a) => a.code === 'CASH_MAIN')!.balanceXof,
    cashBefore + cashPart,
  );
  assert.equal(
    accAfterPay.find((a) => a.code === 'MOBILE_MONEY')!.balanceXof,
    momoBefore + wavePart,
  );

  // Verify automatic SYSCOHADA order/payment journal entries
  const db = getKnex();
  const orderAccEntry = await db('accounting_entries')
    .where({ source_type: 'ORDER', source_id: orderId })
    .first();
  assert.ok(orderAccEntry, 'POS order payment must auto-post ORDER accounting entry');

  const paymentsRows = (await db('payments')
    .select('id', 'method', 'amount_xof')
    .where({ order_id: orderId })) as Array<{ id: string; method: string; amount_xof: number }>;
  assert.equal(paymentsRows.length, 2);

  const cashPayment = paymentsRows.find((p) => p.method === 'CASH')!;
  const refundRes = await req(`/api/restaurant/payments/${cashPayment.id}/refund`, {
    method: 'POST',
    token,
    body: { amountXof: cashPart, reason: 'Erreur encaissement test' },
  });
  assert.equal(refundRes.status, 200);

  const treasAfterRefundRes = await req('/api/restaurant/management/treasury', { token });
  const accAfterRefund = treasAfterRefundRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  assert.equal(
    accAfterRefund.find((a) => a.code === 'CASH_MAIN')!.balanceXof,
    cashBefore,
  );
});

test('3. Structured Expense: PAID debits selected wallet immediately; PENDING waits until PAID', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const bankAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'BANK_MAIN',
  )!;
  const bankBefore = bankAcc.balanceXof;

  const today = new Date().toISOString().slice(0, 10);

  // 1) Immediate PAID FIXED expense from BANK_MAIN
  const expPaidRes = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Loyer',
      description: 'Loyer salle principale test',
      amountXof: 120000,
      expenseDate: today,
      treasuryAccountId: bankAcc.id,
      paymentMethod: 'CARD',
      chargeType: 'FIXED',
      status: 'PAID',
      reference: 'LOY-TEST',
    },
  });
  assert.equal(expPaidRes.status, 201);
  const expPaidId = String(expPaidRes.data.id);

  // 2) PENDING VARIABLE expense from BANK_MAIN -> should NOT debit yet
  const expPendingRes = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Énergie & Eau',
      description: 'Facture CIE en attente',
      amountXof: 35000,
      expenseDate: today,
      treasuryAccountId: bankAcc.id,
      paymentMethod: 'CARD',
      chargeType: 'VARIABLE',
      status: 'PENDING',
    },
  });
  assert.equal(expPendingRes.status, 201);
  const expPendingId = String(expPendingRes.data.id);

  const treasMid = await req('/api/restaurant/management/treasury', { token });
  const bankMid = (treasMid.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === bankAcc.id,
  )!.balanceXof;
  assert.equal(bankMid, bankBefore - 120000);

  // Verify immediate accounting entry for paid expense
  const db = getKnex();
  const expAcc = await db('accounting_entries')
    .where({ source_type: 'EXPENSE', source_id: expPaidId })
    .first();
  assert.ok(expAcc, 'Paid expense must auto-post accounting entry');

  // Now mark pending expense as PAID -> debits BANK_MAIN
  const patchPaidRes = await req(`/api/restaurant/expenses/${expPendingId}`, {
    method: 'PATCH',
    token,
    body: { status: 'PAID' },
  });
  assert.equal(patchPaidRes.status, 200);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const bankAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === bankAcc.id,
  )!.balanceXof;
  assert.equal(bankAfter, bankBefore - 120000 - 35000);
});

test('4. Supplier payments: partial settlement, idempotent replay, concurrency & atomic treasury linkage', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const stockCreate = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Huile végétale test intégration',
      unit: 'L',
      quantity: 5,
      minThreshold: 2,
      unitCostXof: 1200,
      supplierName: 'Marché Pro CI',
    },
  });
  assert.equal(stockCreate.status, 201);
  const stockId = String(stockCreate.data.id);

  const supCreate = await req('/api/restaurant/management/suppliers', {
    method: 'POST',
    token,
    body: {
      name: 'Marché Pro CI',
      contactName: 'Koffi Yao',
      phone: '+2250708091011',
      category: 'ALIMENTAIRE',
      paymentTermsDays: 30,
    },
  });
  assert.equal(supCreate.status, 201);
  const supplierId = String((supCreate.data.supplier as { id: string }).id);

  const poCreate = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierId,
      supplierName: 'Marché Pro CI',
      status: 'ORDERED',
      items: [{ stockId, quantity: 10, unitCostXof: 1200 }],
    },
  });
  assert.equal(poCreate.status, 201);
  const poId = String((poCreate.data.purchaseOrder as { id: string }).id);

  const poReceive = await req(`/api/restaurant/purchase-orders/${poId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'RECEIVED' },
  });
  assert.equal(poReceive.status, 200);

  const stocksAfter = await req('/api/restaurant/stocks', { token });
  const updatedStock = (stocksAfter.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === stockId,
  )!;
  assert.equal(updatedStock.quantity, 15);

  const supListBeforePay = await req('/api/restaurant/management/suppliers', { token });
  assert.equal(supListBeforePay.status, 200);
  const unpaidBefore = supListBeforePay.data.unpaidPurchaseOrders as Array<{
    id: string;
    remainingXof: number;
  }>;
  assert.equal(unpaidBefore.find((p) => p.id === poId)?.remainingXof, 12000);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const cashAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;

  const firstPaymentBody = {
    idempotencyKey: 'supplier-payment-po-00000001',
    purchaseOrderId: poId,
    supplierId,
    treasuryAccountId: cashAcc.id,
    paymentMethod: 'CASH',
    amountXof: 5000,
    reference: 'REG-MP-01',
  };
  const firstPayment = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: firstPaymentBody,
  });
  assert.equal(firstPayment.status, 201);
  const firstPaymentId = String(firstPayment.data.id);

  // Same key + same payload must replay the original result, not debit again.
  const replay = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: firstPaymentBody,
  });
  assert.equal(replay.status, 201);
  assert.equal(String(replay.data.id), firstPaymentId);
  assert.equal(replay.data.idempotentReplay, true);

  // Reusing the key with a different amount must be rejected.
  const conflictingReplay = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: { ...firstPaymentBody, amountXof: 6000 },
  });
  assert.equal(conflictingReplay.status, 409);

  const db = getKnex();
  const firstPaymentRows = await db('supplier_payments')
    .where({ purchase_order_id: poId, idempotency_key: firstPaymentBody.idempotencyKey });
  assert.equal(firstPaymentRows.length, 1);
  const firstMovementRows = await db('treasury_movements')
    .where({ source_type: 'SUPPLIER_PAYMENT', source_id: firstPaymentId });
  assert.equal(firstMovementRows.length, 1);

  const supListAfterFirst = await req('/api/restaurant/management/suppliers', { token });
  const unpaidAfterFirst = supListAfterFirst.data.unpaidPurchaseOrders as Array<{
    id: string;
    remainingXof: number;
  }>;
  assert.equal(unpaidAfterFirst.find((p) => p.id === poId)?.remainingXof, 7000);

  // Two different payments race on the same PO. Only one 5,000 FCFA payment
  // may succeed because the remaining balance after the first payment is 7,000.
  const concurrentBodies = [
    {
      idempotencyKey: 'supplier-payment-race-000001',
      purchaseOrderId: poId,
      supplierId,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      amountXof: 5000,
      reference: 'REG-MP-RACE-A',
    },
    {
      idempotencyKey: 'supplier-payment-race-000002',
      purchaseOrderId: poId,
      supplierId,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      amountXof: 5000,
      reference: 'REG-MP-RACE-B',
    },
  ];
  const concurrentResults = await Promise.all(
    concurrentBodies.map((body) =>
      req('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        token,
        body,
      }),
    ),
  );
  const successfulConcurrent = concurrentResults.filter((result) => result.status === 201);
  const rejectedConcurrent = concurrentResults.filter((result) => result.status !== 201);
  assert.equal(successfulConcurrent.length, 1);
  assert.equal(rejectedConcurrent.length, 1);
  assert.ok([400, 409].includes(rejectedConcurrent[0].status));

  const concurrentPaymentId = String(successfulConcurrent[0].data.id);
  const supListAfterRace = await req('/api/restaurant/management/suppliers', { token });
  const unpaidAfterRace = supListAfterRace.data.unpaidPurchaseOrders as Array<{
    id: string;
    remainingXof: number;
  }>;
  assert.equal(unpaidAfterRace.find((p) => p.id === poId)?.remainingXof, 2000);

  const finalPayment = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: {
      idempotencyKey: 'supplier-payment-po-final-0001',
      purchaseOrderId: poId,
      supplierId,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      amountXof: 2000,
      reference: 'REG-MP-FINAL',
    },
  });
  assert.equal(finalPayment.status, 201);
  const finalPaymentId = String(finalPayment.data.id);

  const supListAfterFinal = await req('/api/restaurant/management/suppliers', { token });
  assert.ok(
    !(supListAfterFinal.data.unpaidPurchaseOrders as Array<{ id: string }>).some((p) => p.id === poId),
  );

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const cashAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === cashAcc.id,
  )!.balanceXof;
  assert.equal(cashAfter, cashAcc.balanceXof - 12000);

  const allPayments = await db('supplier_payments')
    .select('id', 'amount_xof')
    .where({ purchase_order_id: poId });
  assert.equal(allPayments.length, 3);
  assert.equal(
    allPayments.reduce((sum, row) => sum + Number(row.amount_xof || 0), 0),
    12000,
  );

  const paymentIds = [firstPaymentId, concurrentPaymentId, finalPaymentId];
  const linkedMovements = await db('treasury_movements')
    .where({ source_type: 'SUPPLIER_PAYMENT' })
    .whereIn('source_id', paymentIds);
  assert.equal(linkedMovements.length, 3);

  const accountingEntries = await db('accounting_entries')
    .select('source_id', 'total_debit_xof', 'total_credit_xof')
    .where({ source_type: 'SUPPLIER_PAYMENT' })
    .whereIn('source_id', paymentIds);
  assert.equal(accountingEntries.length, 3);
  for (const entry of accountingEntries as Array<{
    source_id: string;
    total_debit_xof: number;
    total_credit_xof: number;
  }>) {
    assert.equal(
      Number(entry.total_debit_xof),
      Number(entry.total_credit_xof),
      `Supplier payment ${entry.source_id} must produce a balanced accounting entry`,
    );
  }
});
test('5. Payroll: staff compensation + clock-in/out -> generate payroll -> pay -> Treasury & SYSCOHADA 661', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const staffRes = await req('/api/restaurant/staff', { token });
  assert.equal(staffRes.status, 200);
  const members = staffRes.data.staff as Array<{
    id: string;
    user_id?: string;
    userId?: string;
    role: string;
    status: string;
  }>;
  const waiter = members.find((m) => m.role === 'WAITER' && m.status === 'ACTIVE')!;
  assert.ok(waiter);
  const waiterUserId = String(waiter.user_id || waiter.userId);

  // Set waiter PIN & compensation
  const compUpdate = await req(`/api/restaurant/staff/${waiter.id}`, {
    method: 'PATCH',
    token,
    body: {
      pin: '4321',
      employmentType: 'HYBRID',
      baseSalaryXof: 80000,
      hourlyRateXof: 1500,
      defaultBonusXof: 10000,
    },
  });
  assert.equal(compUpdate.status, 200);

  // Clock IN and OUT via PIN endpoint (or insert completed clock duration to test exact hours calc)
  const clockIn = await req('/api/restaurant/shifts/clock', {
    method: 'POST',
    token,
    body: { userId: waiterUserId, pin: '4321', action: 'IN' },
  });
  assert.equal(clockIn.status, 200);

  const clockOut = await req('/api/restaurant/shifts/clock', {
    method: 'POST',
    token,
    body: { userId: waiterUserId, pin: '4321', action: 'OUT' },
  });
  assert.equal(clockOut.status, 200);

  const currentMonth = new Date().toISOString().slice(0, 7);
  const genRes = await req('/api/restaurant/management/payroll/generate', {
    method: 'POST',
    token,
    body: { periodMonth: currentMonth },
  });
  assert.equal(genRes.status, 200);
  assert.ok(Number(genRes.data.generatedCount) >= 1);

  const payrollList = await req(`/api/restaurant/management/payroll?periodMonth=${currentMonth}`, {
    token,
  });
  assert.equal(payrollList.status, 200);
  const entries = payrollList.data.entries as Array<{
    id: string;
    userId: string;
    baseAmountXof: number;
    bonusXof: number;
    netAmountXof: number;
    status: string;
  }>;
  const waiterEntry = entries.find((e) => e.userId === waiterUserId)!;
  assert.ok(waiterEntry);
  assert.equal(waiterEntry.baseAmountXof, 80000);
  assert.equal(waiterEntry.bonusXof, 10000);
  assert.ok(waiterEntry.netAmountXof >= 90000);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const cashAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;

  const payRes = await req(`/api/restaurant/management/payroll/${waiterEntry.id}/pay`, {
    method: 'POST',
    token,
    body: { treasuryAccountId: cashAcc.id, paymentMethod: 'CASH' },
  });
  assert.equal(payRes.status, 200);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const cashAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === cashAcc.id,
  )!.balanceXof;
  assert.equal(cashAfter, cashAcc.balanceXof - waiterEntry.netAmountXof);

  const db = getKnex();
  const payrollAcc = await db('accounting_entries')
    .where({ source_type: 'PAYROLL', source_id: waiterEntry.id })
    .first();
  assert.ok(payrollAcc, 'Paid payroll entry must auto-post PAYROLL accounting entry');
});

test('6. Customer credits: limit enforcement (409), CHARGE (411->701), REPAYMENT -> Treasury IN & balance 0', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const custRes = await req('/api/restaurant/customers', {
    method: 'POST',
    token,
    body: {
      fullName: 'VIP Entreprise Abidjan',
      phone: '+2250102030405',
      creditLimitXof: 25000,
    },
  });
  assert.equal(custRes.status, 201);
  const customerId = String(custRes.data.id);

  // Update credit limit to 30000
  const limitRes = await req(`/api/restaurant/management/customer-credits/${customerId}/limit`, {
    method: 'PATCH',
    token,
    body: { creditLimitXof: 30000 },
  });
  assert.equal(limitRes.status, 200);

  // Attempt charge over limit (35000 > 30000) -> 409 Conflict
  const overLimitRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 35000, notes: 'Dépassement test' },
    },
  );
  assert.equal(overLimitRes.status, 409);

  // Charge 25000 within limit
  const chargeRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 25000, reference: 'ARD-01', notes: 'Déjeuner équipe' },
    },
  );
  assert.equal(chargeRes.status, 201);
  assert.equal(chargeRes.data.balanceAfterXof, 25000);
  const chargeTxId = String(chargeRes.data.id);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const momoAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'MOBILE_MONEY',
  )!;

  // Repay 25000 via WAVE into MOBILE_MONEY
  const repayRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: {
        txType: 'REPAYMENT',
        amountXof: 25000,
        treasuryAccountId: momoAcc.id,
        paymentMethod: 'WAVE',
        reference: 'REG-ARD-01',
      },
    },
  );
  assert.equal(repayRes.status, 201);
  assert.equal(repayRes.data.balanceAfterXof, 0);
  const repayTxId = String(repayRes.data.id);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const momoAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === momoAcc.id,
  )!.balanceXof;
  assert.equal(momoAfter, momoAcc.balanceXof + 25000);

  const db = getKnex();
  const chargeAcc = await db('accounting_entries')
    .where({ source_type: 'CUSTOMER_CREDIT_TX', source_id: chargeTxId })
    .first();
  assert.ok(chargeAcc, 'Customer credit CHARGE must auto-post CUSTOMER_CREDIT_TX accounting entry');
  const repayAcc = await db('accounting_entries')
    .where({ source_type: 'CUSTOMER_CREDIT_TX', source_id: repayTxId })
    .first();
  assert.ok(repayAcc, 'Customer credit REPAYMENT must auto-post CUSTOMER_CREDIT_TX accounting entry');
});

test('7. Overview, profitability metrics, automated anomaly controls & financial settings', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  // Create customer credit near limit (95% of 10000) to trigger CUSTOMER_CREDIT anomaly
  const cAno = await req('/api/restaurant/customers', {
    method: 'POST',
    token,
    body: {
      fullName: 'Client Anomalie Plafond',
      phone: '+2250777889900',
      creditLimitXof: 10000,
    },
  });
  assert.equal(cAno.status, 201);
  await req(
    `/api/restaurant/management/customer-credits/${String(cAno.data.id)}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 9500, notes: 'Proche plafond' },
    },
  );

  const controlsRes = await req('/api/restaurant/management/controls', { token });
  assert.equal(controlsRes.status, 200);
  const anomalies = controlsRes.data.anomalies as Array<{ category: string; severity: string }>;
  assert.ok(Array.isArray(anomalies));
  assert.ok(anomalies.some((a) => a.category === 'CUSTOMER_CREDIT'));

  const settingsRes = await req('/api/restaurant/management/settings', { token });
  assert.equal(settingsRes.status, 200);
  assert.ok(settingsRes.data.settings);

  const patchSettingsRes = await req('/api/restaurant/management/settings', {
    method: 'PATCH',
    token,
    body: {
      autoAccountingSync: true,
      cashVarianceToleranceXof: 3000,
      defaultCustomerCreditLimitXof: 75000,
      defaultSupplierTermsDays: 20,
      payrollOvertimeMultiplier: 1.5,
      fiscalYearStartMonth: 1,
      taxRatePercent: 18,
      serviceFeePercent: 0,
    },
  });
  assert.equal(patchSettingsRes.status, 200);
  const savedSettings = patchSettingsRes.data.settings as {
    cashVarianceToleranceXof: number;
    defaultCustomerCreditLimitXof: number;
    payrollOvertimeMultiplier: number;
  };
  assert.equal(savedSettings.cashVarianceToleranceXof, 3000);
  assert.equal(savedSettings.defaultCustomerCreditLimitXof, 75000);
  assert.equal(savedSettings.payrollOvertimeMultiplier, 1.5);

  const overviewRes = await req('/api/restaurant/management/overview', { token });
  assert.equal(overviewRes.status, 200);
  const profit = overviewRes.data.profitability as {
    grossSalesXof: number;
    netSalesXof: number;
    grossMarginXof: number;
    operatingExpensesXof: number;
    payrollCostXof: number;
    netOperatingProfitXof: number;
  };
  assert.equal(typeof profit.grossSalesXof, 'number');
  assert.equal(typeof profit.operatingExpensesXof, 'number');
  assert.equal(typeof profit.payrollCostXof, 'number');
  assert.equal(typeof profit.netOperatingProfitXof, 'number');
  assert.equal(typeof overviewRes.data.treasuryTotalXof, 'number');
  assert.ok(profit.payrollCostXof > 0);
});

test('8. Strict RBAC & cross-tenant isolation on /management/*', async () => {
  const waiterToken = await loginAs('serveur@lesillage.ci');
  const cashierToken = await loginAs('caisse@lesillage.ci');
  const ownerToken = await loginAs('proprietaire@lesillage.ci');

  // WAITER and CASHIER must be denied 403 on financial overview, treasury & settings
  for (const deniedToken of [waiterToken, cashierToken]) {
    const ov = await req('/api/restaurant/management/overview', { token: deniedToken });
    assert.equal(ov.status, 403);
    const tr = await req('/api/restaurant/management/treasury', { token: deniedToken });
    assert.equal(tr.status, 403);
    const st = await req('/api/restaurant/management/settings', {
      method: 'PATCH',
      token: deniedToken,
      body: { cashVarianceToleranceXof: 99999 },
    });
    assert.equal(st.status, 403);
  }

  // Register a second isolated restaurant and attempt cross-tenant access to Le Sillage's treasury account
  const reg2 = await req('/api/auth/register-restaurant', {
    method: 'POST',
    body: {
      restaurantName: 'Maquis Isolé Test',
      city: 'Abidjan',
      ownerName: 'Gérant Isolé',
      email: `isole-${Date.now()}@test.ci`,
      password: 'Password123!',
      planCode: 'ESSENTIEL',
    },
  });
  assert.equal(reg2.status, 201);
  const tenant2Token = String(reg2.data.token);

  const ownerTreas = await req('/api/restaurant/management/treasury', { token: ownerToken });
  const tenant1AccountId = String((ownerTreas.data.accounts as Array<{ id: string }>)[0].id);

  const crossTenantMv = await req('/api/restaurant/management/treasury/movements', {
    method: 'POST',
    token: tenant2Token,
    body: {
      treasuryAccountId: tenant1AccountId,
      direction: 'OUT',
      amountXof: 1000,
      label: 'Tentative cross-tenant',
    },
  });
  assert.equal(crossTenantMv.status, 404);
});


test('9. Cash register Z report preserves counted variance, rejects double close and permits the next session', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const opened = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token,
    body: { openingFloatXof: 10000, notes: 'Test écart de caisse' },
  });
  assert.equal(opened.status, 201, JSON.stringify(opened.data));

  const closed = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token,
    body: { countedCashXof: 10500, countedMobileXof: 0, countedCardXof: 0 },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  const report = closed.data.report as {
    status: string;
    expectedCashXof: number;
    countedCashXof: number;
    varianceXof: number;
  };
  assert.equal(report.status, 'CLOSED');
  assert.equal(report.expectedCashXof, 10000);
  assert.equal(report.countedCashXof, 10500);
  assert.equal(report.varianceXof, 500);

  const duplicateClose = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token,
    body: { countedCashXof: 10500 },
  });
  assert.equal(duplicateClose.status, 404);

  const nextSession = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token,
    body: { openingFloatXof: 2000, notes: 'Session suivante après clôture' },
  });
  assert.equal(nextSession.status, 201, JSON.stringify(nextSession.data));

  const finalClose = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token,
    body: { countedCashXof: 2000 },
  });
  assert.equal(finalClose.status, 200, JSON.stringify(finalClose.data));
});

test('10. Cash register permissions follow the Owner, Manager, Cashier, Waiter and Kitchen/Bar role ceilings', async () => {
  const ownerToken = await loginAs('proprietaire@lesillage.ci');
  const suffix = Date.now();

  const managerCreated = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Manager test caisse',
      email: `manager-cash-${suffix}@restomax.test`,
      password: 'RestoMax2026!',
      role: 'MANAGER',
    },
  });
  assert.equal(managerCreated.status, 201, JSON.stringify(managerCreated.data));

  const kitchenCreated = await req('/api/restaurant/staff', {
    method: 'POST',
    token: ownerToken,
    body: {
      fullName: 'Cuisine test caisse',
      email: `kitchen-cash-${suffix}@restomax.test`,
      password: 'RestoMax2026!',
      role: 'KITCHEN_BAR',
    },
  });
  assert.equal(kitchenCreated.status, 201, JSON.stringify(kitchenCreated.data));

  const managerToken = await loginAs(`manager-cash-${suffix}@restomax.test`);
  const kitchenToken = await loginAs(`kitchen-cash-${suffix}@restomax.test`);
  const cashierToken = await loginAs('caisse@lesillage.ci');
  const waiterToken = await loginAs('serveur@lesillage.ci');

  for (const allowedToken of [ownerToken, managerToken, cashierToken, waiterToken]) {
    const state = await req('/api/restaurant/pos/register', { token: allowedToken });
    assert.equal(state.status, 200);
  }
  const kitchenState = await req('/api/restaurant/pos/register', { token: kitchenToken });
  assert.equal(kitchenState.status, 403);

  for (const deniedToken of [waiterToken, kitchenToken]) {
    const openDenied = await req('/api/restaurant/pos/register/open', {
      method: 'POST',
      token: deniedToken,
      body: { openingFloatXof: 0 },
    });
    assert.equal(openDenied.status, 403);
    const closeDenied = await req('/api/restaurant/pos/register/close', {
      method: 'POST',
      token: deniedToken,
      body: { countedCashXof: 0 },
    });
    assert.equal(closeDenied.status, 403);
  }

  const openedByCashier = await req('/api/restaurant/pos/register/open', {
    method: 'POST',
    token: cashierToken,
    body: { openingFloatXof: 3000 },
  });
  assert.equal(openedByCashier.status, 201, JSON.stringify(openedByCashier.data));

  const closedByManager = await req('/api/restaurant/pos/register/close', {
    method: 'POST',
    token: managerToken,
    body: { countedCashXof: 3000 },
  });
  assert.equal(closedByManager.status, 200, JSON.stringify(closedByManager.data));
});
