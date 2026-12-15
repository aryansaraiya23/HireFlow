import { ArrowRight, Building2, UserCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';

export function RoleSelectPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-3xl">
          <div className="text-center">
            <span className="inline-block rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              Choose your workspace
            </span>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              How will you use HireFlow?
            </h1>
            <p className="mt-2 text-sm text-slate-600 sm:text-base">
              Select your role to sign in or create a new account.
            </p>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2">
            {/* Candidate card */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs transition hover:border-indigo-300 hover:shadow-md sm:p-8">
              <div>
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <UserCheck className="h-6 w-6" />
                </div>
                <h2 className="mt-5 text-xl font-bold text-slate-900">I&apos;m a Candidate</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Build a profile from your resume, explore explainable job matches, chat with
                  recruiters, and manage interviews and offers.
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2.5">
                <Link
                  to="/candidate/signup"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  Create Candidate Account
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/candidate/login"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Candidate Sign In
                </Link>
              </div>
            </div>

            {/* Recruiter card */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs transition hover:border-emerald-300 hover:shadow-md sm:p-8">
              <div>
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Building2 className="h-6 w-6" />
                </div>
                <h2 className="mt-5 text-xl font-bold text-slate-900">I&apos;m a Recruiter</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Publish roles, review ranked candidates with evidence, run concurrency-safe
                  pipelines, and issue PDF offers.
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2.5">
                <Link
                  to="/recruiter/signup"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
                >
                  Create Recruiter Account
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/recruiter/login"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Recruiter Sign In
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
