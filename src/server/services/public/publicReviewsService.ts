import { withTransaction } from '../../knex.ts';
import { verifyOrderTrackingToken } from '../../auth.ts';
import { publicRepository } from '../../repositories/publicRepository.ts';
import { consumeRateLimit } from '../../rateLimit.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import { assertRestaurantOpen } from './shared.ts';

function parseReviewRatings(body: Record<string, unknown>) {
  const parseStar = (raw: unknown): number | null => {
    if (raw === undefined || raw === null || raw === '') return null;
    const n = Math.round(Number(raw));
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      throw new AppError(400, 'Chaque note doit être comprise entre 1 et 5 étoiles.');
    }
    return n;
  };

  const explicitRating = parseStar(body?.rating);
  const explicitService = parseStar(body?.serviceRating);
  const explicitFood = parseStar(body?.foodRating);
  const explicitSpeed = parseStar(body?.speedRating);

  const base = explicitRating ?? explicitService;
  if (!base) {
    throw new AppError(400, 'Veuillez choisir une note entre 1 et 5 étoiles.');
  }

  const serviceRating = explicitService ?? base;
  const foodRating = explicitFood ?? base;
  const speedRating = explicitSpeed ?? base;
  const rating =
    explicitRating ??
    Math.max(1, Math.min(5, Math.round((serviceRating + foodRating + speedRating) / 3)));

  return {
    rating,
    serviceRating,
    foodRating,
    speedRating,
    waiterName: String(body?.waiterName || '').trim().slice(0, 80),
    comment: String(body?.comment || '').trim().slice(0, 600),
  };
}

async function createReviewForTrackedOrder(
  tracked: {
    order: Record<string, unknown>;
    review: Record<string, unknown> | null;
  },
  body: Record<string, unknown>,
) {
  const { order, review } = tracked;
  if (review) {
    throw new AppError(
      409,
      'Un avis a déjà été déposé pour cette commande. Merci !',
    );
  }
  const status = String(order.status);
  if (status !== 'PAID' && status !== 'SERVED') {
    throw new AppError(
      400,
      'Vous pourrez laisser votre avis dès que la commande sera servie ou réglée.',
    );
  }

  const parsed = parseReviewRatings(body);
  const customerName = String(body?.customerName || order.customer_name || 'Client')
    .trim()
    .slice(0, 80);

  const result = await withTransaction(async (trx) => {
    const ordRow = (await trx('orders')
      .select('restaurant_id')
      .where('id', String(order.id))
      .first()) as { restaurant_id: string } | undefined;
    if (!ordRow) throw new AppError(404, 'Commande introuvable.');

    const orderType = String(order.order_type || 'QR_TABLE');
    const channel =
      orderType === 'CLICK_COLLECT' || orderType === 'DELIVERY'
        ? 'STOREFRONT_ORDER'
        : 'QR_ORDER';

    const created = await publicRepository.insertCustomerReview({
      restaurantId: ordRow.restaurant_id,
      orderId: String(order.id),
      orderNumber: String(order.order_number),
      tableLabel: String(order.table_label || orderType || ''),
      customerName,
      rating: parsed.rating,
      serviceRating: parsed.serviceRating,
      foodRating: parsed.foodRating,
      speedRating: parsed.speedRating,
      waiterName: parsed.waiterName,
      channel,
      comment: parsed.comment,
    }, trx);
    return { restaurantId: ordRow.restaurant_id, review: created };
  });

  broadcastRestaurantEvent(result.restaurantId, 'review:created', {
    review: result.review,
  });
  return { review: result.review };
}

export async function submitQrReview(
  token: string,
  orderId: string,
  body: Record<string, unknown>,
) {
  const tracked = await withTransaction((trx) => publicRepository.findTrackedQrOrder(token, orderId, trx));
  if (!tracked) {
    throw new AppError(404, 'Commande introuvable pour cette table.');
  }
  return createReviewForTrackedOrder(tracked, body);
}

export async function submitStorefrontReview(
  slug: string,
  orderId: string,
  body: Record<string, unknown>,
) {
  const tracked = await withTransaction((trx) => publicRepository.findTrackedStorefrontOrder(slug, orderId, trx));
  if (!tracked) {
    throw new AppError(404, 'Commande introuvable.');
  }
  const verified = verifyOrderTrackingToken(String(body?.token || ''));
  if (
    !verified ||
    verified.orderId !== orderId ||
    verified.restaurantId !== String(tracked.order.restaurant_id)
  ) {
    throw new AppError(404, 'Commande introuvable.');
  }
  return createReviewForTrackedOrder(tracked, body);
}

