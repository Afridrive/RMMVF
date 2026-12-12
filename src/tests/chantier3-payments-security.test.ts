import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createExpressApp } from '../server/app.ts';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import {
  confirmUniversalPaymentSession,
  createUniversalOrderCheckout,
  verifyWaveWebhookSignature,
  isPaymentSimulationAllowed,
  resolvePaymentPlatformCredentials,
  signUniversalWebhookPayload,
} from '../server/services/paymentGatewayService.ts';

function withTempEnv(
  vars: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = vars[k];
    }
  }
  return Promise.resolve(fn()).finally(() => {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  });
}

function withMockedFetch(
  mockFn: typeof fetch,
  fn: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = mockFn;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
}

async function setupRestaurantWithItemAndTable(app: ReturnType<typeof createExpressApp>) {
  const reg = await request(app)
    .post('/api/auth/register-restaurant')
    .send({
      restaurantName: 'Chez Tantie Pay',
      city: 'Abidjan',
      ownerName: 'Awa Koné',
      email: 'awa.pay@tantie.ci',
      password: 'Password123!',
      planCode: 'ESSENTIEL',
    });
  assert.equal(reg.status, 201);
  const token = reg.body.token as string;
  const restaurantId = reg.body.user.restaurantId as string;
  const slug = reg.body.user.restaurantSlug as string;

  const menuRes = await request(app)
    .get('/api/restaurant/menu')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(menuRes.status, 200);
  const categoryId = menuRes.body.categories[0].id as string;

  const itemRes = await request(app)
    .post('/api/restaurant/menu/items')
    .set('Authorization', `Bearer ${token}`)
    .send({
      categoryId,
      name: 'Attiéké Poisson Braisé',
      priceXof: 5000,
      available: true,
    });
  assert.equal(itemRes.status, 201);
  const itemId = itemRes.body.id as string;

  const tablesRes = await request(app)
    .get('/api/restaurant/tables')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(tablesRes.status, 200);
  const tableId = tablesRes.body.tables[0].id as string;
  const qrToken = tablesRes.body.tables[0].qrToken as string;

  return { token, restaurantId, slug, itemId, tableId, qrToken };
}

test('Production payment gateway credentials always resolve to TEST even if LIVE is configured', async () => {
  await initTestDatabase(':memory:');
  try {
    await withTempEnv(
      {
        NODE_ENV: 'production',
        VERCEL: '1',
        PAYMENT_MODE: 'LIVE',
      },
      async () => {
        const credentials = await resolvePaymentPlatformCredentials();
        assert.equal(credentials.mode, 'TEST');
      },
    );
  } finally {
    await closeDatabase();
  }
});

test('1. Production forbids simulated payments and rejects pay_sim_* tokens', async () => {
  await withTempEnv(
    {
      NODE_ENV: 'production',
      VERCEL: undefined,
      ALLOW_SIMULATED_PAYMENTS: undefined,
      PAYMENT_PUBLIC_KEY: undefined,
      PAYMENT_SECRET_KEY: undefined,
      PAYMENT_WEBHOOK_SECRET: undefined,
    },
    async () => {
      assert.equal(isPaymentSimulationAllowed(), false);
      const confirmRes = await confirmUniversalPaymentSession('pay_sim_abcdef123456');
      assert.equal(confirmRes.completed, false);
      assert.equal(confirmRes.status, 'failed');
    },
  );

  await withTempEnv({ JWT_SECRET: 'b'.repeat(32) }, async () => {
    await initTestDatabase(':memory:');
    try {
      const app = createExpressApp();
      const { token, restaurantId, slug, itemId } = await setupRestaurantWithItemAndTable(app);

      await withTempEnv(
        {
          NODE_ENV: 'production',
          APP_URL: 'https://resto-max-bali-bd3e.vercel.app',
          JWT_SECRET: 'b'.repeat(32),
          ALLOW_SIMULATED_PAYMENTS: undefined,
          PAYMENT_PUBLIC_KEY: undefined,
          PAYMENT_SECRET_KEY: undefined,
          PAYMENT_WEBHOOK_SECRET: undefined,
        },
      async () => {
        // Subscription checkout must fail-closed (502) in production without gateway keys
        const subRes = await request(app)
          .post('/api/restaurant/subscription/checkout')
          .set('Authorization', `Bearer ${token}`)
          .send({
            planId: 'plan_pro',
            billingCycle: 'MONTHLY',
            paymentMethod: 'WAVE',
          });
        assert.equal(subRes.status, 502);

        // Storefront online payNow checkout must also fail-closed (502) with zero orders persisted
        const storeRes = await request(app)
          .post(`/api/public/store/${encodeURIComponent(slug)}/orders`)
          .send({
            orderType: 'CLICK_COLLECT',
            customerName: 'Kouassi Jean',
            customerPhone: '0707080910',
            scheduledSlot: '12:30 - 13:00',
            payNow: true,
            paymentMethod: 'WAVE',
            paymentPhone: '0707080910',
            items: [{ menuItemId: itemId, quantity: 1 }],
          });
        assert.equal(storeRes.status, 502);

        const ordersCount = await getKnex()('orders')
          .where('restaurant_id', restaurantId)
          .count<{ c: string | number }>('* as c')
          .first();
        assert.equal(Number(ordersCount?.c || 0), 0);
      },
      );
    } finally {
      await closeDatabase();
    }
  });
});

