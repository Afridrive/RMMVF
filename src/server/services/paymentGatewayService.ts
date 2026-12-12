import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { Knex } from 'knex';
import { getKnex } from '../db.ts';
import { decryptSecret } from '../secrets.ts';
import {
  extractEmbeddedIpv4,
  isDisallowedInternalHost,
  isPrivateOrReservedIpv4,
  normalizeNetworkHost,
} from './printerRelay.ts';

export type PaymentGatewayProvider =
  | 'UNIVERSAL_API'
  | 'WAVE'
  | 'ORANGE_MONEY'
  | 'MTN_MOMO'
  | 'STRIPE'
  | 'CINETPAY'
  | 'FEDAPAY'
  | 'CUSTOM_HOSTED';

export interface PaymentPlatformCredentials {
  mode: 'TEST' | 'LIVE';
  provider: PaymentGatewayProvider;
  apiUrl: string;
  publicKey: string;
  secretKey: string;
  webhookSecret: string;
  configured: boolean;
}

export interface RestaurantPaymentCredentials {
  provider?: string;
  gatewayUrl?: string;
  publicKey?: string;
  secretKey?: string;
  webhookSecret?: string;
}

export interface SubscriptionCheckoutInput {
  invoiceId: string;
  invoiceNumber: string;
  restaurantId: string;
  restaurantName: string;
  planId: string;
  planName: string;
  billingCycle: 'MONTHLY' | 'YEARLY';
  amountXof: number;
  paymentMethod: string;
  baseUrl: string;
  isRenewal: boolean;
}

export interface OrderCheckoutInput {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  restaurantId: string;
  restaurantName: string;
  amountXof: number;
  paymentMethod: string;
  channel: 'QR_TABLE' | 'STOREFRONT';
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  preferredMode?: 'TEST' | 'LIVE';
  restaurantCredentials?: RestaurantPaymentCredentials;
}

export interface ReservationCheckoutInput {
  reservationId: string;
  restaurantId: string;
  restaurantName: string;
  customerName: string;
  partySize: number;
  amountXof: number;
  paymentMethod: string;
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  preferredMode?: 'TEST' | 'LIVE';
  restaurantCredentials?: RestaurantPaymentCredentials;
}

export interface UniversalCheckoutResult {
  providerMode: 'GATEWAY_API' | 'SANDBOX_SIMULATION';
  provider: PaymentGatewayProvider;
  mode: 'TEST' | 'LIVE';
  paymentToken: string;
  checkoutUrl: string | null;
  simulated: boolean;
}

export interface PaymentConfirmResult {
  completed: boolean;
  status: 'completed' | 'pending' | 'cancelled' | 'failed';
  amountXof?: number;
  currency?: string;
  receiptUrl?: string;
  providerMessage?: string;
}

const SUPPORTED_PROVIDERS = new Set<PaymentGatewayProvider>([
  'UNIVERSAL_API',
  'WAVE',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'STRIPE',
  'CINETPAY',
  'FEDAPAY',
  'CUSTOM_HOSTED',
]);

export function normalizePaymentProvider(raw?: string | null): PaymentGatewayProvider {
  const upper = String(raw || '').trim().toUpperCase().replace(/-/g, '_') as PaymentGatewayProvider;
  return SUPPORTED_PROVIDERS.has(upper) ? upper : 'UNIVERSAL_API';
}

export function isPaymentSimulationAllowed(): boolean {
  const vercelEnvironment = process.env.VERCEL_ENV;
  const isProductionRuntime =
    vercelEnvironment === 'production' ||
    (process.env.NODE_ENV === 'production' &&
      vercelEnvironment !== 'preview' &&
      vercelEnvironment !== 'development');

  // A preview override may enable sandbox simulations, but production can never
  // turn simulated payments back on through an environment variable.
  if (isProductionRuntime) return false;
  if (process.env.ALLOW_SIMULATED_PAYMENTS === 'true') return true;
  return process.env.NODE_ENV !== 'production' && !process.env.VERCEL;
}