export async function submitQrServiceRating(
  token: string,
  body: Record<string, unknown>,
  clientIp = 'unknown',
) {
  const rateKey = `pub_qr_rating:${clientIp}`;
  await consumeRateLimit(
    rateKey,
    5,
    60_000,
    'Trop d’évaluations envoyées en peu de temps. Veuillez patienter un instant.',
  );

  const qrRow = await withTransaction((trx) => publicRepository.findQrContextByToken(token, trx));
  if (!qrRow) {
    throw new AppError(404, 'QR code introuvable ou invalide.');
  }
  if (qrRow.qr_status !== 'ACTIVE') {
    throw new AppError(410, 'Ce QR code a été révoqué.');
  }
  assertRestaurantOpen(qrRow);
  if (!qrRow.table_id) {
    throw new AppError(409, 'QR code non encore affecté à une table.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client salle').trim().slice(0, 80) || 'Client salle';
  const restaurantId = String(qrRow.restaurant_id);

  const created = await withTransaction((trx) => publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel: String(qrRow.table_label || ''),
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'QR_SERVICE',
    comment: parsed.comment,
  }, trx));

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await withTransaction((trx) => publicRepository.findPublicRatingStats(restaurantId, trx)),
  };
}

export async function submitStorefrontServiceRating(
  slug: string,
  body: Record<string, unknown>,
) {
  const resto = await withTransaction((trx) => publicRepository.findStorefrontBySlug(slug, trx));
  if (!resto) {
    throw new AppError(404, 'Vitrine restaurant introuvable.');
  }
  assertRestaurantOpen(resto);
  if (!resto.storefront_enabled) {
    throw new AppError(403, 'Vitrine en ligne désactivée.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client en ligne').trim().slice(0, 80) ||
    'Client en ligne';
  const restaurantId = String(resto.id);

  const created = await withTransaction((trx) => publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel: 'En ligne',
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'STOREFRONT_SERVICE',
    comment: parsed.comment,
  }, trx));

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await withTransaction((trx) => publicRepository.findPublicRatingStats(restaurantId, trx)),
  };
}

export async function getPublicReviewsContext(slug: string) {
  const resto = await withTransaction((trx) => publicRepository.findActiveRestaurantBySlug(slug, trx));
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  if (
    resto.deleted_at ||
    resto.status === 'SUSPENDED' ||
    resto.status === 'DELETED'
  ) {
    throw new AppError(403, 'Cet établissement n’est pas disponible.');
  }
  const restaurantId = String(resto.id);
  return {
    restaurant: {
      id: restaurantId,
      name: String(resto.name),
      slug: String(resto.slug),
      city: String(resto.city || ''),
      address: String(resto.address || ''),
      openingHours: String(resto.opening_hours || ''),
    },
    ratingSummary: await withTransaction((trx) => publicRepository.findPublicRatingStats(restaurantId, trx)),
    waiters: await withTransaction((trx) => publicRepository.findServiceWaiterNames(restaurantId, trx)),
    recentReviews: await withTransaction((trx) => publicRepository.findPublicRecentReviews(restaurantId, 30, trx)),
  };
}

export async function submitPublicServiceRatingBySlug(
  slug: string,
  body: Record<string, unknown>,
) {
  const resto = await withTransaction((trx) => publicRepository.findActiveRestaurantBySlug(slug, trx));
  if (!resto) {
    throw new AppError(404, 'Restaurant introuvable.');
  }
  if (
    resto.deleted_at ||
    resto.status === 'SUSPENDED' ||
    resto.status === 'DELETED'
  ) {
    throw new AppError(403, 'Cet établissement n’est pas disponible.');
  }

  const parsed = parseReviewRatings(body);
  const customerName =
    String(body?.customerName || 'Client').trim().slice(0, 80) || 'Client';
  const tableLabel =
    String(body?.tableLabel || 'Salle / Lien public').trim().slice(0, 40) ||
    'Salle / Lien public';
  const restaurantId = String(resto.id);

  const created = await withTransaction((trx) => publicRepository.insertCustomerReview({
    restaurantId,
    orderId: null,
    orderNumber: '',
    tableLabel,
    customerName,
    rating: parsed.rating,
    serviceRating: parsed.serviceRating,
    foodRating: parsed.foodRating,
    speedRating: parsed.speedRating,
    waiterName: parsed.waiterName,
    channel: 'PUBLIC_LINK',
    comment: parsed.comment,
  }, trx));

  broadcastRestaurantEvent(restaurantId, 'review:created', { review: created });
  return {
    review: created,
    ratingSummary: await withTransaction((trx) => publicRepository.findPublicRatingStats(restaurantId, trx)),
    recentReviews: await withTransaction((trx) => publicRepository.findPublicRecentReviews(restaurantId, 30, trx)),
  };
}
