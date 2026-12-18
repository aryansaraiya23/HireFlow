import { useEffect, useState } from 'react';
import { Loader2, LogOut, MapPin, Pencil, ShieldCheck, UserCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Footer } from '../../components/Footer';
import { Navbar } from '../../components/Navbar';
import { useAuth } from '../../context/AuthContext';
import { fetchMyCandidateProfile, type CandidateProfile } from '../../lib/api';

export function CandidateDashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [checkingProfile, setCheckingProfile] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const checkProfile = async () => {
      try {
        const res = await fetchMyCandidateProfile();
        if (!active) return;
        if (res.profile === null) {
          navigate('/candidate/profile?setup=1', { replace: true });
          return;
        }
        setProfile(res.profile);
      } catch (err) {
        if (!active) return;
        setProfileError(err instanceof Error ? err.message : 'Unable to check profile status.');
      } finally {
        if (active) setCheckingProfile(false);
      }
    };
    void checkProfile();
    return () => {
      active = false;
    };
  }, [navigate]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/candidate/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Navbar />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
        {checkingProfile ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            <span className="ml-2.5 text-sm font-medium text-slate-600">
              Loading candidate workspace…
            </span>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <UserCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Authenticated Candidate
                    </span>
                    <h1 className="mt-1 text-2xl font-bold text-slate-900">
                      Welcome, {user?.fullName}
                    </h1>
                    <p className="text-sm text-slate-600">{user?.email}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/companies"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    Companies
                  </Link>
                  <Link
                    to="/jobs"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
                  >
                    Browse Jobs
                  </Link>
                  <Link
                    to="/candidate/applications"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    Applications
                  </Link>
                  <Link
                    to="/candidate/profile"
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

              {profileError ? (
                <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {profileError}
                </div>
              ) : (
                profile && (
                  <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">Profile Summary</p>
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        <MapPin className="h-3.5 w-3.5" />
                        {profile.location}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm text-slate-600">{profile.summary}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {profile.skills.slice(0, 8).map((skill) => (
                        <span
                          key={skill}
                          className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
