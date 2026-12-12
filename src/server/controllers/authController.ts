
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

import { extractToken, setAuthCookie } from '../auth.ts';
import { authService } from '../services/authService.ts';
import {
  requestInitialSuperAdminActivation,
  validateInitialSuperAdminActivation,
  activateInitialSuperAdmin,
} from '../services/superadminBootstrapService.ts';
import { handleControllerError } from '../services/errors.ts';

export function resolveSafeBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  const isProductionRuntime =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

  if (configured) {
    let parsed: URL;

    try {
      parsed = new URL(configured);
    } catch {
      throw new Error('APP_URL doit être une URL absolue valide.');
    }

    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error('APP_URL doit être une URL HTTPS canonique.');
    }

    return parsed.origin;
  }

  if (process.env.VERCEL_ENV === 'preview') {
    const previewHost = (process.env.VERCEL_URL || '')
      .trim()
      .replace(/^https?:\/\//i, '');

    if (/^[a-z0-9-]+\.vercel\.app(?::\d{1,5})?$/i.test(previewHost)) {
      return `https://${previewHost}`;
    }
  }

  if (isProductionRuntime) {
    throw new Error('APP_URL HTTPS doit être configurée en production.');
  }

  const rawHost = String(
    req.get('x-forwarded-host') || req.get('host') || '',
  ).trim();

  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)
    ? rawHost
    : 'localhost:3000';

  const proto =
    req.headers['x-forwarded-proto'] === 'https' || req.secure
      ? 'https'
      : 'http';

  return `${proto}://${safeHost}`;
}

/**
 * Compare les secrets sans comparaison directe en temps variable.
 */
function isValidBootstrapSecret(
  supplied: string,
  configured: string,
): boolean {
  if (
    configured.length < 32 ||
    supplied.length === 0 ||
    supplied.length > 4096
  ) {
    return false;
  }

  const suppliedDigest = crypto
    .createHash('sha256')
    .update(supplied, 'utf8')
    .digest();

  const configuredDigest = crypto
    .createHash('sha256')
    .update(configured, 'utf8')
    .digest();

  return crypto.timingSafeEqual(suppliedDigest, configuredDigest);
}

export const authController = {
  async requestInitialSuperAdminActivation(req: Request, res: Response) {
    try {
      const configuredSecret =
        process.env.SUPERADMIN_BOOTSTRAP_SECRET?.trim() || '';

      const suppliedSecret =
        req.get('x-superadmin-bootstrap-secret') || '';

      if (configuredSecret.length < 32) {
        res.status(503).json({
          error: 'Initialisation temporairement indisponible.',
        });
        return;
      }

      if (!isValidBootstrapSecret(suppliedSecret, configuredSecret)) {
        res.status(401).json({ error: 'Non autorisé.' });
        return;
      }

      const baseUrl = resolveSafeBaseUrl(req);

      const result = await requestInitialSuperAdminActivation(
        baseUrl,
        req.ip || req.socket.remoteAddress || 'unknown',
      );

      res.setHeader('Cache-Control', 'no-store');
      res.status(202).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’initialisation du Super-admin.',
      );
    }
  },

  async validateInitialSuperAdminActivation(req: Request, res: Response) {
    try {
      const token =
        typeof req.query.token === 'string'
          ? req.query.token
          : '';

      const result =
        await validateInitialSuperAdminActivation(token);

      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du lien Super-admin.',
      );
    }
  },

  async activateInitialSuperAdmin(req: Request, res: Response) {
    try {
      const result = await activateInitialSuperAdmin(req.body || {});

      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du premier Super-admin.',
      );
    }
  },

  async login(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');

      const result = await authService.login(
        req.body || {},
        userAgent,
        req.ip || req.socket.remoteAddress || 'unknown',
      );

      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de la connexion.');
    }
  },

  async registerRestaurant(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const baseUrl = resolveSafeBaseUrl(req);

      const result = await authService.registerRestaurant(
        req.body || {},
        userAgent,
        baseUrl,
      );

      setAuthCookie(req, res, result.token);
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la création du restaurant.',
      );
    }
  },

  async me(req: Request, res: Response) {
    try {
      const token = extractToken(req);
      const user = await authService.getMe(token);

      res.json({ user });
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification session.');
    }
  },

  async logout(req: Request, res: Response) {
    try {
      await authService.logout(req.auth);
      res.clearCookie('restomax_token', { path: '/' });
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur déconnexion.');
    }
  },

  async changePassword(req: Request, res: Response) {
    try {
      const result = await authService.changePassword(
        req.auth!,
        req.body || {},
      );

      setAuthCookie(req, res, result.token);
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur changement de mot de passe.');
    }
  },

  async forgotPassword(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);

      const result = await authService.forgotPassword(
        req.body || {},
        baseUrl,
        req.ip || req.socket.remoteAddress || 'unknown',
      );

      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la demande de réinitialisation.',
      );
    }
  },

  async validateResetToken(req: Request, res: Response) {
    try {
      const token =
        typeof req.query.token === 'string'
          ? req.query.token
          : '';

      const result = await authService.validateResetToken(token);

      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du jeton.',
      );
    }
  },

  async resetPassword(req: Request, res: Response) {
    try {
      await authService.resetPassword(req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la réinitialisation du mot de passe.',
      );
    }
  },

  async sendVerification(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);

      const result = await authService.sendVerificationEmail(
        req.auth!,
        baseUrl,
      );

      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur envoi lien de vérification e-mail.',
      );
    }
  },

  async verifyEmail(req: Request, res: Response) {
    try {
      const result = await authService.verifyEmail(req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification e-mail.');
    }
  },

  async setPin(req: Request, res: Response) {
    try {
      await authService.setPin(req.auth!, req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur configuration code PIN.');
    }
  },

  async pinLogin(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');

      const result = await authService.pinLogin(
        req.body || {},
        userAgent,
        req.auth?.restaurantId || null,
        { allowedRoles: ['WAITER', 'CASHIER'] },
      );

      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur connexion par code PIN.');
    }
  },

  async getVenues(req: Request, res: Response) {
    try {
      const venues = await authService.getUserVenues(req.auth!);
      res.json({ venues });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement établissements.');
    }
  },

  async switchVenue(req: Request, res: Response) {
    try {
      const result = await authService.switchVenue(
        req.auth!,
        String(req.body?.restaurantId || ''),
      );

      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur changement d’établissement.');
    }
  },

  async validateOwnerActivation(req: Request, res: Response) {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await authService.validateOwnerActivationToken(token);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification invitation propriétaire.');
    }
  },

  async activateOwner(req: Request, res: Response) {
    try {
      const result = await authService.activateOwnerAccount(req.body || {});
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur activation compte propriétaire.');
    }
  },

  async validateStaffInvite(req: Request, res: Response) {
    try {
      const token =
        typeof req.query.token === 'string'
          ? req.query.token
          : '';

      const result = await authService.validateStaffInviteToken(token);

      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de la vérification du lien d’invitation.',
      );
    }
  },

  async activateStaff(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');

      const result = await authService.activateStaffAccount(
        req.body || {},
        userAgent,
      );

      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur lors de l’activation du compte employé.',
      );
    }
  },
};
