import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Globe,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  ApiClientError,
  closeJob,
  createJob,
  deleteJob,
  fetchMyCompany,
  fetchMyCompanyJobs,
  publishJob,
  updateJob,
  type CompanyJobItem,
  type CompanyMembership,
  type EmploymentType,
  type WorkMode,
} from '../../lib/api';

export function RecruiterJobsPage() {
  const [membership, setMembership] = useState<CompanyMembership | null>(null);
  const [jobs, setJobs] = useState<CompanyJobItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingJob, setEditingJob] = useState<CompanyJobItem | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [workMode, setWorkMode] = useState<WorkMode>('onsite');
  const [employmentType, setEmploymentType] = useState<EmploymentType>('full_time');
  const [expMin, setExpMin] = useState('0');
  const [expMax, setExpMax] = useState('');
  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [salaryCurrency, setSalaryCurrency] = useState('INR');
  const [totalVacancies, setTotalVacancies] = useState('1');
  const [skillsText, setSkillsText] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [transitioningJobId, setTransitioningJobId] = useState<string | null>(null);
  const [confirmDeleteJob, setConfirmDeleteJob] = useState<CompanyJobItem | null>(null);

  const resetForm = () => {
    setEditingJob(null);
    setTitle('');
    setDescription('');
    setLocation('');
    setWorkMode('onsite');
    setEmploymentType('full_time');
    setExpMin('0');
    setExpMax('');
    setSalaryMin('');
    setSalaryMax('');
    setSalaryCurrency('INR');
    setTotalVacancies('1');
    setSkillsText('');
  };

  const openEditForm = (job: CompanyJobItem) => {
    setEditingJob(job);
    setTitle(job.title);
    setDescription(job.description);
    setLocation(job.location);
    setWorkMode(job.workMode);
    setEmploymentType(job.employmentType);
    setExpMin(String(job.experienceMinYears));
    setExpMax(job.experienceMaxYears !== null ? String(job.experienceMaxYears) : '');
    setSalaryMin(job.salaryMin !== null ? String(job.salaryMin) : '');
    setSalaryMax(job.salaryMax !== null ? String(job.salaryMax) : '');
    setSalaryCurrency(job.salaryCurrency);
    setTotalVacancies(String(job.totalVacancies));
    setSkillsText(job.skillsRequired.join(', '));
    setActionError(null);
    setActionSuccess(null);
    setShowForm(true);
  };

  const loadWorkspace = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const companyRes = await fetchMyCompany();
      setMembership(companyRes.membership);
      if (companyRes.membership?.status === 'active') {
        const jobsRes = await fetchMyCompanyJobs();
        setJobs(jobsRes.jobs);
      } else {
        setJobs([]);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load company jobs.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);

    const skillsRequired = Array.from(
      new Set(
        skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );

    if (skillsRequired.length === 0) {
      setActionError('Add at least one required skill (comma-separated).');
      return;
    }

    const parsedVacancies = Number.parseInt(totalVacancies, 10);
    if (Number.isNaN(parsedVacancies) || parsedVacancies < 1) {
      setActionError('Total vacancies must be at least 1.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        location: location.trim(),
        workMode,
        employmentType,
        experienceMinYears: Number.parseInt(expMin || '0', 10),
        experienceMaxYears: expMax.trim() ? Number.parseInt(expMax, 10) : null,
        salaryMin: salaryMin.trim() ? Number.parseInt(salaryMin, 10) : null,
        salaryMax: salaryMax.trim() ? Number.parseInt(salaryMax, 10) : null,
        salaryCurrency: salaryCurrency.trim() || 'INR',
        totalVacancies: parsedVacancies,
        skillsRequired,
      };

      if (editingJob) {
        await updateJob(editingJob.id, payload);
        setActionSuccess('Job updated successfully.');
      } else {
        await createJob(payload);
        setActionSuccess('Draft job created. Publish it when ready to accept applications.');
      }
      resetForm();
      setShowForm(false);
      await loadWorkspace();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to save job.');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePublish = async (jobId: string) => {
    setTransitioningJobId(jobId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await publishJob(jobId);
      setActionSuccess('Job published and now open for candidate applications.');
      await loadWorkspace();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to publish job.');
    } finally {
      setTransitioningJobId(null);
    }
  };

  const handleClose = async (jobId: string) => {
    setTransitioningJobId(jobId);
    setActionError(null);
    setActionSuccess(null);
    try {
      await closeJob(jobId);
      setActionSuccess('Job closed. New applications are no longer accepted.');
      await loadWorkspace();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to close job.');
    } finally {
      setTransitioningJobId(null);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!confirmDeleteJob) return;
    setTransitioningJobId(confirmDeleteJob.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await deleteJob(confirmDeleteJob.id);
      setActionSuccess(`Job "${confirmDeleteJob.title}" permanently deleted.`);
      setConfirmDeleteJob(null);
      await loadWorkspace();
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to delete job.');
      setConfirmDeleteJob(null);
    } finally {
      setTransitioningJobId(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">Loading jobs…</span>
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {loadError}
          </div>
        ) : membership?.status !== 'active' ? (
          <div className="rounded-2xl border border-amber-200 bg-white p-8 shadow-xs">
            <div className="flex items-start gap-3">
              <Building2 className="mt-0.5 h-6 w-6 text-amber-600" />
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  Active company membership required
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  Only recruiters with an active company membership can create, publish, or manage
                  company jobs.
                </p>
                <Link
                  to="/recruiter/company"
                  className="mt-4 inline-block rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Go to Company Workspace
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">
                  {membership.companyName} · Jobs
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Create draft roles, publish to candidates, and review applicants.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setActionError(null);
                  setShowForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                {showForm ? 'Close Form' : 'New Draft Job'}
              </button>
            </div>

            {actionSuccess && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{actionSuccess}</span>
              </div>
            )}

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {showForm && (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4"
              >
                <h2 className="text-lg font-bold text-slate-900">
                  {editingJob ? 'Edit Job Posting' : 'Create Draft Job'}
                </h2>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Job Title*</label>
                    <input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Senior Full-Stack Engineer"
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Location*</label>
                    <input
                      required
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Bengaluru, India"
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700">Description*</label>
                  <textarea
                    required
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe responsibilities, tech stack, and qualifications…"
                    className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Work Mode</label>
                    <select
                      value={workMode}
                      onChange={(e) => setWorkMode(e.target.value as WorkMode)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    >
                      <option value="onsite">On-site</option>
                      <option value="remote">Remote</option>
                      <option value="hybrid">Hybrid</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Type</label>
                    <select
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value as EmploymentType)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    >
                      <option value="full_time">Full-time</option>
                      <option value="part_time">Part-time</option>
                      <option value="internship">Internship</option>
                      <option value="contract">Contract</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Min Exp (yrs)</label>
                    <input
                      type="number"
                      min={0}
                      value={expMin}
                      onChange={(e) => setExpMin(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Max Exp (yrs)</label>
                    <input
                      type="number"
                      min={0}
                      value={expMax}
                      onChange={(e) => setExpMax(e.target.value)}
                      placeholder="Optional"
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Salary Min</label>
                    <input
                      type="number"
                      min={0}
                      value={salaryMin}
                      onChange={(e) => setSalaryMin(e.target.value)}
                      placeholder="Optional"
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Salary Max</label>
                    <input
                      type="number"
                      min={0}
                      value={salaryMax}
                      onChange={(e) => setSalaryMax(e.target.value)}
                      placeholder="Optional"
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">Currency</label>
                    <input
                      value={salaryCurrency}
                      onChange={(e) => setSalaryCurrency(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700">
                      Total Vacancies*
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={totalVacancies}
                      onChange={(e) => setTotalVacancies(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700">
                    Required Skills (comma-separated)*
                  </label>
                  <input
                    required
                    value={skillsText}
                    onChange={(e) => setSkillsText(e.target.value)}
                    placeholder="TypeScript, React, PostgreSQL"
                    className="mt-1 block w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                  >
                    {isSaving ? 'Saving…' : editingJob ? 'Save Changes' : 'Create Draft'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetForm();
                      setShowForm(false);
                    }}
                    className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {jobs.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
                <p className="text-sm text-slate-600">
                  No jobs created yet for {membership.companyName}. Click &ldquo;New Draft Job&rdquo;
                  to get started.
                </p>
              </div>
            ) : (
              <ul className="space-y-4">
                {jobs.map((job) => (
                  <li
                    key={job.id}
                    className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                              job.status === 'open'
                                ? 'bg-emerald-50 text-emerald-700'
                                : job.status === 'draft'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {job.status}
                          </span>
                          <span className="text-xs text-slate-500">
                            {job.location} · {job.totalVacancies} vacanc
                            {job.totalVacancies === 1 ? 'y' : 'ies'}
                          </span>
                        </div>
                        <h2 className="mt-2 text-lg font-bold text-slate-900">{job.title}</h2>
                        <p className="mt-1 line-clamp-2 text-sm text-slate-600">
                          {job.description}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/recruiter/jobs/${job.id}/applicants`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Applicants ({job.applicantCount})
                        </Link>

                        {job.status !== 'closed' && (
                          <Link
                            to={`/recruiter/jobs/${job.id}/matches`}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Find Matching Candidates
                          </Link>
                        )}

                        {job.status !== 'closed' && (
                          <button
                            type="button"
                            onClick={() => openEditForm(job)}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}

                        {(job.status === 'draft' || job.status === 'closed') && (
                          <button
                            type="button"
                            disabled={transitioningJobId === job.id}
                            onClick={() => void handlePublish(job.id)}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                          >
                            <Globe className="h-3.5 w-3.5" />
                            {job.status === 'closed' ? 'Reopen' : 'Publish'}
                          </button>
                        )}

                        {job.status === 'open' && (
                          <button
                            type="button"
                            disabled={transitioningJobId === job.id}
                            onClick={() => void handleClose(job.id)}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                          >
                            <Lock className="h-3.5 w-3.5" />
                            Close
                          </button>
                        )}

                        {job.applicantCount === 0 ? (
                          <button
                            type="button"
                            disabled={transitioningJobId === job.id}
                            onClick={() => setConfirmDeleteJob(job)}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-500">
                            Has applications — close instead of deleting
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {confirmDeleteJob && (
              <div
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
              >
                <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
                  <h2 className="text-lg font-bold text-slate-900">
                    Delete &ldquo;{confirmDeleteJob.title}&rdquo;?
                  </h2>
                  {confirmDeleteJob.status === 'open' ? (
                    <p className="mt-2 text-sm text-amber-800">
                      Warning: This job is currently <strong>published/open</strong>. Deleting it
                      will immediately remove it from the job board and candidates will no longer
                      be able to apply.
                    </p>
                  ) : (
                    <p className="mt-2 text-sm text-slate-600">
                      This job has 0 applications and will be permanently deleted.
                    </p>
                  )}
                  <div className="mt-5 flex justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteJob(null)}
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={transitioningJobId === confirmDeleteJob.id}
                      onClick={() => void handleDeleteConfirmed()}
                      className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                    >
                      {transitioningJobId === confirmDeleteJob.id ? 'Deleting…' : 'Delete Job'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
