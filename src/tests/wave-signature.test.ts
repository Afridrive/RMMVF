import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { closeDatabase, initTestDatabase } from '../server/db.ts';
import { verifyWaveWebhookSignature } from '../server/services/paymentGatewayService.ts';

test('Wave webhook signature validates raw bytes and enforces timestamp freshness', async () => {
  await initTestDatabase(':memory:');
  try {
    const secret = 'wave-signing-secret-test';
    const rawBody = '{"id":"EV_wave_test","type":"checkout.session.completed"}';
    const nowMs = Date.now();
    const timestamp = String(Math.floor(nowMs / 1000));
    const signature = crypto
      .createHmac('sha256', secret)
      .update(timestamp + rawBody)
      .digest('hex');
    const header = `t=${timestamp},v1=${signature}`;

    assert.equal(
      await verifyWaveWebhookSignature({
        rawBody,
        signatureHeader: header,
        restaurantWebhookSecret: secret,
        nowMs,
      }),
      true,
    );
    assert.equal(
      await verifyWaveWebhookSignature({
        rawBody: rawBody + ' ',
        signatureHeader: header,
        restaurantWebhookSecret: secret,
        nowMs,
      }),
      false,
    );

    const staleTimestamp = String(Math.floor(nowMs / 1000) - 301);
    const staleSignature = crypto
      .createHmac('sha256', secret)
      .update(staleTimestamp + rawBody)
      .digest('hex');
    assert.equal(
      await verifyWaveWebhookSignature({
        rawBody,
        signatureHeader: `t=${staleTimestamp},v1=${staleSignature}`,
        restaurantWebhookSecret: secret,
        nowMs,
      }),
      false,
    );
  } finally {
    await closeDatabase();
  }
});
// This test file also ensures the provider-specific signature helper remains part of the CI suite.
