import { useEffect, useState } from 'react';
import { ArrowRight, Clock, History, Loader2 } from 'lucide-react';
import {
  fetchApplicationHistory,
  type ApplicationHistoryEntry,
  type ApplicationStatus,
} from '../../lib/api';

const STATUS_META: Record<ApplicationStatus, { label: string; badgeClass: string }> = {
  applied: {
    label: 'Applied',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  shortlisted: {
    label: 'Shortlisted',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  interviewing: {
    label: 'Interviewing',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  offered: {
    label: 'Offered',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  rejected: {
    label: 'Rejected',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  withdrawn: {
    label: 'Withdrawn',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export function ApplicationStatusBadge({ status }: { status: ApplicationStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}

export function ApplicationHistoryPanel({
  applicationId,
  refreshKey,
}: {
  applicationId: string;
  refreshKey: number;
}) {
  const [history, setHistory] = useState<ApplicationHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchApplicationHistory(applicationId);
        if (!active) return;
        setHistory(res.history);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load application history.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [applicationId, refreshKey]);

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
      <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
        <History className="h-3.5 w-3.5 text-indigo-600" />
        Application Status Timeline
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
          Loading history…
        </div>
      ) : error ? (
        <p className="text-xs text-rose-600">{error}</p>
      ) : history.length === 0 ? (
        <p className="text-xs text-slate-500">No status history recorded yet.</p>
      ) : (
        <ol className="space-y-2.5 border-l-2 border-slate-200 pl-3.5">
          {history.map((entry) => (
            <li key={entry.id} className="relative text-xs">
              <span className="absolute -left-[19px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-indigo-600" />
              <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                {entry.previousStatus ? (
                  <>
                    <span className="text-slate-500">
                      {STATUS_META[entry.previousStatus].label}
                    </span>
                    <ArrowRight className="h-3 w-3 text-slate-400" />
                  </>
                ) : null}
                <span className="font-semibold text-slate-900">
                  {STATUS_META[entry.newStatus].label}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-600">
                  {entry.changedBy
                    ? `${entry.changedBy.fullName} (${entry.changedBy.role ?? 'user'})`
                    : 'Deleted user'}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Clock className="h-3 w-3" />
                  {new Date(entry.createdAt).toLocaleString()}
                </span>
              </div>
              {entry.note && (
                <p className="mt-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] text-slate-600 border border-slate-200/80">
                  {entry.note}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
