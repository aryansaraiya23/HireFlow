import { useState } from 'react';
import { BriefcaseBusiness, LogOut, Menu, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    setMobileOpen(false);
    navigate('/', { replace: true });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5 text-slate-900">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
            <BriefcaseBusiness className="h-5 w-5" />
          </div>
          <span className="text-lg font-bold tracking-tight">HireFlow</span>
        </Link>

        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
          <a href="/#features" className="transition hover:text-slate-900">
            Capabilities
          </a>
          <a href="/#workflows" className="transition hover:text-slate-900">
            Workflows
          </a>
          {user ? (
            <>
              <Link
                to={`/${user.role}/dashboard`}
                className="font-semibold text-indigo-600 transition hover:text-indigo-700"
              >
                Dashboard
              </Link>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </>
          ) : (
            <>
              <Link to="/candidate/login" className="transition hover:text-slate-900">
                Candidate Login
              </Link>
              <Link to="/recruiter/login" className="transition hover:text-slate-900">
                Recruiter Login
              </Link>
              <Link
                to="/auth"
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
              >
                Get Started
              </Link>
            </>
          )}
        </nav>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex flex-col gap-3 text-sm font-medium text-slate-700">
            <a href="/#features" onClick={() => setMobileOpen(false)}>
              Capabilities
            </a>
            <a href="/#workflows" onClick={() => setMobileOpen(false)}>
              Workflows
            </a>
            {user ? (
              <>
                <Link
                  to={`/${user.role}/dashboard`}
                  onClick={() => setMobileOpen(false)}
                  className="font-semibold text-indigo-600"
                >
                  Dashboard
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <Link to="/candidate/login" onClick={() => setMobileOpen(false)}>
                  Candidate Login
                </Link>
                <Link to="/recruiter/login" onClick={() => setMobileOpen(false)}>
                  Recruiter Login
                </Link>
                <Link
                  to="/auth"
                  onClick={() => setMobileOpen(false)}
                  className="w-fit rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
