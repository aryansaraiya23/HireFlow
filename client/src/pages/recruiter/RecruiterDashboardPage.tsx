import { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  Clock,
  Loader2,
  LogOut,
  Pencil,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import {
  fetchMyCompany,
  fetchMyRecruiterProfile,
  type Company,
  type CompanyMembership,
  type RecruiterProfile,
} from '../../lib/api';

export function RecruiterDashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const [profile, setProfile] = useState<RecruiterProfile | null>(null);
  const [membership, setMembership] = useState<CompanyMembership | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [checkingWorkspace, setCheckingWorkspace] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const checkWorkspace = async () => {
      try {
        const [profileRes, companyRes] = await Promise.all([
          fetchMyRecruiterProfile(),
          fetchMyCompany(),
        ]);
        if (!active) return;

        if (profileRes.profile === null) {
          navigate('/recruiter/profile?setup=1', { replace: true });
          return;
        }
        if (companyRes.membership === null) {
          navigate('/recruiter/company?setup=1', { replace: true });
          return;
        }

        setProfile(profileRes.profile);
        setMembership(companyRes.membership);
        setCompany(companyRes.company);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load recruiter workspace.');
      } finally {
        if (active) setCheckingWorkspace(false);
      }
    };
    void checkWorkspace();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/recruiter/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
        {checkingWorkspace ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16">
            <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading recruiter workspace…
            </span>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                    <Building2 className="h-6 w-6" />
                  </div>
                  <div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Authenticated Recruiter
                    </span>
                    <h1 className="mt-1 text-2xl font-bold text-slate-900">
                      Welcome, {user?.fullName}
                    </h1>
                    <p className="text-sm text-slate-600">{user?.email}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/recruiter/jobs"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
                  >
                    <Briefcase className="h-3.5 w-3.5" />
                    Manage Jobs
                  </Link>
                  <Link
                    to="/recruiter/company"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Company
                  </Link>
                  <Link
                    to="/recruiter/profile"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Profile
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    disabled={loggingOut}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    <LogOut className="h-4 w-4" />
                    {loggingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              </div>

              {loadError ? (
                <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {loadError}
                </div>
              ) : (
                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  {profile && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <Briefcase className="h-4 w-4 text-emerald-600" />
                        Personal Profile
                      </div>
                      <p className="mt-2 text-sm font-medium text-slate-800">
                        {profile.designation}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {profile.phone ?? 'No phone added'}
                      </p>
                    </div>
                  )}

                  {membership && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                          <Building2 className="h-4 w-4 text-emerald-600" />
                          {membership.companyName}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            membership.status === 'active'
                              ? 'bg-emerald-100 text-emerald-700'
                              : membership.status === 'pending'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {membership.status === 'pending' && <Clock className="h-3 w-3" />}
                          {membership.status === 'rejected' && <XCircle className="h-3 w-3" />}
                          {membership.status === 'active'
                            ? `${membership.role} · active`
                            : membership.status}
                        </span>
                      </div>
                      {company ? (
                        <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                          {company.industry} · {company.description}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs text-slate-600">
                          {membership.status === 'pending'
                            ? 'Waiting for an active company admin to approve your membership.'
                            : 'Your membership request was declined.'}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
