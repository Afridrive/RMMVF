
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { generateId } from '../db.ts';
import {
  getDbClientType,
  runWithBypassRls,
  withTransaction,
} from '../knex.ts';
import { recordAudit } from '../auth.ts';
import { authRepository } from '../repositories/authRepository.ts';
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

function isValidBootstrapToken(token: string): boolean {
  return /^[a-f0-9]{48}$/i.test(token);
}

function isPendingBootstrapUser(user: any): boolean {
  return Boolean(
    user &&
      String(user.email || '').toLowerCase() === BOOTSTRAP_EMAIL &&
      user.global_role === 'USER' &&
      user.role !== 'SUPER_ADMIN' &&
      !user.tenant_id &&
      Boolean(user.activation_pending) &&
      user.status === 'ACTIVE',
  );
}

/**
 * Demande l'activation du premier Super-admin.
 * Le compte reste sans privilège jusqu'à validation du lien e-mail.
 */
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

  if (
    !/^https:\/\//i.test(cleanBaseUrl) &&
    process.env.NODE_ENV === 'production'
  ) {
    throw new AppError(
      500,
      'URL HTTPS de l’application non configurée.',
    );
  }

  const prepared = await runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const stateQuery = trx('superadmin_bootstrap_state')
        .where({ singleton_key: BOOTSTRAP_STATE_KEY });

      if (getDbClientType(trx) === 'pg') {
        stateQuery.forUpdate();
      }

      const state = await stateQuery.first();

      if (!state) {
        throw new AppError(503, 'Migration de bootstrap requise.');
      }

      if (state.completed_at || state.super_admin_user_id) {
        throw new AppError(409, 'La procédure est déjà terminée.');
      }

      const existingAdmin = await trx('users')
        .where({ global_role: 'SUPER_ADMIN' })
        .first('id');

      if (existingAdmin) {
        throw new AppError(409, 'Un Super-admin existe déjà.');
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
        if (!isPendingBootstrapUser(user)) {
          throw new AppError(
            409,
            'Cette adresse e-mail est déjà associée à un compte existant.',
          );
        }

        await trx('users')
          .where({ id: user.id })
          .update({
            email_verified: 0,
            email_verified_at: null,
            updated_at: now,
          });
      } else {
        const userId = generateId('usr');
        const randomPassword = crypto.randomBytes(48).toString('hex');

        await trx('users').insert({
          id: userId,
          tenant_id: null,
          email: BOOTSTRAP_EMAIL,
          password_hash: bcrypt.hashSync(randomPassword, 12),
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
        await authRepository.resolveTransactionalSmtpConfig(
          undefined,
          trx,
        );

      await recordAudit(trx, {
        actorUserId: null,
        actorEmail: 'system-bootstrap',
        actorRole: 'SYSTEM',
        restaurantId: null,
        action: 'SUPERADMIN_BOOTSTRAP_REQUESTED',
        targetType: 'USER',
        targetId: user.id,
        details:
          'Compte initial en attente ; validation e-mail obligatoire.',
      });

      return {
        userId: user.id,
        rawToken,
        smtpConfig,
      };
    }),
  );

  // L'e-mail est envoyé après le commit de la transaction.
  const emailResult = await sendAuthTransactionalEmail({
    to: BOOTSTRAP_EMAIL,
    fullName: 'Administrateur Resto’MAX',
    type: 'SUPERADMIN_BOOTSTRAP',
    actionUrl:
      `${cleanBaseUrl}/activation-superadmin?token=${encodeURIComponent(prepared.rawToken)}`,
    tokenCode: prepared.rawToken,
    smtpConfig: prepared.smtpConfig,
  });

  if (!emailResult.dispatched) {
    await runWithBypassRls(() =>
      withTransaction(async (trx) => {
        await authRepository.invalidateUnusedAuthTokens(
          prepared.userId,
          'SUPERADMIN_BOOTSTRAP',
          trx,
        );
      }),
    );

    throw new AppError(
      503,
      `E-mail non envoyé (${emailResult.status}). Vérifiez le SMTP puis réessayez.`,
    );
  }

  return {
    ok: true,
    message: 'Le lien d’activation a été envoyé à l’adresse autorisée.',
    emailStatus: emailResult.status,
  };
}

/**
 * Vérifie un lien d'activation sans modifier le compte.
 */
export async function validateInitialSuperAdminActivation(
  rawToken: string,
) {
  const token =
    typeof rawToken === 'string'
      ? rawToken.trim().toLowerCase()
      : '';

  if (!isValidBootstrapToken(token)) {
    return { valid: false };
  }

  return runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const state = await trx('superadmin_bootstrap_state')
        .where({ singleton_key: BOOTSTRAP_STATE_KEY })
        .first();

      if (!state || state.completed_at || state.super_admin_user_id) {
        return { valid: false };
      }

      const record = await trx('auth_tokens')
        .where({
          token_hash: hashAuthToken(token),
          token_type: 'SUPERADMIN_BOOTSTRAP',
        })
        .first(
          'id',
          'user_id',
          'email',
          'expires_at',
          'used_at',
        );

      if (
        !record ||
        record.used_at ||
        String(record.email || '').toLowerCase() !== BOOTSTRAP_EMAIL
      ) {
        return { valid: false };
      }

      const expiresAt = new Date(record.expires_at).getTime();

      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        return { valid: false };
      }

      const user = await trx('users')
        .where({ id: record.user_id })
        .first(
          'id',
          'email',
          'full_name',
          'global_role',
          'role',
          'tenant_id',
          'activation_pending',
          'status',
        );

      if (!isPendingBootstrapUser(user)) {
        return { valid: false };
      }

      return {
        valid: true,
        fullName: user.full_name,
        expiresAt: record.expires_at,
      };
    }),
  );
}

