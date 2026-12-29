import { Download, FileText, X } from 'lucide-react';
import { useEffect } from 'react';

interface ResumeViewerModalProps {
  open: boolean;
  filename: string;
  viewUrl: string;
  downloadUrl: string;
  onClose: () => void;
}

export function ResumeViewerModal({
  open,
  filename,
  viewUrl,
  downloadUrl,
  onClose,
}: ResumeViewerModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing resume ${filename}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-indigo-600" />
            <h2 className="truncate text-sm font-bold text-slate-900">{filename}</h2>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close resume viewer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="bg-amber-50 px-5 py-2 text-[11px] text-amber-800 border-b border-amber-100">
          If your browser cannot display PDFs inline (common on some mobile browsers), use{' '}
          <strong>Download PDF</strong> above.
        </div>

        <div className="flex-1 bg-slate-100">
          <iframe
            src={viewUrl}
            title={filename}
            className="h-full w-full border-0"
          />
        </div>
      </div>
    </div>
  );
}
