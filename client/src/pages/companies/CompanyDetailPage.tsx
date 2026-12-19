import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Briefcase,
  ExternalLink,
  Factory,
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
import { useAuth } from '../../context/AuthContext';
import {
  createOrGetConversation,
  fetchCompanyDirectoryDetail,
  type CompanyDirectoryDetail,
} from '../../lib/api';

export function CompanyDetailPage() {
  const { companyIdOrSlug } = useParams<{ companyIdOrSlug: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<CompanyDirectoryDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messagingUserId, setMessagingUserId] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);

  useEffect(() => {
    if (!companyIdOrSlug) return;
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchCompanyDirectoryDetail(companyIdOrSlug);
        if (!active) return;
        setDetail(res);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load company details.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [companyIdOrSlug]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
        <Link
          to="/companies"
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Company Directory
        </Link>

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">Loading company…</span>
          </div>
        ) : error || !detail ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {error ?? 'Company not found.'}
          </div>
        ) : (
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">
                      {detail.company.name}
                    </h1>
                    {detail.company.isVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                        <BadgeCheck className="h-3.5 w-3.5" />
                        Verified
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Factory className="h-3.5 w-3.5 text-slate-400" />
                      {detail.company.industry}
                    </span>
                    {detail.company.headquarters && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {detail.company.headquarters}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {detail.company.websiteUrl && (
                    <a
                      href={detail.company.websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Globe className="h-3.5 w-3.5 text-indigo-600" />
                      Website
                      <ExternalLink className="h-3 w-3 text-slate-400" />
                    </a>
                  )}
                  {detail.company.linkedinUrl && (
                    <a
                      href={detail.company.linkedinUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Linkedin className="h-3.5 w-3.5 text-indigo-600" />
                      LinkedIn
                      <ExternalLink className="h-3 w-3 text-slate-400" />
                    </a>
                  )}
                </div>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">About</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                  {detail.company.description}
                </p>
              </div>
            </section>

            {/* Open Jobs */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex items-center gap-2 text-slate-900">
                <Briefcase className="h-5 w-5 text-indigo-600" />
                <h2 className="text-lg font-bold">Open Positions ({detail.openJobs.length})</h2>
              </div>

              {detail.openJobs.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">
                  No open jobs posted by {detail.company.name} right now.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {detail.openJobs.map((job) => (
                    <li key={job.id}>
                      <Link
                        to={`/jobs/${job.id}`}
                        className="flex flex-wrap items-center justify-between gap-4 p-4 transition hover:bg-slate-50"
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">{job.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {job.location} · {job.workMode} ·{' '}
                            {job.employmentType.replace('_', ' ')} · {job.totalVacancies} vacanc
                            {job.totalVacancies === 1 ? 'y' : 'ies'}
                          </p>
                        </div>
                        <span className="text-xs font-semibold text-indigo-600">View Role →</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Active Recruiters (Public Identity Only) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex items-center gap-2 text-slate-900">
                <Users className="h-5 w-5 text-emerald-600" />
                <h2 className="text-lg font-bold">
                  Active Recruiting Team ({detail.activeRecruiters.length})
                </h2>
              </div>

              {messageError && (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {messageError}
                </div>
              )}

              {detail.activeRecruiters.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No active recruiters listed.</p>
              ) : (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {detail.activeRecruiters.map((rec) => (
                    <div
                      key={rec.userId}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {rec.fullName}
                        </p>
                        <p className="truncate text-xs text-slate-600">
                          {rec.designation ?? 'Recruiter'} ·{' '}
                          <span className="capitalize">{rec.role}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {user?.role === 'candidate' && (
                          <button
                            type="button"
                            disabled={messagingUserId === rec.userId}
                            onClick={async () => {
                              if (!detail) return;
                              setMessagingUserId(rec.userId);
                              setMessageError(null);
                              try {
                                const res = await createOrGetConversation({
                                  type: 'candidate_recruiter',
                                  recipientUserId: rec.userId,
                                  companyId: detail.company.id,
                                });
                                navigate(`/messages?conversationId=${res.conversation.id}`);
                              } catch (err) {
                                setMessageError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to start conversation.',
                                );
                              } finally {
                                setMessagingUserId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {messagingUserId === rec.userId ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5" />
                            )}
                            Message
                          </button>
                        )}
                        {rec.linkedinUrl && (
                          <a
                            href={rec.linkedinUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`${rec.fullName} LinkedIn`}
                            className="rounded-lg border border-slate-200 bg-white p-2 text-indigo-600 hover:bg-slate-100"
                          >
                            <Linkedin className="h-4 w-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
