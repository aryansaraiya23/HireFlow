import { useEffect, useState } from 'react';
import { BriefcaseBusiness, LogOut, Menu, MessageSquare, X } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { NotificationBell } from './NotificationBell';

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, logout } = useAuth();
  const { unreadMessageCount } = useSocket();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (location.pathname === '/' && location.hash) {
      const targetId = location.hash.slice(1);
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
      }
    }
  }, [location.pathname, location.hash]);

  const handleLogout = async () => {
    await logout();
    setMobileOpen(false);
    navigate('/', { replace: true });
  };

  const navLinkClass = (isActive: boolean) =>
    isActive
      ? 'font-semibold text-indigo-600 transition hover:text-indigo-700'
      : 'text-slate-600 transition hover:text-slate-900';

  const isCapabilitiesActive = location.pathname === '/' && location.hash === '#features';
  const isWorkflowsActive = location.pathname === '/' && location.hash === '#workflows';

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
          <Link to="/#features" className={navLinkClass(isCapabilitiesActive)}>
            Capabilities
          </Link>
          <Link to="/#workflows" className={navLinkClass(isWorkflowsActive)}>
            Workflows
          </Link>
          {user ? (
            <>
              <Link
                to={`/${user.role}/dashboard`}
                className={navLinkClass(location.pathname === `/${user.role}/dashboard`)}
              >
                Dashboard
              </Link>
              <Link
                to={`/${user.role}/profile`}
                className={navLinkClass(location.pathname === `/${user.role}/profile`)}
              >
                Profile
              </Link>
              {user.role === 'candidate' && (
                <>
                  <Link
                    to="/companies"
                    className={navLinkClass(location.pathname.startsWith('/companies'))}
                  >
                    Companies
                  </Link>
                  <Link
                    to="/jobs"
                    className={navLinkClass(location.pathname.startsWith('/jobs'))}
                  >
                    Jobs
                  </Link>
                  <Link
                    to="/candidate/applications"
                    className={navLinkClass(location.pathname === '/candidate/applications')}
                  >
                    Applications
                  </Link>
                  <Link
                    to="/candidate/invitations"
                    className={navLinkClass(location.pathname === '/candidate/invitations')}
                  >
                    Invitations
                  </Link>
                </>
              )}
              {user.role === 'recruiter' && (
                <>
                  <Link
                    to="/recruiter/company"
                    className={navLinkClass(location.pathname === '/recruiter/company')}
                  >
                    Company
                  </Link>
                  <Link
                    to="/recruiter/jobs"
                    className={navLinkClass(location.pathname.startsWith('/recruiter/jobs'))}
                  >
                    Jobs
                  </Link>
                  <Link
                    to="/recruiter/candidates"
                    className={navLinkClass(location.pathname === '/recruiter/candidates')}
                  >
                    Discover
                  </Link>
                </>
              )}
              <Link
                to="/messages"
                className={`inline-flex items-center gap-1.5 ${navLinkClass(
                  location.pathname.startsWith('/messages'),
                )}`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Messages
                {unreadMessageCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {unreadMessageCount > 99 ? '99+' : unreadMessageCount}
                  </span>
                )}
              </Link>
              <NotificationBell />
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
              <Link
                to="/candidate/login"
                className={navLinkClass(location.pathname === '/candidate/login')}
              >
                Candidate Login
              </Link>
              <Link
                to="/recruiter/login"
                className={navLinkClass(location.pathname === '/recruiter/login')}
              >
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

        <div className="flex items-center gap-2 md:hidden">
          {user && <NotificationBell />}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex flex-col gap-3 text-sm font-medium text-slate-700">
            <Link
              to="/#features"
              onClick={() => setMobileOpen(false)}
              className={navLinkClass(isCapabilitiesActive)}
            >
              Capabilities
            </Link>
            <Link
              to="/#workflows"
              onClick={() => setMobileOpen(false)}
              className={navLinkClass(isWorkflowsActive)}
            >
              Workflows
            </Link>
            {user ? (
              <>
                <Link
                  to={`/${user.role}/dashboard`}
                  onClick={() => setMobileOpen(false)}
                  className={navLinkClass(location.pathname === `/${user.role}/dashboard`)}
                >
                  Dashboard
                </Link>
                <Link
                  to={`/${user.role}/profile`}
                  onClick={() => setMobileOpen(false)}
                  className={navLinkClass(location.pathname === `/${user.role}/profile`)}
                >
                  Profile
                </Link>
                {user.role === 'candidate' && (
                  <>
                    <Link
                      to="/companies"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname.startsWith('/companies'))}
                    >
                      Companies
                    </Link>
                    <Link
                      to="/jobs"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname.startsWith('/jobs'))}
                    >
                      Jobs
                    </Link>
                    <Link
                      to="/candidate/applications"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname === '/candidate/applications')}
                    >
                      Applications
                    </Link>
                    <Link
                      to="/candidate/invitations"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname === '/candidate/invitations')}
                    >
                      Invitations
                    </Link>
                  </>
                )}
                {user.role === 'recruiter' && (
                  <>
                    <Link
                      to="/recruiter/company"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname === '/recruiter/company')}
                    >
                      Company
                    </Link>
                    <Link
                      to="/recruiter/jobs"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname.startsWith('/recruiter/jobs'))}
                    >
                      Jobs
                    </Link>
                    <Link
                      to="/recruiter/candidates"
                      onClick={() => setMobileOpen(false)}
                      className={navLinkClass(location.pathname === '/recruiter/candidates')}
                    >
                      Discover
                    </Link>
                  </>
                )}
                <Link
                  to="/messages"
                  onClick={() => setMobileOpen(false)}
                  className={`inline-flex items-center gap-2 ${navLinkClass(
                    location.pathname.startsWith('/messages'),
                  )}`}
                >
                  <span>Messages</span>
                  {unreadMessageCount > 0 && (
                    <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {unreadMessageCount > 99 ? '99+' : unreadMessageCount}
                    </span>
                  )}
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
                <Link
                  to="/candidate/login"
                  onClick={() => setMobileOpen(false)}
                  className={navLinkClass(location.pathname === '/candidate/login')}
                >
                  Candidate Login
                </Link>
                <Link
                  to="/recruiter/login"
                  onClick={() => setMobileOpen(false)}
                  className={navLinkClass(location.pathname === '/recruiter/login')}
                >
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
