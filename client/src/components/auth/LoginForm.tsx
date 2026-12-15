import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Loader2, Mail } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../lib/api';
import { validateEmail, validatePassword, type UserRole } from '../../lib/validation';
import { FormField } from './FormField';
import { PasswordInput } from './PasswordInput';

interface LoginFormProps {
  role: UserRole;
}

export function LoginForm({ role }: LoginFormProps) {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const roleLabel = role === 'candidate' ? 'Candidate' : 'Recruiter';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);

    const emailError = validateEmail(email);
    const passwordError = validatePassword(password);

    if (emailError || passwordError) {
      setErrors({ email: emailError, password: passwordError });
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      const user = await login({
        email: email.trim(),
        password,
        portalRole: role,
      });
      navigate(`/${user.role}/dashboard`, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasFieldErrors = Boolean(errors.email || errors.password);

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
      {(hasFieldErrors || serverError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{serverError ?? 'Please fix the highlighted fields before continuing.'}</span>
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
          if (serverError) setServerError(null);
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
            if (serverError) setServerError(null);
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
        disabled={isSubmitting}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Signing in…
          </>
        ) : (
          <>
            Sign in as {roleLabel}
            <ArrowRight className="h-4 w-4" />
          </>
        )}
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
