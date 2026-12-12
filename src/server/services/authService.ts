import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { generateId, getKnex } from '../db.ts';
import {
  runWithBypassRls,
  runWithSuperAdminContext,
  runWithTenantContext,
  withTransaction,
} from '../knex.ts';
import {
  type AuthContext,
  recordAudit,
  resolveAuthContext,
  signSessionToken,
} from '../auth.ts';
import { resolveEffectivePermissions } from '../rbac.ts';
import {
  AuthRepository,
  authRepository,
} from '../repositories/authRepository.ts';
import {
  isEnvSmtpConfigured,
  isSmtpAvailable,
  sendAuthTransactionalEmail,
} from './mailer.ts';
import { enqueueFailedEmail } from './emailQueueService.ts';
import { BaseService } from './BaseService.ts';
import { AppError } from './errors.ts';
import {
  clearRateLimit,
  consumeRateLimit,
} from '../rateLimit.ts';
import type { Role } from '../../types/index.ts';

export function hashAuthToken(raw: string): string {
  return crypto.createHash('sha256').update(raw.trim()).digest('hex');
}

export function generateSecureTokenCode(): string {
  return crypto.randomBytes(24).toString('hex');
}

export class AuthService extends BaseService<AuthRepository> {
  constructor(repo = authRepository) {
    super(repo);
  }

  async login(
    body: Record<string, unknown>,
    userAgent: string,
    _clientIp = 'unknown',
  ) {
    const rawIdentifier =
      typeof body?.identifier === 'string' && body.identifier.trim()
        ? body.identifier
        : typeof body?.email === 'string' && body.email.trim()
          ? body.email
          : typeof body?.username === 'string' && body.username.trim()
            ? body.username
            : null;
    const { password } = body || {};
    if (typeof rawIdentifier !== 'string' || typeof password !== 'string') {
      throw new AppError(400, 'Identifiant et mot de passe requis.');
    }

    const normalizedIdentifier = rawIdentifier.trim().toLowerCase();
    const loginRateKey = `login:${normalizedIdentifier}`;
    await consumeRateLimit(
      loginRateKey,
      15,
      15 * 60_000,
      'Trop de tentatives de connexion. Réessayez dans quelques minutes.',
    );

    const user = await runWithBypassRls(() =>
      authRepository.findUserByIdentifier(normalizedIdentifier),
    );
    const passwordMatches = Boolean(
      user && bcrypt.compareSync(password, user.password_hash),
    );
    if (!user || !passwordMatches) {
      // Diagnostic sans donnée sensible : ne jamais journaliser email, mot de passe ou hash.
      console.warn('[auth-login] credentials-rejected', {
        accountFound: Boolean(user),
        passwordMatches,
        hashFormatValid: Boolean(
          user &&
          /^\$2[aby]\$\d{2}\$/.test(user.password_hash) &&
          user.password_hash.length === 60,
        ),
      });
      throw new AppError(401, 'Identifiants incorrects.');
    }
    await clearRateLimit(loginRateKey);

    if (user.activation_pending) {
      throw new AppError(
        403,
        'Votre compte employé est en attente d’activation. Ouvrez le lien d’invitation reçu pour définir votre mot de passe.',
      );
    }

    if (user.status !== 'ACTIVE') {
      throw new AppError(403, 'Ce compte utilisateur est suspendu ou révoqué.');
    }

    let restaurantId: string | null = null;
    let restaurantName: string | null = null;
    let restaurantSlug: string | null = null;
    let restaurantStatus: string | null = null;
    let effectiveRole: Role = 'OWNER';
    let customPerms: string[] = [];

    if (user.global_role === 'SUPER_ADMIN') {
      effectiveRole = 'SUPER_ADMIN';
    } else {
      const member = await runWithBypassRls(() =>
        authRepository.findPrimaryMembershipForUser(user.id),
      );
      if (!member || member.member_status !== 'ACTIVE') {
        throw new AppError(403, 'Aucun accès actif à un restaurant.');
      }
      if (member.deleted_at || member.restaurant_status === 'DELETED') {
        throw new AppError(403, 'Établissement supprimé.');
      }
      if (member.restaurant_status === 'SUSPENDED') {
        throw new AppError(
          403,
          'Votre établissement est temporairement suspendu. Contactez le support Resto’MAX.',
        );
      }

      restaurantId = String(member.restaurant_id);
      restaurantName = String(member.restaurant_name);
      restaurantSlug = String(member.restaurant_slug);
      restaurantStatus = String(member.restaurant_status);
      effectiveRole = member.role as Role;
      try {
        customPerms = JSON.parse(String(member.custom_permissions_json || '[]'));
      } catch {
        customPerms = [];
      }
    }

    const sessionId = generateId('ses');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();

    const persistLogin = () =>
      withTransaction(async (trx) => {
        await authRepository.createSession(
          {
            sessionId,
            userId: user.id,
            restaurantId,
            expiresAt,
            userAgent: userAgent.slice(0, 200),
            now,
          },
          trx,
        );
        await authRepository.updateLastLogin(user.id, now, trx);
        await recordAudit(trx, {
          actorUserId: user.id,
          actorEmail: user.email || user.username || user.id,
          actorRole: effectiveRole,
          restaurantId,
          action: 'USER_LOGIN',
          targetType: 'SESSION',
          targetId: sessionId,
          details: 'Connexion réussie',
        });
      });
    if (effectiveRole === 'SUPER_ADMIN') {
      await runWithSuperAdminContext(persistLogin);
    } else {
      await runWithTenantContext(restaurantId!, persistLogin);
    }

    const token = signSessionToken({
      sessionId,
      userId: user.id,
      tokenVersion: Number(user.token_version ?? 1),
    });
    const venues =
      effectiveRole === 'SUPER_ADMIN'
        ? []
        : await runWithTenantContext(restaurantId!, () =>
            authRepository.findUserVenues(user.id),
          );

    return {
      token,
      user: {
        id: user.id,
        email: user.email || null,
        username: user.username || null,
        fullName: user.full_name,
        phone: user.phone,
        role: effectiveRole,
        status: user.status,
        emailVerified: user.email ? Boolean(user.email_verified) : true,
        hasPin: Boolean(user.pin_hash),
        restaurantId,
        restaurantName,
        restaurantSlug,
        restaurantStatus,
        permissions: resolveEffectivePermissions(
          effectiveRole,
          customPerms as never[],
        ),
        venues,
      },
    };
  }

