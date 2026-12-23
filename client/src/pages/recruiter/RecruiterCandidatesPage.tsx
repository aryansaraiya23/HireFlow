import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Github,
  Globe,
  Linkedin,
  Loader2,
  MailPlus,
  MapPin,
  Search,
  Users,
  X,
} from 'lucide-react';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  AvailabilityBadge,
  MatchEvidencePanel,
  MatchScoreBadge,
} from '../../components/matching/MatchInsightsUI';
import {
  fetchMyCompanyJobs,
  searchCandidates,
  sendJobInvitation,
  type CompanyJobItem,
  type DiscoverableCandidateItem,
} from '../../lib/api';
import {
  buildCandidateSearchParams,
  DEFAULT_CANDIDATE_SEARCH_FILTERS,
  getResetDiscoveryState,
  type CandidateSearchFilters,
} from './candidateSearchFilters';

export function RecruiterCandidatesPage() {
  const [candidates, setCandidates] = useState<DiscoverableCandidateItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState(DEFAULT_CANDIDATE_SEARCH_FILTERS.q);
  const [skills, setSkills] = useState(DEFAULT_CANDIDATE_SEARCH_FILTERS.skills);
  const [location, setLocation] = useState(DEFAULT_CANDIDATE_SEARCH_FILTERS.location);
  const [minExp, setMinExp] = useState(DEFAULT_CANDIDATE_SEARCH_FILTERS.minExp);
  const [maxExp, setMaxExp] = useState(DEFAULT_CANDIDATE_SEARCH_FILTERS.maxExp);
  const [availability, setAvailability] = useState<
    '' | 'actively_looking' | 'open_to_opportunities'
  >(DEFAULT_CANDIDATE_SEARCH_FILTERS.availability);
  const requestIdRef = useRef(0);

  // Invite modal state
  const [inviteTarget, setInviteTarget] = useState<DiscoverableCandidateItem | null>(null);
  const [openJobs, setOpenJobs] = useState<CompanyJobItem[]>([]);
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [inviteMessage, setInviteMessage] = useState('');
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);

  const loadCandidates = useCallback(
    async (targetPage: number, overrideFilters?: CandidateSearchFilters) => {
      const activeFilters = overrideFilters ?? {
        q,
        skills,
        location,
        minExp,
        maxExp,
        availability,
      };
      const reqId = ++requestIdRef.current;
      setIsLoading(true);
      setError(null);
      try {
        const res = await searchCandidates(buildCandidateSearchParams(activeFilters, targetPage, 20));
        if (reqId !== requestIdRef.current) return;
        setCandidates(res.candidates);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
        setTotal(res.pagination.total);
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to search candidates.');
      } finally {
        if (reqId === requestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [q, skills, location, minExp, maxExp, availability],
  );

  useEffect(() => {
    void loadCandidates(1);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void loadCandidates(1);
  };

  const handleReset = () => {
    const reset = getResetDiscoveryState<DiscoverableCandidateItem>();
    setQ(reset.filters.q);
    setSkills(reset.filters.skills);
    setLocation(reset.filters.location);
    setMinExp(reset.filters.minExp);
    setMaxExp(reset.filters.maxExp);
    setAvailability(reset.filters.availability);
    setPage(reset.page);
    setTotalPages(reset.totalPages);
    setTotal(reset.total);
    setCandidates(reset.candidates);
    setError(reset.error);
    setInviteSuccess(null);
    void loadCandidates(reset.page, reset.filters);
  };

  const openInviteModal = async (candidate: DiscoverableCandidateItem) => {
    setInviteTarget(candidate);
    setInviteError(null);
    setInviteMessage('');
    setSelectedJobId('');
    setIsLoadingJobs(true);
    try {
      const res = await fetchMyCompanyJobs();
      const openOnly = res.jobs.filter((j) => j.status === 'open');
      setOpenJobs(openOnly);
      if (openOnly.length > 0) {
        setSelectedJobId(openOnly[0].id);
      }
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to load open company jobs.');
    } finally {
      setIsLoadingJobs(false);
    }
  };

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteTarget || !selectedJobId || isSendingInvite) return;
    setIsSendingInvite(true);
    setInviteError(null);
    setInviteSuccess(null);
    try {
      await sendJobInvitation({
        jobId: selectedJobId,
        candidateUserId: inviteTarget.userId,
        message: inviteMessage.trim() || null,
      });
      const chosenJob = openJobs.find((j) => j.id === selectedJobId);
      setInviteSuccess(
        `Invitation sent to ${inviteTarget.fullName}${chosenJob ? ` for ${chosenJob.title}` : ''}.`,
      );
      setInviteTarget(null);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setIsSendingInvite(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">Discover Candidates</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Search opt-in, discoverable candidates using natural language and structured filters.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Natural-language query (e.g. backend TypeScript engineer)…"
                className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <input
              type="text"
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              placeholder="Skills (comma-separated)"
              className="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location (e.g. Bengaluru)"
              className="block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={availability}
                onChange={(e) =>
                  setAvailability(
                    e.target.value as '' | 'actively_looking' | 'open_to_opportunities',
                  )
                }
                aria-label="Availability filter"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">All Available Candidates</option>
                <option value="actively_looking">Actively Looking</option>
                <option value="open_to_opportunities">Open to Opportunities</option>
              </select>
              <input
                type="number"
                min={0}
                max={50}
                value={minExp}
                onChange={(e) => setMinExp(e.target.value)}
                placeholder="Min yrs exp"
                className="w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="number"
                min={0}
                max={50}
                value={maxExp}
                onChange={(e) => setMaxExp(e.target.value)}
                placeholder="Max yrs exp"
                className="w-28 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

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
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
              >
                Search Candidates
              </button>
            </div>
          </div>
        </form>

        {error && (
          <div className="mb-6 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {inviteSuccess && (
          <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
            {inviteSuccess}
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Searching discoverable candidates…
            </span>
          </div>
        ) : candidates.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <Users className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-lg font-semibold text-slate-900">
              No matching candidates found
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Only candidates who enabled discoverability and are open to roles appear here.
            </p>
          </div>
        ) : (
          <>
            <p className="mb-4 text-xs font-medium text-slate-500">
              Showing {candidates.length} of {total} discoverable candidate
              {total === 1 ? '' : 's'}
            </p>

            <ul className="space-y-4">
              {candidates.map((cand) => (
                <li
                  key={cand.userId}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-slate-900">{cand.fullName}</h2>
                        <AvailabilityBadge availability={cand.availability} />
                        {cand.match && <MatchScoreBadge match={cand.match} />}
                      </div>
                      <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {cand.location}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {cand.allowInvitations ? (
                        <button
                          type="button"
                          onClick={() => void openInviteModal(cand)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
                        >
                          <MailPlus className="h-3.5 w-3.5" />
                          Invite to Apply
                        </button>
                      ) : (
                        <span className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-500">
                          Invitations Disabled
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 text-sm leading-relaxed text-slate-600">{cand.summary}</p>

                  {cand.skills.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {cand.skills.map((s) => (
                        <span
                          key={s}
                          className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  )}

                  {cand.experience.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600">
                      {cand.experience.slice(0, 2).map((exp, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1"
                        >
                          <Briefcase className="h-3 w-3 text-slate-500" />
                          {exp.title} at {exp.company}
                        </span>
                      ))}
                    </div>
                  )}

                  {(cand.portfolioUrl || cand.linkedinUrl || cand.githubUrl) && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {cand.portfolioUrl && (
                        <a
                          href={cand.portfolioUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Globe className="h-3.5 w-3.5 text-indigo-600" />
                          Portfolio
                        </a>
                      )}
                      {cand.linkedinUrl && (
                        <a
                          href={cand.linkedinUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Linkedin className="h-3.5 w-3.5 text-indigo-600" />
                          LinkedIn
                        </a>
                      )}
                      {cand.githubUrl && (
                        <a
                          href={cand.githubUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Github className="h-3.5 w-3.5 text-indigo-600" />
                          GitHub
                        </a>
                      )}
                    </div>
                  )}

                  {cand.match && <MatchEvidencePanel match={cand.match} />}
                </li>
              ))}
            </ul>

            {totalPages > 1 && (
              <div className="mt-8 flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => void loadCandidates(page - 1)}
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
                  onClick={() => void loadCandidates(page + 1)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </>
        )}

        {/* Invite to Apply Modal */}
        {inviteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
            <form
              onSubmit={(e) => void handleSendInvite(e)}
              className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  Invite {inviteTarget.fullName}
                </h2>
                <button
                  type="button"
                  disabled={isSendingInvite}
                  onClick={() => setInviteTarget(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Select an open job from your company. Invitations expire after 30 days.
              </p>

              {inviteError && (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {inviteError}
                </div>
              )}

              {isLoadingJobs ? (
                <div className="flex items-center justify-center py-8 text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
                  Loading open company jobs…
                </div>
              ) : openJobs.length === 0 ? (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  You have no open jobs right now. Publish a job first before sending invitations.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  <div>
                    <label
                      htmlFor="invite-job-select"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Open Job
                    </label>
                    <select
                      id="invite-job-select"
                      required
                      value={selectedJobId}
                      onChange={(e) => setSelectedJobId(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    >
                      {openJobs.map((job) => (
                        <option key={job.id} value={job.id}>
                          {job.title} ({job.location})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="invite-message"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Personalized message (optional)
                    </label>
                    <textarea
                      id="invite-message"
                      rows={3}
                      maxLength={1000}
                      value={inviteMessage}
                      onChange={(e) => setInviteMessage(e.target.value)}
                      placeholder="Share why you think they would be a great fit…"
                      className="mt-1 block w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSendingInvite}
                  onClick={() => setInviteTarget(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSendingInvite || openJobs.length === 0 || !selectedJobId}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                >
                  {isSendingInvite && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Send Invitation
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