test('2. LIVE QR/Storefront payment stays PENDING until valid universal webhook confirms amount & currency idempotently', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId, qrToken } =
      await setupRestaurantWithItemAndTable(app);

    // Switch restaurant to LIVE mode
    const settingsRes = await request(app)
      .patch('/api/restaurant/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMode: 'LIVE', paymentProvider: 'UNIVERSAL_API' });
    assert.equal(settingsRes.status, 200);

    // Client places a QR order (10,000 FCFA = 2 x 5,000 FCFA)
    const qrOrderRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
      .send({
        customerName: 'Client LIVE',
        customerPhone: '0701020304',
        items: [{ menuItemId: itemId, quantity: 2 }],
      });
    assert.equal(qrOrderRes.status, 201);
    const orderId = qrOrderRes.body.order.id as string;
    const webhookSecret = 'whsec_test_universal_ci_2026';
    await withTempEnv(
      {
        PAYMENT_MODE: 'LIVE',
        PAYMENT_GATEWAY_PROVIDER: 'UNIVERSAL_API',
        PAYMENT_PUBLIC_KEY: 'pk_live_ci',
        PAYMENT_SECRET_KEY: 'sk_live_ci',
        PAYMENT_WEBHOOK_SECRET: webhookSecret,
      },
      async () => {
        let capturedMetadata: Record<string, unknown> = {};
        let gatewayInitCalls = 0;
        await withMockedFetch(
          (async (_url, init) => {
            gatewayInitCalls += 1;
            const payload = JSON.parse(String(init?.body || '{}')) as {
              metadata?: Record<string, unknown>;
            };
            capturedMetadata = payload.metadata || {};
            return new Response(
              JSON.stringify({
                token: 'pay_live_tok_999',
                checkout_url: 'https://checkout.example.test/sessions/pay_live_tok_999',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }) as typeof fetch,
          async () => {
            const payInitRes = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-01',
              });
            assert.equal(payInitRes.status, 201);
            assert.equal(payInitRes.body.requiresConfirmation, true);
            assert.equal(payInitRes.body.payment.status, 'PENDING');
            assert.equal(
              payInitRes.body.checkoutUrl,
              'https://checkout.example.test/sessions/pay_live_tok_999',
            );

            // A lost HTTP response must replay the persisted provider checkout,
            // not initialize a second provider invoice.
            const sameKeyReplay = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-01',
              });
            assert.equal(sameKeyReplay.status, 200);
            assert.equal(sameKeyReplay.body.deduplicated, true);
            assert.equal(sameKeyReplay.body.checkoutUrl, payInitRes.body.checkoutUrl);

            // A second key for the same pending method/amount reuses the one
            // pending checkout instead of creating a second chargeable session.
            const alternateKeyReplay = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-02',
              });
            assert.equal(alternateKeyReplay.status, 200);
            assert.equal(alternateKeyReplay.body.deduplicated, true);
            assert.equal(alternateKeyReplay.body.payment.id, payInitRes.body.payment.id);
            assert.equal(alternateKeyReplay.body.checkoutUrl, payInitRes.body.checkoutUrl);

            const changedMethod = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'CARD',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-03',
              });
            assert.equal(changedMethod.status, 409);

            // Revoking a QR blocks new payments but does not strand an already
            // initiated pending payment whose response was lost.
            await getKnex()('qr_codes').where({ token: qrToken }).update({ status: 'REVOKED' });
            const replayAfterRevocation = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-01',
              });
            assert.equal(replayAfterRevocation.status, 200);
            assert.equal(replayAfterRevocation.body.checkoutUrl, payInitRes.body.checkoutUrl);

            const pendingRecoveryWithNewKey = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-04',
              });
            assert.equal(pendingRecoveryWithNewKey.status, 200);
            assert.equal(pendingRecoveryWithNewKey.body.payment.id, payInitRes.body.payment.id);
            assert.equal(pendingRecoveryWithNewKey.body.checkoutUrl, payInitRes.body.checkoutUrl);

            // With no pending checkout to recover, a revoked QR must reject
            // a genuinely new payment attempt.
            await getKnex()('payments')
              .where({ id: String(capturedMetadata.payment_id) })
              .update({ status: 'FAILED' });
            const newPaymentAfterRevocation = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'qr-live-payment-replay-05',
              });
            assert.equal(newPaymentAfterRevocation.status, 410);
            await getKnex()('payments')
              .where({ id: String(capturedMetadata.payment_id) })
              .update({ status: 'PENDING' });
            await getKnex()('qr_codes').where({ token: qrToken }).update({ status: 'ACTIVE' });
            assert.equal(gatewayInitCalls, 1, 'Only one gateway checkout may be initialized');
          },
        );

        const paymentId = String(capturedMetadata.payment_id || '');
        assert.ok(paymentId.startsWith('pay_'));

        // A pending online payment blocks both cancellation and POS collection.
        const cancelWhilePending = await request(app)
          .patch(`/api/restaurant/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${token}`)
          .send({ status: 'CANCELLED' });
        assert.equal(cancelWhilePending.status, 409);

        const posWhilePending = await request(app)
          .post(`/api/restaurant/orders/${orderId}/pay`)
          .set('Authorization', `Bearer ${token}`)
          .send({ method: 'CASH', amountXof: 10000 });
        assert.equal(posWhilePending.status, 409);

        // Order MUST still be unpaid & loyalty points = 0
        const trackBefore = await request(app).get(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}`,
        );
        assert.equal(trackBefore.status, 200);
        assert.equal(trackBefore.body.order.paidXof, 0);
        assert.equal(trackBefore.body.order.status, 'PENDING');
        assert.equal(trackBefore.body.order.loyaltyPointsEarned, 0);

        // Forged / unsigned webhook must be rejected with 401
        const badSigRes = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', '0'.repeat(64))
          .send({
            status: 'completed',
            payment_token: 'pay_live_tok_999',
            amount_xof: 10000,
            currency: 'XOF',
            metadata: { payment_id: paymentId, restaurant_id: restaurantId, order_id: orderId },
          });
        assert.equal(badSigRes.status, 401);

        // Wrong currency webhook rejected with 400
        const badCurrencyPayload = {
          status: 'completed',
          payment_token: 'pay_live_tok_999',
          amount_xof: 10000,
          currency: 'USD',
          metadata: { payment_id: paymentId, restaurant_id: restaurantId, order_id: orderId },
        };
        const badCurrencyRes = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', signUniversalWebhookPayload(badCurrencyPayload, webhookSecret))
          .send(badCurrencyPayload);
        assert.equal(badCurrencyRes.status, 400);

        // A missing currency is not silently assumed to be XOF.
        const missingCurrencyPayload = {
          status: 'completed',
          payment_token: 'pay_live_tok_999',
          amount_xof: 10000,
          metadata: { payment_id: paymentId, restaurant_id: restaurantId, order_id: orderId },
        };
        const missingCurrencyRes = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', signUniversalWebhookPayload(missingCurrencyPayload, webhookSecret))
          .send(missingCurrencyPayload);
        assert.equal(missingCurrencyRes.status, 400);

        // Underpayment webhook rejected with 400
        const underpayPayload = {
          status: 'completed',
          payment_token: 'pay_live_tok_999',
          amount_xof: 5000,
          currency: 'XOF',
          metadata: { payment_id: paymentId, restaurant_id: restaurantId, order_id: orderId },
        };
        const underpayRes = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', signUniversalWebhookPayload(underpayPayload, webhookSecret))
          .send(underpayPayload);
        assert.equal(underpayRes.status, 400);

        // Valid webhook settles payment, order, and loyalty points
        const ipnBody = {
          status: 'completed',
          payment_token: 'pay_live_tok_999',
          amount_xof: 10000,
          currency: 'XOF',
          metadata: { payment_id: paymentId, restaurant_id: restaurantId, order_id: orderId },
        };
        const validSig = signUniversalWebhookPayload(ipnBody, webhookSecret);
        const okIpn = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', validSig)
          .send(ipnBody);
        assert.equal(okIpn.status, 200);
        assert.equal(okIpn.body.ok, true);
        assert.equal(okIpn.body.alreadyPaid, false);
        assert.equal(okIpn.body.fullyPaid, true);

        // Duplicate identical webhook must deduplicate safely without double-crediting paid_xof
        const dupIpn = await request(app)
          .post('/api/public/webhooks/payments')
          .set('x-payment-signature', validSig)
          .send(ipnBody);
        assert.equal(dupIpn.status, 200);
        assert.equal(dupIpn.body.deduplicated, true);

        const trackAfter = await request(app).get(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}`,
        );
        assert.equal(trackAfter.status, 200);
        assert.equal(trackAfter.body.order.paidXof, 10000);
        assert.equal(trackAfter.body.order.status, 'PAID');
        assert.ok(trackAfter.body.order.loyaltyPointsEarned > 0);

        // The app must not label a gateway transaction as refunded without a provider refund.
        const providerRefund = await request(app)
          .post(`/api/restaurant/payments/${paymentId}/refund`)
          .set('Authorization', `Bearer ${token}`)
          .send({ reason: 'Test remboursement fournisseur', idempotencyKey: 'provider-refund-test-01' });
        assert.equal(providerRefund.status, 409);
        const providerPaymentRow = await getKnex()('payments')
          .where('id', paymentId)
          .first('status', 'refunded_amount_xof');
        assert.equal(providerPaymentRow?.status, 'PAID');
        assert.equal(Number(providerPaymentRow?.refunded_amount_xof || 0), 0);

      },
    );
  } finally {
    await closeDatabase();
  }
});


