// apps/frontend/src/features/settings/components/SecuritySection.tsx (NEW)
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { changeOwnPassword } from '../../../api/users.api';
import Icon from '../../../components/ui/Icon';
import { useFeedback } from '../../../components/ui/FeedbackToast';
import { useAuthProviders } from '../../../hooks/use-auth-providers';
import { extractApiError } from '../../../lib/api-error';
import { useAuthStore } from '../../../store/auth.store';
import { isPlanoManagedPassword } from '../plano-password';

const PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;

export default function SecuritySection() {
  const feedback = useFeedback();
  const profile = useAuthStore((s) => s.profile);
  const { data: providers } = useAuthProviders();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const mutation = useMutation({
    mutationFn: changeOwnPassword,
    onSuccess: () => {
      feedback.success('Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    },
    onError: (err) => {
      feedback.failed(extractApiError(err, 'Failed to update password.'));
    },
  });

  // ── Live strength checks ──
  const checks = {
    length: newPassword.length >= 8,
    upper: /[A-Z]/.test(newPassword),
    lower: /[a-z]/.test(newPassword),
    digit: /\d/.test(newPassword),
    symbol: /[@$!%*?&]/.test(newPassword),
  };
  const strengthScore = Object.values(checks).filter(Boolean).length;

  const strengthLabel =
    strengthScore === 5
      ? 'Strong'
      : strengthScore >= 3
      ? 'Fair'
      : 'Weak';
  const strengthColor =
    strengthScore === 5
      ? 'bg-emerald-500'
      : strengthScore >= 3
      ? 'bg-amber-500'
      : 'bg-red-500';

  const passwordsMatch =
    newPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;

  const canSubmit =
    currentPassword.length > 0 &&
    PASSWORD_REGEX.test(newPassword) &&
    passwordsMatch &&
    !mutation.isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    mutation.mutate({ currentPassword, newPassword });
  };

  const planoManaged = isPlanoManagedPassword(
    profile,
    providers?.departmentHead,
  );

  if (planoManaged) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 uppercase tracking-wide">
            Security
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Your password is managed by Plano.
          </p>
        </div>
        <div className="p-3 rounded-lg bg-purple-50 border border-purple-200 text-sm text-purple-900 flex items-start gap-2">
          <Icon name="lock" size={16} className="shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Plano-managed account</p>
            <p className="text-xs mt-0.5">
              Change your password in Plano (ADP-Server). CoE-NNECT does not
              store a password for your account.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
      <div>
        <h2 className="text-base font-extrabold text-slate-900 uppercase tracking-wide">
          Security
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Change the password for your account.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
        {/* Current password */}
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wider">
            Current password
          </label>
          <input
            type={showPasswords ? 'text' : 'password'}
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-primary"
            placeholder="Enter current password"
          />
        </div>

        {/* New password */}
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wider">
            New password
          </label>
          <input
            type={showPasswords ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-primary"
            placeholder="At least 8 characters"
          />

          {newPassword.length > 0 && (
            <>
              {/* Strength bar */}
              <div className="mt-2 flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-slate-100 rounded overflow-hidden">
                  <div
                    className={`h-full ${strengthColor} transition-all`}
                    style={{ width: `${(strengthScore / 5) * 100}%` }}
                  />
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {strengthLabel}
                </span>
              </div>

              {/* Checklist */}
              <ul className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
                {[
                  { ok: checks.length, label: '8+ characters' },
                  { ok: checks.upper, label: 'Uppercase letter' },
                  { ok: checks.lower, label: 'Lowercase letter' },
                  { ok: checks.digit, label: 'Number' },
                  { ok: checks.symbol, label: 'Special (@$!%*?&)' },
                ].map((c) => (
                  <li
                    key={c.label}
                    className={`flex items-center gap-1 ${
                      c.ok ? 'text-emerald-600' : 'text-slate-400'
                    }`}
                  >
                    <Icon
                      name={c.ok ? 'check_circle' : 'radio_button_unchecked'}
                      size={12}
                    />
                    {c.label}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* Confirm */}
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wider">
            Confirm new password
          </label>
          <input
            type={showPasswords ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            className={`w-full bg-slate-50 border rounded-lg px-3 py-2.5 text-sm focus:outline-none transition-colors ${
              passwordsMismatch
                ? 'border-red-300 focus:border-red-500'
                : 'border-slate-200 focus:border-primary'
            }`}
            placeholder="Re-enter new password"
          />
          {passwordsMismatch && (
            <p className="text-[11px] text-red-600 mt-1">
              Passwords do not match.
            </p>
          )}
        </div>

        {/* Show/hide toggle */}
        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={showPasswords}
            onChange={(e) => setShowPasswords(e.target.checked)}
            className="rounded border-slate-300"
          />
          Show passwords
        </label>

        {/* Submit */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={!canSubmit}
            className="px-5 py-2.5 rounded-lg bg-primary text-white text-sm font-semibold hover:opacity-90 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {mutation.isPending ? 'Updating…' : 'Update Password'}
          </button>
        </div>
      </form>
    </section>
  );
}