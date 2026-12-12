
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { apiFetch } from '../services/api';

interface ValidationResult {
  valid: boolean;
  fullName?: string;
  expiresAt?: string;
}

export function ActivateInitialSuperAdminPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';

  const [validation, setValidation] = useState<
    'checking' | 'valid' | 'invalid'
  >('checking');

  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    if (!token) {
      setValidation('invalid');
      return;
    }

    setValidation('checking');

    apiFetch<ValidationResult>(
      `/api/auth/bootstrap/initial-superadmin/validate?token=${encodeURIComponent(token)}`,
    )
      .then((result) => {
        if (active) {
          setValidation(result.valid ? 'valid' : 'invalid');
        }
      })
      .catch(() => {
        if (active) {
          setValidation('invalid');
        }
      });

    return () => {
      active = false;
    };
  }, [token]);

  const hasMinLength = password.length >= 12;
  const hasLowercase = /[a-z]/.test(password);
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const passwordsMatch =
    password.length > 0 && password === confirmation;

  const passwordValid =
    hasMinLength &&
    hasLowercase &&
    hasUppercase &&
    hasNumber &&
    hasSpecial;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (validation !== 'valid') {
      setError('Le lien d’activation n’est plus valide.');
      return;
    }

    if (!passwordValid) {
      setError(
        'Le mot de passe ne respecte pas les exigences de sécurité.',
      );
      return;
    }

    if (!passwordsMatch) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }

    setSubmitting(true);

    try {
      await apiFetch('/api/auth/bootstrap/initial-superadmin/activate', {
        method: 'POST',
        body: JSON.stringify({
          token,
          newPassword: password,
        }),
      });

      setDone(true);
      setPassword('');
      setConfirmation('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de terminer l’activation.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F5F7FA] flex items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm space-y-6">
        <header className="space-y-4">
          <Link to="/connexion" aria-label="Retour à la connexion">
            <BrandLogo theme="light" />
          </Link>

          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-orange-50 p-3">
              <ShieldCheck className="h-7 w-7 text-[#FF8738]" />
            </div>

            <div>
              <h1 className="text-xl font-extrabold text-[#182333]">
                Activation Super-admin
              </h1>
              <p className="text-xs text-slate-500">
                Sécurisation du compte administrateur initial
              </p>
            </div>
          </div>
        </header>

        {validation === 'checking' && (
          <div
            role="status"
            className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600"
          >
            Vérification de votre lien sécurisé...
          </div>
        )}

        {validation === 'invalid' && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-2"
          >
            <div className="flex items-center gap-2 font-bold text-red-800">
              <AlertTriangle className="h-5 w-5" />
              Lien invalide ou expiré
            </div>

            <p className="text-sm text-red-700">
              Ce lien est invalide, a expiré, a déjà été utilisé ou la
              procédure d'activation est terminée.
            </p>

            <Link
              to="/connexion"
              className="inline-block text-sm font-bold text-[#182333] underline"
            >
              Retour à la connexion
            </Link>
          </div>
        )}

        {validation === 'valid' && !done && (
          <>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-5 w-5" />
                Lien d'activation vérifié
              </div>

              <p className="mt-1 text-xs">
                Vous pouvez maintenant définir le mot de passe du premier
                Super-admin.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-password"
                  className="mb-1 block text-sm font-semibold text-[#182333]"
                >
                  Nouveau mot de passe
                </label>

                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    maxLength={200}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 py-3 pl-10 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                    placeholder="12 caractères minimum"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={
                      showPassword
                        ? 'Masquer le mot de passe'
                        : 'Afficher le mot de passe'
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                  >
                    {showPassword ? (
                      <EyeOff size={18} />
                    ) : (
                      <Eye size={18} />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-confirmation"
                  className="mb-1 block text-sm font-semibold text-[#182333]"
                >
                  Confirmer le mot de passe
                </label>

                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

                  <input
                    id="admin-confirmation"
                    type={showConfirmation ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    maxLength={200}
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 py-3 pl-10 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                    placeholder="Confirmez votre mot de passe"
                  />

                  <button
                    type="button"
                    onClick={() =>
                      setShowConfirmation((value) => !value)
                    }
                    aria-label={
                      showConfirmation
                        ? 'Masquer la confirmation'
                        : 'Afficher la confirmation'
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                  >
                    {showConfirmation ? (
                      <EyeOff size={18} />
                    ) : (
                      <Eye size={18} />
                    )}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3 text-xs space-y-2">
                <p
                  className={
                    hasMinLength ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {hasMinLength ? '✓' : '○'} 12 caractères minimum
                </p>

                <p
                  className={
                    hasLowercase ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {hasLowercase ? '✓' : '○'} Une lettre minuscule
                </p>

                <p
                  className={
                    hasUppercase ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {hasUppercase ? '✓' : '○'} Une lettre majuscule
                </p>

                <p
                  className={
                    hasNumber ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {hasNumber ? '✓' : '○'} Un chiffre
                </p>

                <p
                  className={
                    hasSpecial ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {hasSpecial ? '✓' : '○'} Un caractère spécial
                </p>

                <p
                  className={
                    passwordsMatch ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {passwordsMatch ? '✓' : '○'} Les deux mots de passe
                  correspondent
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  !passwordValid ||
                  !passwordsMatch
                }
                className="w-full rounded-lg bg-[#FF8738] px-4 py-3 text-sm font-bold text-white hover:bg-[#F07322] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting
                  ? 'Activation en cours...'
                  : 'Activer mon compte Super-admin'}
              </button>
            </form>
          </>
        )}

        {done && (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800"
            >
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-5 w-5" />
                Activation terminée
              </div>

              <p className="mt-2 text-sm">
                Votre compte Super-admin est activé. Vous pouvez maintenant
                vous connecter avec votre adresse e-mail et votre nouveau mot
                de passe.
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('/connexion', { replace: true })}
              className="w-full rounded-lg bg-[#182333] px-4 py-3 text-sm font-bold text-white"
            >
              Aller à la connexion
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
