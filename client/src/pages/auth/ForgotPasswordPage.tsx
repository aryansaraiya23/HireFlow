import { useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { FormField } from '../../components/auth/FormField';
import { validateEmail, type UserRole } from '../../lib/validation';

export function ForgotPasswordPage() {
  const [searchParams] = useSearchParams();
  const rawRole = searchParams.get('role');
  const role: UserRole | undefined =
    rawRole === 'candidate' || rawRole === 'recruiter' ? rawRole : undefined;

  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const backToLoginPath = role ? `/${role}/login` : '/auth';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(false);

    const emailError = validateEmail(email);
    if (emailError) {
      setError(emailError);
      return;
    }

    setError(null);
    setSubmitted(true);
  };

  return (
    <AuthLayout
      role={role}
      title="Reset your password"
      subtitle="Enter your email address and we will send reset instructions once email delivery is enabled."
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {submitted && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Password reset UI placeholder submitted for <strong>{email}</strong>. No email was
              sent in M2 (UI-only milestone).
            </span>
          </div>
        )}

        <FormField
          id="forgot-password-email"
          label="Email address"
          type="email"
          value={email}
          onChange={(val) => {
            setEmail(val);
            if (error) setError(null);
          }}
          placeholder="you@example.com"
          autoComplete="email"
          icon={Mail}
          error={error}
          required
        />

        <button
          type="submit"
          className="inline-flex w-full items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none"
        >
          Send Reset Link
        </button>

        <div className="pt-2 text-center">
          <Link
            to={backToLoginPath}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to {role ? `${role} sign in` : 'role selection'}
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}
