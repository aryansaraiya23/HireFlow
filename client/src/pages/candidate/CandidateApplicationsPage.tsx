import { useEffect, useState } from 'react';
import { Briefcase, Building2, Clock, Loader2, MapPin, MessageSquare, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import {
  createOrGetConversation,
  fetchCompanyDirectoryDetail,
  fetchMyApplications,
  type ActiveRecruiterPublic,
  type CandidateApplicationItem,
} from '../../lib/api';

export function CandidateApplicationsPage() {
  const navigate = useNavigate();
  const [applications, setApplications] = useState<CandidateApplicationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messagingAppId, setMessagingAppId] = useState<string | null>(null);
  const [pickerState, setPickerState] = useState<{
    application: CandidateApplicationItem;
    recruiters: ActiveRecruiterPublic[];
  } | null>(null);
  const [startingRecruiterId, setStartingRecruiterId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchMyApplications();
        if (!active) return;
        setApplications(res.applications);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load applications.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">My Applications</h1>
            <p className="mt-1 text-sm text-slate-600">
              Roles you have applied to across HireFlow.
            </p>
          </div>
          <Link
            to="/jobs"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Browse Open Jobs
          </Link>
        </div>

        {error && (
          <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading applications…
            </span>
          </div>
        ) : applications.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <Briefcase className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-lg font-semibold text-slate-900">No applications yet</h2>
            <p className="mt-1 text-sm text-slate-500">
              Explore open jobs and submit your first application.
            </p>
            <Link
              to="/jobs"
              className="mt-5 inline-block rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Find Jobs
            </Link>
          </div>
        ) : (
          <ul className="space-y-4">
            {applications.map((app) => (
              <li
                key={app.id}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700">
                      <Building2 className="h-3.5 w-3.5" />
                      {app.company.name}
                    </span>
                    <Link
                      to={`/jobs/${app.jobId}`}
                      className="mt-1 block text-lg font-bold text-slate-900 hover:text-indigo-600"
                    >
                      {app.job.title}
                    </Link>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {app.job.location}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        Applied {new Date(app.appliedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 capitalize">
                      {app.status}
                    </span>
                    {app.job.status === 'closed' && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                        Job Closed
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={messagingAppId === app.id}
                      onClick={async () => {
                        setMessagingAppId(app.id);
                        setError(null);
                        try {
                          const detail = await fetchCompanyDirectoryDetail(app.company.id);
                          if (detail.activeRecruiters.length === 0) {
                            setError(
                              `No active recruiters are currently available at ${app.company.name}.`,
                            );
                            return;
                          }
                          if (detail.activeRecruiters.length === 1) {
                            const rec = detail.activeRecruiters[0];
                            const res = await createOrGetConversation({
                              type: 'candidate_recruiter',
                              recipientUserId: rec.userId,
                              applicationId: app.id,
                            });
                            navigate(`/messages?conversationId=${res.conversation.id}`);
                            return;
                          }
                          setPickerState({
                            application: app,
                            recruiters: detail.activeRecruiters,
                          });
                        } catch (err) {
                          setError(
                            err instanceof Error
                              ? err.message
                              : 'Unable to start conversation with recruiter.',
                          );
                        } finally {
                          setMessagingAppId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
                    >
                      {messagingAppId === app.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5" />
                      )}
                      Message Recruiter
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {pickerState && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Choose a Recruiter</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {pickerState.application.job.title} · {pickerState.application.company.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPickerState(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
                {pickerState.recruiters.map((rec) => (
                  <li key={rec.userId} className="flex items-center justify-between gap-3 p-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{rec.fullName}</p>
                      <p className="text-xs text-slate-500">
                        {rec.designation ?? 'Recruiter'} ·{' '}
                        <span className="capitalize">{rec.role}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={startingRecruiterId === rec.userId}
                      onClick={async () => {
                        setStartingRecruiterId(rec.userId);
                        try {
                          const res = await createOrGetConversation({
                            type: 'candidate_recruiter',
                            recipientUserId: rec.userId,
                            applicationId: pickerState.application.id,
                          });
                          setPickerState(null);
                          navigate(`/messages?conversationId=${res.conversation.id}`);
                        } catch (err) {
                          setError(
                            err instanceof Error
                              ? err.message
                              : 'Unable to start conversation.',
                          );
                          setPickerState(null);
                        } finally {
                          setStartingRecruiterId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {startingRecruiterId === rec.userId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MessageSquare className="h-3.5 w-3.5" />
                      )}
                      Message
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
