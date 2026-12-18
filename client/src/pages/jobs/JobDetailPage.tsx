import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ExternalLink,
  Factory,
  Globe,
  Loader2,
  MapPin,
  Send,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import { ApiClientError, applyToJob, fetchJobDetail, type JobDetail } from '../../lib/api';

export function JobDetailPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const { user } = useAuth();

  const [job, setJob] = useState<JobDetail | null>(null);
  const [hasApplied, setHasApplied] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [coverNote, setCoverNote] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applySuccess, setApplySuccess] = useState(false);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchJobDetail(jobId);
        if (!active) return;
        setJob(res.job);
        setHasApplied(res.hasApplied);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load job details.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [jobId]);

  const handleApply = async (e: FormEvent) => {
    e.preventDefault();
    if (!jobId) return;
    setApplyError(null);
    setIsApplying(true);

    try {
      await applyToJob(jobId, coverNote.trim() || null);
      setHasApplied(true);
      setApplySuccess(true);
    } catch (err) {
      setApplyError(
        err instanceof ApiClientError ? err.message : 'Unable to submit application.',
      );
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
        <Link
          to="/jobs"
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Jobs
        </Link>

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">Loading job…</span>
          </div>
        ) : error || !job ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {error ?? 'Job not found.'}
          </div>
        ) : (
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                    <Building2 className="h-3.5 w-3.5" />
                    {job.company.name}
                  </span>
                  <h1 className="mt-3 text-2xl font-bold text-slate-900 sm:text-3xl">
                    {job.title}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      {job.location}
                    </span>
                    <span className="capitalize">{job.workMode}</span>
                    <span className="capitalize">{job.employmentType.replace('_', ' ')}</span>
                    <span>
                      {job.experienceMinYears}
                      {job.experienceMaxYears !== null ? `–${job.experienceMaxYears}` : '+'} yrs
                      experience
                    </span>
                    <span>
                      {job.totalVacancies} vacanc{job.totalVacancies === 1 ? 'y' : 'ies'}
                    </span>
                  </div>
                </div>

                {job.salaryMin !== null && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-right">
                    <p className="text-xs text-slate-500">Compensation</p>
                    <p className="text-sm font-bold text-slate-900">
                      {job.salaryCurrency} {job.salaryMin.toLocaleString()}
                      {job.salaryMax !== null ? ` – ${job.salaryMax.toLocaleString()}` : '+'}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-6 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">Role Description</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                  {job.description}
                </p>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">Required Skills</h2>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {job.skillsRequired.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full border border-indigo-200 bg-indigo-50/70 px-3 py-1 text-xs font-medium text-indigo-700"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            {/* Company Info */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">About {job.company.name}</h2>
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Factory className="h-3.5 w-3.5" />
                  {job.company.industry}
                </span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {job.company.description}
              </p>
              {job.company.websiteUrl && (
                <a
                  href={job.company.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Company Website
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </section>

            {/* Candidate Apply Section */}
            {user?.role === 'candidate' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
                {hasApplied ? (
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {applySuccess ? 'Application submitted!' : 'You have already applied'}
                        </p>
                        <p className="text-xs text-slate-600">
                          Track your submitted applications on your Applications page.
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/candidate/applications"
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      View My Applications
                    </Link>
                  </div>
                ) : job.status !== 'open' ? (
                  <p className="text-sm text-slate-600">
                    This job is currently <strong>{job.status}</strong> and not accepting
                    applications.
                  </p>
                ) : (
                  <form onSubmit={(e) => void handleApply(e)} className="space-y-4">
                    <h2 className="text-lg font-bold text-slate-900">Apply for this role</h2>
                    <p className="text-xs text-slate-500">
                      Your saved candidate profile and resume URL will be attached automatically.
                    </p>

                    {applyError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{applyError}</span>
                      </div>
                    )}

                    <div>
                      <label htmlFor="cover-note" className="block text-sm font-medium text-slate-700">
                        Cover note (optional)
                      </label>
                      <textarea
                        id="cover-note"
                        rows={3}
                        value={coverNote}
                        onChange={(e) => setCoverNote(e.target.value)}
                        placeholder="Briefly highlight why you are a strong fit for this role…"
                        className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isApplying}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {isApplying ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Submitting…
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          Submit Application
                        </>
                      )}
                    </button>
                  </form>
                )}
              </section>
            )}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