  async registerRestaurant(
    body: Record<string, unknown>,
    userAgent: string,
    baseUrl = '',
  ) {
    const {
      restaurantName,
      city,
      ownerName,
      email,
      phone,
      password,
      planCode,
    } = body || {};

    if (
      typeof restaurantName !== 'string' ||
      restaurantName.trim().length < 2 ||
      typeof ownerName !== 'string' ||
      ownerName.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      throw new AppError(
        400,
        'Veuillez fournir le nom du restaurant, votre nom, un email valide et un mot de passe (min. 8 caractères).',
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await runWithBypassRls(() =>
      authRepository.findUserByEmail(normalizedEmail),
    );
    if (existing) {
      throw new AppError(409, 'Un compte existe déjà avec cet email.');
    }

    const selectedPlan = await authRepository.findPlanForRegistration(
      String(planCode || 'ESSENTIEL').toUpperCase(),
    );

    const now = new Date().toISOString();
    const trialDays = selectedPlan?.trial_days || 14;
    const trialEndsAt = new Date(Date.now() + trialDays * 86400000).toISOString();
    const restaurantId = generateId('rest');
    const userId = generateId('usr');
    const memberId = generateId('mem');
    const subId = generateId('sub');
    const sessionId = generateId('ses');

    const slugBase = restaurantName
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const slug = `${slugBase || 'restaurant'}-${Math.floor(1000 + Math.random() * 9000)}`;
    const passwordHash = bcrypt.hashSync(password, 10);

    try {
      await withTransaction(async (trx) => {
        await authRepository.createRestaurantWithOwnerAndStarterData(
          {
            restaurantId,
            restaurantName: restaurantName.trim(),
            slug,
            email: normalizedEmail,
            phone: String(phone || '').trim(),
            city: String(city || 'Abidjan').trim(),
            userId,
            ownerName: ownerName.trim(),
            passwordHash,
            memberId,
            subId,
            planId: selectedPlan.id,
            trialEndsAt,
            sessionId,
            sessionExpiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
            userAgent: userAgent.slice(0, 200),
            now,
          },
          trx,
        );

        await recordAudit(trx, {
          actorUserId: userId,
          actorEmail: normalizedEmail,
          actorRole: 'OWNER',
          restaurantId,
          action: 'RESTAURANT_REGISTERED',
          targetType: 'RESTAURANT',
          targetId: restaurantId,
          details: `Création restaurant ${restaurantName.trim()} (${trialDays} jours essai)`,
        });
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur lors de la création du restaurant.');
    }

    const rawVerifyCode = generateSecureTokenCode();
    await authRepository.createAuthToken({
      userId,
      email: normalizedEmail,
      tokenHash: hashAuthToken(rawVerifyCode),
      tokenType: 'EMAIL_VERIFY',
      expiresAt: new Date(Date.now() + 24 * 3600000).toISOString(),
    });
    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const smtpConfig = await authRepository.resolveTransactionalSmtpConfig(userId);
    const verifyPayload = {
      to: normalizedEmail,
      fullName: ownerName.trim(),
      type: 'EMAIL_VERIFY' as const,
      actionUrl: `${cleanBase}/verifier-email?token=${encodeURIComponent(rawVerifyCode)}`,
      tokenCode: rawVerifyCode,
      smtpConfig,
    };
    void sendAuthTransactionalEmail(verifyPayload).then(async (res) => {
      if (res.status === 'FAILED') {
        await enqueueFailedEmail({
          restaurantId,
          jobType: 'AUTH_TRANSACTIONAL',
          recipientEmail: normalizedEmail,
          subject: '[Resto’MAX] Vérifiez votre adresse e-mail',
          payload: verifyPayload,
          errorMessage: res.errorMessage,
        });
      }
    });

    const token = signSessionToken({ sessionId, userId, tokenVersion: 1 });
    return {
      token,
      emailVerificationRequired: true,
      ...(process.env.NODE_ENV !== 'production' && !isSmtpAvailable(smtpConfig)
        ? { previewVerifyToken: rawVerifyCode }
        : {}),
      user: {
        id: userId,
        email: normalizedEmail,
        username: null,
        fullName: ownerName.trim(),
        phone: String(phone || '').trim() || null,
        role: 'OWNER' as Role,
        status: 'ACTIVE',
        emailVerified: false,
        hasPin: false,
        restaurantId,
        restaurantName: restaurantName.trim(),
        restaurantSlug: slug,
        restaurantStatus: 'TRIAL',
        permissions: resolveEffectivePermissions('OWNER'),
        venues: [
          {
            restaurantId,
            name: restaurantName.trim(),
            slug,
            city: String(city || 'Abidjan').trim(),
            status: 'TRIAL',
            role: 'OWNER',
          },
        ],
      },
    };
  }

  async getMe(token: string | null) {
    if (!token) {
      throw new AppError(401, 'Non authentifié.');
    }
    const kx = getKnex();
    const ctx = await resolveAuthContext(kx, token);
    if (!ctx) {
      throw new AppError(401, 'Session invalide ou expirée.');
    }
    const sec = await authRepository.findUserSecurityStatus(ctx.userId);
    const venues =
      ctx.role === 'SUPER_ADMIN'
        ? []
        : await authRepository.findUserVenues(ctx.userId);
    const actualEmail = sec?.email ?? ctx.emailAddress;
    return {
      id: ctx.userId,
      email: actualEmail || null,
      username: sec?.username ?? ctx.username ?? null,
      fullName: ctx.fullName,
      phone: sec?.phone || null,
      role: ctx.role,
      status: ctx.userStatus,
      emailVerified: actualEmail ? Boolean(sec?.email_verified) : true,
      hasPin: Boolean(sec?.pin_hash),
      restaurantId: ctx.restaurantId,
      restaurantName: ctx.restaurantName,
      restaurantSlug: ctx.restaurantSlug,
      restaurantStatus: ctx.restaurantStatus,
      permissions: ctx.permissions,
      venues,
    };
  }

  async getUserVenues(auth: AuthContext) {
    if (auth.role === 'SUPER_ADMIN') return [];
    return authRepository.findUserVenues(auth.userId);
  }

  async switchVenue(auth: AuthContext, restaurantId: string) {
    if (auth.role === 'SUPER_ADMIN') {
      throw new AppError(403, 'Opération réservée aux comptes établissements.');
    }
    const cleanId = typeof restaurantId === 'string' ? restaurantId.trim() : '';
    if (!cleanId) {
      throw new AppError(400, 'Identifiant d’établissement requis.');
    }
    const venues = await authRepository.findUserVenues(auth.userId);
    const target = venues.find((v) => v.restaurantId === cleanId);
    if (!target) {
      throw new AppError(403, 'Accès refusé à cet établissement.');
    }
    if (target.status === 'SUSPENDED') {
      throw new AppError(403, 'Cet établissement est actuellement suspendu.');
    }

    const kx = getKnex();
    await authRepository.switchSessionRestaurant(auth.sessionId, auth.userId, cleanId);
    const row = (await kx('restaurant_members')
      .select('role', 'custom_permissions_json')
      .where({ user_id: auth.userId, restaurant_id: cleanId })
      .first()) as
      | { role: Role; custom_permissions_json: string }
      | undefined;

    let customPerms: string[] = [];
    try {
      customPerms = JSON.parse(String(row?.custom_permissions_json || '[]'));
    } catch {
      customPerms = [];
    }

    await recordAudit(kx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: target.role,
      restaurantId: cleanId,
      action: 'VENUE_SWITCHED',
      targetType: 'RESTAURANT',
      targetId: cleanId,
      details: `Bascule vers ${target.name}`,
    });

    const sec = await authRepository.findUserSecurityStatus(auth.userId);
    const effectiveRole = (row?.role || target.role) as Role;
    const actualEmail = sec?.email ?? auth.emailAddress;
    return {
      user: {
        id: auth.userId,
        email: actualEmail || null,
        username: sec?.username ?? auth.username ?? null,
        fullName: auth.fullName,
        phone: sec?.phone || null,
        role: effectiveRole,
        status: auth.userStatus,
        emailVerified: actualEmail ? Boolean(sec?.email_verified) : true,
        hasPin: Boolean(sec?.pin_hash),
        restaurantId: target.restaurantId,
        restaurantName: target.name,
        restaurantSlug: target.slug,
        restaurantStatus: target.status,
        permissions: resolveEffectivePermissions(
          effectiveRole,
          customPerms as never[],
        ),
        venues,
      },
    };
  }

  async logout(auth?: AuthContext) {
    if (auth) {
      await authRepository.revokeSession(auth.sessionId);
      await recordAudit(getKnex(), {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: auth.restaurantId,
        action: 'USER_LOGOUT',
        targetType: 'SESSION',
        targetId: auth.sessionId,
      });
    }
  }

  async changePassword(
    auth: AuthContext,
    body: Record<string, unknown>,
  ): Promise<{ token: string }> {
    const { currentPassword, newPassword } = body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new AppError(400, 'Nouveau mot de passe trop court (min 8).');
    }
    const user = await authRepository.findUserPasswordHash(auth.userId);
    if (
      !user ||
      !bcrypt.compareSync(String(currentPassword || ''), user.password_hash)
    ) {
      throw new AppError(400, 'Mot de passe actuel incorrect.');
    }

    const newTokenVersion = await withTransaction(async (trx) => {
      const nextTv = await authRepository.updateUserPasswordHash(
        auth.userId,
        bcrypt.hashSync(newPassword, 10),
        trx,
      );
      await authRepository.revokeAllUserSessions(auth.userId, trx, {
        excludeSessionId: auth.sessionId,
        incrementTokenVersion: false,
      });
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: auth.restaurantId,
        action: 'PASSWORD_CHANGED',
        targetType: 'USER',
        targetId: auth.userId,
      });
      return nextTv;
    });

    return {
      token: signSessionToken({
        sessionId: auth.sessionId,
        userId: auth.userId,
        tokenVersion: newTokenVersion,
      }),
    };
  }

