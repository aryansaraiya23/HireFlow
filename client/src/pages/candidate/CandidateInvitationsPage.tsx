import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  Check,
  Clock,
  Info,
  Loader2,
  MailPlus,
  MapPin,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useSocket } from '../../context/SocketContext';
import {
  ApiClientError,
  fetchMyInvitations,
  respondToInvitation,
  type CandidateInvitationItem,
  type InvitationStatus,
} from '../../lib/api';

const INVITATION_STATUS_META: Record<
  InvitationStatus,
  { label: string; badgeClass: string }
> = {
  pending: { label: 'Pending', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  accepted: { label: 'Accepted', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  declined: { label: 'Declined', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  expired: { label: 'Expired', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export function CandidateInvitationsPage() {
  const { refreshNotifications } = useSocket();
  const [invitations, setInvitations] = useState<CandidateInvitationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);

  const loadInvitations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchMyInvitations();
      setInvitations(res.invitations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load job invitations.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInvitations();
  }, [loadInvitations]);

  const handleRespond = async (inv: CandidateInvitationItem, action: 'accept' | 'decline') => {
    if (respondingId === inv.id) return;
    setRespondingId(inv.id);
    setError(null);
    setActionSuccess(null);

    try {
      await respondToInvitation(inv.id, action);
      await loadInvitations();
      await refreshNotifications();
      setActionSuccess(
        action === 'accept'
          ? `Accepted invitation for ${inv.job.title}. Remember: accepting does not submit an application — click "View Job & Apply" when you are ready.`
          : `Declined invitation for ${inv.job.title}.`,
      );
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        (err.code === 'INVITATION_EXPIRED' ||
          err.code === 'INVALID_INVITATION_TRANSITION' ||
          err.code === 'JOB_NOT_OPEN')
      ) {
        await loadInvitations();
      }
      setError(err instanceof Error ? err.message : 'Unable to respond to invitation.');
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">Job Invitations</h1>
            <p className="mt-1 text-sm text-slate-600">
              Invitations from recruiters to apply for open roles.
            </p>
          </div>
          <Link
            to="/jobs"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Browse Open Jobs
          </Link>
        </div>

        <div className="mb-6 flex items-start gap-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
          <p>
            Accepting an invitation lets the recruiter know you are interested, but{' '}
            <strong>does not automatically submit an application</strong>. To apply, open the job
            listing and submit your application explicitly.
          </p>
        </div>

        {error && (
          <div className="mb-6 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {actionSuccess && (
          <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">
            {actionSuccess}
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading invitations…
            </span>
          </div>
        ) : invitations.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <MailPlus className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-lg font-semibold text-slate-900">No invitations yet</h2>
            <p className="mt-1 text-sm text-slate-500">
              When recruiters invite you to apply for roles, they will appear here.
            </p>
          </div>
        ) : (
          <ul className="space-y-4">
            {invitations.map((inv) => {
              const meta = INVITATION_STATUS_META[inv.status];
              const isResponding = respondingId === inv.id;
              const isJobClosed = inv.job.status === 'closed';

              return (
                <li
                  key={inv.id}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700">
                        <Building2 className="h-3.5 w-3.5" />
                        {inv.company.name}
                        {inv.invitedBy ? ` · Invited by ${inv.invitedBy.fullName}` : ''}
                      </span>
                      {isJobClosed ? (
                        <p className="mt-1 text-lg font-bold text-slate-900">{inv.job.title}</p>
                      ) : (
                        <Link
                          to={`/jobs/${inv.job.id}`}
                          className="mt-1 block text-lg font-bold text-slate-900 hover:text-indigo-600"
                        >
                          {inv.job.title}
                        </Link>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          {inv.job.location}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          Invited {new Date(inv.createdAt).toLocaleDateString()} · Expires{' '}
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isJobClosed && (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                          Job currently closed
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                  </div>

                  {inv.message && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                      <strong>Message:</strong> {inv.message}
                    </div>
                  )}

                  {inv.status === 'pending' && isJobClosed && (
                    <p className="mt-3 text-xs text-amber-800">
                      This job is currently closed. Your invitation remains pending and can be
                      accepted if the recruiter reopens the role before it expires.
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {inv.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          disabled={isResponding || isJobClosed}
                          title={
                            isJobClosed
                              ? 'Cannot accept while the job is currently closed'
                              : undefined
                          }
                          onClick={() => void handleRespond(inv, 'accept')}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isResponding ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          Accept Invitation
                        </button>
                        <button
                          type="button"
                          disabled={isResponding}
                          onClick={() => void handleRespond(inv, 'decline')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </button>
                      </>
                    )}
                    {!isJobClosed && (
                      <Link
                        to={`/jobs/${inv.job.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        <Briefcase className="h-3.5 w-3.5" />
                        {inv.status === 'accepted' ? 'View Job & Apply' : 'View Job'}
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
      <Footer />
    </div>
  );
}
