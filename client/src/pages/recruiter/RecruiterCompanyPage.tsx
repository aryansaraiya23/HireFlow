import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Factory,
  Globe,
  Linkedin,
  Loader2,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldCheck,
  UserMinus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FormField } from '../../components/auth/FormField';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import {
  ApiClientError,
  createCompany,
  createOrGetConversation,
  fetchCompanyColleagues,
  fetchCompanyMembers,
  fetchMyCompany,
  joinCompany,
  processCompanyMember,
  removeCompanyMember,
  searchCompanies,
  updateCompany,
  type Company,
  type CompanyColleague,
  type CompanyMemberItem,
  type CompanyMembership,
  type CompanySearchItem,
} from '../../lib/api';
import { validateMinLength, validateOptionalUrl, validateRequired } from '../../lib/validation';

export function RecruiterCompanyPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSetupPrompt = searchParams.get('setup') === '1';

  const [membership, setMembership] = useState<CompanyMembership | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [members, setMembers] = useState<CompanyMemberItem[]>([]);
  const [colleagues, setColleagues] = useState<CompanyColleague[]>([]);
  const [messagingColleagueId, setMessagingColleagueId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Onboarding tab: 'create' | 'join'
  const [onboardingTab, setOnboardingTab] = useState<'create' | 'join'>('create');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<CompanySearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [joiningCompanyId, setJoiningCompanyId] = useState<string | null>(null);

  // Create / Edit company form state
  const [isEditingCompany, setIsEditingCompany] = useState(false);
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('');
  const [description, setDescription] = useState('');
  const [headquarters, setHeadquarters] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});

  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [processingMemberId, setProcessingMemberId] = useState<string | null>(null);

  const populateCompanyForm = (c: Company | null) => {
    setName(c?.name ?? '');
    setIndustry(c?.industry ?? '');
    setDescription(c?.description ?? '');
    setHeadquarters(c?.headquarters ?? '');
    setWebsiteUrl(c?.websiteUrl ?? '');
    setLinkedinUrl(c?.linkedinUrl ?? '');
    setLogoUrl(c?.logoUrl ?? '');
  };

  const loadWorkspace = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchMyCompany();
      setMembership(res.membership);
      setCompany(res.company);
      populateCompanyForm(res.company);

      if (res.membership?.status === 'active' && res.company) {
        const colsRes = await fetchCompanyColleagues().catch(() => ({ colleagues: [] }));
        setColleagues(colsRes.colleagues);
        if (res.membership.role === 'admin') {
          const membersRes = await fetchCompanyMembers(res.company.id);
          setMembers(membersRes.members);
        }
      } else {
        setColleagues([]);
        setMembers([]);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load company workspace.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSearch = async (query: string) => {
    setIsSearching(true);
    setActionError(null);
    try {
      const res = await searchCompanies(query);
      setSearchResults(res.companies);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to search companies.');
    } finally {
      setIsSearching(false);
    }
  };

  useEffect(() => {
    if (membership === null && onboardingTab === 'join') {
      void handleSearch(searchQuery);
    }
  }, [membership, onboardingTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearFieldError = (key: string) => {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: null }));
    }
    if (actionError) setActionError(null);
  };

  const handleCreateOrUpdateCompany = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);

    const nextErrors: Record<string, string | null> = {
      name: validateMinLength(name, 2, 'Company name'),
      industry: validateRequired(industry, 'Industry'),
      description: validateMinLength(description, 10, 'Company description'),
      websiteUrl: validateOptionalUrl(websiteUrl),
      linkedinUrl: validateOptionalUrl(linkedinUrl),
      logoUrl: validateOptionalUrl(logoUrl),
    };

    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSaving(true);

    try {
      const payload = {
        name: name.trim(),
        industry: industry.trim(),
        description: description.trim(),
        headquarters: headquarters.trim() || null,
        websiteUrl: websiteUrl.trim() || null,
        linkedinUrl: linkedinUrl.trim() || null,
        logoUrl: logoUrl.trim() || null,
      };

      if (company && isEditingCompany) {
        const res = await updateCompany(company.id, payload);
        setCompany(res.company);
        populateCompanyForm(res.company);
        setIsEditingCompany(false);
        setActionSuccess('Company profile updated successfully.');
      } else {
        await createCompany(payload);
        setActionSuccess('Company created! You are now the active company admin.');
        if (isSetupPrompt) setSearchParams({}, { replace: true });
        await loadWorkspace();
      }
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to save company details.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleJoinCompany = async (companyId: string) => {
    setJoiningCompanyId(companyId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await joinCompany(companyId);
      setActionSuccess('Membership request submitted! Waiting for an active company admin to approve.');
      if (isSetupPrompt) setSearchParams({}, { replace: true });
      await loadWorkspace();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to submit membership request.',
      );
    } finally {
      setJoiningCompanyId(null);
    }
  };

  const handleMemberDecision = async (memberId: string, action: 'approve' | 'reject') => {
    if (!company) return;
    setProcessingMemberId(memberId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await processCompanyMember(company.id, memberId, action);
      setActionSuccess(
        action === 'approve' ? 'Recruiter approved and added to the company.' : 'Membership request rejected.',
      );
      const membersRes = await fetchCompanyMembers(company.id);
      setMembers(membersRes.members);
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to process membership request.',
      );
    } finally {
      setProcessingMemberId(null);
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!company) return;
    setProcessingMemberId(memberId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await removeCompanyMember(company.id, memberId);
      setActionSuccess('Member removed from the company.');
      const membersRes = await fetchCompanyMembers(company.id);
      setMembers(membersRes.members);
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to remove company member.',
      );
    } finally {
      setProcessingMemberId(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
        {isSetupPrompt && !membership && !isLoading && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="font-semibold">Step 2: Set up or join your company</p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Create your company profile (if it doesn&apos;t exist yet) or request membership in
                an existing company.
              </p>
            </div>
          </div>
        )}

        {actionSuccess && (
          <div
            role="status"
            className="mb-6 flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{actionSuccess}</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mb-6 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading company workspace…
            </span>
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {loadError}
          </div>
        ) : membership === null ? (
          /* Onboarding: Create New Company OR Join Existing Company */
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
            <h1 className="text-2xl font-bold text-slate-900">Company Onboarding</h1>
            <p className="mt-1 text-sm text-slate-600">
              Companies have one shared profile on HireFlow. Create a new company or request to
              join an existing one.
            </p>

            <div className="mt-6 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 text-sm font-medium">
              <button
                type="button"
                onClick={() => setOnboardingTab('create')}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 transition ${
                  onboardingTab === 'create'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plus className="h-4 w-4" />
                Create Company
              </button>
              <button
                type="button"
                onClick={() => setOnboardingTab('join')}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 transition ${
                  onboardingTab === 'join'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Search className="h-4 w-4" />
                Join Existing Company
              </button>
            </div>

            {onboardingTab === 'create' ? (
              <form
                onSubmit={(e) => void handleCreateOrUpdateCompany(e)}
                noValidate
                className="mt-6 space-y-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    id="comp-name"
                    label="Company name"
                    value={name}
                    onChange={(v) => {
                      setName(v);
                      clearFieldError('name');
                    }}
                    placeholder="Acme Labs"
                    icon={Building2}
                    error={fieldErrors.name}
                    required
                  />
                  <FormField
                    id="comp-industry"
                    label="Industry"
                    value={industry}
                    onChange={(v) => {
                      setIndustry(v);
                      clearFieldError('industry');
                    }}
                    placeholder="Software / SaaS"
                    icon={Factory}
                    error={fieldErrors.industry}
                    required
                  />
                </div>

                <FormField
                  id="comp-hq"
                  label="Headquarters / Location"
                  value={headquarters}
                  onChange={(v) => setHeadquarters(v)}
                  placeholder="Bengaluru, India"
                  icon={MapPin}
                />

                <div>
                  <label htmlFor="comp-desc" className="block text-sm font-medium text-slate-700">
                    Company description<span className="ml-0.5 text-rose-500">*</span>
                  </label>
                  <textarea
                    id="comp-desc"
                    rows={4}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      clearFieldError('description');
                    }}
                    placeholder="Describe your company's mission, products, and culture…"
                    className={`mt-1.5 block w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:outline-none ${
                      fieldErrors.description
                        ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                        : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-100'
                    }`}
                  />
                  {fieldErrors.description && (
                    <p role="alert" className="mt-1 text-xs font-medium text-rose-600">
                      {fieldErrors.description}
                    </p>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <FormField
                    id="comp-website"
                    label="Website URL"
                    type="url"
                    value={websiteUrl}
                    onChange={(v) => {
                      setWebsiteUrl(v);
                      clearFieldError('websiteUrl');
                    }}
                    placeholder="https://acmelabs.com"
                    icon={Globe}
                    error={fieldErrors.websiteUrl}
                  />
                  <FormField
                    id="comp-linkedin"
                    label="LinkedIn URL"
                    type="url"
                    value={linkedinUrl}
                    onChange={(v) => {
                      setLinkedinUrl(v);
                      clearFieldError('linkedinUrl');
                    }}
                    placeholder="https://linkedin.com/company/..."
                    icon={Linkedin}
                    error={fieldErrors.linkedinUrl}
                  />
                  <FormField
                    id="comp-logo"
                    label="Logo URL"
                    type="url"
                    value={logoUrl}
                    onChange={(v) => {
                      setLogoUrl(v);
                      clearFieldError('logoUrl');
                    }}
                    placeholder="https://acmelabs.com/logo.png"
                    error={fieldErrors.logoUrl}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Creating company…
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      Create Company &amp; Become Admin
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="mt-6 space-y-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSearch(searchQuery);
                        }
                      }}
                      placeholder="Search companies by name (e.g. Jane Street)…"
                      className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSearch(searchQuery)}
                    disabled={isSearching}
                    className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {isSearching ? 'Searching…' : 'Search'}
                  </button>
                </div>

                {searchResults.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                    No matching companies found. Try another search or create a new company.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                    {searchResults.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-4 p-4"
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">{item.name}</p>
                          <p className="text-xs text-slate-600">
                            {item.industry}
                            {item.headquarters ? ` · ${item.headquarters}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleJoinCompany(item.id)}
                          disabled={joiningCompanyId === item.id}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {joiningCompanyId === item.id ? 'Requesting…' : 'Request to Join'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ) : membership.status === 'pending' ? (
          /* Pending Membership State */
          <section className="rounded-2xl border border-amber-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                  Pending Admin Approval
                </span>
                <h1 className="mt-2 text-xl font-bold text-slate-900">
                  Membership request for {membership.companyName}
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  Your request to join <strong>{membership.companyName}</strong> is pending approval
                  from an active company admin. Protected company details will become visible once
                  approved.
                </p>
              </div>
            </div>
          </section>
        ) : membership.status === 'rejected' ? (
          /* Rejected Membership State */
          <section className="rounded-2xl border border-rose-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <XCircle className="h-5 w-5" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                  Request Declined
                </span>
                <h1 className="mt-2 text-xl font-bold text-slate-900">
                  Membership request for {membership.companyName} was declined
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  An admin of {membership.companyName} declined your request. Please contact your
                  company administrator if you believe this was a mistake.
                </p>
              </div>
            </div>
          </section>
        ) : company && isEditingCompany ? (
          /* Admin Edit Company Form */
          <form
            onSubmit={(e) => void handleCreateOrUpdateCompany(e)}
            noValidate
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8"
          >
            <div className="mb-6 flex items-center justify-between border-b border-slate-100 pb-4">
              <h1 className="text-xl font-bold text-slate-900">Edit Shared Company Profile</h1>
              <button
                type="button"
                onClick={() => {
                  populateCompanyForm(company);
                  setFieldErrors({});
                  setIsEditingCompany(false);
                }}
                className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>

            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id="edit-comp-name"
                  label="Company name"
                  value={name}
                  onChange={(v) => {
                    setName(v);
                    clearFieldError('name');
                  }}
                  icon={Building2}
                  error={fieldErrors.name}
                  required
                />
                <FormField
                  id="edit-comp-industry"
                  label="Industry"
                  value={industry}
                  onChange={(v) => {
                    setIndustry(v);
                    clearFieldError('industry');
                  }}
                  icon={Factory}
                  error={fieldErrors.industry}
                  required
                />
              </div>

              <FormField
                id="edit-comp-hq"
                label="Headquarters / Location"
                value={headquarters}
                onChange={(v) => setHeadquarters(v)}
                icon={MapPin}
              />

              <div>
                <label htmlFor="edit-comp-desc" className="block text-sm font-medium text-slate-700">
                  Company description<span className="ml-0.5 text-rose-500">*</span>
                </label>
                <textarea
                  id="edit-comp-desc"
                  rows={4}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearFieldError('description');
                  }}
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
                />
                {fieldErrors.description && (
                  <p role="alert" className="mt-1 text-xs font-medium text-rose-600">
                    {fieldErrors.description}
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <FormField
                  id="edit-comp-website"
                  label="Website URL"
                  type="url"
                  value={websiteUrl}
                  onChange={(v) => {
                    setWebsiteUrl(v);
                    clearFieldError('websiteUrl');
                  }}
                  icon={Globe}
                  error={fieldErrors.websiteUrl}
                />
                <FormField
                  id="edit-comp-linkedin"
                  label="LinkedIn URL"
                  type="url"
                  value={linkedinUrl}
                  onChange={(v) => {
                    setLinkedinUrl(v);
                    clearFieldError('linkedinUrl');
                  }}
                  icon={Linkedin}
                  error={fieldErrors.linkedinUrl}
                />
                <FormField
                  id="edit-comp-logo"
                  label="Logo URL"
                  type="url"
                  value={logoUrl}
                  onChange={(v) => {
                    setLogoUrl(v);
                    clearFieldError('logoUrl');
                  }}
                  error={fieldErrors.logoUrl}
                />
              </div>

              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {isSaving ? 'Saving…' : 'Save Company Profile'}
              </button>
            </div>
          </form>
        ) : (
          /* Active Member / Admin Company View */
          company && (
            <div className="space-y-6">
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {membership.role === 'admin' ? 'Company Admin' : 'Company Member'}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        /{company.slug}
                      </span>
                    </div>
                    <h1 className="mt-2 text-2xl font-bold text-slate-900">{company.name}</h1>
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <Factory className="h-3.5 w-3.5 text-slate-400" />
                        {company.industry}
                      </span>
                      {company.headquarters && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {company.headquarters}
                        </span>
                      )}
                    </div>
                  </div>

                  {membership.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionSuccess(null);
                        setIsEditingCompany(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                    >
                      <Pencil className="h-4 w-4" />
                      Edit Company
                    </button>
                  )}
                </div>

                <div className="mt-6 border-t border-slate-100 pt-6">
                  <h2 className="text-sm font-semibold text-slate-900">About {company.name}</h2>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                    {company.description}
                  </p>
                </div>

                {(company.websiteUrl || company.linkedinUrl) && (
                  <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-100 pt-6">
                    {company.websiteUrl && (
                      <a
                        href={company.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Globe className="h-3.5 w-3.5 text-emerald-600" />
                        Website
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                    {company.linkedinUrl && (
                      <a
                        href={company.linkedinUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Linkedin className="h-3.5 w-3.5 text-emerald-600" />
                        LinkedIn
                        <ExternalLink className="h-3 w-3 text-slate-400" />
                      </a>
                    )}
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-slate-900">
                    <MessageSquare className="h-5 w-5 text-emerald-600" />
                    <h2 className="text-lg font-bold">Active Colleagues &amp; Internal Chat</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/messages')}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Open Messages
                  </button>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Start private internal conversations with active recruiters at {company.name}.
                </p>

                {colleagues.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-500">
                    No other active recruiters in {company.name} yet.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
                    {colleagues.map((col) => (
                      <li
                        key={col.userId}
                        className="flex flex-wrap items-center justify-between gap-3 p-4"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{col.fullName}</p>
                          <p className="text-xs text-slate-500">
                            {col.designation ?? 'Recruiter'} ·{' '}
                            <span className="capitalize">{col.role}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={messagingColleagueId === col.userId}
                          onClick={async () => {
                            setMessagingColleagueId(col.userId);
                            setActionError(null);
                            try {
                              const res = await createOrGetConversation({
                                type: 'recruiter_internal',
                                recipientUserId: col.userId,
                              });
                              navigate(`/messages?conversationId=${res.conversation.id}`);
                            } catch (err) {
                              setActionError(
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to start internal conversation.',
                              );
                            } finally {
                              setMessagingColleagueId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {messagingColleagueId === col.userId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5" />
                          )}
                          Message
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {membership.role === 'admin' && (
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
                  <div className="flex items-center gap-2 text-slate-900">
                    <Users className="h-5 w-5 text-emerald-600" />
                    <h2 className="text-lg font-bold">Company Members &amp; Requests</h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Approve or reject recruiters requesting to represent {company.name}.
                  </p>

                  <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
                    {members.map((m) => (
                      <li
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-4 p-4"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {m.fullName}{' '}
                            <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                              {m.role}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            {m.designation ? `${m.designation} · ` : ''}
                            {m.email}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          {m.status === 'pending' ? (
                            <>
                              <button
                                type="button"
                                disabled={processingMemberId === m.id}
                                onClick={() => void handleMemberDecision(m.id, 'approve')}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={processingMemberId === m.id}
                                onClick={() => void handleMemberDecision(m.id, 'reject')}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                              >
                                <X className="h-3.5 w-3.5" />
                                Reject
                              </button>
                            </>
                          ) : (
                            <>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                  m.status === 'active'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {m.status}
                              </span>
                              {m.status === 'active' && m.userId !== user?.id && (
                                <button
                                  type="button"
                                  disabled={processingMemberId === m.id}
                                  onClick={() => void handleRemoveMember(m.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                                >
                                  <UserMinus className="h-3.5 w-3.5" />
                                  Remove
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )
        )}
      </main>
      <Footer />
    </div>
  );
}
