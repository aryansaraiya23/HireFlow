import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  ExternalLink,
  FileText,
  Github,
  Globe,
  GraduationCap,
  Linkedin,
  Loader2,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { DeleteAccountModal } from '../../components/auth/DeleteAccountModal';
import { FormField } from '../../components/auth/FormField';
import { AvailabilityBadge } from '../../components/matching/MatchInsightsUI';
import { CandidateResumeSection } from '../../components/resume/CandidateResumeSection';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import {
  ApiClientError,
  fetchMyCandidateProfile,
  saveMyCandidateProfile,
  updateMyCandidateAvailability,
  type CandidateAvailability,
  type CandidateProfile,
  type EducationEntry,
  type ExperienceEntry,
} from '../../lib/api';
import {
  validateMinLength,
  validateOptionalPhone,
  validateOptionalUrl,
  validateRequired,
} from '../../lib/validation';

const emptyEducation = (): EducationEntry => ({
  institution: '',
  degree: '',
  fieldOfStudy: '',
  startYear: '',
  endYear: '',
});

const emptyExperience = (): ExperienceEntry => ({
  company: '',
  title: '',
  startDate: '',
  endDate: '',
  description: '',
});

export function CandidateProfilePage() {
  const { user, refreshSession } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSetupPrompt = searchParams.get('setup') === '1';

  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // Form state
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [summary, setSummary] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [education, setEducation] = useState<EducationEntry[]>([]);
  const [experience, setExperience] = useState<ExperienceEntry[]>([]);
  const [resumeUrl, setResumeUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [isSavingAvailability, setIsSavingAvailability] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState<string | null>(null);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);

  const handleAvailabilityChange = async (payload: {
    availability?: CandidateAvailability;
    isDiscoverable?: boolean;
    allowInvitations?: boolean;
  }) => {
    if (!profile || isSavingAvailability) return;
    setIsSavingAvailability(true);
    setAvailabilityError(null);
    setAvailabilityMessage(null);
    try {
      const updated = await updateMyCandidateAvailability(payload);
      setProfile((prev) => (prev ? { ...prev, ...updated } : prev));
      setAvailabilityMessage('Availability & privacy preferences updated.');
    } catch (err) {
      setAvailabilityError(
        err instanceof Error ? err.message : 'Unable to update availability preferences.',
      );
    } finally {
      setIsSavingAvailability(false);
    }
  };

  const populateForm = (p: CandidateProfile | null, fallbackName: string) => {
    setFullName(p?.fullName ?? fallbackName);
    setPhone(p?.phone ?? '');
    setLocation(p?.location ?? '');
    setSummary(p?.summary ?? '');
    setSkillsText(p ? p.skills.join(', ') : '');
    setEducation(p?.education.length ? p.education : []);
    setExperience(p?.experience.length ? p.experience : []);
    setResumeUrl(p?.resumeUrl ?? '');
    setPortfolioUrl(p?.portfolioUrl ?? '');
    setLinkedinUrl(p?.linkedinUrl ?? '');
    setGithubUrl(p?.githubUrl ?? '');
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetchMyCandidateProfile();
        if (!active) return;
        setProfile(res.profile);
        populateForm(res.profile, res.user.fullName);
        setIsEditing(res.profile === null);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load candidate profile.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const parsedSkills = Array.from(
    new Set(
      skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );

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
      location: validateRequired(location, 'Location'),
      summary: validateMinLength(summary, 10, 'Professional summary'),
      skills: parsedSkills.length === 0 ? 'Add at least one skill (comma-separated).' : null,
      resumeUrl: validateOptionalUrl(resumeUrl),
      portfolioUrl: validateOptionalUrl(portfolioUrl),
      linkedinUrl: validateOptionalUrl(linkedinUrl),
      githubUrl: validateOptionalUrl(githubUrl),
    };

    education.forEach((entry, idx) => {
      if (!entry.institution.trim()) nextErrors[`edu_inst_${idx}`] = 'Institution is required.';
      if (!entry.degree.trim()) nextErrors[`edu_deg_${idx}`] = 'Degree is required.';
      if (!entry.startYear.trim()) nextErrors[`edu_start_${idx}`] = 'Start year is required.';
    });

    experience.forEach((entry, idx) => {
      if (!entry.company.trim()) nextErrors[`exp_comp_${idx}`] = 'Company is required.';
      if (!entry.title.trim()) nextErrors[`exp_title_${idx}`] = 'Job title is required.';
      if (!entry.startDate.trim()) nextErrors[`exp_start_${idx}`] = 'Start date is required.';
    });

    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      const res = await saveMyCandidateProfile({
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        location: location.trim(),
        summary: summary.trim(),
        skills: parsedSkills,
        education: education.map((item) => ({
          institution: item.institution.trim(),
          degree: item.degree.trim(),
          fieldOfStudy: item.fieldOfStudy?.trim() ?? '',
          startYear: item.startYear.trim(),
          endYear: item.endYear?.trim() ?? '',
        })),
        experience: experience.map((item) => ({
          company: item.company.trim(),
          title: item.title.trim(),
          startDate: item.startDate.trim(),
          endDate: item.endDate?.trim() ?? '',
          description: item.description?.trim() ?? '',
        })),
        resumeUrl: resumeUrl.trim() || null,
        portfolioUrl: portfolioUrl.trim() || null,
        linkedinUrl: linkedinUrl.trim() || null,
        githubUrl: githubUrl.trim() || null,
      });

      setProfile(res.profile);
      populateForm(res.profile, res.user.fullName);
      setIsEditing(false);
      setSaveSuccess('Candidate profile saved successfully.');
      if (isSetupPrompt) {
        setSearchParams({}, { replace: true });
      }
      await refreshSession();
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
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3.5 text-sm text-indigo-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
            <div>
              <p className="font-semibold">Complete your candidate profile</p>
              <p className="mt-0.5 text-xs text-indigo-700">
                Add your location, professional summary, and skills to finish setting up your
                HireFlow candidate workspace.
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
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading your profile…
            </span>
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {loadError}
          </div>
        ) : !isEditing && profile ? (
          /* Saved Profile Display View */
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <span className="inline-block rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                    Candidate Profile
                  </span>
                  <h1 className="mt-2 text-2xl font-bold text-slate-900">{profile.fullName}</h1>
                  <p className="text-sm text-slate-600">{profile.email}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      {profile.location}
                    </span>
                    {profile.phone && (
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-slate-400" />
                        {profile.phone}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSaveSuccess(null);
                    setIsEditing(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700"
                >
                  <Pencil className="h-4 w-4" />
                  Edit Profile
                </button>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">Professional Summary</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                  {profile.summary}
                </p>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">Skills</h2>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {profile.skills.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full border border-indigo-200 bg-indigo-50/70 px-3 py-1 text-xs font-medium text-indigo-700"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>

              {(profile.resumeUrl || profile.portfolioUrl || profile.linkedinUrl || profile.githubUrl) && (
                <div className="mt-6 border-t border-slate-100 pt-6">
                  <h2 className="text-sm font-semibold text-slate-900">Links</h2>
                  <div className="mt-3 flex flex-wrap gap-3">
                    {profile.resumeUrl && (
                      <a
                        href={profile.resumeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <FileText className="h-3.5 w-3.5 text-indigo-600" />
                        Resume
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                    {profile.portfolioUrl && (
                      <a
                        href={profile.portfolioUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Globe className="h-3.5 w-3.5 text-indigo-600" />
                        Portfolio
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                    {profile.linkedinUrl && (
                      <a
                        href={profile.linkedinUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Linkedin className="h-3.5 w-3.5 text-indigo-600" />
                        LinkedIn
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                    {profile.githubUrl && (
                      <a
                        href={profile.githubUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Github className="h-3.5 w-3.5 text-indigo-600" />
                        GitHub
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Experience & Education */}
            <div className="grid gap-6 md:grid-cols-2">
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <div className="flex items-center gap-2 text-slate-900">
                  <Briefcase className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-base font-bold">Experience</h2>
                </div>
                {profile.experience.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">No experience entries added yet.</p>
                ) : (
                  <ul className="mt-4 space-y-4">
                    {profile.experience.map((exp, idx) => (
                      <li key={`${exp.company}-${idx}`} className="border-l-2 border-indigo-200 pl-3.5">
                        <p className="text-sm font-semibold text-slate-900">{exp.title}</p>
                        <p className="text-xs font-medium text-slate-600">{exp.company}</p>
                        <p className="text-xs text-slate-400">
                          {exp.startDate} – {exp.endDate || 'Present'}
                        </p>
                        {exp.description && (
                          <p className="mt-1 text-xs leading-relaxed text-slate-600">
                            {exp.description}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                <div className="flex items-center gap-2 text-slate-900">
                  <GraduationCap className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-base font-bold">Education</h2>
                </div>
                {profile.education.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">No education entries added yet.</p>
                ) : (
                  <ul className="mt-4 space-y-4">
                    {profile.education.map((edu, idx) => (
                      <li key={`${edu.institution}-${idx}`} className="border-l-2 border-indigo-200 pl-3.5">
                        <p className="text-sm font-semibold text-slate-900">
                          {edu.degree}
                          {edu.fieldOfStudy ? ` · ${edu.fieldOfStudy}` : ''}
                        </p>
                        <p className="text-xs font-medium text-slate-600">{edu.institution}</p>
                        <p className="text-xs text-slate-400">
                          {edu.startYear} – {edu.endYear || 'Present'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Optional Availability & Discovery Preferences */}
              <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-indigo-600" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Availability &amp; Discovery Preferences (Optional)
                    </h2>
                  </div>
                  <AvailabilityBadge availability={profile.availability} />
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  Control whether recruiters can discover your profile and invite you to apply.
                  These settings are optional and never required to browse or apply for jobs.
                </p>

                {availabilityError && (
                  <p className="mt-2 text-xs font-medium text-rose-600">{availabilityError}</p>
                )}
                {availabilityMessage && (
                  <p className="mt-2 text-xs font-medium text-emerald-700">{availabilityMessage}</p>
                )}

                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="cand-availability"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Job Search Status
                    </label>
                    <select
                      id="cand-availability"
                      disabled={isSavingAvailability}
                      value={profile.availability}
                      onChange={(e) =>
                        void handleAvailabilityChange({
                          availability: e.target.value as CandidateAvailability,
                        })
                      }
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                    >
                      <option value="actively_looking">Actively looking</option>
                      <option value="open_to_opportunities">Open to opportunities</option>
                      <option value="not_looking">Not looking</option>
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3">
                    <input
                      type="checkbox"
                      disabled={isSavingAvailability}
                      checked={profile.isDiscoverable}
                      onChange={(e) =>
                        void handleAvailabilityChange({ isDiscoverable: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs">
                      <span className="block font-semibold text-slate-800">
                        Discoverable by recruiters
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Show profile in recruiter search (never exposes email/phone).
                      </span>
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3">
                    <input
                      type="checkbox"
                      disabled={isSavingAvailability}
                      checked={profile.allowInvitations}
                      onChange={(e) =>
                        void handleAvailabilityChange({ allowInvitations: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs">
                      <span className="block font-semibold text-slate-800">
                        Allow job invitations
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Let recruiters invite you to open company roles.
                      </span>
                    </span>
                  </label>
                </div>

                <p className="mt-3 text-[11px] text-slate-500">
                  Availability last updated:{' '}
                  {new Date(profile.availabilityUpdatedAt).toLocaleString()}
                </p>
              </section>

              <CandidateResumeSection
                currentProfile={profile}
                onProfileUpdated={(updated) => {
                  setProfile(updated);
                  populateForm(updated, updated.fullName);
                }}
              />
            </div>
          </div>
        ) : (
          /* Create / Edit Candidate Profile Form */
          <form
            onSubmit={(e) => void handleSubmit(e)}
            noValidate
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8"
          >
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">
                  {profile ? 'Edit Candidate Profile' : 'Create Candidate Profile'}
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Keep your contact details, skills, experience, and links up to date.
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
                  id="cand-fullname"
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
                  id="cand-phone"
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

              <FormField
                id="cand-location"
                label="Location"
                value={location}
                onChange={(v) => {
                  setLocation(v);
                  clearFieldError('location');
                }}
                placeholder="Bengaluru, India (or Remote)"
                icon={MapPin}
                error={fieldErrors.location}
                required
              />

              <div>
                <label htmlFor="cand-summary" className="block text-sm font-medium text-slate-700">
                  Professional summary<span className="ml-0.5 text-rose-500">*</span>
                </label>
                <textarea
                  id="cand-summary"
                  rows={4}
                  value={summary}
                  onChange={(e) => {
                    setSummary(e.target.value);
                    clearFieldError('summary');
                  }}
                  placeholder="Describe your background, key projects, and target roles…"
                  className={`mt-1.5 block w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:outline-none ${
                    fieldErrors.summary
                      ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                      : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100'
                  }`}
                />
                {fieldErrors.summary && (
                  <p role="alert" className="mt-1 text-xs font-medium text-rose-600">
                    {fieldErrors.summary}
                  </p>
                )}
              </div>

              <div>
                <FormField
                  id="cand-skills"
                  label="Skills (comma-separated)"
                  value={skillsText}
                  onChange={(v) => {
                    setSkillsText(v);
                    clearFieldError('skills');
                  }}
                  placeholder="TypeScript, React, Node.js, PostgreSQL"
                  error={fieldErrors.skills}
                  required
                />
                {parsedSkills.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {parsedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Dynamic Experience */}
              <div className="border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Work Experience</h2>
                  <button
                    type="button"
                    onClick={() => setExperience((prev) => [...prev, emptyExperience()])}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Experience
                  </button>
                </div>
                <div className="mt-3 space-y-4">
                  {experience.map((exp, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-600">
                          Experience #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExperience((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField
                          id={`exp-comp-${idx}`}
                          label="Company"
                          value={exp.company}
                          onChange={(v) => {
                            setExperience((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, company: v } : item)),
                            );
                            clearFieldError(`exp_comp_${idx}`);
                          }}
                          error={fieldErrors[`exp_comp_${idx}`]}
                          required
                        />
                        <FormField
                          id={`exp-title-${idx}`}
                          label="Role / Title"
                          value={exp.title}
                          onChange={(v) => {
                            setExperience((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, title: v } : item)),
                            );
                            clearFieldError(`exp_title_${idx}`);
                          }}
                          error={fieldErrors[`exp_title_${idx}`]}
                          required
                        />
                        <FormField
                          id={`exp-start-${idx}`}
                          label="Start date"
                          value={exp.startDate}
                          onChange={(v) => {
                            setExperience((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, startDate: v } : item)),
                            );
                            clearFieldError(`exp_start_${idx}`);
                          }}
                          placeholder="Jan 2024"
                          error={fieldErrors[`exp_start_${idx}`]}
                          required
                        />
                        <FormField
                          id={`exp-end-${idx}`}
                          label="End date"
                          value={exp.endDate ?? ''}
                          onChange={(v) =>
                            setExperience((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, endDate: v } : item)),
                            )
                          }
                          placeholder="Present"
                        />
                      </div>
                      <FormField
                        id={`exp-desc-${idx}`}
                        label="Highlights"
                        value={exp.description ?? ''}
                        onChange={(v) =>
                          setExperience((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, description: v } : item)),
                          )
                        }
                        placeholder="Key responsibilities or impact"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Dynamic Education */}
              <div className="border-t border-slate-100 pt-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Education</h2>
                  <button
                    type="button"
                    onClick={() => setEducation((prev) => [...prev, emptyEducation()])}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Education
                  </button>
                </div>
                <div className="mt-3 space-y-4">
                  {education.map((edu, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-600">
                          Education #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEducation((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <FormField
                          id={`edu-inst-${idx}`}
                          label="Institution"
                          value={edu.institution}
                          onChange={(v) => {
                            setEducation((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, institution: v } : item,
                              ),
                            );
                            clearFieldError(`edu_inst_${idx}`);
                          }}
                          error={fieldErrors[`edu_inst_${idx}`]}
                          required
                        />
                        <FormField
                          id={`edu-deg-${idx}`}
                          label="Degree"
                          value={edu.degree}
                          onChange={(v) => {
                            setEducation((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, degree: v } : item)),
                            );
                            clearFieldError(`edu_deg_${idx}`);
                          }}
                          placeholder="B.Tech"
                          error={fieldErrors[`edu_deg_${idx}`]}
                          required
                        />
                        <FormField
                          id={`edu-field-${idx}`}
                          label="Field of study"
                          value={edu.fieldOfStudy ?? ''}
                          onChange={(v) =>
                            setEducation((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, fieldOfStudy: v } : item,
                              ),
                            )
                          }
                          placeholder="Computer Science"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <FormField
                            id={`edu-start-${idx}`}
                            label="Start year"
                            value={edu.startYear}
                            onChange={(v) => {
                              setEducation((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, startYear: v } : item,
                                ),
                              );
                              clearFieldError(`edu_start_${idx}`);
                            }}
                            placeholder="2021"
                            error={fieldErrors[`edu_start_${idx}`]}
                            required
                          />
                          <FormField
                            id={`edu-end-${idx}`}
                            label="End year"
                            value={edu.endYear ?? ''}
                            onChange={(v) =>
                              setEducation((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, endYear: v } : item)),
                              )
                            }
                            placeholder="2025"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Links */}
              <div className="border-t border-slate-100 pt-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-900">Links &amp; Resume</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    id="cand-resume"
                    label="Resume URL"
                    type="url"
                    value={resumeUrl}
                    onChange={(v) => {
                      setResumeUrl(v);
                      clearFieldError('resumeUrl');
                    }}
                    placeholder="https://drive.google.com/..."
                    icon={FileText}
                    error={fieldErrors.resumeUrl}
                  />
                  <FormField
                    id="cand-portfolio"
                    label="Portfolio URL"
                    type="url"
                    value={portfolioUrl}
                    onChange={(v) => {
                      setPortfolioUrl(v);
                      clearFieldError('portfolioUrl');
                    }}
                    placeholder="https://yourportfolio.dev"
                    icon={Globe}
                    error={fieldErrors.portfolioUrl}
                  />
                  <FormField
                    id="cand-linkedin"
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
                  <FormField
                    id="cand-github"
                    label="GitHub URL"
                    type="url"
                    value={githubUrl}
                    onChange={(v) => {
                      setGithubUrl(v);
                      clearFieldError('githubUrl');
                    }}
                    placeholder="https://github.com/..."
                    icon={Github}
                    error={fieldErrors.githubUrl}
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60 sm:w-auto"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving profile…
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      Save Candidate Profile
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
                Permanently delete your candidate account, profile, and all submitted applications.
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
