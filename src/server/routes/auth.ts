
import { Router } from 'express';
import { requireAuth, requirePermission } from '../auth.ts';
import { publicRateLimit } from '../rateLimit.ts';
import { authController } from '../controllers/authController.ts';
import { validateBody, validateQuery } from '../validation/validate.ts';
import {
  activateInitialSuperAdminSchema,
  activateOwnerSchema,
  activateStaffSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  pinLoginSchema,
  registerRestaurantSchema,
  resetPasswordSchema,
  setPinSchema,
  switchVenueSchema,
  tokenQuerySchema,
  verifyEmailSchema,
} from '../validation/authSchemas.ts';

export const authRouter = Router();

/**
 * Demande d'activation du premier Super-admin.
 *
 * La limitation de débit est exécutée AVANT le contrôle du secret.
 * Elle protège donc aussi les tentatives avec un mauvais secret.
 */
authRouter.post(
  '/bootstrap/initial-superadmin',
  publicRateLimit({
    scope: 'superadmin-bootstrap-secret',
    maxAttempts: 10,
    windowMs: 15 * 60 * 1000,
    message: 'Trop de tentatives. Réessayez dans 15 minutes.',
  }),
  authController.requestInitialSuperAdminActivation,
);

/**
 * Vérification publique du jeton envoyé par e-mail.
 * Cette route ne modifie aucun compte.
 */
authRouter.get(
  '/bootstrap/initial-superadmin/validate',
  publicRateLimit({
    scope: 'superadmin-bootstrap-validation',
    maxAttempts: 20,
    windowMs: 15 * 60 * 1000,
    message: 'Trop de vérifications. Réessayez plus tard.',
  }),
  validateQuery(tokenQuerySchema),
  authController.validateInitialSuperAdminActivation,
);

/**
 * Attribution transactionnelle du rôle SUPER_ADMIN.
 * Aucun rôle privilégié n'est accordé avant cette étape.
 */
authRouter.post(
  '/bootstrap/initial-superadmin/activate',
  publicRateLimit({
    scope: 'superadmin-bootstrap-activation',
    maxAttempts: 8,
    windowMs: 15 * 60 * 1000,
    message: 'Trop de tentatives d’activation. Réessayez plus tard.',
  }),
  validateBody(activateInitialSuperAdminSchema),
  authController.activateInitialSuperAdmin,
);

authRouter.post(
  '/login',
  validateBody(loginSchema),
  authController.login,
);

authRouter.post(
  '/register-restaurant',
  validateBody(registerRestaurantSchema),
  authController.registerRestaurant,
);

authRouter.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
  authController.forgotPassword,
);

authRouter.get(
  '/reset-password/validate',
  validateQuery(tokenQuerySchema),
  authController.validateResetToken,
);

authRouter.post(
  '/reset-password',
  validateBody(resetPasswordSchema),
  authController.resetPassword,
);

authRouter.post(
  '/verify-email',
  validateBody(verifyEmailSchema),
  authController.verifyEmail,
);

authRouter.get(
  '/owner-activation/validate',
  publicRateLimit({
    scope: 'owner-activation-validation',
    maxAttempts: 20,
    windowMs: 15 * 60 * 1000,
    message: 'Trop de vérifications. Réessayez plus tard.',
  }),
  validateQuery(tokenQuerySchema),
  authController.validateOwnerActivation,
);

authRouter.post(
  '/owner-activation/activate',
  publicRateLimit({
    scope: 'owner-activation-activate',
    maxAttempts: 8,
    windowMs: 15 * 60 * 1000,
    message: 'Trop de tentatives. Réessayez plus tard.',
  }),
  validateBody(activateOwnerSchema),
  authController.activateOwner,
);

authRouter.get(
  '/staff-invite/validate',
  validateQuery(tokenQuerySchema),
  authController.validateStaffInvite,
);

authRouter.post(
  '/staff-invite/activate',
  validateBody(activateStaffSchema),
  authController.activateStaff,
);

authRouter.post(
  '/send-verification',
  requireAuth,
  authController.sendVerification,
);

authRouter.get('/me', requireAuth, authController.me);

authRouter.post('/logout', requireAuth, authController.logout);

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  authController.changePassword,
);

authRouter.post(
  '/pin',
  requireAuth,
  validateBody(setPinSchema),
  authController.setPin,
);

authRouter.post(
  '/pin-login',
  requireAuth,
  requirePermission('pos:use'),
  validateBody(pinLoginSchema),
  authController.pinLogin,
);

authRouter.get(
  '/venues',
  requireAuth,
  authController.getVenues,
);

authRouter.post(
  '/switch-venue',
  requireAuth,
  validateBody(switchVenueSchema),
  authController.switchVenue,
);
