import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { apiFetch } from '../services/api';
import { useToast } from '../components/Toast';

interface OwnerActivationValidation {
  valid: boolean;
  reason?: string;
  expiresAt?: string;
  ownerName?: string;
  email?: string;
  restaurantName?: string;
}

export function ActivateOwnerPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const [token] = useState(() => params.get('token') || '');
  const [validation, setValidation] = useState<OwnerActivationValidation | null>(null);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activated, setActivated] = useState(false);

  useEffect(() => {
    let active = true;
    // Keep the one-time credential in component memory, not browser history or copied URLs.
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('token')) {
      currentUrl.searchParams.delete('token');
      window.history.replaceState(
        window.history.state,
        '',
        `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
      );
    }
    if (!token) {
      setValidation({ valid: false, reason: 'MISSING' });
      setChecking(false);
      return;
    }
    apiFetch<OwnerActivationValidation>(`/api/auth/owner-activation/validate?token=${encodeURIComponent(token)}`)
      .then((result) => { if (active) setValidation(result); })
      .catch(() => { if (active) setValidation({ valid: false, reason: 'INVALID' }); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [token]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || password.length < 10 || password !== confirmPassword) {
      notify('Vérifiez le lien et la confirmation du mot de passe (10 caractères minimum).', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/auth/owner-activation/activate', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword: password, confirmPassword }),
      });
      setActivated(true);
      notify('Compte propriétaire activé. Connectez-vous avec votre mot de passe.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Activation impossible.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-5">
        <div className="flex justify-center"><BrandLogo /></div>
        {checking ? (
          <p className="text-center text-sm text-slate-600">Vérification du lien sécurisé…</p>
        ) : activated ? (
          <div className="text-center space-y-4">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900">Compte activé</h1>
            <p className="text-sm text-slate-600">Votre adresse e-mail est confirmée. Vous pouvez maintenant vous connecter avec votre adresse e-mail et votre mot de passe personnel.</p>
            <button onClick={() => navigate('/connexion')} className="w-full rounded-lg bg-[#FF8738] px-4 py-3 text-sm font-semibold text-white">Accéder à la connexion</button>
          </div>
        ) : !validation?.valid ? (
          <div className="text-center space-y-3">
            <AlertTriangle className="w-10 h-10 text-amber-600 mx-auto" />
            <h1 className="text-xl font-bold text-slate-900">Lien indisponible</h1>
            <p className="text-sm text-slate-600">Ce lien d’activation est invalide, expiré, déjà utilisé ou le compte n’est plus éligible. Contactez l’administrateur de la plateforme pour recevoir une nouvelle invitation.</p>
            <Link to="/connexion" className="text-sm font-semibold text-[#D96B24]">Retour à la connexion</Link>
          </div>
        ) : (
          <>
            <div className="text-center space-y-1">
              <h1 className="text-xl font-bold text-slate-900">Activez votre compte propriétaire</h1>
              <p className="text-sm text-slate-600">{validation.ownerName} · {validation.restaurantName}</p>
              <p className="text-xs text-slate-500">{validation.email}</p>
            </div>
            <form onSubmit={submit} className="space-y-4">
              <div>
                <label htmlFor="owner-activation-password" className="block text-sm font-medium text-slate-700 mb-1">Votre mot de passe personnel</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                  <input id="owner-activation-password" required minLength={10} maxLength={200} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-11 text-sm" autoComplete="new-password" />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label="Afficher ou masquer le mot de passe" className="absolute right-3 top-2.5 text-slate-500">{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                </div>
              </div>
              <div>
                <label htmlFor="owner-activation-password-confirm" className="block text-sm font-medium text-slate-700 mb-1">Confirmez le mot de passe</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                  <input id="owner-activation-password-confirm" required minLength={10} maxLength={200} type={showConfirm ? 'text' : 'password'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="w-full rounded-lg border border-slate-300 py-2.5 pl-9 pr-11 text-sm" autoComplete="new-password" />
                  <button type="button" onClick={() => setShowConfirm((v) => !v)} aria-label="Afficher ou masquer la confirmation" className="absolute right-3 top-2.5 text-slate-500">{showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                </div>
              </div>
              <p className="text-xs text-slate-500">Le lien est personnel, à usage unique et valable 30 minutes. L’activation confirme votre adresse e-mail.</p>
              <button type="submit" disabled={submitting || password.length < 10 || password !== confirmPassword} className="w-full rounded-lg bg-[#FF8738] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{submitting ? 'Activation en cours…' : 'Confirmer mon e-mail et activer mon compte'}</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
