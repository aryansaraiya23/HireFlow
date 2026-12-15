import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Building2,
  Globe,
  Loader2,
  Mail,
  User,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError } from '../../lib/api';
import {
  validateConfirmPassword,
  validateEmail,
  validateOptionalUrl,
  validatePassword,
  validateRequired,
  type UserRole,
} from '../../lib/validation';
import { FormField } from './FormField';
import { PasswordInput } from './PasswordInput';

interface SignupFormProps {
  role: UserRole;
}

interface SignupErrors {
  fullName?: string | null;
  email?: string | null;
  headline?: string | null;
  experience?: string | null;
  companyName?: string | null;
  jobTitle?: string | null;
  companyWebsite?: string | null;
  password?: string | null;
  confirmPassword?: string | null;
}

export function SignupForm({ role }: SignupFormProps) {
  const { registerCandidate, registerRecruiter } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [headline, setHeadline] = useState('');
  const [experience, setExperience] = useState('0-2 years');
  const [companyName, setCompanyName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<SignupErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const roleLabel = role === 'candidate' ? 'Candidate' : 'Recruiter';

  const clearError = (field: keyof SignupErrors) => {
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: null }));
    }
    if (serverError) {
      setServerError(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);

    const nextErrors: SignupErrors = {
      fullName: validateRequired(fullName, 'Full name'),
      email: validateEmail(email),
      password: validatePassword(password, { requireStrength: true }),
      confirmPassword: validateConfirmPassword(password, confirmPassword),
    };

    if (role === 'candidate') {
      nextErrors.headline = validateRequired(headline, 'Primary role or headline');
      nextErrors.experience = validateRequired(experience, 'Experience level');
    } else {
      nextErrors.companyName = validateRequired(companyName, 'Company name');
      nextErrors.jobTitle = validateRequired(jobTitle, 'Your job title');
      nextErrors.companyWebsite = validateOptionalUrl(companyWebsite);
    }

    const hasAnyError = Object.values(nextErrors).some(Boolean);
    if (hasAnyError) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      const payload = {
        fullName: fullName.trim(),
        email: email.trim(),
        password,
      };
      const createdUser =
        role === 'candidate'
          ? await registerCandidate(payload)
          : await registerRecruiter(payload);
      navigate(`/${createdUser.role}/dashboard`, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to create account right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasAnyError = Object.values(errors).some(Boolean);

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
      {(hasAnyError || serverError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{serverError ?? 'Please fix the highlighted fields to continue.'}</span>
        </div>
      )}

      <FormField
        id={`${role}-signup-name`}
        label="Full name"
        value={fullName}
        onChange={(val) => {
          setFullName(val);
          clearError('fullName');
        }}
        placeholder="Aryan Sharma"
        autoComplete="name"
        icon={User}
        error={errors.fullName}
        required
      />

      <FormField
        id={`${role}-signup-email`}
        label={role === 'recruiter' ? 'Work email' : 'Email address'}
        type="email"
        value={email}
        onChange={(val) => {
          setEmail(val);
          clearError('email');
        }}
        placeholder={role === 'recruiter' ? 'aryan@company.com' : 'aryan@example.com'}
        autoComplete="email"
        icon={Mail}
        error={errors.email}
        required
      />

      {role === 'candidate' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="candidate-headline"
            label="Primary role"
            value={headline}
            onChange={(val) => {
              setHeadline(val);
              clearError('headline');
            }}
            placeholder="Full-Stack Developer"
            icon={Briefcase}
            error={errors.headline}
            required
          />
          <div>
            <label htmlFor="candidate-experience" className="block text-sm font-medium text-slate-700">
              Experience<span className="ml-0.5 text-rose-500">*</span>
            </label>
            <select
              id="candidate-experience"
              value={experience}
              onChange={(e) => {
                setExperience(e.target.value);
                clearError('experience');
              }}
              className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
            >
              <option value="Student / Fresher">Student / Fresher</option>
              <option value="0-2 years">0–2 years</option>
              <option value="2-5 years">2–5 years</option>
              <option value="5+ years">5+ years</option>
            </select>
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id="recruiter-company"
              label="Company name"
              value={companyName}
              onChange={(val) => {
                setCompanyName(val);
                clearError('companyName');
              }}
              placeholder="Acme Labs"
              icon={Building2}
              error={errors.companyName}
              required
            />
            <FormField
              id="recruiter-title"
              label="Your title"
              value={jobTitle}
              onChange={(val) => {
                setJobTitle(val);
                clearError('jobTitle');
              }}
              placeholder="Technical Recruiter"
              icon={Briefcase}
              error={errors.jobTitle}
              required
            />
          </div>
          <FormField
            id="recruiter-website"
            label="Company website"
            type="url"
            value={companyWebsite}
            onChange={(val) => {
              setCompanyWebsite(val);
              clearError('companyWebsite');
            }}
            placeholder="https://acmelabs.com"
            icon={Globe}
            error={errors.companyWebsite}
            hint="Optional — helps verify your company profile."
          />
        </>
      )}

      <PasswordInput
        id={`${role}-signup-password`}
        label="Password"
        value={password}
        onChange={(val) => {
          setPassword(val);
          clearError('password');
        }}
        autoComplete="new-password"
        error={errors.password}
        hint="Min 8 characters with uppercase, lowercase, and a number."
        required
      />

      <PasswordInput
        id={`${role}-signup-confirm`}
        label="Confirm password"
        value={confirmPassword}
        onChange={(val) => {
          setConfirmPassword(val);
          clearError('confirmPassword');
        }}
        autoComplete="new-password"
        error={errors.confirmPassword}
        required
      />

      <button
        type="submit"
        disabled={isSubmitting}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Creating account…
          </>
        ) : (
          <>
            Create {roleLabel} Account
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </button>

      <p className="pt-2 text-center text-sm text-slate-600">
        Already have a {roleLabel.toLowerCase()} account?{' '}
        <Link
          to={`/${role}/login`}
          className="font-semibold text-indigo-600 hover:text-indigo-700"
        >
          Sign in
        </Link>
      </p>
    </form>
  );
}