function isDisallowedGatewayHost(hostname: string): boolean {
  const host = normalizeNetworkHost(hostname);
  if (!host) return true;
  if (isDisallowedInternalHost(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa') ||
    host.endsWith('.home')
  ) {
    return true;
  }
  const v4 = extractEmbeddedIpv4(host);
  if (v4) {
    return isPrivateOrReservedIpv4(v4);
  }
  return false;
}

export function validateGatewayApiUrlSyntax(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL de passerelle vide.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL de passerelle de paiement invalide.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Le protocole HTTPS est obligatoire pour la passerelle de paiement.',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'Identifiants intégrés dans l’URL de passerelle refusés.',
    };
  }
  if (isDisallowedGatewayHost(parsed.hostname)) {
    return {
      ok: false,
      reason: 'Hôte interne ou réservé refusé pour la passerelle de paiement (SSRF).',
    };
  }
  return { ok: true, url: parsed };
}

export async function validateGatewayApiUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const syntax = validateGatewayApiUrlSyntax(rawUrl);
  if (!syntax.ok) {
    return syntax;
  }
  const host = normalizeNetworkHost(syntax.url.hostname);
  if (net.isIP(host) === 0) {
    try {
      const resolved = await dns.lookup(host, { all: true });
      if (
        !resolved.length ||
        resolved.some((entry) => isDisallowedGatewayHost(entry.address))
      ) {
        return {
          ok: false,
          reason: 'Résolution DNS interne ou privée refusée pour la passerelle.',
        };
      }
    } catch {
      return {
        ok: false,
        reason: 'Résolution DNS impossible pour l’URL de passerelle.',
      };
    }
  }
  return { ok: true, url: syntax.url };
}

function getDefaultGatewayEndpoint(
  provider: PaymentGatewayProvider,
  mode: 'TEST' | 'LIVE',
): string {
  switch (provider) {
    case 'WAVE':
      return 'https://api.wave.com/v1';
    case 'ORANGE_MONEY':
    case 'MTN_MOMO':
      return '';
    case 'STRIPE':
      return 'https://api.stripe.com/v1';
    case 'CINETPAY':
      return 'https://api-checkout.cinetpay.com/v2';
    case 'FEDAPAY':
      return mode === 'LIVE'
        ? 'https://api.fedapay.com/v1'
        : 'https://sandbox-api.fedapay.com/v1';
    case 'UNIVERSAL_API':
    case 'CUSTOM_HOSTED':
    default:
      return mode === 'LIVE'
        ? 'https://api.restomax-pay.com/v1'
        : 'https://sandbox.restomax-pay.com/v1';
  }
}

async function readPlatformPaymentSettings(
  kx?: Knex | Knex.Transaction,
): Promise<Record<string, string>> {
  try {
    const conn = kx || getKnex();
    const rows = (await conn('platform_settings')
      .select('key', 'value')
      .whereIn('key', [
        'payment_mode',
        'payment_gateway_provider',
        'payment_gateway_api_url',
        'payment_public_key',
        'payment_secret_key',
        'payment_webhook_secret',
      ])) as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    const secretKeys = new Set([
      'payment_secret_key',
      'payment_webhook_secret',
    ]);
    for (const r of rows) {
      map[r.key] = secretKeys.has(r.key) ? decryptSecret(r.value) : r.value;
    }
    return map;
  } catch (err) {
    console.error('[PaymentGateway] Impossible de lire platform_settings:', err);
    return {};
  }
}

