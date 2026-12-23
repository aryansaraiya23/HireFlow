import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  MailPlus,
  MapPin,
  Sparkles,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  AvailabilityBadge,
  MatchEvidencePanel,
  MatchScoreBadge,
} from '../../components/matching/MatchInsightsUI';
import {
  fetchJobMatches,
  sendJobInvitation,
  type JobMatchCandidateItem,
  type JobStatus,
} from '../../lib/api';

export function RecruiterJobMatchesPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const [jobInfo, setJobInfo] = useState<{ id: string; title: string; status: JobStatus } | null>(
    null,
  );
  const [matches, setMatches] = useState<JobMatchCandidateItem[]>([]);
  const [availability, setAvailability] = useState<
    '' | 'actively_looking' | 'open_to_opportunities'
  >('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [inviteTarget, setInviteTarget] = useState<JobMatchCandidateItem | null>(null);
  const [inviteMessage, setInviteMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const loadMatches = useCallback(
    async (
      targetPage: number,
      targetAvail: '' | 'actively_looking' | 'open_to_opportunities' = availability,
    ) => {
      if (!jobId) return;
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchJobMatches(jobId, {
          availability: targetAvail,
          page: targetPage,
          limit: 20,
        });
        setJobInfo(res.job);
        setMatches(res.matches);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load candidate matches.');
      } finally {
        setIsLoading(false);
      }
    },
    [jobId, availability],
  );

  useEffect(() => {
    void loadMatches(1);
  }, [loadMatches]);

  const handleSendInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!jobId || !inviteTarget || isSending) return;
    setIsSending(true);
    setInviteError(null);
    setActionSuccess(null);

    try {
      const res = await sendJobInvitation({
        jobId,
        candidateUserId: inviteTarget.userId,
        message: inviteMessage.trim() || null,
      });
      setMatches((prev) =>
        prev.map((m) =>
          m.userId === inviteTarget.userId
            ? { ...m, pendingInvitationId: res.invitation.id }
            : m,
        ),
      );
      setActionSuccess(`Sent invitation to ${inviteTarget.fullName}.`);
      setInviteTarget(null);
      setInviteMessage('');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
        <Link
          to="/recruiter/jobs"
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Company Jobs
        </Link>

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Finding matching candidates…
            </span>
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase text-indigo-700">
                  <Sparkles className="h-3.5 w-3.5" />
                  Intelligent Matching · {jobInfo?.status}
                </span>
                <h1 className="mt-1 text-2xl font-bold text-slate-900">
                  Matching Candidates · {jobInfo?.title}
                </h1>
              </div>

              <select
                value={availability}
                onChange={(e) => {
                  const next = e.target.value as
                    | ''
                    | 'actively_looking'
                    | 'open_to_opportunities';
                  setAvailability(next);
                  void loadMatches(1, next);
                }}
                aria-label="Filter matches by availability"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">All Available Candidates</option>
                <option value="actively_looking">Actively Looking</option>
                <option value="open_to_opportunities">Open to Opportunities</option>
              </select>
            </div>

            {actionSuccess && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
                {actionSuccess}
              </div>
            )}

            {matches.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                No discoverable candidates match the current filters.
              </div>
            ) : (
              <>
                <ul className="space-y-4">
                  {matches.map((cand) => (
                    <li
                      key={cand.userId}
                      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-lg font-bold text-slate-900">{cand.fullName}</h2>
                            <AvailabilityBadge availability={cand.availability} />
                            <MatchScoreBadge match={cand.match} />
                          </div>
                          <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
                            <MapPin className="h-3.5 w-3.5 text-slate-400" />
                            {cand.location}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {cand.alreadyApplied ? (
                            <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Already Applied
                            </span>
                          ) : cand.pendingInvitationId ? (
                            <span className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700">
                              <Clock className="h-3.5 w-3.5" />
                              Invitation Pending
                            </span>
                          ) : jobInfo?.status !== 'open' ? (
                            <span className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500">
                              Open job to invite
                            </span>
                          ) : cand.allowInvitations ? (
                            <button
                              type="button"
                              onClick={() => {
                                setInviteTarget(cand);
                                setInviteError(null);
                                setInviteMessage('');
                              }}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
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
                      <MatchEvidencePanel match={cand.match} />
                    </li>
                  ))}
                </ul>

                {totalPages > 1 && (
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => void loadMatches(page - 1)}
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
                      onClick={() => void loadMatches(page + 1)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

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
                  disabled={isSending}
                  onClick={() => setInviteTarget(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Invite candidate to apply for <strong>{jobInfo?.title}</strong>.
              </p>

              {inviteError && (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {inviteError}
                </div>
              )}

              <div className="mt-4">
                <label className="block text-xs font-semibold text-slate-700">
                  Personalized message (optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={inviteMessage}
                  onChange={(e) => setInviteMessage(e.target.value)}
                  placeholder="Share why you think they would be a great fit…"
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setInviteTarget(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                >
                  {isSending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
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