  async forgotPassword(
    body: Record<string, unknown>,
    baseUrl = '',
    _clientIp = 'unknown',
  ) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) {
      throw new AppError(400, 'Veuillez saisir une adresse e-mail valide.');
    }

    const forgotRateKey = `forgot:${email}`;
    await consumeRateLimit(
      forgotRateKey,
      8,
      15 * 60_000,
      'Trop de demandes de réinitialisation. Patientez quelques minutes.',
    );

    const user = await runWithBypassRls(() =>
      authRepository.findUserByEmail(email),
    );
    if (!user || user.status !== 'ACTIVE' || !user.email) {
      return {
        ok: true,
        message:
          'Si un compte actif correspond à cet e-mail, un lien de réinitialisation a été généré.',
      };
    }

    const smtpConfig = await authRepository.resolveTransactionalSmtpConfig(user.id);
    const smtpConfigured = isSmtpAvailable(smtpConfig);

    await authRepository.invalidateUnusedAuthTokens(user.id, 'PASSWORD_RESET');
    const rawToken = generateSecureTokenCode();
    await authRepository.createAuthToken({
      userId: user.id,
      email: user.email,
      tokenHash: hashAuthToken(rawToken),
      tokenType: 'PASSWORD_RESET',
      expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
    });

    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const resetPayload = {
      to: user.email,
      fullName: user.full_name,
      type: 'PASSWORD_RESET' as const,
      actionUrl: `${cleanBase}/reinitialiser-mot-de-passe?token=${encodeURIComponent(rawToken)}`,
      tokenCode: rawToken,
      smtpConfig,
    };
    const emailResult = await sendAuthTransactionalEmail(resetPayload);
    if (emailResult.status === 'FAILED') {
      await enqueueFailedEmail({
        jobType: 'AUTH_TRANSACTIONAL',
        recipientEmail: user.email,
        subject: '[Resto’MAX] Réinitialisation de votre mot de passe',
        payload: resetPayload,
        errorMessage: emailResult.errorMessage,
      });
    }

    await recordAudit(getKnex(), {
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: 'USER',
      restaurantId: null,
      action: 'PASSWORD_RESET_REQUESTED',
      targetType: 'USER',
      targetId: user.id,
      details: `Statut e-mail: ${emailResult.status}`,
    });

    return {
      ok: true,
      emailStatus: emailResult.status,
      smtpConfigured,
      message:
        'Si un compte actif correspond à cet e-mail, un lien de réinitialisation a été généré.',
      ...(process.env.NODE_ENV !== 'production' && !smtpConfigured
        ? { previewResetToken: rawToken }
        : {}),
    };
  }

  async validateResetToken(rawToken: string) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token) {
      return { valid: false, reason: 'MISSING' as const };
    }
    const record = await authRepository.findValidAuthToken(
      hashAuthToken(token),
      'PASSWORD_RESET',
    );
    if (!record) {
      return { valid: false, reason: 'INVALID' as const };
    }
    if (record.used_at) {
      return { valid: false, reason: 'USED' as const };
    }
    if (new Date(record.expires_at).getTime() < Date.now()) {
      return { valid: false, reason: 'EXPIRED' as const };
    }
    return {
      valid: true,
      expiresAt: record.expires_at,
    };
  }

  async resetPassword(body: Record<string, unknown>) {
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    const newPassword =
      typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (!token || newPassword.length < 8) {
      throw new AppError(
        400,
        'Code de réinitialisation valide et mot de passe (min. 8 caractères) requis.',
      );
    }

    const tokenHash = hashAuthToken(token);
    await consumeRateLimit(
      `reset-pw:${tokenHash.slice(0, 24)}`,
      10,
      15 * 60_000,
      'Trop de tentatives de réinitialisation. Veuillez demander un nouveau lien.',
    );

    const record = await authRepository.findValidAuthToken(
      tokenHash,
      'PASSWORD_RESET',
    );
    if (
      !record ||
      record.used_at ||
      new Date(record.expires_at).getTime() < Date.now()
    ) {
      throw new AppError(400, 'Lien ou code de réinitialisation invalide ou expiré.');
    }

    try {
      await withTransaction(async (trx) => {
        await authRepository.updateUserPasswordHash(
          record.user_id,
          bcrypt.hashSync(newPassword, 10),
          trx,
        );
        await authRepository.markAuthTokenUsed(record.id, trx);
        await authRepository.invalidateUnusedAuthTokens(
          record.user_id,
          'PASSWORD_RESET',
          trx,
        );
        await authRepository.revokeAllUserSessions(record.user_id, trx, {
          incrementTokenVersion: false,
        });

        await recordAudit(trx, {
          actorUserId: record.user_id,
          actorEmail: record.email,
          actorRole: 'USER',
          restaurantId: null,
          action: 'PASSWORD_RESET_COMPLETED',
          targetType: 'USER',
          targetId: record.user_id,
        });
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur lors de la réinitialisation.');
    }
  }

  async sendVerificationEmail(auth: AuthContext, baseUrl = '') {
    const sec = await authRepository.findUserSecurityStatus(auth.userId);
    if (!sec) {
      throw new AppError(404, 'Utilisateur introuvable.');
    }
    if (!sec.email || sec.email_verified) {
      return { ok: true, alreadyVerified: true };
    }

    const verifyRateKey = `verify-email:${auth.userId}`;
    await consumeRateLimit(
      verifyRateKey,
      6,
      15 * 60_000,
      'Trop de demandes de vérification e-mail. Patientez quelques minutes.',
    );

    await authRepository.invalidateUnusedAuthTokens(auth.userId, 'EMAIL_VERIFY');
    const rawCode = generateSecureTokenCode();
    await authRepository.createAuthToken({
      userId: auth.userId,
      email: sec.email,
      tokenHash: hashAuthToken(rawCode),
      tokenType: 'EMAIL_VERIFY',
      expiresAt: new Date(Date.now() + 24 * 3600000).toISOString(),
    });

    const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const smtpConfig = await authRepository.resolveTransactionalSmtpConfig(auth.userId);
    const verifyPayload = {
      to: sec.email,
      fullName: auth.fullName,
      type: 'EMAIL_VERIFY' as const,
      actionUrl: `${cleanBase}/verifier-email?token=${encodeURIComponent(rawCode)}`,
      tokenCode: rawCode,
      smtpConfig,
    };
    const emailResult = await sendAuthTransactionalEmail(verifyPayload);
    if (emailResult.status === 'FAILED') {
      await enqueueFailedEmail({
        restaurantId: auth.restaurantId,
        jobType: 'AUTH_TRANSACTIONAL',
        recipientEmail: sec.email,
        subject: '[Resto’MAX] Vérifiez votre adresse e-mail',
        payload: verifyPayload,
        errorMessage: emailResult.errorMessage,
      });
    }

    return {
      ok: true,
      emailStatus: emailResult.status,
      ...(process.env.NODE_ENV !== 'production' &&
      !isEnvSmtpConfigured() &&
      !isSmtpAvailable(smtpConfig)
        ? { previewVerifyToken: rawCode }
        : {}),
    };
  }

  async verifyEmail(body: Record<string, unknown>) {
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!token) {
      throw new AppError(400, 'Code de vérification requis.');
    }
    const record = await authRepository.findValidAuthToken(
      hashAuthToken(token),
      'EMAIL_VERIFY',
    );
    if (
      !record ||
      record.used_at ||
      new Date(record.expires_at).getTime() < Date.now()
    ) {
      throw new AppError(400, 'Lien ou code de vérification invalide ou expiré.');
    }

    try {
      await withTransaction(async (trx) => {
        await authRepository.markUserEmailVerified(record.user_id, trx);
        await authRepository.markAuthTokenUsed(record.id, trx);
        await authRepository.invalidateUnusedAuthTokens(
          record.user_id,
          'EMAIL_VERIFY',
          trx,
        );
        await recordAudit(trx, {
          actorUserId: record.user_id,
          actorEmail: record.email,
          actorRole: 'USER',
          restaurantId: null,
          action: 'EMAIL_VERIFIED',
          targetType: 'USER',
          targetId: record.user_id,
        });
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(500, 'Erreur lors de la vérification de l’e-mail.');
    }
    return { ok: true, email: record.email };
  }

  async validateOwnerActivationToken(rawToken: string) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token) return { valid: false, reason: 'MISSING' as const };

    return runWithBypassRls(() => withTransaction(async (trx) => {
      const record = await authRepository.findValidAuthToken(
        hashAuthToken(token),
        'OWNER_ACTIVATION',
        trx,
      );
      if (!record) return { valid: false, reason: 'INVALID' as const };
      if (record.used_at) return { valid: false, reason: 'USED' as const };
      if (new Date(record.expires_at).getTime() <= Date.now()) {
        return { valid: false, reason: 'EXPIRED' as const };
      }
      const ctx = await authRepository.findOwnerActivationContext(record.user_id, trx);
      if (!ctx || ctx.email?.toLowerCase() !== record.email.toLowerCase()) {
        return { valid: false, reason: 'INVALID' as const };
      }
      if (ctx.userStatus !== 'ACTIVE' || !ctx.activationPending || ctx.emailVerified || !ctx.restaurantActivationPending) {
        return { valid: false, reason: 'ACCOUNT_NOT_ELIGIBLE' as const };
      }
      if (ctx.restaurantDeletedAt || ctx.tenantDeletedAt || ctx.restaurantStatus === 'DELETED' || ctx.tenantStatus === 'DELETED') {
        return { valid: false, reason: 'RESTAURANT_DELETED' as const };
      }
      if (ctx.restaurantStatus !== 'ACTIVE' || ctx.tenantStatus !== 'ACTIVE' || ctx.memberStatus !== 'PENDING') {
        return { valid: false, reason: 'ACCOUNT_NOT_ELIGIBLE' as const };
      }
      return {
        valid: true,
        expiresAt: record.expires_at,
        ownerName: ctx.fullName,
        email: record.email,
        restaurantName: ctx.restaurantName,
      };
    }));
  }

  async activateOwnerAccount(body: Record<string, unknown>) {
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body?.confirmPassword === 'string' ? body.confirmPassword : '';
    if (!token || newPassword.length < 10 || newPassword !== confirmPassword) {
      throw new AppError(400, 'Lien valide et mot de passe confirmé (10 caractères minimum) requis.');
    }
    if (newPassword.trim() === 'RestoMax2026!') {
      throw new AppError(400, 'Ce mot de passe générique est interdit.');
    }
    const passwordHash = bcrypt.hashSync(newPassword, 12);
    const tokenHash = hashAuthToken(token);

    await runWithBypassRls(() => withTransaction(async (trx) => {
      const record = await authRepository.findOwnerActivationTokenForUpdate(tokenHash, trx);
      if (!record || record.used_at || new Date(record.expires_at).getTime() <= Date.now()) {
        throw new AppError(400, 'Lien d’activation propriétaire invalide, expiré ou déjà utilisé.');
      }
      const ctx = await authRepository.findOwnerActivationContext(record.user_id, trx);
      if (!ctx || !ctx.email || ctx.email.toLowerCase() !== record.email.toLowerCase()) {
        throw new AppError(400, 'Invitation propriétaire invalide.');
      }
      if (ctx.userStatus !== 'ACTIVE' || !ctx.activationPending || ctx.emailVerified || !ctx.restaurantActivationPending) {
        throw new AppError(403, 'Ce compte ne peut pas être activé.');
      }
      if (ctx.restaurantDeletedAt || ctx.tenantDeletedAt || ctx.restaurantStatus === 'DELETED' || ctx.tenantStatus === 'DELETED') {
        throw new AppError(403, 'Le restaurant associé à cette invitation a été supprimé.');
      }
      if (ctx.restaurantStatus !== 'ACTIVE' || ctx.tenantStatus !== 'ACTIVE') {
        throw new AppError(403, 'Le restaurant associé à cette invitation est suspendu ou inactif.');
      }
      if (ctx.memberStatus !== 'PENDING' || ctx.role !== 'OWNER') {
        throw new AppError(403, 'L’accès propriétaire n’est plus en attente d’activation.');
      }

      const activated = await authRepository.activateOwnerAccount(
        { userId: record.user_id, membershipId: ctx.membershipId, restaurantId: ctx.restaurantId, passwordHash },
        trx,
      );
      if (!activated) throw new AppError(409, 'Ce compte a déjà été activé ou modifié.');
      await authRepository.markAuthTokenUsed(record.id, trx);
      await authRepository.invalidateUnusedAuthTokens(record.user_id, 'OWNER_ACTIVATION', trx);
      await recordAudit(trx, {
        actorUserId: record.user_id,
        actorEmail: record.email,
        actorRole: 'OWNER',
        restaurantId: ctx.restaurantId,
        action: 'OWNER_ACCOUNT_ACTIVATED',
        targetType: 'USER',
        targetId: record.user_id,
        details: 'Activation propriétaire par confirmation e-mail et définition du mot de passe.',
      });
    }));

    return { ok: true, activated: true, loginRequired: true };
  }

  async validateStaffInviteToken(rawToken: string) {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token) {
      return { valid: false, reason: 'MISSING' as const };
    }
    const record = await authRepository.findValidAuthToken(
      hashAuthToken(token),
      'STAFF_INVITE',
    );
    if (!record) {
      return { valid: false, reason: 'INVALID' as const };
    }
    if (record.used_at) {
      return { valid: false, reason: 'USED' as const };
    }
    if (new Date(record.expires_at).getTime() < Date.now()) {
      return { valid: false, reason: 'EXPIRED' as const };
    }
    const ctx = await authRepository.findStaffInviteContext(record.user_id);
    if (!ctx) {
      return { valid: false, reason: 'INVALID' as const };
    }
    return {
      valid: true,
      expiresAt: record.expires_at,
      employeeName: ctx.fullName,
      email: record.email,
      role: ctx.role,
      restaurantName: ctx.restaurantName,
    };
  }

  async activateStaffAccount(
    body: Record<string, unknown>,
    userAgent: string,
  ) {
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    const newPassword =
      typeof body?.newPassword === 'string' ? body.newPassword : '';
    const rawPin = typeof body?.pin === 'string' ? body.pin.trim() : '';

    if (!token || newPassword.length < 8) {
      throw new AppError(
        400,
        'Jeton d’activation valide et mot de passe personnel (min. 8 caractères) requis.',
      );
    }
    if (newPassword.trim() === 'RestoMax2026!') {
      throw new AppError(
        400,
        'Ce mot de passe générique est interdit. Choisissez un mot de passe personnel.',
      );
    }
    if (rawPin && !/^\d{4,6}$/.test(rawPin)) {
      throw new AppError(400, 'Le code PIN doit contenir entre 4 et 6 chiffres.');
    }

    const record = await authRepository.findValidAuthToken(
      hashAuthToken(token),
      'STAFF_INVITE',
    );
    if (
      !record ||
      record.used_at ||
      new Date(record.expires_at).getTime() < Date.now()
    ) {
      throw new AppError(400, 'Lien d’invitation employé invalide ou expiré.');
    }

    const ctx = await authRepository.findStaffInviteContext(record.user_id);
    if (!ctx) {
      throw new AppError(404, 'Compte employé introuvable.');
    }
    if (ctx.restaurantStatus === 'DELETED') {
      throw new AppError(403, 'Établissement supprimé.');
    }
    if (ctx.restaurantStatus === 'SUSPENDED') {
      throw new AppError(
        403,
        'Cet établissement est actuellement suspendu.',
      );
    }

    const sessionId = generateId('ses');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    const passwordHash = bcrypt.hashSync(newPassword, 10);
    const pinHash = rawPin ? bcrypt.hashSync(rawPin, 10) : undefined;
    const effectiveRole = ctx.role as Role;

    const tokenVersion = await withTransaction(async (trx) => {
      const nextTv = await authRepository.activateStaffInviteAccount(
        {
          userId: record.user_id,
          passwordHash,
          pinHash,
        },
        trx,
      );
      await authRepository.markAuthTokenUsed(record.id, trx);
      await authRepository.invalidateUnusedAuthTokens(
        record.user_id,
        'STAFF_INVITE',
        trx,
      );
      await authRepository.createSession(
        {
          sessionId,
          userId: record.user_id,
          restaurantId: ctx.restaurantId,
          expiresAt,
          userAgent: userAgent.slice(0, 200),
          now,
        },
        trx,
      );
      await authRepository.updateLastLogin(record.user_id, now, trx);
      await recordAudit(trx, {
        actorUserId: record.user_id,
        actorEmail: ctx.email || ctx.username || record.user_id,
        actorRole: effectiveRole,
        restaurantId: ctx.restaurantId,
        action: 'STAFF_ACCOUNT_ACTIVATED',
        targetType: 'USER',
        targetId: record.user_id,
        details: `Activation compte ${ctx.fullName} (${effectiveRole})`,
      });
      return nextTv;
    });

    const sec = await authRepository.findUserSecurityStatus(record.user_id);
    const venues = await authRepository.findUserVenues(record.user_id);
    const jwtToken = signSessionToken({
      sessionId,
      userId: record.user_id,
      tokenVersion,
    });

    return {
      token: jwtToken,
      user: {
        id: record.user_id,
        email: ctx.email || null,
        username: ctx.username || null,
        fullName: ctx.fullName,
        phone: sec?.phone || null,
        role: effectiveRole,
        status: 'ACTIVE',
        emailVerified: true,
        hasPin: Boolean(sec?.pin_hash),
        restaurantId: ctx.restaurantId,
        restaurantName: ctx.restaurantName,
        restaurantSlug: ctx.restaurantSlug,
        restaurantStatus: ctx.restaurantStatus,
        permissions: resolveEffectivePermissions(effectiveRole),
        venues,
      },
    };
  }

  async setPin(auth: AuthContext, body: Record<string, unknown>) {
    const { currentPassword, pin } = body || {};
    const cleanPin = typeof pin === 'string' ? pin.trim() : '';
    if (!/^\d{4,6}$/.test(cleanPin)) {
      throw new AppError(
        400,
        'Le code PIN doit contenir entre 4 et 6 chiffres.',
      );
    }

    const user = await authRepository.findUserPasswordHash(auth.userId);
    if (
      !user ||
      !bcrypt.compareSync(String(currentPassword || ''), user.password_hash)
    ) {
      throw new AppError(400, 'Mot de passe actuel incorrect.');
    }

    await authRepository.updateUserPinHash(
      auth.userId,
      bcrypt.hashSync(cleanPin, 10),
    );
    await recordAudit(getKnex(), {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: auth.restaurantId,
      action: 'USER_PIN_UPDATED',
      targetType: 'USER',
      targetId: auth.userId,
    });
  }

  async pinLogin(
    body: Record<string, unknown>,
    userAgent: string,
    activeRestaurantId?: string | null,
    options?: { allowedRoles?: Role[] },
  ) {
    const requestedRestaurantId =
      typeof body?.restaurantId === 'string' && body.restaurantId.trim()
        ? body.restaurantId.trim()
        : '';
    if (
      activeRestaurantId &&
      requestedRestaurantId &&
      requestedRestaurantId !== activeRestaurantId
    ) {
      throw new AppError(
        403,
        'Accès interdit : bascule PIN limitée à votre établissement actif.',
      );
    }
    const restaurantId = activeRestaurantId || requestedRestaurantId;
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : '';

    if (!restaurantId || !userId || !/^\d{4,6}$/.test(pin)) {
      throw new AppError(
        400,
        'Établissement, membre et code PIN (4 à 6 chiffres) requis.',
      );
    }

    const pinRateKey = `pin:${restaurantId}:${userId}`;
    await consumeRateLimit(
      pinRateKey,
      10,
      15 * 60_000,
      'Trop de codes PIN erronés. Patientez 15 minutes ou utilisez votre mot de passe.',
    );

    const member = await authRepository.findMemberForPinLogin(restaurantId, userId);
    if (!member || !member.pin_hash || !bcrypt.compareSync(pin, member.pin_hash)) {
      throw new AppError(401, 'Code PIN invalide.');
    }
    await clearRateLimit(pinRateKey);

    if (member.activation_pending) {
      throw new AppError(
        403,
        'Votre compte employé est en attente d’activation. Ouvrez le lien d’invitation reçu pour définir votre mot de passe.',
      );
    }

    if (member.user_status !== 'ACTIVE' || member.member_status !== 'ACTIVE') {
      throw new AppError(403, 'Ce compte est suspendu ou révoqué.');
    }
    if (member.deleted_at || member.restaurant_status === 'DELETED') {
      throw new AppError(403, 'Établissement supprimé.');
    }
    if (member.restaurant_status === 'SUSPENDED') {
      throw new AppError(403, 'Établissement suspendu.');
    }

    const effectiveRole = member.role as Role;
    let customPerms: string[] = [];
    try {
      customPerms = JSON.parse(String(member.custom_permissions_json || '[]'));
    } catch {
      customPerms = [];
    }

    const resolvedPermissions = resolveEffectivePermissions(
      effectiveRole,
      customPerms as never[],
    );

    if (
      options?.allowedRoles &&
      (!options.allowedRoles.includes(effectiveRole) ||
        !resolvedPermissions.includes('pos:use'))
    ) {
      throw new AppError(
        403,
        'Seuls les serveurs, caissiers et responsables habilités peuvent basculer sur le terminal POS.',
      );
    }

    const sessionId = generateId('ses');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();

    await withTransaction(async (trx) => {
      await authRepository.createSession(
        {
          sessionId,
          userId: member.user_id,
          restaurantId: member.restaurant_id,
          expiresAt,
          userAgent: userAgent.slice(0, 200),
          now,
        },
        trx,
      );
      await authRepository.updateLastLogin(member.user_id, now, trx);
      await recordAudit(trx, {
        actorUserId: member.user_id,
        actorEmail: member.email || member.username || member.user_id,
        actorRole: effectiveRole,
        restaurantId: member.restaurant_id,
        action: 'USER_PIN_LOGIN',
        targetType: 'SESSION',
        targetId: sessionId,
        details: 'Bascule rapide par code PIN',
      });
    });

    const token = signSessionToken({
      sessionId,
      userId: member.user_id,
      tokenVersion: Number(member.token_version ?? 1),
    });
    const venues = await authRepository.findUserVenues(member.user_id);
    return {
      token,
      user: {
        id: member.user_id,
        email: member.email || null,
        username: member.username || null,
        fullName: member.full_name,
        phone: member.phone,
        role: effectiveRole,
        status: member.user_status,
        emailVerified: member.email ? Boolean(member.email_verified) : true,
        hasPin: true,
        restaurantId: member.restaurant_id,
        restaurantName: member.restaurant_name,
        restaurantSlug: member.restaurant_slug,
        restaurantStatus: member.restaurant_status,
        permissions: resolvedPermissions,
        venues,
      },
    };
  }
}

export const authService = new AuthService();
