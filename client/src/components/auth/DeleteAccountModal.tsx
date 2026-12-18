import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  ApiClientError,
  deleteAccount,
  fetchAccountDeletionStatus,
  type AccountDeletionStatus,
} from '../../lib/api';
import { PasswordInput } from './PasswordInput';

interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
}

export function DeleteAccountModal({ open, onClose }: DeleteAccountModalProps) {
  const { user, refreshSession } = useAuth();
  const navigate = useNavigate();

  const [statusLoading, setStatusLoading] = useState(false);
  const [deletionStatus, setDeletionStatus] = useState<AccountDeletionStatus | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [transferAdminToUserId, setTransferAdminToUserId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmation('');
    setPassword('');
    setError(null);
    setStatusLoading(true);
    fetchAccountDeletionStatus()
      .then((res) => {
        setDeletionStatus(res);
        if (res.eligibleAdmins.length > 0) {
          setTransferAdminToUserId(res.eligibleAdmins[0].userId);
        } else {
          setTransferAdminToUserId('');
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to check account deletion status.');
      })
      .finally(() => {
        setStatusLoading(false);
      });
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (confirmation !== 'DELETE') {
      setError('Type DELETE in all caps to confirm account deletion.');
      return;
    }
    if (!password) {
      setError('Enter your current password.');
      return;
    }
    if (deletionStatus?.requiresAdminTransfer && !transferAdminToUserId) {
      setError('Select an active company member to transfer admin ownership to.');
      return;
    }

    setIsDeleting(true);
    try {
      await deleteAccount({
        confirmation: 'DELETE',
        password,
        transferAdminToUserId: deletionStatus?.requiresAdminTransfer
          ? transferAdminToUserId
          : undefined,
      });
      await refreshSession();
      onClose();
      navigate('/', { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to delete account right now.',
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 id="delete-account-title" className="text-lg font-bold text-slate-900">
                Delete Account
              </h2>
              <p className="text-xs text-slate-500">This action cannot be undone.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {statusLoading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-rose-600" />
            <span className="ml-2 text-sm text-slate-600">Checking account status…</span>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
            <p className="text-xs leading-relaxed text-slate-600">
              {user?.role === 'candidate'
                ? 'Deleting your candidate account immediately signs you out and permanently deletes your profile, personal details, and all submitted job applications.'
                : 'Deleting your recruiter account immediately signs you out and deactivates your credentials while preserving company jobs and candidate applications.'}
            </p>

            {deletionStatus?.requiresAdminTransfer && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                <p className="font-semibold">
                  Admin ownership transfer required ({deletionStatus.companyName})
                </p>
                <p className="mt-1 text-amber-800">
                  You are the last active admin. Choose an active member to promote to admin before
                  deleting your account:
                </p>
                <select
                  value={transferAdminToUserId}
                  onChange={(e) => setTransferAdminToUserId(e.target.value)}
                  className="mt-2 block w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {deletionStatus.eligibleAdmins.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullName} ({m.designation ?? m.email})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="delete-confirm-input"
                className="block text-sm font-medium text-slate-700"
              >
                Type <span className="font-mono font-bold text-rose-700">DELETE</span> to confirm
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder="DELETE"
                className="mt-1.5 block w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-rose-500 focus:ring-2 focus:ring-rose-100 focus:outline-none"
              />
            </div>

            <PasswordInput
              id="delete-account-password"
              label="Current password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              required
            />

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isDeleting || confirmation !== 'DELETE'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting…
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    Permanently Delete Account
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