test('2b. Wave native checkout, timestamped raw-body signature, event id deduplication and status confirmation', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId, qrToken } =
      await setupRestaurantWithItemAndTable(app);
    const webhookSecret = 'wave_webhook_signing_secret_ci';
    const apiKey = 'wave_sn_test_key_ci';
    const settingsRes = await request(app)
      .patch('/api/restaurant/settings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentMode: 'LIVE',
        paymentProvider: 'WAVE',
        paymentSecretKey: apiKey,
        paymentWebhookSecret: webhookSecret,
      });
    assert.equal(settingsRes.status, 200);
    const savedPaymentProvider = await getKnex()('restaurants').where('id', restaurantId).first('payment_provider');
    assert.equal(savedPaymentProvider?.payment_provider, 'WAVE');

    const orderRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
      .send({
        customerName: 'Client Wave',
        customerPhone: '0701020304',
        items: [{ menuItemId: itemId, quantity: 2 }],
      });
    assert.equal(orderRes.status, 201);
    const orderId = String(orderRes.body.order.id);
    let capturedClientReference = '';

    await withTempEnv(
      {
        APP_URL: 'https://resto-max.vercel.app',
        PAYMENT_MODE: 'LIVE',
        PAYMENT_GATEWAY_PROVIDER: 'WAVE',
        PAYMENT_SECRET_KEY: apiKey,
        PAYMENT_WEBHOOK_SECRET: webhookSecret,
      },
      async () => {
        await withMockedFetch(
          (async (url, init) => {
            assert.equal(String(url), 'https://api.wave.com/v1/checkout/sessions');
            assert.equal(init?.method, 'POST');
            assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${apiKey}`);
            const payload = JSON.parse(String(init?.body || '{}')) as {
              amount: string;
              currency: string;
              client_reference: string;
              success_url: string;
              error_url: string;
              metadata?: unknown;
              urls?: unknown;
            };
            assert.equal(payload.amount, '10000');
            assert.equal(payload.currency, 'XOF');
            assert.ok(payload.client_reference.startsWith(`${restaurantId}:`));
            assert.ok(payload.success_url.startsWith('https://'));
            assert.ok(payload.error_url.startsWith('https://'));
            assert.equal(payload.metadata, undefined);
            assert.equal(payload.urls, undefined);
            capturedClientReference = payload.client_reference;
            return new Response(
              JSON.stringify({
                id: 'cos_wave_checkout_001',
                wave_launch_url: 'https://pay.wave.com/c/cos_wave_checkout_001',
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } },
            );
          }) as typeof fetch,
          async () => {
            const payRes = await request(app)
              .post(
                `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
              )
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 10000,
                idempotencyKey: 'wave-qr-payment-test-0001',
              });
            assert.equal(payRes.status, 201, JSON.stringify(payRes.body));
            assert.equal(
              payRes.body.checkoutUrl,
              'https://pay.wave.com/c/cos_wave_checkout_001',
            );
            assert.equal(payRes.body.payment.status, 'PENDING');
          },
        );

        const paymentId = capturedClientReference.split(':')[1];
        assert.ok(paymentId.startsWith('pay_'));

        const failedAttempt = {
          id: 'EV_wave_ci_failed_0001',
          type: 'checkout.session.payment_failed',
          data: {
            id: 'cos_wave_checkout_001',
            payment_status: 'failed',
            checkout_status: 'failed',
          },
        };
        const failedRawBody = JSON.stringify(failedAttempt);
        const failedTimestamp = String(Math.floor(Date.now() / 1000));
        const failedSignature = crypto
          .createHmac('sha256', webhookSecret)
          .update(failedTimestamp + failedRawBody)
          .digest('hex');
        const failedRes = await request(app)
          .post('/api/public/webhooks/payments/wave')
          .set('Content-Type', 'application/json')
          .set('Wave-Signature', `t=${failedTimestamp},v1=${failedSignature}`)
          .send(failedRawBody);
        assert.equal(failedRes.status, 200, JSON.stringify(failedRes.body));
        assert.equal(failedRes.body.ignored, true);
        const stillPending = await request(app).get(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}`,
        );
        assert.equal(stillPending.body.order.paidXof, 0);

        const event = {
          id: 'EV_wave_ci_0001',
          type: 'checkout.session.completed',
          data: {
            id: 'cos_wave_checkout_001',
            amount: '10000',
            currency: 'XOF',
            payment_status: 'succeeded',
            checkout_status: 'complete',
            client_reference: capturedClientReference,
            transaction_id: 'WAVE_TX_CI_001',
          },
        };
        const rawBody = JSON.stringify(event);
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = crypto
          .createHmac('sha256', webhookSecret)
          .update(timestamp + rawBody)
          .digest('hex');
        const staleTimestamp = String(Number(timestamp) - 301);
        const staleSignature = crypto
          .createHmac('sha256', webhookSecret)
          .update(staleTimestamp + rawBody)
          .digest('hex');

        const staleRes = await request(app)
          .post('/api/public/webhooks/payments/wave')
          .set('Content-Type', 'application/json')
          .set('Wave-Signature', `t=${staleTimestamp},v1=${staleSignature}`)
          .send(rawBody);
        assert.equal(staleRes.status, 401);

        const validRes = await request(app)
          .post('/api/public/webhooks/payments/wave')
          .set('Content-Type', 'application/json')
          .set('Wave-Signature', `t=${timestamp},v1=${signature}`)
          .send(rawBody);
        assert.equal(validRes.status, 200);
        assert.equal(validRes.body.ok, true);
        assert.equal(validRes.body.alreadyPaid, false);

        const duplicateRes = await request(app)
          .post('/api/public/webhooks/payments/wave')
          .set('Content-Type', 'application/json')
          .set('Wave-Signature', `t=${timestamp},v1=${signature}`)
          .send(rawBody);
        assert.equal(duplicateRes.status, 200);
        assert.equal(duplicateRes.body.deduplicated, true);

        const alteredEvent = {
          ...event,
          data: { ...event.data, amount: '5000' },
        };
        const alteredRawBody = JSON.stringify(alteredEvent);
        const alteredSignature = crypto
          .createHmac('sha256', webhookSecret)
          .update(timestamp + alteredRawBody)
          .digest('hex');
        const alteredRes = await request(app)
          .post('/api/public/webhooks/payments/wave')
          .set('Content-Type', 'application/json')
          .set('Wave-Signature', `t=${timestamp},v1=${alteredSignature}`)
          .send(alteredRawBody);
        assert.equal(alteredRes.status, 409);

        const trackAfter = await request(app).get(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}`,
        );
        assert.equal(trackAfter.status, 200);
        assert.equal(trackAfter.body.order.paidXof, 10000);
        assert.equal(trackAfter.body.order.status, 'PAID');

        await withMockedFetch(
          (async (url, init) => {
            assert.equal(
              String(url),
              'https://api.wave.com/v1/checkout/sessions/cos_wave_checkout_001',
            );
            assert.equal(init?.method, 'GET');
            return new Response(
              JSON.stringify({
                id: 'cos_wave_checkout_001',
                amount: '10000',
                currency: 'XOF',
                payment_status: 'succeeded',
                checkout_status: 'complete',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }) as typeof fetch,
          async () => {
            const confirmed = await confirmUniversalPaymentSession(
              'cos_wave_checkout_001',
              { provider: 'WAVE', secretKey: apiKey, webhookSecret },
            );
            assert.equal(confirmed.completed, true);
            assert.equal(confirmed.amountXof, 10000);
            assert.equal(confirmed.currency, 'XOF');
          },
        );
      },
    );

    // Direct verifier rejects signatures over a parsed/re-serialized payload.
    const sampleBody = '{"id":"EV_wave_unit","type":"checkout.session.completed"}';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto
      .createHmac('sha256', webhookSecret)
      .update(ts + sampleBody)
      .digest('hex');
    assert.equal(
      await verifyWaveWebhookSignature({
        rawBody: sampleBody,
        signatureHeader: `t=${ts},v1=${sig}`,
        restaurantWebhookSecret: webhookSecret,
      }),
      true,
    );
    assert.equal(
      await verifyWaveWebhookSignature({
        rawBody: sampleBody + ' ',
        signatureHeader: `t=${ts},v1=${sig}`,
        restaurantWebhookSecret: webhookSecret,
      }),
      false,
    );
  } finally {
    await closeDatabase();
  }
});

