import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { fetchHealth, type HealthStatus } from '../lib/api';

type ConnectionState = 'checking' | 'connected' | 'offline';

export function BackendStatusBadge() {
  const [state, setState] = useState<ConnectionState>('checking');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const checkHealth = useCallback(async () => {
    setState('checking');
    setErrorMessage(null);
    try {
      const data = await fetchHealth();
      setHealth(data);
      setState('connected');
    } catch (err) {
      setHealth(null);
      setState('offline');
      setErrorMessage(err instanceof Error ? err.message : 'Unable to reach API');
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <div className="inline-flex flex-wrap items-center gap-3 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm shadow-xs">
      {state === 'checking' && (
        <>
          <Activity className="h-4 w-4 animate-pulse text-amber-500" />
          <span className="font-medium text-slate-700">Checking API connection…</span>
        </>
      )}
      {state === 'connected' && health && (
        <>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span className="font-medium text-slate-800">
            API Online ({health.service} · {health.environment})
          </span>
          <span className="text-xs text-slate-500">uptime {health.uptimeSeconds}s</span>
        </>
      )}
      {state === 'offline' && (
        <>
          <AlertCircle className="h-4 w-4 text-rose-600" />
          <span className="font-medium text-rose-700">
            API Offline{errorMessage ? `: ${errorMessage}` : ''}
          </span>
        </>
      )}
      <button
        type="button"
        onClick={() => void checkHealth()}
        aria-label="Refresh API health"
        className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-200"
      >
        <RefreshCw className={`h-3 w-3 ${state === 'checking' ? 'animate-spin' : ''}`} />
        Check
      </button>
    </div>
  );
}