export async function resolvePaymentPlatformCredentials(
  kx?: Knex | Knex.Transaction,
): Promise<PaymentPlatformCredentials> {
  const dbSettings = await readPlatformPaymentSettings(kx);
  const rawMode = (
    process.env.PAYMENT_MODE ||
    dbSettings.payment_mode ||
    'TEST'
  )
    .trim()
    .toUpperCase();
  const isProductionRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  // Production stays on sandbox mode until an explicit go-live deployment
  // unlocks LIVE routing, preventing accidental live charges via DB edits.
  const mode: 'TEST' | 'LIVE' =
    !isProductionRuntime && rawMode === 'LIVE' ? 'LIVE' : 'TEST';

  const provider = normalizePaymentProvider(
    process.env.PAYMENT_GATEWAY_PROVIDER || dbSettings.payment_gateway_provider,
  );
  const customUrl = (
    process.env.PAYMENT_GATEWAY_API_URL ||
    dbSettings.payment_gateway_api_url ||
    ''
  ).trim();
  const apiUrl =
    provider === 'WAVE'
      ? 'https://api.wave.com/v1'
      : customUrl || getDefaultGatewayEndpoint(provider, mode);

  const publicKey = (
    process.env.PAYMENT_PUBLIC_KEY ||
    dbSettings.payment_public_key ||
    ''
  ).trim();
  const secretKey = (
    process.env.PAYMENT_SECRET_KEY ||
    dbSettings.payment_secret_key ||
    ''
  ).trim();
  const webhookSecret = (
    process.env.PAYMENT_WEBHOOK_SECRET ||
    dbSettings.payment_webhook_secret ||
    ''
  ).trim();

  const configured = Boolean(secretKey && webhookSecret);
  return {
    mode,
    provider,
    apiUrl,
    publicKey,
    secretKey,
    webhookSecret,
    configured,
  };
}

function buildGatewayHeaders(params: {
  secretKey: string;
  publicKey?: string;
  provider: PaymentGatewayProvider;
  mode: 'TEST' | 'LIVE';
}): Record<string, string> {
  if (params.provider === 'WAVE') {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.secretKey}`,
    };
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.secretKey}`,
    ...(params.publicKey ? { 'X-Public-Key': params.publicKey } : {}),
    'X-Payment-Provider': params.provider,
    'X-Payment-Mode': params.mode,
  };
}

function resolveEndpointOrThrow(rawUrl: string): string {
  const validated = validateGatewayApiUrlSyntax(rawUrl);
  if (!validated.ok) {
    throw new Error('reason' in validated ? validated.reason : 'URL de passerelle de paiement invalide.');
  }
  return validated.url.toString().replace(/\/+$/, '');
}