/**
 * Active le premier Super-admin.
 *
 * Le verrouillage de la ligne singleton sérialise les activations.
 * Le rôle, le jeton, l'état permanent et l'audit sont modifiés
 * dans une seule transaction.
 */
export async function activateInitialSuperAdmin(
  body: Record<string, unknown>,
) {
  const token =
    typeof body?.token === 'string'
      ? body.token.trim().toLowerCase()
      : '';

  const newPassword =
    typeof body?.newPassword === 'string'
      ? body.newPassword
      : '';

  if (!isValidBootstrapToken(token)) {
    throw new AppError(400, 'Lien d’activation invalide ou expiré.');
  }

  if (
    newPassword.length < 12 ||
    newPassword.length > 200 ||
    !/[a-z]/.test(newPassword) ||
    !/[A-Z]/.test(newPassword) ||
    !/[0-9]/.test(newPassword) ||
    !/[^A-Za-z0-9]/.test(newPassword)
  ) {
    throw new AppError(
      400,
      'Le mot de passe doit comporter au moins 12 caractères, avec une minuscule, une majuscule, un chiffre et un caractère spécial.',
    );
  }

  // Calcul du hash avant le verrouillage transactionnel.
  const passwordHash = bcrypt.hashSync(newPassword, 12);
  const now = new Date().toISOString();

  const activatedUserId = await runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const stateQuery = trx('superadmin_bootstrap_state')
        .where({ singleton_key: BOOTSTRAP_STATE_KEY });

      if (getDbClientType(trx) === 'pg') {
        stateQuery.forUpdate();
      }

      const state = await stateQuery.first();

      if (!state || state.completed_at || state.super_admin_user_id) {
        throw new AppError(
          409,
          'La procédure de premier Super-admin est déjà terminée.',
        );
      }

      const existingAdmin = await trx('users')
        .where({ global_role: 'SUPER_ADMIN' })
        .first('id');

      if (existingAdmin) {
        throw new AppError(409, 'Un Super-admin existe déjà.');
      }

      const tokenQuery = trx('auth_tokens').where({
        token_hash: hashAuthToken(token),
        token_type: 'SUPERADMIN_BOOTSTRAP',
      });

      if (getDbClientType(trx) === 'pg') {
        tokenQuery.forUpdate();
      }

      const record = await tokenQuery.first(
        'id',
        'user_id',
        'email',
        'expires_at',
        'used_at',
      );

      if (
        !record ||
        record.used_at ||
        String(record.email || '').toLowerCase() !== BOOTSTRAP_EMAIL
      ) {
        throw new AppError(400, 'Lien d’activation invalide ou expiré.');
      }

      const expiresAt = new Date(record.expires_at).getTime();

      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        throw new AppError(400, 'Lien d’activation invalide ou expiré.');
      }

      const userQuery = trx('users').where({ id: record.user_id });

      if (getDbClientType(trx) === 'pg') {
        userQuery.forUpdate();
      }

      const user = await userQuery.first();

      if (!isPendingBootstrapUser(user)) {
        throw new AppError(409, 'Le compte ne peut plus être activé.');
      }

      // Attribution des privilèges après validation du jeton.
      const updatedUsers = await trx('users')
        .where({
          id: user.id,
          global_role: 'USER',
          activation_pending: 1,
        })
        .update({
          password_hash: passwordHash,
          global_role: 'SUPER_ADMIN',
          role: 'OWNER',
          tenant_id: null,
          status: 'ACTIVE',
          activation_pending: 0,
          email_verified: 1,
          email_verified_at: now,
          activated_at: now,
          token_version: trx.raw('token_version + 1'),
          updated_at: now,
        });

      if (Number(updatedUsers) !== 1) {
        throw new AppError(
          409,
          'Le compte a changé et ne peut plus être activé.',
        );
      }

      await authRepository.markAuthTokenUsed(record.id, trx);

      await authRepository.invalidateUnusedAuthTokens(
        user.id,
        'SUPERADMIN_BOOTSTRAP',
        trx,
      );

      const completed = await trx('superadmin_bootstrap_state')
        .where({
          singleton_key: BOOTSTRAP_STATE_KEY,
        })
        .whereNull('completed_at')
        .whereNull('super_admin_user_id')
        .update({
          completed_at: now,
          super_admin_user_id: user.id,
        });

      if (Number(completed) !== 1) {
        throw new AppError(
          409,
          'La procédure de bootstrap est déjà verrouillée.',
        );
      }

      await recordAudit(trx, {
        actorUserId: user.id,
        actorEmail: BOOTSTRAP_EMAIL,
        actorRole: 'SUPER_ADMIN',
        restaurantId: null,
        action: 'INITIAL_SUPERADMIN_ACTIVATED',
        targetType: 'USER',
        targetId: user.id,
        details:
          'Premier Super-admin activé après validation du jeton e-mail.',
      });

      return user.id;
    }),
  );

  return {
    ok: true,
    message:
      'Votre compte Super-admin est activé. Vous pouvez maintenant vous connecter.',
    userId: activatedUserId,
  };
}
