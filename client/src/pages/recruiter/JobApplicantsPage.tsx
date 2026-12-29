import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Github,
  Globe,
  History,
  Linkedin,
  Loader2,
  MapPin,
  MessageSquare,
  Users,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  ApplicationHistoryPanel,
  ApplicationStatusBadge,
} from '../../components/applications/ApplicationStatusUI';
import {
  MatchEvidencePanel,
  MatchScoreBadge,
} from '../../components/matching/MatchInsightsUI';
import { ResumeViewerModal } from '../../components/resume/ResumeViewerModal';
import {
  ApiClientError,
  createOrGetConversation,
  fetchJobApplications,
  getApplicationResumeDownloadUrl,
  getApplicationResumeViewUrl,
  updateApplicationStatus,
  type ApplicationStatus,
  type JobApplicantItem,
  type JobStatus,
} from '../../lib/api';

type RecruiterNextStatus = 'shortlisted' | 'interviewing' | 'offered' | 'rejected';

const NEXT_TRANSITIONS: Record<
  ApplicationStatus,
  Array<{ status: RecruiterNextStatus; label: string; variant: 'primary' | 'danger' }>
> = {
  applied: [
    { status: 'shortlisted', label: 'Shortlist', variant: 'primary' },
    { status: 'rejected', label: 'Reject', variant: 'danger' },
  ],
  shortlisted: [
    { status: 'interviewing', label: 'Move to Interviewing', variant: 'primary' },
    { status: 'rejected', label: 'Reject', variant: 'danger' },
  ],
  interviewing: [
    { status: 'offered', label: 'Extend Offer', variant: 'primary' },
    { status: 'rejected', label: 'Reject', variant: 'danger' },
  ],
  offered: [],
  rejected: [],
  withdrawn: [],
};