async function createHostedCheckoutSession(params: {
  apiUrl: string;
  mode: 'TEST' | 'LIVE';
  provider: PaymentGatewayProvider;
  publicKey: string;
  secretKey: string;
  amountXof: number;
  description: string;
  paymentMethod: string;
  channel: string;
  restaurantName: string;
  baseUrl: string;
  returnUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}): Promise<{ paymentToken: string; checkoutUrl: string }> {
  if (params.provider === 'ORANGE_MONEY') {
    throw new Error(
      'Orange Money Web Payment reste désactivé : les identifiants marchand et le contrat API local doivent être configurés.',
    );
  }
  if (params.provider === 'MTN_MOMO') {
    throw new Error(
      'MTN MoMo reste désactivé : API User, API Key, clé de souscription Collections et environnement cible sont requis.',
    );
  }

  const cleanEndpoint =
    params.provider === 'WAVE'
      ? 'https://api.wave.com/v1'
      : resolveEndpointOrThrow(params.apiUrl);
  const cleanBase = params.baseUrl.replace(/\/+$/, '');
  const endpoint = `${cleanEndpoint}/checkout/sessions`;
  const targetReference =
    params.metadata.payment_id ||
    params.metadata.invoice_id ||
    params.metadata.reservation_id ||
    params.metadata.order_id ||
    '';
  const waveClientReference =
    params.provider === 'WAVE' && params.metadata.restaurant_id && targetReference
      ? `${params.metadata.restaurant_id}:${targetReference}`
      : '';

  if (params.provider === 'WAVE' && !waveClientReference) {
    throw new Error('Référence interne établissement/paiement manquante pour Wave.');
  }
  if (params.provider === 'WAVE') {
    for (const candidate of [params.returnUrl, params.cancelUrl]) {
      try {
        if (new URL(candidate).protocol !== 'https:') {
          throw new Error('Wave exige des URL de retour HTTPS.');
        }
      } catch {
        throw new Error('Wave exige des URL de retour HTTPS valides.');
      }
    }
  }

  const payload =
    params.provider === 'WAVE'
      ? {
          amount: String(Math.round(params.amountXof)),
          currency: 'XOF',
          client_reference: waveClientReference,
          success_url: params.returnUrl,
          error_url: params.cancelUrl,
        }
      : {
          amount_xof: Math.round(params.amountXof),
          currency: 'XOF',
          description: params.description,
          payment_method: params.paymentMethod,
          channel: params.channel,
          merchant: {
            name: params.restaurantName,
            website_url: cleanBase,
          },
          metadata: params.metadata,
          urls: {
            webhook_url: `${cleanBase}/api/public/webhooks/payments`,
            return_url: params.returnUrl,
            cancel_url: params.cancelUrl,
          },
        };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: buildGatewayHeaders({
        secretKey: params.secretKey,
        publicKey: params.publicKey,
        provider: params.provider,
        mode: params.mode,
      }),
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: controller.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      token?: string;
      session_id?: string;
      id?: string;
      checkout_url?: string;
      payment_url?: string;
      wave_launch_url?: string;
      url?: string;
      error?: string;
      message?: string;
    };
    const token = String(data.token || data.session_id || data.id || '').trim();
    const rawCheckoutUrl = String(
      params.provider === 'WAVE'
        ? data.wave_launch_url || ''
        : data.checkout_url || data.payment_url || data.url || '',
    ).trim();

    let checkoutUrl = '';
    try {
      const parsed = new URL(rawCheckoutUrl);
      if (
        parsed.protocol === 'https:' &&
        (params.provider !== 'WAVE' || parsed.hostname === 'pay.wave.com')
      ) {
        checkoutUrl = parsed.toString();
      }
    } catch {
      checkoutUrl = '';
    }

    if (!resp.ok || !token || !checkoutUrl) {
      throw new Error(
        data.message ||
          data.error ||
          'La passerelle de paiement a refusé la création de la session.',
      );
    }

    return { paymentToken: token, checkoutUrl };
  } finally {
    clearTimeout(timeout);
  }
}

