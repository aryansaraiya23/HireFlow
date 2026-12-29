import { useEffect, useRef, useState } from 'react';
import { Bell, Briefcase, CheckCheck, Loader2, MailPlus, MessageSquare, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../context/SocketContext';
import type { AppNotification } from '../lib/api';

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  const {
    notifications,
    unreadNotificationCount,
    isLoadingNotifications,
    markOneNotificationRead,
    markAllRead,
    removeOneNotification,
    clearAllNotifications,
  } = useSocket();

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleNotificationClick = async (notification: AppNotification) => {
    if (!notification.isRead) {
      await markOneNotificationRead(notification.id).catch(() => undefined);
    }
    setOpen(false);
    if (notification.linkPath) {
      navigate(notification.linkPath);
    }
  };

  const handleMarkAll = async () => {
    if (unreadNotificationCount === 0 || isMarkingAll) return;
    setIsMarkingAll(true);
    try {
      await markAllRead();
    } finally {
      setIsMarkingAll(false);
    }
  };

  const handleClearAll = async () => {
    if (notifications.length === 0 || isClearingAll) return;
    setIsClearingAll(true);
    try {
      await clearAllNotifications();
    } finally {
      setIsClearingAll(false);
    }
  };

  const handleDeleteOne = async (notificationId: string) => {
    if (deletingId === notificationId) return;
    setDeletingId(notificationId);
    try {
      await removeOneNotification(notificationId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notifications"
        aria-expanded={open}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
      >
        <Bell className="h-4 w-4" />
        {unreadNotificationCount > 0 && (
          <span
            data-testid="notification-badge"
            className="absolute -top-1.5 -right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-bold text-white shadow-xs"
          >
            {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl sm:w-96">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Notifications</h3>
              <p className="text-[11px] text-slate-500">
                {unreadNotificationCount > 0
                  ? `${unreadNotificationCount} unread`
                  : 'All caught up'}
              </p>
            </div>
            <div className="flex items-center gap-1">
              {unreadNotificationCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAll()}
                  disabled={isMarkingAll || isClearingAll}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50 disabled:opacity-50"
                >
                  {isMarkingAll ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3.5 w-3.5" />
                  )}
                  Mark all read
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  disabled={isClearingAll || isMarkingAll}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                >
                  {isClearingAll ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Clear all
                </button>
              )}
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {isLoadingNotifications && notifications.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
                Loading notifications…
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto h-7 w-7 text-slate-300" />
                <p className="mt-2 text-xs font-medium text-slate-600">No notifications yet</p>
              </div>
            ) : (
              notifications.map((notif) => (
                <div
                  key={notif.id}
                  className={`flex items-start gap-3 px-4 py-3 transition hover:bg-slate-50 ${
                    notif.isRead ? 'bg-white' : 'bg-indigo-50/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleNotificationClick(notif)}
                    className="flex flex-1 items-start gap-3 text-left"
                  >
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                        notif.isRead
                          ? 'bg-slate-100 text-slate-500'
                          : 'bg-indigo-100 text-indigo-600'
                      }`}
                    >
                      {notif.type === 'application_update' ? (
                        <Briefcase className="h-4 w-4" />
                      ) : notif.type === 'job_invitation' ? (
                        <MailPlus className="h-4 w-4" />
                      ) : (
                        <MessageSquare className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate text-xs ${
                          notif.isRead
                            ? 'font-medium text-slate-700'
                            : 'font-semibold text-slate-900'
                        }`}
                      >
                        {notif.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{notif.body}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <p className="text-[10px] text-slate-400">
                          {formatRelativeTime(notif.createdAt)}
                        </p>
                        {notif.type === 'job_invitation' && notif.jobStatus === 'closed' && (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Job currently closed
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!notif.isRead && (
                      <button
                        type="button"
                        title="Mark as read"
                        aria-label="Mark notification as read"
                        onClick={(e) => {
                          e.stopPropagation();
                          void markOneNotificationRead(notif.id);
                        }}
                        className="h-2.5 w-2.5 rounded-full bg-indigo-600 transition hover:scale-125"
                      />
                    )}
                    <button
                      type="button"
                      title="Delete notification"
                      aria-label="Delete notification"
                      disabled={deletingId === notif.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteOne(notif.id);
                      }}
                      className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      {deletingId === notif.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