test('3. Refund state machine blocks non-PAID payments, supports partial refunds cleanly, and prevents double/over refunds', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId } =
      await setupRestaurantWithItemAndTable(app);

    // Create POS order for 10,000 FCFA
    const orderRes = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 2 }],
      });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.order.id as string;

    // Insert a PENDING payment row to ensure refund rejects PENDING
    const pendingPayId = 'pay_pending_test_1';
    const now = new Date().toISOString();
    await getKnex()('payments').insert({
      id: pendingPayId,
      restaurant_id: restaurantId,
      order_id: orderId,
      amount_xof: 10000,
      method: 'WAVE',
      status: 'PENDING',
      mode: 'LIVE',
      currency: 'XOF',
      provider: 'UNIVERSAL_API',
      reference: 'QR-LIVE-WAVE-000001',
      created_at: now,
      updated_at: now,
    });

    const refundPendingRes = await request(app)
      .post(`/api/restaurant/payments/${pendingPayId}/refund`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotencyKey: 'pending-refund-test-01' });
    assert.equal(refundPendingRes.status, 400);
    await getKnex()('payments')
      .where('id', pendingPayId)
      .update({ status: 'FAILED' });

    // Settle full 10,000 FCFA via POS
    const payRes = await request(app)
      .post(`/api/restaurant/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'CASH', amountXof: 10000 });
    assert.equal(payRes.status, 201);
    const paymentId = payRes.body.payment.id as string;

    // Over-refund rejected (400)
    const overRefund = await request(app)
      .post(`/api/restaurant/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amountXof: 12000, reason: 'Erreur', idempotencyKey: 'over-refund-test-001' });
    assert.equal(overRefund.status, 400);

    // Partial refund 4,000 FCFA -> PARTIALLY_REFUNDED, order reopened to SERVED, paid_xof = 6,000
    const partialRes = await request(app)
      .post(`/api/restaurant/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amountXof: 4000, reason: 'Plat annulé', idempotencyKey: 'partial-refund-test-001' });
    assert.equal(partialRes.status, 200);
    assert.equal(partialRes.body.status, 'PARTIALLY_REFUNDED');
    assert.equal(partialRes.body.refundedAmountXof, 4000);
    assert.equal(partialRes.body.remainingRefundableXof, 6000);

    const ordMid = (await getKnex()('orders').where('id', orderId).first()) as {
      paid_xof: number;
      status: string;
    };
    assert.equal(ordMid.paid_xof, 6000);
    assert.equal(ordMid.status, 'SERVED');

    // Second partial refund without amountXof refunds remaining 6,000 FCFA -> REFUNDED
    const restRefund = await request(app)
      .post(`/api/restaurant/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Solde client', idempotencyKey: 'remaining-refund-test-01' });
    assert.equal(restRefund.status, 200);
    assert.equal(restRefund.body.status, 'REFUNDED');
    assert.equal(restRefund.body.refundAmountXof, 6000);
    assert.equal(restRefund.body.remainingRefundableXof, 0);

    // Double refund rejected (409)
    const doubleRefund = await request(app)
      .post(`/api/restaurant/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotencyKey: 'double-refund-test-001' });
    assert.equal(doubleRefund.status, 409);
  } finally {
    await closeDatabase();
  }
});

test('4. Concurrent POS & QR payment attempts cannot overcharge an order and respect idempotencyKey', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, itemId, qrToken } = await setupRestaurantWithItemAndTable(app);

    const ordRes = await request(app)
      .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
      .send({
        customerName: 'Race Client',
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(ordRes.status, 201);
    const orderId = ordRes.body.order.id as string;

    // Two concurrent full payments with distinct keys -> exactly one 201 and one 409
    const [p1, p2] = await Promise.all([
      request(app)
        .post(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
        )
        .send({ method: 'WAVE', phoneNumber: '0700001122', idempotencyKey: 'race-k1' }),
      request(app)
        .post(
          `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
        )
        .send({ method: 'WAVE', phoneNumber: '0700001122', idempotencyKey: 'race-k2' }),
    ]);

    const statuses = [p1.status, p2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const ordRow = (await getKnex()('orders').where('id', orderId).first()) as {
      paid_xof: number;
      total_xof: number;
    };
    assert.equal(ordRow.paid_xof, ordRow.total_xof);

    // Retry with winning idempotencyKey deduplicates (200) cleanly
    const winKey = p1.status === 201 ? 'race-k1' : 'race-k2';
    const retryRes = await request(app)
      .post(
        `/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`,
      )
      .send({ method: 'WAVE', phoneNumber: '0700001122', idempotencyKey: winKey });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.deduplicated, true);

    // Also verify POS payment on another order handles concurrent requests
    const posOrdRes = await request(app)
      .post('/api/restaurant/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: itemId, quantity: 1 }],
      });
    assert.equal(posOrdRes.status, 201);
    const posOrderId = posOrdRes.body.order.id as string;

    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/api/restaurant/orders/${posOrderId}/pay`)
        .set('Authorization', `Bearer ${token}`)
        .send({ method: 'CASH', amountXof: 5000, idempotencyKey: 'pos-k1' }),
      request(app)
        .post(`/api/restaurant/orders/${posOrderId}/pay`)
        .set('Authorization', `Bearer ${token}`)
        .send({ method: 'CASH', amountXof: 5000, idempotencyKey: 'pos-k2' }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [201, 409]);
  } finally {
    await closeDatabase();
  }
});

test('5. Universal payment webhook rejects missing, null, or empty amount_xof fail-closed across order, reservation, and subscription', async () => {
  await initTestDatabase(':memory:');
  try {
    const app = createExpressApp();
    const { token, restaurantId, itemId, qrToken } =
      await setupRestaurantWithItemAndTable(app);

    const webhookSecret = 'whsec_test_amount_strict_2026';

    await withTempEnv(
      {
        PAYMENT_MODE: 'LIVE',
        PAYMENT_GATEWAY_PROVIDER: 'UNIVERSAL_API',
        PAYMENT_PUBLIC_KEY: 'pk_live_strict',
        PAYMENT_SECRET_KEY: 'sk_live_strict',
        PAYMENT_WEBHOOK_SECRET: webhookSecret,
      },
      async () => {
        // 5a. Order payment with missing/null/empty amount_xof
        const qrOrder = await request(app)
          .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders`)
          .send({
            customerName: 'Strict Amount Client',
            items: [{ menuItemId: itemId, quantity: 1 }],
          });
        assert.equal(qrOrder.status, 201);
        const orderId = qrOrder.body.order.id as string;

        await getKnex()('restaurants')
          .where('id', restaurantId)
          .update({ payment_mode: 'LIVE' });

        let createdOrderPaymentId = '';
        await withMockedFetch(
          (async (_url, init) => {
            const payload = JSON.parse(String(init?.body || '{}')) as {
              metadata?: { payment_id?: string };
            };
            createdOrderPaymentId = String(payload.metadata?.payment_id || '');
            return new Response(
              JSON.stringify({
                token: 'pay_missing_ord',
                checkout_url: 'https://checkout.example.test/sessions/pay_missing_ord',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }) as typeof fetch,
          async () => {
            const payInit = await request(app)
              .post(`/api/public/qr/${encodeURIComponent(qrToken)}/orders/${encodeURIComponent(orderId)}/pay`)
              .send({
                method: 'WAVE',
                phoneNumber: '0701020304',
                amountXof: 5000,
                idempotencyKey: 'strict-amt-order-1',
              });
            assert.equal(payInit.status, 201);
          },
        );

        for (const badAmount of [undefined, null, '', '   ']) {
          const webhookPayload: Record<string, unknown> = {
            status: 'completed',
            payment_token: 'pay_missing_ord',
            currency: 'XOF',
            metadata: {
              payment_id: createdOrderPaymentId,
              restaurant_id: restaurantId,
              order_id: orderId,
            },
          };
          if (badAmount !== undefined) {
            webhookPayload.amount_xof = badAmount;
          }
          const ipnRes = await request(app)
            .post('/api/public/webhooks/payments')
            .set('x-payment-signature', signUniversalWebhookPayload(webhookPayload, webhookSecret))
            .send(webhookPayload);
          assert.equal(ipnRes.status, 400);
        }

        // 5b. Reservation deposit with missing/empty amount_xof
        const now = new Date().toISOString();
        const resId = 'res_strict_amount_1';
        await getKnex()('reservations').insert({
          id: resId,
          restaurant_id: restaurantId,
          customer_name: 'Client Acompte',
          customer_phone: '+2250701010101',
          party_size: 2,
          duration_minutes: 90,
          reserved_at: '2027-09-10T19:00:00.000Z',
          status: 'PENDING',
          deposit_required_xof: 5000,
          deposit_paid_xof: 0,
          deposit_status: 'PENDING',
          deposit_payment_token: 'pay_missing_res',
          created_at: now,
        });

        for (const badAmount of [undefined, null, '']) {
          const webhookPayload: Record<string, unknown> = {
            status: 'completed',
            payment_token: 'pay_missing_res',
            currency: 'XOF',
            metadata: {
              kind: 'RESERVATION_DEPOSIT',
              reservation_id: resId,
              restaurant_id: restaurantId,
            },
          };
          if (badAmount !== undefined) {
            webhookPayload.amount_xof = badAmount;
          }
          const resIpn = await request(app)
            .post('/api/public/webhooks/payments')
            .set('x-payment-signature', signUniversalWebhookPayload(webhookPayload, webhookSecret))
            .send(webhookPayload);
          assert.equal(resIpn.status, 400);
        }

        // 5c. Subscription invoice with missing/empty amount_xof
        const subInvId = 'subinv_strict_amount_1';
        await getKnex()('platform_invoices').insert({
          id: subInvId,
          restaurant_id: restaurantId,
          invoice_number: 'SUB-STRICT-001',
          plan_id: 'plan_pro',
          billing_cycle: 'MONTHLY',
          amount_xof: 35000,
          status: 'PENDING',
          payment_method: 'WAVE',
          payment_token: 'pay_missing_sub',
          is_renewal: 0,
          created_at: now,
        });

        for (const badAmount of [undefined, null, '']) {
          const webhookPayload: Record<string, unknown> = {
            status: 'completed',
            payment_token: 'pay_missing_sub',
            currency: 'XOF',
            metadata: {
              invoice_id: subInvId,
              restaurant_id: restaurantId,
            },
          };
          if (badAmount !== undefined) {
            webhookPayload.amount_xof = badAmount;
          }
          const subIpn = await request(app)
            .post('/api/public/webhooks/payments')
            .set('x-payment-signature', signUniversalWebhookPayload(webhookPayload, webhookSecret))
            .send(webhookPayload);
          assert.equal(subIpn.status, 400);
        }

        // Verify none of the targets were marked paid
        const payRow = await getKnex()('payments')
          .where('id', createdOrderPaymentId)
          .first('status');
        const resRow = await getKnex()('reservations')
          .where('id', resId)
          .first('deposit_status');
        const invRow = await getKnex()('platform_invoices')
          .where('id', subInvId)
          .first('status');
        assert.equal(payRow?.status, 'PENDING');
        assert.equal(resRow?.deposit_status, 'PENDING');
        assert.equal(invRow?.status, 'PENDING');
      },
    );
  } finally {
    await closeDatabase();
  }
});
