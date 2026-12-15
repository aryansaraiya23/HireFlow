import {
  ArrowRight,
  CalendarClock,
  FileCheck2,
  GitBranch,
  MessageSquare,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BackendStatusBadge } from '../components/BackendStatusBadge';
import { FeatureCard } from '../components/FeatureCard';
import { Footer } from '../components/Footer';
import { Navbar } from '../components/Navbar';

const FEATURES = [
  {
    icon: Sparkles,
    title: 'Explainable Semantic Matching',
    description:
      'Go beyond brittle keyword filters with hybrid semantic similarity, skill overlap, and evidence snippets explaining every match.',
    tag: 'AI Matching',
  },
  {
    icon: ShieldCheck,
    title: 'Concurrency-Safe Pipeline',
    description:
      'Optimistic locking and immutable status history prevent conflicting recruiter updates and guarantee a reliable audit trail.',
    tag: 'Reliability',
  },
  {
    icon: MessageSquare,
    title: 'Real-Time Messaging',
    description:
      'Persistent in-app conversations between candidates and recruiters so interview links and updates never get buried.',
    tag: 'Socket.IO',
  },
  {
    icon: CalendarClock,
    title: 'Interviews, OAs & Calendar',
    description:
      'Share assessment links, schedule interviews with automated reminders, and export events via .ics or Google Calendar.',
    tag: 'Scheduling',
  },
  {
    icon: FileCheck2,
    title: 'PDF Offers & Auto-Closure',
    description:
      'Generate formal PDF offer letters; accepting an offer atomically transitions the application and closes the open role.',
    tag: 'Automation',
  },
  {
    icon: GitBranch,
    title: 'Resume-to-Profile Extraction',
    description:
      'Upload PDF or DOCX resumes to extract structured skills and experience, with full candidate review before saving.',
    tag: 'Parsing',
  },
];

export function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="mx-auto max-w-3xl text-center">
              <div className="mb-6 flex justify-center">
                <BackendStatusBadge />
              </div>

              <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
                Hiring workflows built for{' '}
                <span className="text-indigo-600">clarity, speed, and proof.</span>
              </h1>

              <p className="mt-5 text-base leading-relaxed text-slate-600 sm:text-lg">
                HireFlow connects candidates and recruiters in one cohesive platform—combining
                explainable semantic matching, real-time messaging, concurrency-safe status
                tracking, and automated offer management.
              </p>

              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link
                  to="/auth"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 sm:w-auto"
                >
                  Get Started
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#features"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 sm:w-auto"
                >
                  Explore Capabilities
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Engineered beyond a standard CRUD app
            </h2>
            <p className="mt-2 text-sm text-slate-600 sm:text-base">
              Every module is designed around real recruitment bottlenecks—from explainable AI
              ranking to atomic offer acceptance.
            </p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => (
              <FeatureCard key={feature.title} {...feature} />
            ))}
          </div>
        </section>

        {/* Dual Workflows */}
        <section id="workflows" className="border-t border-slate-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <div className="grid gap-8 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 sm:p-8">
                <span className="inline-block rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700">
                  For Candidates
                </span>
                <h3 className="mt-4 text-xl font-bold text-slate-900">
                  Transparent progress from resume to offer
                </h3>
                <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
                  <li>• Upload PDF/DOCX resumes to bootstrap a structured profile</li>
                  <li>• Discover relevant roles with clear match explanations</li>
                  <li>• Track every application transition in an immutable timeline</li>
                  <li>• Chat with recruiters, export interviews (.ics), and accept PDF offers</li>
                </ul>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Link
                    to="/candidate/signup"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700"
                  >
                    Candidate Signup
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <Link
                    to="/candidate/login"
                    className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    Sign In
                  </Link>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 sm:p-8">
                <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
                  For Recruiters
                </span>
                <h3 className="mt-4 text-xl font-bold text-slate-900">
                  High-signal shortlisting without race conditions
                </h3>
                <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
                  <li>• Publish openings and rank candidates with evidence-backed scores</li>
                  <li>• Advance applicants safely using optimistic concurrency control</li>
                  <li>• Share OA/interview links and message candidates in real time</li>
                  <li>• Issue tamper-evident PDF offers with automatic job closure</li>
                </ul>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Link
                    to="/recruiter/signup"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    Recruiter Signup
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <Link
                    to="/recruiter/login"
                    className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    Sign In
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
