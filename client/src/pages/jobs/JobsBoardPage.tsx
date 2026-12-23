import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MapPin,
  Search,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  MatchEvidencePanel,
  MatchScoreBadge,
} from '../../components/matching/MatchInsightsUI';
import { useAuth } from '../../context/AuthContext';
import {
  searchJobs,
  type EmploymentType,
  type JobSearchItem,
  type WorkMode,
} from '../../lib/api';

const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: 'On-site',
  remote: 'Remote',
  hybrid: 'Hybrid',
};

const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  internship: 'Internship',
  contract: 'Contract',
};

export function JobsBoardPage() {
  const { user } = useAuth();
  const [jobs, setJobs] = useState<JobSearchItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<'keyword' | 'semantic'>('keyword');
  const [q, setQ] = useState('');
  const [location, setLocation] = useState('');
  const [workMode, setWorkMode] = useState<WorkMode | ''>('');
  const [employmentType, setEmploymentType] = useState<EmploymentType | ''>('');
  const [skill, setSkill] = useState('');

  const loadJobs = useCallback(
    async (targetPage: number, targetMode: 'keyword' | 'semantic' = mode) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await searchJobs({
          q,
          location,
          workMode,
          employmentType,
          skill,
          mode: targetMode,
          page: targetPage,
          limit: 20,
        });
        setJobs(res.jobs);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
        setTotal(res.pagination.total);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load open jobs.');
      } finally {
        setIsLoading(false);
      }
    },
    [q, location, workMode, employmentType, skill, mode],
  );

  useEffect(() => {
    void loadJobs(1);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    void loadJobs(1);
  };

  const handleReset = () => {
    setQ('');
    setLocation('');
    setWorkMode('');
    setEmploymentType('');
    setSkill('');
    setTimeout(() => void loadJobs(1), 0);
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">Open Opportunities</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Browse published roles across verified HireFlow companies.
            </p>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
            <button
              type="button"
              onClick={() => {
                setMode('keyword');
                void loadJobs(1, 'keyword');
              }}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                mode === 'keyword'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Keyword Search
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('semantic');
                void loadJobs(1, 'semantic');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                mode === 'semantic'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {user?.role === 'candidate' ? 'Recommended & Semantic' : 'Semantic Search'}
            </button>
          </div>
        </div>

        {mode === 'semantic' && (
          <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-900">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <div>
              <strong>
                {q.trim()
                  ? 'Semantic Query Ranking'
                  : 'Personalized Profile Recommendations'}
              </strong>{' '}
              — Jobs below are ranked by semantic relevance, required skill overlap, and
              experience fit rather than publish date.
            </div>
          </div>
        )}

        {/* Search & Filters */}
        <form
          onSubmit={handleFilterSubmit}
          className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search title, company, or skill…"
                className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location (e.g. Bengaluru)"
              className="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
            />

            <select
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value as WorkMode | '')}
              className="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
            >
              <option value="">All Work Modes</option>
              <option value="onsite">On-site</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
            </select>

            <select
              value={employmentType}
              onChange={(e) => setEmploymentType(e.target.value as EmploymentType | '')}
              className="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
            >
              <option value="">All Types</option>
              <option value="full_time">Full-time</option>
              <option value="part_time">Part-time</option>
              <option value="internship">Internship</option>
              <option value="contract">Contract</option>
            </select>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={skill}
              onChange={(e) => setSkill(e.target.value)}
              placeholder="Filter by specific skill (e.g. TypeScript)"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none sm:w-72"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Reset
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
              >
                Search Jobs
              </button>
            </div>
          </div>
        </form>

        {error && (
          <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">Loading jobs…</span>
          </div>
        ) : jobs.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <Briefcase className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-lg font-semibold text-slate-900">No open jobs match</h2>
            <p className="mt-1 text-sm text-slate-500">
              Try adjusting your search keywords or clearing filters.
            </p>
          </div>
        ) : (
          <>
            <p className="mb-4 text-xs font-medium text-slate-500">
              Showing {jobs.length} of {total} open job{total === 1 ? '' : 's'}
            </p>

            <div className="grid gap-4 md:grid-cols-2">
              {jobs.map((job) => (
                <Link
                  key={job.id}
                  to={`/jobs/${job.id}`}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs transition hover:border-indigo-300 hover:shadow-md"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700">
                        <Building2 className="h-3.5 w-3.5" />
                        {job.company.name}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                        {WORK_MODE_LABELS[job.workMode]} · {EMPLOYMENT_LABELS[job.employmentType]}
                      </span>
                    </div>

                    <h2 className="mt-2 text-lg font-bold text-slate-900">{job.title}</h2>

                    {job.match && (
                      <div className="mt-2">
                        <MatchScoreBadge match={job.match} />
                      </div>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {job.location}
                      </span>
                      <span>
                        {job.experienceMinYears}
                        {job.experienceMaxYears !== null ? `–${job.experienceMaxYears}` : '+'} yrs
                        exp
                      </span>
                      <span>
                        {job.totalVacancies} vacanc{job.totalVacancies === 1 ? 'y' : 'ies'}
                      </span>
                      {job.salaryMin !== null && (
                        <span>
                          {job.salaryCurrency} {job.salaryMin.toLocaleString()}
                          {job.salaryMax !== null ? `–${job.salaryMax.toLocaleString()}` : '+'}
                        </span>
                      )}
                    </div>

                    <p className="mt-3 line-clamp-2 text-sm text-slate-600">{job.description}</p>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {job.skillsRequired.slice(0, 5).map((s) => (
                      <span
                        key={s}
                        className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                  {job.match && <MatchEvidencePanel match={job.match} />}
                </Link>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="mt-8 flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => void loadJobs(page - 1)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <span className="text-xs font-medium text-slate-600">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => void loadJobs(page + 1)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