export async function createUniversalSubscriptionCheckout(
  input: SubscriptionCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const creds = await resolvePaymentPlatformCredentials();

  if (!creds.configured) {
    if (!isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée : paiement simulé interdit en production.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider: creds.provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const cleanBase = input.baseUrl.replace(/\/+$/, '');
  const session = await createHostedCheckoutSession({
    apiUrl: creds.apiUrl,
    mode: creds.mode,
    provider: creds.provider,
    publicKey: creds.publicKey,
    secretKey: creds.secretKey,
    amountXof: input.amountXof,
    description: `${input.isRenewal ? 'Renouvellement' : 'Abonnement'} Resto'MAX ${input.planName} (${input.billingCycle === 'YEARLY' ? 'Annuel' : 'Mensuel'}) — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: 'SAAS_SUBSCRIPTION',
    restaurantName: "Resto'MAX SaaS",
    baseUrl: cleanBase,
    returnUrl: `${cleanBase}/app/subscription?payment_status=return&invoice=${encodeURIComponent(input.invoiceId)}`,
    cancelUrl: `${cleanBase}/app/subscription?payment_status=cancel&invoice=${encodeURIComponent(input.invoiceId)}`,
    metadata: {
      invoice_id: input.invoiceId,
      invoice_number: input.invoiceNumber,
      restaurant_id: input.restaurantId,
      plan_id: input.planId,
      billing_cycle: input.billingCycle,
      payment_method: input.paymentMethod,
      is_renewal: input.isRenewal ? '1' : '0',
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider: creds.provider,
    mode: creds.mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function createUniversalOrderCheckout(
  input: OrderCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const platformCreds = await resolvePaymentPlatformCredentials();
  const restSecret = input.restaurantCredentials?.secretKey?.trim() || '';
  const restPublic = input.restaurantCredentials?.publicKey?.trim() || '';
  const restWebhook = input.restaurantCredentials?.webhookSecret?.trim() || '';
  const restUrl = input.restaurantCredentials?.gatewayUrl?.trim() || '';

  const mode: 'TEST' | 'LIVE' = platformCreds.mode;
  const provider = normalizePaymentProvider(
    input.restaurantCredentials?.provider || platformCreds.provider,
  );
  const publicKey = restPublic || platformCreds.publicKey;
  const secretKey = restSecret || platformCreds.secretKey;
  const webhookSecret = restWebhook || platformCreds.webhookSecret;
  const apiUrl =
    provider === 'WAVE'
      ? 'https://api.wave.com/v1'
      : restUrl ||
        (provider === platformCreds.provider
          ? platformCreds.apiUrl
          : getDefaultGatewayEndpoint(provider, mode));

  const configured =
    provider === 'WAVE'
      ? Boolean(secretKey && webhookSecret)
      : Boolean(secretKey && (webhookSecret || publicKey));
  if (!configured) {
    if (mode === 'LIVE' || !isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée pour le paiement en ligne.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const session = await createHostedCheckoutSession({
    apiUrl,
    mode,
    provider,
    publicKey,
    secretKey,
    amountXof: input.amountXof,
    description: `Commande ${input.orderNumber} — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: input.channel,
    restaurantName: input.restaurantName,
    baseUrl: input.baseUrl,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    metadata: {
      payment_id: input.paymentId,
      order_id: input.orderId,
      order_number: input.orderNumber,
      restaurant_id: input.restaurantId,
      payment_method: input.paymentMethod,
      channel: input.channel,
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider,
    mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function createUniversalReservationCheckout(
  input: ReservationCheckoutInput,
): Promise<UniversalCheckoutResult> {
  const platformCreds = await resolvePaymentPlatformCredentials();
  const restSecret = input.restaurantCredentials?.secretKey?.trim() || '';
  const restPublic = input.restaurantCredentials?.publicKey?.trim() || '';
  const restWebhook = input.restaurantCredentials?.webhookSecret?.trim() || '';
  const restUrl = input.restaurantCredentials?.gatewayUrl?.trim() || '';

  const mode: 'TEST' | 'LIVE' = platformCreds.mode;
  const provider = normalizePaymentProvider(
    input.restaurantCredentials?.provider || platformCreds.provider,
  );
  const publicKey = restPublic || platformCreds.publicKey;
  const secretKey = restSecret || platformCreds.secretKey;
  const webhookSecret = restWebhook || platformCreds.webhookSecret;
  const apiUrl =
    provider === 'WAVE'
      ? 'https://api.wave.com/v1'
      : restUrl ||
        (provider === platformCreds.provider
          ? platformCreds.apiUrl
          : getDefaultGatewayEndpoint(provider, mode));

  const configured =
    provider === 'WAVE'
      ? Boolean(secretKey && webhookSecret)
      : Boolean(secretKey && (webhookSecret || publicKey));
  if (!configured) {
    if (mode === 'LIVE' || !isPaymentSimulationAllowed()) {
      throw new Error(
        'Passerelle de paiement non configurée pour l’encaissement de l’acompte de réservation.',
      );
    }
    return {
      providerMode: 'SANDBOX_SIMULATION',
      provider,
      mode: 'TEST',
      paymentToken: `pay_sim_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: null,
      simulated: true,
    };
  }

  const session = await createHostedCheckoutSession({
    apiUrl,
    mode,
    provider,
    publicKey,
    secretKey,
    amountXof: input.amountXof,
    description: `Acompte réservation (${input.partySize} pers.) · ${input.customerName} — ${input.restaurantName}`,
    paymentMethod: input.paymentMethod,
    channel: 'PUBLIC_RESERVATION',
    restaurantName: input.restaurantName,
    baseUrl: input.baseUrl,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    metadata: {
      reservation_id: input.reservationId,
      restaurant_id: input.restaurantId,
      payment_method: input.paymentMethod,
      channel: 'PUBLIC_RESERVATION',
      currency: 'XOF',
    },
  });

  return {
    providerMode: 'GATEWAY_API',
    provider,
    mode,
    paymentToken: session.paymentToken,
    checkoutUrl: session.checkoutUrl,
    simulated: false,
  };
}

export async function confirmUniversalPaymentSession(
  paymentToken: string,
  restaurantCreds?: RestaurantPaymentCredentials,
): Promise<PaymentConfirmResult> {
  const cleanToken = paymentToken.trim();
  if (!cleanToken || !/^[a-zA-Z0-9_-]{6,128}$/.test(cleanToken)) {
    return {
      completed: false,
      status: 'failed',
      providerMessage: 'Jeton de paiement invalide.',
    };
  }

  if (cleanToken.startsWith('pay_sim_')) {
    if (!isPaymentSimulationAllowed()) {
      return {
        completed: false,
        status: 'failed',
        providerMessage: 'Jeton simulé rejeté en environnement de production.',
      };
    }
    return { completed: true, status: 'completed' };
  }

  const platformCreds = await resolvePaymentPlatformCredentials();
  const secretKey = restaurantCreds?.secretKey?.trim() || platformCreds.secretKey;
  const publicKey = restaurantCreds?.publicKey?.trim() || platformCreds.publicKey;
  const provider = normalizePaymentProvider(
    restaurantCreds?.provider || platformCreds.provider,
  );
  if (provider === 'ORANGE_MONEY' || provider === 'MTN_MOMO') {
    return {
      completed: false,
      status: 'pending',
      providerMessage: 'La vérification native de ce fournisseur n’est pas encore activée.',
    };
  }
  const apiUrl =
    provider === 'WAVE'
      ? 'https://api.wave.com/v1'
      : restaurantCreds?.gatewayUrl?.trim() ||
        (provider === platformCreds.provider
          ? platformCreds.apiUrl
          : getDefaultGatewayEndpoint(provider, platformCreds.mode));

  if (!secretKey) {
    return {
      completed: false,
      status: 'pending',
      providerMessage: 'Clés API de la passerelle non configurées.',
    };
  }

  const cleanEndpoint = resolveEndpointOrThrow(apiUrl);
  const endpoint = `${cleanEndpoint}/checkout/sessions/${encodeURIComponent(cleanToken)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(endpoint, {
      method: 'GET',
      headers: buildGatewayHeaders({
        secretKey,
        publicKey,
        provider,
        mode: platformCreds.mode,
      }),
      redirect: 'error',
      signal: controller.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      status?: string;
      payment_status?: string;
      checkout_status?: string;
      amount?: number | string;
      amount_xof?: number | string;
      amountXof?: number | string;
      total_amount?: number | string;
      currency?: string;
      receipt_url?: string;
      receiptUrl?: string;
      message?: string;
      provider_message?: string;
    };
    const st = String(
      provider === 'WAVE' ? data.payment_status || '' : data.status || '',
    )
      .toLowerCase()
      .trim();
    const rawAmt =
      provider === 'WAVE'
        ? data.amount ?? data.amount_xof ?? data.amountXof ?? data.total_amount
        : data.amount_xof ?? data.amountXof ?? data.total_amount;
    const parsedAmount = rawAmt !== undefined ? Number(rawAmt) : undefined;
    const currency =
      typeof data.currency === 'string'
        ? data.currency.trim().toUpperCase()
        : undefined;

    if (
      resp.ok &&
      (st === 'completed' || st === 'paid' || st === 'succeeded')
    ) {
      return {
        completed: true,
        status: 'completed',
        amountXof:
          parsedAmount !== undefined && Number.isFinite(parsedAmount)
            ? parsedAmount
            : undefined,
        currency,
        receiptUrl:
          typeof (data.receipt_url || data.receiptUrl) === 'string'
            ? String(data.receipt_url || data.receiptUrl)
            : undefined,
      };
    }
    if (st === 'cancelled' || st === 'canceled') {
      return {
        completed: false,
        status: 'cancelled',
        providerMessage:
          data.provider_message || data.message || 'Paiement annulé.',
      };
    }
    if (st === 'failed') {
      return {
        completed: false,
        status: 'failed',
        providerMessage:
          data.provider_message || data.message || 'Paiement refusé.',
      };
    }
    return {
      completed: false,
      status: 'pending',
      providerMessage:
        data.provider_message ||
        data.message ||
        'Paiement en attente de confirmation.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function signUniversalWebhookPayload(
  payload: unknown,
  secret: string,
): string {
  const serialized =
    typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  return crypto
    .createHmac('sha256', secret)
    .update(serialized)
    .digest('hex');
}

/**
 * Verifies universal payment webhook authenticity using constant-time HMAC-SHA256
 * against configured platform/restaurant webhook secrets. Fails closed when unconfigured.
 */
export async function verifyWaveWebhookSignature(
  params: {
    rawBody?: string;
    signatureHeader?: string;
    restaurantWebhookSecret?: string;
    nowMs?: number;
  },
  kx?: Knex | Knex.Transaction,
): Promise<boolean> {
  if (
    typeof params.rawBody !== 'string' ||
    params.rawBody.length === 0 ||
    typeof params.signatureHeader !== 'string' ||
    params.signatureHeader.trim() === ''
  ) {
    return false;
  }

  const parts = params.signatureHeader.split(',').map((part) => part.trim());
  const timestampPart = parts.find((part) => part.startsWith('t='));
  const timestampRaw = timestampPart?.slice(2) || '';
  const signatures = parts
    .filter((part) => part.startsWith('v1='))
    .map((part) => part.slice(3).trim().toLowerCase())
    .filter((signature) => /^[a-f0-9]{64}$/.test(signature));

  if (!/^\d{1,12}$/.test(timestampRaw) || signatures.length === 0) {
    return false;
  }

  const timestamp = Number(timestampRaw);
  const nowSeconds = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp < nowSeconds - 300 ||
    timestamp > nowSeconds + 30
  ) {
    return false;
  }

  const creds = await resolvePaymentPlatformCredentials(kx);
  const secrets = Array.from(
    new Set(
      [params.restaurantWebhookSecret?.trim() || '', creds.webhookSecret.trim()].filter(
        (secret) => secret.length > 0,
      ),
    ),
  );
  if (secrets.length === 0) return false;

  const signedPayload = timestampRaw + params.rawBody;
  for (const secret of secrets) {
    const expected = crypto
      .createHmac('sha256', secret)
      .update(signedPayload)
      .digest();
    for (const signature of signatures) {
      const received = Buffer.from(signature, 'hex');
      if (received.length === expected.length && crypto.timingSafeEqual(received, expected)) {
        return true;
      }
    }
  }
  return false;
}

export async function verifyUniversalWebhookSignature(
  params: {
    payload: Record<string, unknown>;
    rawBody?: string;
    signatureHeader?: string;
    restaurantWebhookSecret?: string;
  },
  kx?: Knex | Knex.Transaction,
): Promise<boolean> {
  if (
    typeof params.rawBody !== 'string' ||
    params.rawBody.length === 0 ||
    typeof params.signatureHeader !== 'string'
  ) {
    return false;
  }

  const creds = await resolvePaymentPlatformCredentials(kx);
  const secrets = Array.from(
    new Set(
      [
        params.restaurantWebhookSecret?.trim() || '',
        creds.webhookSecret.trim(),
      ].filter((secret) => secret.length > 0),
    ),
  );
  if (secrets.length === 0) return false;

  const rawSig = params.signatureHeader
    .trim()
    .replace(/^sha256=/i, '')
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(rawSig)) return false;

  const received = Buffer.from(rawSig, 'hex');
  for (const secret of secrets) {
    const expected = crypto
      .createHmac('sha256', secret)
      .update(params.rawBody)
      .digest();
    if (received.length === expected.length && crypto.timingSafeEqual(received, expected)) {
      return true;
    }
  }
  return false;
}
