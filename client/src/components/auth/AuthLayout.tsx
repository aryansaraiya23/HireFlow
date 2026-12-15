import type { ReactNode } from 'react';
import { BriefcaseBusiness, Building2, CheckCircle2, UserCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { UserRole } from '../../lib/validation';

interface AuthLayoutProps {
  role?: UserRole;
  mode?: 'login' | 'signup';
  title: string;
  subtitle: string;
  children: ReactNode;
}

const ROLE_HIGHLIGHTS: Record<UserRole, { heading: string; points: string[] }> = {
  candidate: {
    heading: 'Built for candidates who want clarity',
    points: [
      'Extract structured skills & experience directly from your resume',
      'See explainable match scores before you apply',
      'Track every status change, interview link, and PDF offer in one place',
    ],
  },
  recruiter: {
    heading: 'Built for high-signal hiring teams',
    points: [
      'Rank candidates with semantic similarity and skill evidence',
      'Advance applicants safely with concurrency-protected pipelines',
      'Schedule interviews, message live, and issue PDF offers seamlessly',
    ],
  },
};

export function AuthLayout({ role, mode = 'login', title, subtitle, children }: AuthLayoutProps) {
  const highlights = role ? ROLE_HIGHLIGHTS[role] : ROLE_HIGHLIGHTS.candidate;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 lg:flex-row">
      {/* Left branding panel */}
      <aside className="flex flex-col justify-between bg-slate-900 px-6 py-8 text-white sm:px-10 lg:w-[42%] lg:px-12 lg:py-12">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 shadow-xs">
              <BriefcaseBusiness className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight">HireFlow</span>
          </Link>

          <div className="mt-10 hidden lg:block">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-semibold text-indigo-300">
              {role === 'recruiter' ? (
                <>
                  <Building2 className="h-3.5 w-3.5" />
                  Recruiter Workspace
                </>
              ) : (
                <>
                  <UserCheck className="h-3.5 w-3.5" />
                  Candidate Portal
                </>
              )}
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-white">
              {highlights.heading}
            </h2>
            <ul className="mt-6 space-y-4 text-sm text-slate-300">
              {highlights.points.map((point) => (
                <li key={point} className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <p className="mt-6 hidden text-xs text-slate-400 lg:block">
          HireFlow · Explainable Recruitment Platform
        </p>
      </aside>

      {/* Right form panel */}
      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6 lg:px-12">
        <div className="w-full max-w-md">
          {role && (
            <div className="mb-6 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 text-sm font-medium">
              <Link
                to={`/candidate/${mode}`}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 transition ${
                  role === 'candidate'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="h-4 w-4" />
                Candidate
              </Link>
              <Link
                to={`/recruiter/${mode}`}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 transition ${
                  role === 'recruiter'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Building2 className="h-4 w-4" />
                Recruiter
              </Link>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="mb-6">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
              <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
            </div>
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
