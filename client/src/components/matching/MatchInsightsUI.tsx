import { CheckCircle2, MailPlus, Sparkles, XCircle } from 'lucide-react';
import type { CandidateAvailability, MatchExplanation } from '../../lib/api';

const AVAILABILITY_META: Record<
  CandidateAvailability,
  { label: string; className: string }
> = {
  actively_looking: {
    label: 'Actively Looking',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  open_to_opportunities: {
    label: 'Open to Opportunities',
    className: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  not_looking: {
    label: 'Not Looking',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export function AvailabilityBadge({ availability }: { availability: CandidateAvailability }) {
  const meta = AVAILABILITY_META[availability];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function MatchScoreBadge({ match }: { match: MatchExplanation }) {
  const scoreClass =
    match.matchScore >= 75
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : match.matchScore >= 50
        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
        : 'bg-amber-50 text-amber-800 border-amber-200';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${scoreClass}`}
    >
      <Sparkles className="h-3 w-3" />
      {match.matchScore}% Match
      <span className="font-normal opacity-80">
        ({match.mode === 'hybrid' ? 'AI Hybrid' : 'Skill Match'})
      </span>
    </span>
  );
}

export function MatchEvidencePanel({ match }: { match: MatchExplanation }) {
  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-slate-600">
          <span>
            Skills: <strong className="text-slate-900">{match.skillScore}%</strong>
          </span>
          {match.semanticScore !== null && (
            <span>
              Semantic: <strong className="text-slate-900">{match.semanticScore}%</strong>
            </span>
          )}
          {match.experienceFit && (
            <span>
              Experience: <strong className="text-slate-900">{match.experienceFit.summary}</strong>
            </span>
          )}
        </div>
      </div>

      {(match.matchedSkills.length > 0 || match.missingSkills.length > 0) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {match.matchedSkills.map((skill) => (
            <span
              key={`matched-${skill}`}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
            >
              <CheckCircle2 className="h-3 w-3" />
              {skill}
            </span>
          ))}
          {match.missingSkills.slice(0, 5).map((skill) => (
            <span
              key={`missing-${skill}`}
              className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
            >
              <XCircle className="h-3 w-3 text-slate-400" />
              Missing: {skill}
            </span>
          ))}
        </div>
      )}

      {match.evidence.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] text-slate-600">
          {match.evidence.map((line, i) => (
            <li key={i}>• {line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function InvitationBannerIcon() {
  return <MailPlus className="h-4 w-4" />;
}
