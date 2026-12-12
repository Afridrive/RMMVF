import type { Knex } from 'knex';
import { generateId, getKnex } from '../db.ts';
import { decryptSecret, encryptSecret } from '../secrets.ts';
import {
  type B2bInvoiceEmailPayload,
  type CriticalStockEmailPayload,
  type CriticalStockSummaryEmailPayload,
  type EmailDispatchResult,
  type ObservabilityAlertEmailPayload,
  type SmtpRuntimeConfig,
  sendAuthTransactionalEmail,
  sendB2bInvoiceEmail,
  sendCriticalStockAlertEmail,
  sendCriticalStockSummaryEmail,
  sendObservabilityAlertEmail,
} from './mailer.ts';
import { recordDomainFailure, recordDomainSuccess } from './observabilityService.ts';

export type EmailRetryJobType =
  | 'CRITICAL_STOCK_ALERT'
  | 'CRITICAL_STOCK_SUMMARY'
  | 'B2B_INVOICE'
  | 'AUTH_TRANSACTIONAL'
  | 'OBSERVABILITY_ALERT';

export function computeExponentialBackoffIso(
  attempt: number,
  baseSeconds = 60,
  maxSeconds = 3600,
  nowMs = Date.now(),
): string {
  const safeAttempt = Math.max(0, Math.min(20, Math.floor(attempt)));
  const delaySec = Math.min(maxSeconds, baseSeconds * Math.pow(2, safeAttempt));
  return new Date(nowMs + delaySec * 1000).toISOString();
}

export async function enqueueFailedEmail(params: {
  restaurantId?: string | null;
  notificationId?: string | null;
  jobType: EmailRetryJobType;
  recipientEmail: string;
  subject: string;
  payload: unknown;
  errorMessage?: string;
  maxRetries?: number;
  kx?: Knex | Knex.Transaction;
}): Promise<string> {
  const conn = params.kx || getKnex();
  const id = generateId('emlq');
  const nowIso = new Date().toISOString();
  const maxRetries = Math.max(1, Math.min(10, Number(params.maxRetries || 5)));

  await conn('email_retry_queue').insert({
    id,
    restaurant_id: params.restaurantId ?? null,
    notification_id: params.notificationId ?? null,
    job_type: params.jobType,
    recipient_email: params.recipientEmail.slice(0, 500),
    subject: params.subject.slice(0, 300),
    payload_encrypted: encryptSecret(JSON.stringify(params.payload)),
    status: 'PENDING',
    retry_count: 0,
    max_retries: maxRetries,
    next_retry_at: computeExponentialBackoffIso(0),
    last_retry_at: null,
    last_error: String(params.errorMessage || 'Échec envoi initial SMTP').slice(0, 1000),
    sent_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  });

  return id;
}

async function dispatchQueuedPayload(
  jobType: EmailRetryJobType,
  rawPayload: Record<string, unknown>,
): Promise<EmailDispatchResult> {
  switch (jobType) {
    case 'CRITICAL_STOCK_ALERT':
      return sendCriticalStockAlertEmail(
        rawPayload as unknown as CriticalStockEmailPayload,
      );
    case 'CRITICAL_STOCK_SUMMARY':
      return sendCriticalStockSummaryEmail(
        rawPayload as unknown as CriticalStockSummaryEmailPayload,
      );
    case 'B2B_INVOICE':
      return sendB2bInvoiceEmail(
        rawPayload as unknown as B2bInvoiceEmailPayload,
      );
    case 'AUTH_TRANSACTIONAL':
      return sendAuthTransactionalEmail(
        rawPayload as unknown as {
          to: string;
          fullName: string;
          type:
  | 'PASSWORD_RESET'
  | 'EMAIL_VERIFY'
  | 'STAFF_INVITE'
  | 'SUPERADMIN_BOOTSTRAP';
          actionUrl: string;
          tokenCode: string;
          restaurantName?: string;
          roleLabel?: string;
          smtpConfig?: SmtpRuntimeConfig;
        },
      );
    case 'OBSERVABILITY_ALERT':
      return sendObservabilityAlertEmail(
        rawPayload as unknown as ObservabilityAlertEmailPayload,
      );
    default:
      return {
        dispatched: false,
        status: 'FAILED',
        recipients: [],
        errorMessage: `Type de tâche e-mail inconnu : ${String(jobType)}`,
      };
  }
}

