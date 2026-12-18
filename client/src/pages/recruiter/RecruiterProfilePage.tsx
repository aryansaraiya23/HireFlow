import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  CheckCircle2,
  ExternalLink,
  Linkedin,
  Loader2,
  Pencil,
  Phone,
  Save,
  Trash2,
  User,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DeleteAccountModal } from '../../components/auth/DeleteAccountModal';
import { FormField } from '../../components/auth/FormField';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import {
  ApiClientError,
  fetchMyCompany,
  fetchMyRecruiterProfile,
  saveMyRecruiterProfile,
  type RecruiterProfile,
} from '../../lib/api';
import {
  validateMinLength,
  validateOptionalPhone,
  validateOptionalUrl,
  validateRequired,
} from '../../lib/validation';

export function RecruiterProfilePage() {
  const { user, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSetupPrompt = searchParams.get('setup') === '1';

  const [profile, setProfile] = useState<RecruiterProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState('');
  const [designation, setDesignation] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const populateForm = (p: RecruiterProfile | null, fallbackName: string) => {
    setFullName(p?.fullName ?? fallbackName);
    setPhone(p?.phone ?? '');
    setDesignation(p?.designation ?? '');
    setLinkedinUrl(p?.linkedinUrl ?? '');
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetchMyRecruiterProfile();
        if (!active) return;
        setProfile(res.profile);
        populateForm(res.profile, res.user.fullName);
        setIsEditing(res.profile === null);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load recruiter profile.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: null }));
    }
    if (saveError) setSaveError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveSuccess(null);

    const nextErrors: Record<string, string | null> = {
      fullName: validateMinLength(fullName, 2, 'Full name'),
      phone: validateOptionalPhone(phone),
      designation: validateRequired(designation, 'Designation'),
      linkedinUrl: validateOptionalUrl(linkedinUrl),
    };

    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      const res = await saveMyRecruiterProfile({
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        designation: designation.trim(),
        linkedinUrl: linkedinUrl.trim() || null,
      });

      setProfile(res.profile);
      populateForm(res.profile, res.user.fullName);
      setIsEditing(false);
      setSaveSuccess('Recruiter profile saved successfully.');
      await refreshSession();

      if (isSetupPrompt) {
        const companyRes = await fetchMyCompany();
        if (companyRes.membership === null) {
          navigate('/recruiter/company?setup=1', { replace: true });
          return;
        }
        setSearchParams({}, { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setSaveError(err.message);
      } else {
        setSaveError('Unable to save profile right now. Please try again.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
        {isSetupPrompt && !profile && !isLoading && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="font-semibold">Step 1: Complete your personal recruiter profile</p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Add your designation and contact info. Next, you will create or join your company.
              </p>
            </div>
          </div>
        )}

        {saveSuccess && (
          <div
            role="status"
            className="mb-6 flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{saveSuccess}</span>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading your profile…
            </span>
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {loadError}
          </div>
        ) : !isEditing && profile ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <span className="inline-block rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  Recruiter Profile
                </span>
                <h1 className="mt-2 text-2xl font-bold text-slate-900">{profile.fullName}</h1>
                <p className="text-sm font-medium text-slate-700">{profile.designation}</p>
                <p className="text-sm text-slate-500">{profile.email}</p>

                <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                  {profile.phone && (
                    <span className="inline-flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 text-slate-400" />
                      {profile.phone}
                    </span>
                  )}
                  {profile.linkedinUrl && (
                    <a
                      href={profile.linkedinUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline"
                    >
                      <Linkedin className="h-3.5 w-3.5" />
                      LinkedIn
                      <ExternalLink className="h-3 w-3 text-slate-400" />
                    </a>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <Link
                  to="/recruiter/company"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <Building2 className="h-4 w-4" />
                  Company Workspace
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setSaveSuccess(null);
                    setIsEditing(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                >
                  <Pencil className="h-4 w-4" />
                  Edit Profile
                </button>
              </div>
            </div>
          </section>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            noValidate
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8"
          >
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">
                  {profile ? 'Edit Recruiter Profile' : 'Create Recruiter Profile'}
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Manage your personal recruiter details. Shared company info is managed in your
                  Company Workspace.
                </p>
              </div>
              {profile && (
                <button
                  type="button"
                  onClick={() => {
                    populateForm(profile, profile.fullName);
                    setFieldErrors({});
                    setSaveError(null);
                    setIsEditing(false);
                  }}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>

            {saveError && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id="rec-fullname"
                  label="Full name"
                  value={fullName}
                  onChange={(v) => {
                    setFullName(v);
                    clearFieldError('fullName');
                  }}
                  icon={User}
                  error={fieldErrors.fullName}
                  required
                />
                <FormField
                  id="rec-phone"
                  label="Phone number"
                  value={phone}
                  onChange={(v) => {
                    setPhone(v);
                    clearFieldError('phone');
                  }}
                  placeholder="+91 98765 43210"
                  icon={Phone}
                  error={fieldErrors.phone}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id="rec-designation"
                  label="Designation"
                  value={designation}
                  onChange={(v) => {
                    setDesignation(v);
                    clearFieldError('designation');
                  }}
                  placeholder="Senior Technical Recruiter"
                  icon={Briefcase}
                  error={fieldErrors.designation}
                  required
                />
                <FormField
                  id="rec-linkedin"
                  label="LinkedIn URL"
                  type="url"
                  value={linkedinUrl}
                  onChange={(v) => {
                    setLinkedinUrl(v);
                    clearFieldError('linkedinUrl');
                  }}
                  placeholder="https://linkedin.com/in/..."
                  icon={Linkedin}
                  error={fieldErrors.linkedinUrl}
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60 sm:w-auto"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving profile…
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      Save Recruiter Profile
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}

        <section className="mt-8 rounded-2xl border border-rose-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-rose-700">Danger Zone</h2>
              <p className="mt-1 text-xs text-slate-600">
                Permanently deactivate your recruiter account. Active company admins with team
                members will be prompted to transfer admin ownership first.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Account
            </button>
          </div>
        </section>

        <DeleteAccountModal
          open={deleteModalOpen}
          onClose={() => setDeleteModalOpen(false)}
        />
      </main>
      <Footer />
    </div>
  );
}
