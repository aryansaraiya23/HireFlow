import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import { validateEmail, validatePassword, type UserRole } from '../../lib/validation';
import { FormField } from './FormField';
import { PasswordInput } from './PasswordInput';

interface LoginFormProps {
  role: UserRole;
}

export function LoginForm({ role }: LoginFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [submittedNotice, setSubmittedNotice] = useState(false);

  const roleLabel = role === 'candidate' ? 'Candidate' : 'Recruiter';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmittedNotice(false);

    const emailError = validateEmail(email);
    const passwordError = validatePassword(password);

    if (emailError || passwordError) {
      setErrors({ email: emailError, password: passwordError });
      return;
    }

    setErrors({});
    setSubmittedNotice(true);
  };

  const hasErrors = Boolean(errors.email || errors.password);

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {hasErrors && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Please fix the highlighted fields before continuing.</span>
        </div>
      )}

      {submittedNotice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            {roleLabel} login form validated (UI preview only — backend authentication will be
            connected in a later milestone).
          </span>
        </div>
      )}

      <FormField
        id={`${role}-login-email`}
        label="Email address"
        type="email"
        value={email}
        onChange={(val) => {
          setEmail(val);
          if (errors.email) setErrors((prev) => ({ ...prev, email: null }));
        }}
        placeholder={role === 'recruiter' ? 'you@company.com' : 'you@example.com'}
        autoComplete="email"
        icon={Mail}
        error={errors.email}
        required
      />

      <div>
        <PasswordInput
          id={`${role}-login-password`}
          label="Password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (errors.password) setErrors((prev) => ({ ...prev, password: null }));
          }}
          autoComplete="current-password"
          error={errors.password}
          required
        />
        <div className="mt-1.5 flex justify-end">
          <Link
            to={`/forgot-password?role=${role}`}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            Forgot password?
          </Link>
        </div>
      </div>

      <button
        type="submit"
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none"
      >
        Sign in as {roleLabel}
        <ArrowRight className="h-4 w-4" />
      </button>

      <p className="pt-2 text-center text-sm text-slate-600">
        Don&apos;t have a {roleLabel.toLowerCase()} account?{' '}
        <Link
          to={`/${role}/signup`}
          className="font-semibold text-indigo-600 hover:text-indigo-700"
        >
          Create account
        </Link>
      </p>
    </form>
  );
}