export async function processPendingEmailQueue(
  options: {
    limit?: number;
    restaurantId?: string;
    forceDue?: boolean;
    kx?: Knex | Knex.Transaction;
  } = {},
) {
  const conn = options.kx || getKnex();
  const limit = Math.max(1, Math.min(200, Number(options.limit || 50)));
  const nowIso = new Date().toISOString();

  const query = conn('email_retry_queue')
    .select('*')
    .where('status', 'PENDING');

  if (options.restaurantId) {
    query.where('restaurant_id', options.restaurantId);
  }
  if (!options.forceDue) {
    query.where((qb) => {
      qb.whereNull('next_retry_at').orWhere('next_retry_at', '<=', nowIso);
    });
  }

  const dueRows = (await query
    .orderBy('created_at', 'asc')
    .limit(limit)) as Array<Record<string, unknown>>;

  let processed = 0;
  let sent = 0;
  let rescheduled = 0;
  let failedPermanently = 0;

  for (const row of dueRows) {
    processed += 1;
    const id = String(row.id);
    const jobType = String(row.job_type) as EmailRetryJobType;
    const retryCount = Number(row.retry_count || 0);
    const maxRetries = Math.max(1, Number(row.max_retries || 5));
    const notificationId = row.notification_id ? String(row.notification_id) : null;

    let decoded: Record<string, unknown> | null = null;
    try {
      const plaintext = decryptSecret(String(row.payload_encrypted || ''));
      decoded = JSON.parse(plaintext) as Record<string, unknown>;
    } catch (err) {
      failedPermanently += 1;
      const errMsg =
        err instanceof Error ? err.message : 'Payload e-mail chiffré illisible.';
      await conn('email_retry_queue')
        .where('id', id)
        .update({
          status: 'FAILED',
          retry_count: retryCount + 1,
          next_retry_at: null,
          last_retry_at: nowIso,
          last_error: errMsg,
          updated_at: nowIso,
        });
      recordDomainFailure('email_queue', errMsg, { queueId: id, jobType });
      continue;
    }

    const result = await dispatchQueuedPayload(jobType, decoded);
    const attemptNow = new Date().toISOString();

    if (result.dispatched) {
      sent += 1;
      await conn('email_retry_queue')
        .where('id', id)
        .update({
          status: 'SENT',
          retry_count: retryCount + 1,
          next_retry_at: null,
          last_retry_at: attemptNow,
          last_error: '',
          sent_at: attemptNow,
          updated_at: attemptNow,
        });

      if (notificationId) {
        await conn('notifications')
          .where('id', notificationId)
          .update({ email_dispatched: 1, email_status: 'SENT' });
      }
      recordDomainSuccess('email_queue');
      continue;
    }

    if (result.status === 'SKIPPED') {
      await conn('email_retry_queue')
        .where('id', id)
        .update({
          status: 'SKIPPED',
          next_retry_at: null,
          last_retry_at: attemptNow,
          last_error: 'Aucun destinataire valide.',
          updated_at: attemptNow,
        });
      continue;
    }

    const nextCount = retryCount + 1;
    const errMsg =
      result.errorMessage ||
      (result.status === 'QUEUED_NO_SMTP'
        ? 'Transport SMTP non configuré'
        : 'Échec envoi SMTP');

    if (nextCount >= maxRetries) {
      failedPermanently += 1;
      await conn('email_retry_queue')
        .where('id', id)
        .update({
          status: 'FAILED',
          retry_count: nextCount,
          next_retry_at: null,
          last_retry_at: attemptNow,
          last_error: errMsg.slice(0, 1000),
          updated_at: attemptNow,
        });
      if (notificationId) {
        await conn('notifications')
          .where('id', notificationId)
          .update({ email_dispatched: 0, email_status: 'FAILED' });
      }
      recordDomainFailure('email_queue', `Échec définitif e-mail ${jobType}: ${errMsg}`, {
        queueId: id,
        recipient: row.recipient_email,
      });
    } else {
      rescheduled += 1;
      await conn('email_retry_queue')
        .where('id', id)
        .update({
          status: 'PENDING',
          retry_count: nextCount,
          next_retry_at: computeExponentialBackoffIso(nextCount),
          last_retry_at: attemptNow,
          last_error: errMsg.slice(0, 1000),
          updated_at: attemptNow,
        });
    }
  }

  return {
    processed,
    sent,
    rescheduled,
    failedPermanently,
  };
}
