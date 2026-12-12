
import { z } from 'zod';

const emailSchema = z
  .string({ message: 'Adresse e-mail requise.' })
  .trim()
  .min(3, 'Adresse e-mail invalide.')
  .max(160, 'Adresse e-mail trop longue.')
  .email('Adresse e-mail invalide.');

const pinSchema = z
  .string()
  .trim()
  .regex(
    /^\d{4,6}$/,
    'Le code PIN doit contenir entre 4 et 6 chiffres.',
  );

const loginIdentifierSchema = z
  .string({ message: 'Identifiant ou adresse e-mail requis.' })
  .trim()
  .min(3, 'Identifiant ou adresse e-mail invalide.')
  .max(160, 'Identifiant ou adresse e-mail trop long.');

export const loginSchema = z
  .object({
    identifier: loginIdentifierSchema.optional(),
    email: loginIdentifierSchema.optional(),
    username: loginIdentifierSchema.optional(),
    password: z
      .string({ message: 'Mot de passe requis.' })
      .min(1, 'Identifiant et mot de passe requis.')
      .max(200),
  })
  .strict()
  .superRefine((val, ctx) => {
    const raw = (
      val.identifier ??
      val.email ??
      val.username ??
      ''
    ).trim();

    if (!raw) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['identifier'],
        message: 'Identifiant ou adresse e-mail requis.',
      });
      return;
    }

    if (raw.includes('@')) {
      if (!z.string().email().safeParse(raw).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Adresse e-mail invalide.',
        });
      }
    } else if (!/^[a-zA-Z0-9._-]{3,40}$/.test(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['username'],
        message:
          'Identifiant invalide (3 à 40 caractères : lettres, chiffres, . _ -).',
      });
    }
  });

export const registerRestaurantSchema = z
  .object({
    restaurantName: z
      .string({ message: 'Le nom du restaurant est requis.' })
      .trim()
      .min(2, 'Le nom du restaurant doit contenir au moins 2 caractères.')
      .max(120),
    city: z.string().trim().max(80).optional(),
    ownerName: z
      .string({ message: 'Le nom du responsable est requis.' })
      .trim()
      .min(2, 'Votre nom complet doit contenir au moins 2 caractères.')
      .max(120),
    email: emailSchema,
    phone: z.string().trim().max(40).optional(),
    password: z
      .string({ message: 'Mot de passe requis.' })
      .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
      .max(200),
    planCode: z.string().trim().max(40).optional(),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ message: 'Mot de passe actuel requis.' })
      .min(1, 'Mot de passe actuel requis.')
      .max(200),
    newPassword: z
      .string({ message: 'Nouveau mot de passe requis.' })
      .min(8, 'Nouveau mot de passe trop court (min 8).')
      .max(200),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const tokenQuerySchema = z
  .object({
    token: z.string().trim().max(256).optional(),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z
      .string({ message: 'Code de réinitialisation requis.' })
      .trim()
      .min(6, 'Code de réinitialisation invalide.')
      .max(256),
    newPassword: z
      .string({ message: 'Nouveau mot de passe requis.' })
      .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
      .max(200),
  })
  .strict();

export const verifyEmailSchema = z
  .object({
    token: z
      .string({ message: 'Code de vérification requis.' })
      .trim()
      .min(4, 'Code de vérification requis.')
      .max(256),
  })
  .strict();

export const setPinSchema = z
  .object({
    currentPassword: z
      .string({ message: 'Mot de passe actuel requis.' })
      .min(1, 'Mot de passe actuel requis.')
      .max(200),
    pin: pinSchema,
  })
  .strict();

export const pinLoginSchema = z
  .object({
    restaurantId: z.string().trim().max(80).optional(),
    userId: z
      .string({ message: 'Collaborateur requis.' })
      .trim()
      .min(1, 'Collaborateur requis.')
      .max(80),
    pin: pinSchema,
  })
  .strict();

export const switchVenueSchema = z
  .object({
    restaurantId: z
      .string({ message: 'Identifiant d’établissement requis.' })
      .trim()
      .min(1, 'Identifiant d’établissement requis.')
      .max(80),
  })
  .strict();

export const activateOwnerSchema = z
  .object({
    token: z.string().trim().regex(/^[a-f0-9]{48}$/i, 'Jeton d’activation invalide.'),
    newPassword: z.string().min(10).max(200),
    confirmPassword: z.string().min(10).max(200),
  })
  .strict()
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: 'Les mots de passe ne correspondent pas.',
    path: ['confirmPassword'],
  });

export const activateStaffSchema = z
  .object({
    token: z
      .string({ message: 'Jeton d’invitation requis.' })
      .trim()
      .min(6, 'Jeton d’invitation invalide.')
      .max(256),
    newPassword: z
      .string({ message: 'Mot de passe personnel requis.' })
      .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
      .max(200),
    pin: z.union([pinSchema, z.literal('')]).optional(),
  })
  .strict();

/**
 * Validation stricte de l'activation du premier Super-admin.
 */
export const activateInitialSuperAdminSchema = z
  .object({
    token: z
      .string({ message: 'Jeton d’activation requis.' })
      .trim()
      .regex(
        /^[a-f0-9]{48}$/i,
        'Jeton d’activation invalide.',
      ),
    newPassword: z
      .string({ message: 'Mot de passe requis.' })
      .min(12, 'Le mot de passe doit contenir au moins 12 caractères.')
      .max(200)
      .regex(/[a-z]/, 'Ajoutez une lettre minuscule.')
      .regex(/[A-Z]/, 'Ajoutez une lettre majuscule.')
      .regex(/[0-9]/, 'Ajoutez un chiffre.')
      .regex(/[^A-Za-z0-9]/, 'Ajoutez un caractère spécial.'),
  })
  .strict();