export function JobApplicantsPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const [jobInfo, setJobInfo] = useState<{ id: string; title: string; status: JobStatus } | null>(
    null,
  );
  const [viewingResumeApp, setViewingResumeApp] = useState<{
    applicationId: string;
    filename: string;
  } | null>(null);
  const [applicants, setApplicants] = useState<JobApplicantItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [messagingAppId, setMessagingAppId] = useState<string | null>(null);
  const [updatingAppId, setUpdatingAppId] = useState<string | null>(null);
  const [openHistoryIds, setOpenHistoryIds] = useState<Record<string, boolean>>({});
  const [noteByAppId, setNoteByAppId] = useState<Record<string, string>>({});
  const [sortBy, setSortBy] = useState<'appliedAt' | 'matchScore' | 'status'>('appliedAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const loadApplicants = useCallback(async () => {
    if (!jobId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchJobApplications(jobId, { sortBy, order: sortOrder });
      setJobInfo(res.job);
      setApplicants(res.applications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load applicants.');
    } finally {
      setIsLoading(false);
    }
  }, [jobId, sortBy, sortOrder]);

  useEffect(() => {
    void loadApplicants();
  }, [loadApplicants]);

  const handleStatusTransition = async (
    app: JobApplicantItem,
    nextStatus: RecruiterNextStatus,
  ) => {
    if (updatingAppId === app.applicationId) return;
    setUpdatingAppId(app.applicationId);
    setActionError(null);
    setActionSuccess(null);

    try {
      const note = noteByAppId[app.applicationId]?.trim() || null;
      const res = await updateApplicationStatus(app.applicationId, {
        status: nextStatus,
        expectedVersion: app.version,
        note,
      });

      setApplicants((prev) =>
        prev.map((item) =>
          item.applicationId === app.applicationId
            ? { ...item, status: res.application.status, version: res.application.version }
            : item,
        ),
      );
      setNoteByAppId((prev) => ({ ...prev, [app.applicationId]: '' }));
      setActionSuccess(
        `Updated ${app.fullName}'s application to ${res.application.status}.`,
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'VERSION_CONFLICT') {
        await loadApplicants();
        setActionError(
          'This application was updated by another teammate. The list has been refreshed with the latest status.',
        );
      } else {
        setActionError(
          err instanceof Error ? err.message : 'Unable to update application status.',
        );
      }
    } finally {
      setUpdatingAppId(null);
    }
  };

  const toggleHistory = (applicationId: string) => {
    setOpenHistoryIds((prev) => ({ ...prev, [applicationId]: !prev[applicationId] }));
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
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
            <span className="ml-2.5 text-sm font-medium text-slate-600">Loading applicants…</span>
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {error}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold uppercase text-emerald-700">
                    {jobInfo?.status}
                  </span>
                  <h1 className="mt-1 text-2xl font-bold text-slate-900">
                    Applicants · {jobInfo?.title}
                  </h1>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as 'appliedAt' | 'matchScore' | 'status')
                    }
                    aria-label="Sort applicants by"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="appliedAt">Sort: Application Date</option>
                    <option value="matchScore">Sort: Match Score</option>
                    <option value="status">Sort: Status</option>
                  </select>
                  <select
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
                    aria-label="Sort order"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="desc">Descending</option>
                    <option value="asc">Ascending</option>
                  </select>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                    <Users className="h-3.5 w-3.5" />
                    {applicants.length}
                  </span>
                </div>
              </div>
            </div>

            {actionError && (
              <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {actionSuccess && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
                {actionSuccess}
              </div>
            )}

            {applicants.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                No candidates have applied to this job yet.
              </div>
            ) : (
              <ul className="space-y-4">
                {applicants.map((app) => {
                  const transitions = NEXT_TRANSITIONS[app.status];
                  const isUpdating = updatingAppId === app.applicationId;
                  const showHistory = Boolean(openHistoryIds[app.applicationId]);

                  return (
                    <li
                      key={app.applicationId}
                      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-lg font-bold text-slate-900">{app.fullName}</h2>
                            {app.match && <MatchScoreBadge match={app.match} />}
                          </div>
                          <p className="text-xs text-slate-500">
                            {app.email}
                            {app.phone ? ` · ${app.phone}` : ''}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            Applied {new Date(app.appliedAt).toLocaleDateString()}
                            {app.location ? (
                              <span className="ml-2 inline-flex items-center gap-1 text-slate-600">
                                <MapPin className="h-3.5 w-3.5 text-slate-400" />
                                {app.location}
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <ApplicationStatusBadge status={app.status} />
                          <button
                            type="button"
                            onClick={() => toggleHistory(app.applicationId)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            <History className="h-3.5 w-3.5 text-indigo-600" />
                            {showHistory ? 'Hide History' : 'History'}
                          </button>
                          <button
                            type="button"
                            disabled={messagingAppId === app.applicationId}
                            onClick={async () => {
                              setMessagingAppId(app.applicationId);
                              setActionError(null);
                              try {
                                const res = await createOrGetConversation({
                                  type: 'candidate_recruiter',
                                  recipientUserId: app.candidateUserId,
                                  applicationId: app.applicationId,
                                });
                                navigate(`/messages?conversationId=${res.conversation.id}`);
                              } catch (err) {
                                setActionError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to open conversation with candidate.',
                                );
                              } finally {
                                setMessagingAppId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {messagingAppId === app.applicationId ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5" />
                            )}
                            Message Candidate
                          </button>
                        </div>
                      </div>

                      {app.summary && (
                        <p className="mt-3 text-sm leading-relaxed text-slate-600">{app.summary}</p>
                      )}

                      {app.match && <MatchEvidencePanel match={app.match} />}

                      {app.coverNote && (
                        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                          <strong>Cover note:</strong> {app.coverNote}
                        </div>
                      )}

                      {app.skills && app.skills.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {app.skills.map((s) => (
                            <span
                              key={s}
                              className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="mt-4 flex flex-wrap gap-3">
                        {app.uploadedResume && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setViewingResumeApp({
                                  applicationId: app.applicationId,
                                  filename: app.uploadedResume!.originalFilename,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View resume
                            </button>
                            <a
                              href={getApplicationResumeDownloadUrl(app.applicationId)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Download className="h-3.5 w-3.5 text-indigo-600" />
                              Download resume
                            </a>
                          </>
                        )}
                        {app.resumeUrlSnapshot && (
                          <a
                            href={app.resumeUrlSnapshot}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <FileText className="h-3.5 w-3.5 text-indigo-600" />
                            Resume Snapshot
                            <ExternalLink className="h-3 w-3 text-slate-400" />
                          </a>
                        )}
                        {app.portfolioUrl && (
                          <a
                            href={app.portfolioUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Globe className="h-3.5 w-3.5 text-indigo-600" />
                            Portfolio
                          </a>
                        )}
                        {app.linkedinUrl && (
                          <a
                            href={app.linkedinUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Linkedin className="h-3.5 w-3.5 text-indigo-600" />
                            LinkedIn
                          </a>
                        )}
                        {app.githubUrl && (
                          <a
                            href={app.githubUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Github className="h-3.5 w-3.5 text-indigo-600" />
                            GitHub
                          </a>
                        )}
                      </div>

                      {/* Pipeline Status Controls */}
                      {transitions.length > 0 && (
                        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                          <input
                            type="text"
                            value={noteByAppId[app.applicationId] ?? ''}
                            onChange={(e) =>
                              setNoteByAppId((prev) => ({
                                ...prev,
                                [app.applicationId]: e.target.value,
                              }))
                            }
                            maxLength={1000}
                            disabled={isUpdating}
                            placeholder="Optional decision note…"
                            aria-label={`Decision note for ${app.fullName}`}
                            className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-50"
                          />
                          {transitions.map((t) => (
                            <button
                              key={t.status}
                              type="button"
                              disabled={isUpdating}
                              onClick={() => void handleStatusTransition(app, t.status)}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold shadow-xs transition disabled:opacity-50 ${
                                t.variant === 'danger'
                                  ? 'border border-rose-300 bg-white text-rose-700 hover:bg-rose-50'
                                  : 'bg-indigo-600 text-white hover:bg-indigo-700'
                              }`}
                            >
                              {isUpdating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              {t.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {showHistory && (
                        <ApplicationHistoryPanel
                          applicationId={app.applicationId}
                          refreshKey={app.version}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </main>
      {viewingResumeApp && (
        <ResumeViewerModal
          open={true}
          filename={viewingResumeApp.filename}
          viewUrl={getApplicationResumeViewUrl(viewingResumeApp.applicationId)}
          downloadUrl={getApplicationResumeDownloadUrl(viewingResumeApp.applicationId)}
          onClose={() => setViewingResumeApp(null)}
        />
      )}
      <Footer />
    </div>
  );
}
