import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePaymentProvider } from '../server/services/paymentGatewayService.ts';

test('native payment providers remain distinct from the universal fallback', () => {
  assert.equal(normalizePaymentProvider('WAVE'), 'WAVE');
  assert.equal(normalizePaymentProvider('ORANGE_MONEY'), 'ORANGE_MONEY');
  assert.equal(normalizePaymentProvider('MTN_MOMO'), 'MTN_MOMO');
  assert.equal(normalizePaymentProvider('UNIVERSAL_API'), 'UNIVERSAL_API');
});