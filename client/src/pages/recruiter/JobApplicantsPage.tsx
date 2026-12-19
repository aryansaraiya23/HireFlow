import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  FileText,
  Github,
  Globe,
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
  createOrGetConversation,
  fetchJobApplications,
  type JobApplicantItem,
  type JobStatus,
} from '../../lib/api';

export function JobApplicantsPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const navigate = useNavigate();
  const [jobInfo, setJobInfo] = useState<{ id: string; title: string; status: JobStatus } | null>(
    null,
  );
  const [applicants, setApplicants] = useState<JobApplicantItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messagingAppId, setMessagingAppId] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchJobApplications(jobId);
        if (!active) return;
        setJobInfo(res.job);
        setApplicants(res.applications);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load applicants.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [jobId]);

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
              <div className="flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold uppercase text-emerald-700">
                    {jobInfo?.status}
                  </span>
                  <h1 className="mt-1 text-2xl font-bold text-slate-900">
                    Applicants · {jobInfo?.title}
                  </h1>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                  <Users className="h-3.5 w-3.5" />
                  {applicants.length}
                </span>
              </div>
            </div>

            {applicants.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                No candidates have applied to this job yet.
              </div>
            ) : (
              <ul className="space-y-4">
                {applicants.map((app) => (
                  <li
                    key={app.applicationId}
                    className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h2 className="text-lg font-bold text-slate-900">{app.fullName}</h2>
                        <p className="text-xs text-slate-500">
                          {app.email}
                          {app.phone ? ` · ${app.phone}` : ''}
                        </p>
                        {app.location && (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-600">
                            <MapPin className="h-3.5 w-3.5 text-slate-400" />
                            {app.location}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 capitalize">
                          {app.status} · {new Date(app.appliedAt).toLocaleDateString()}
                        </span>
                        <button
                          type="button"
                          disabled={messagingAppId === app.applicationId}
                          onClick={async () => {
                            setMessagingAppId(app.applicationId);
                            setError(null);
                            try {
                              const res = await createOrGetConversation({
                                type: 'candidate_recruiter',
                                recipientUserId: app.candidateUserId,
                                applicationId: app.applicationId,
                              });
                              navigate(`/messages?conversationId=${res.conversation.id}`);
                            } catch (err) {
                              setError(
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
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
