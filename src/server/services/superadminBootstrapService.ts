
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { generateId } from '../db.ts';
import {
  getDbClientType,
  runWithBypassRls,
  withTransaction,
} from '../knex.ts';
import { recordAudit } from '../auth.ts';
import {
  authRepository,
} from '../repositories/authRepository.ts';
import {
  generateSecureTokenCode,
  hashAuthToken,
} from './authService.ts';
import { sendAuthTransactionalEmail } from './mailer.ts';
import { consumeRateLimit } from '../rateLimit.ts';
import { AppError } from './errors.ts';

const BOOTSTRAP_EMAIL = 'pozytyf@gmail.com';
const BOOTSTRAP_STATE_KEY = 'initial-superadmin';
const TOKEN_TTL_MS = 30 * 60 * 1000;

export async function requestInitialSuperAdminActivation(
  baseUrl: string,
  clientIp = 'unknown',
) {
  await consumeRateLimit(
    `superadmin-bootstrap:${clientIp}`,
    3,
    60 * 60 * 1000,
    'Trop de demandes. Réessayez dans une heure.',
  );

  const cleanBaseUrl = baseUrl.replace(/\/+$/, '');
  if (!/^https:\/\//i.test(cleanBaseUrl) && process.env.NODE_ENV === 'production') {
    throw new AppError(500, 'URL HTTPS de l’application non configurée.');
  }

  const result = await runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const stateQuery = trx('superadmin_bootstrap_state')
        .where({ singleton_key: BOOTSTRAP_STATE_KEY });

      if (getDbClientType(trx) === 'pg') {
        stateQuery.forUpdate();
      }

      const state = await stateQuery.first();

      if (!state) {
        throw new AppError(
          503,
          'Initialisation Super-admin indisponible : migration requise.',
        );
      }

      if (state.completed_at || state.super_admin_user_id) {
        throw new AppError(
          409,
          'La procédure du premier Super-admin est déjà terminée.',
        );
      }

      const existingAdmin = await trx('users')
        .where({ global_role: 'SUPER_ADMIN' })
        .first('id');

      if (existingAdmin) {
        throw new AppError(
          409,
          'Un compte Super-admin existe déjà. Initialisation refusée.',
        );
      }

      let user = await trx('users')
        .whereRaw('lower(email) = lower(?)', [BOOTSTRAP_EMAIL])
        .first(
          'id',
          'email',
          'global_role',
          'role',
          'tenant_id',
          'activation_pending',
          'status',
        );

      const now = new Date().toISOString();

      if (user) {
        const isReusablePendingAccount =
          user.global_role === 'USER' &&
          user.role !== 'SUPER_ADMIN' &&
          !user.tenant_id &&
          Boolean(user.activation_pending);

        if (!isReusablePendingAccount) {
          throw new AppError(
            409,
            'Cette adresse e-mail est déjà associée à un autre compte.',
          );
        }
      } else {
        const userId = generateId('usr');
        const unusablePassword = crypto.randomBytes(48).toString('hex');

        await trx('users').insert({
          id: userId,
          tenant_id: null,
          email: BOOTSTRAP_EMAIL,
          password_hash: bcrypt.hashSync(unusablePassword, 12),
          full_name: 'Administrateur initial Resto’MAX',
          phone: null,
          role: 'OWNER',
          global_role: 'USER',
          permissions_json: '[]',
          status: 'ACTIVE',
          token_version: 1,
          activation_pending: 1,
          email_verified: 0,
          invited_at: now,
          created_at: now,
          updated_at: now,
        });

        user = {
          id: userId,
          email: BOOTSTRAP_EMAIL,
          global_role: 'USER',
          role: 'OWNER',
          tenant_id: null,
          activation_pending: 1,
          status: 'ACTIVE',
        };
      }

      await authRepository.invalidateUnusedAuthTokens(
        user.id,
        'SUPERADMIN_BOOTSTRAP',
        trx,
      );

      const rawToken = generateSecureTokenCode();
      await authRepository.createAuthToken(
        {
          userId: user.id,
          email: BOOTSTRAP_EMAIL,
          tokenHash: hashAuthToken(rawToken),
          tokenType: 'SUPERADMIN_BOOTSTRAP',
          expiresAt: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
        },
        trx,
      );

      const smtpConfig =
        await authRepository.resolveTransactionalSmtpConfig(undefined, trx);

      const emailResult = await sendAuthTransactionalEmail({
        to: BOOTSTRAP_EMAIL,
        fullName: 'Administrateur Resto’MAX',
        type: 'SUPERADMIN_BOOTSTRAP',
        actionUrl:
          `${cleanBaseUrl}/activation-superadmin?token=${encodeURIComponent(rawToken)}`,
        tokenCode: rawToken,
        smtpConfig,
      });

      if (!emailResult.dispatched) {
        await authRepository.invalidateUnusedAuthTokens(
          user.id,
          'SUPERADMIN_BOOTSTRAP',
          trx,
        );

        return {
          sent: false,
          userId: user.id,
          emailStatus: emailResult.status,
        };
      }

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: 'system-bootstrap',
        actorRole: 'SYSTEM',
        restaurantId: null,
        action: 'SUPERADMIN_BOOTSTRAP_REQUESTED',
        targetType: 'USER',
        targetId: user.id,
        details: 'Demande du premier compte Super-admin ; activation par e-mail requise.',
      });

      return {
        sent: true,
        userId: user.id,
        emailStatus: emailResult.status,
      };
    }),
  );

  if (!result.sent) {
    throw new AppError(
      503,
      `E-mail d’activation non envoyé (${result.emailStatus}). Vérifiez la configuration SMTP puis réessayez.`,
    );
  }

  return {
    ok: true,
    message: 'Le lien d’activation a été envoyé à l’adresse autorisée.',
    emailStatus: result.emailStatus,
  };
}
