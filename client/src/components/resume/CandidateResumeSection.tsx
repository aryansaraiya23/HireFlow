import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  fetchMyResume,
  getMyResumeDownloadUrl,
  getMyResumeViewUrl,
  removeMyResume,
  uploadMyResume,
  type CandidateProfile,
  type ResumeMetadata,
} from '../../lib/api';
import { ResumeExtractionModal } from './ResumeExtractionModal';
import { ResumeViewerModal } from './ResumeViewerModal';

interface CandidateResumeSectionProps {
  currentProfile: CandidateProfile;
  onProfileUpdated: (profile: CandidateProfile) => void;
}

const MAX_RESUME_BYTES = 2 * 1024 * 1024;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CandidateResumeSection({
  currentProfile,
  onProfileUpdated,
}: CandidateResumeSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [resume, setResume] = useState<ResumeMetadata | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchMyResume();
        if (active) setResume(res.resume);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load current resume.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError(null);
    setSuccess(null);

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only PDF files (.pdf) are allowed.');
      return;
    }
    if (file.size === 0) {
      setError('Selected file is empty.');
      return;
    }
    if (file.size > MAX_RESUME_BYTES) {
      setError('Resume PDF must be 2 MB or smaller.');
      return;
    }

    setIsUploading(true);
    try {
      const result = await uploadMyResume(file);
      setResume(result.resume);
      // Never retain an extraction preview tied to a replaced resume version
      setExtractOpen(false);
      if (result.previousPreserved) {
        setSuccess(
          'Resume replaced. Your previous version was preserved for existing job applications.',
        );
      } else if (result.previousDeleted) {
        setSuccess('Resume replaced and your unused previous version was removed.');
      } else {
        setSuccess('Resume PDF uploaded successfully.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload resume PDF.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = async () => {
    if (!resume || isRemoving) return;
    setIsRemoving(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await removeMyResume();
      setResume(null);
      setConfirmRemoveOpen(false);
      setExtractOpen(false);
      setSuccess(
        result.preservedForApplications
          ? 'Current resume removed from your profile. It remains preserved for existing applications.'
          : 'Current resume permanently removed.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove resume.');
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Uploaded Resume (PDF)</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Store one private PDF resume (max 2 MB). New applications attach a snapshot of your
            current resume automatically.
          </p>
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
            aria-label="Upload resume PDF"
          />
          <button
            type="button"
            disabled={isUploading || isRemoving || isLoading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            {isUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {resume ? 'Replace PDF' : 'Upload PDF'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {isLoading ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
          Loading current resume…
        </div>
      ) : resume ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">
                {resume.originalFilename}
              </p>
              <p className="text-[11px] text-slate-500">
                {formatFileSize(resume.sizeBytes)} · Uploaded{' '}
                {new Date(resume.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setExtractOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Extract information
            </button>
            <button
              type="button"
              onClick={() => setViewerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5 text-indigo-600" />
              View resume
            </button>
            <a
              href={getMyResumeDownloadUrl()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-indigo-600" />
              Download
            </a>
            <button
              type="button"
              disabled={isRemoving || isUploading}
              onClick={() => setConfirmRemoveOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-center text-xs text-slate-500">
          No PDF resume uploaded yet. Upload a PDF (up to 2 MB) to attach it to future job
          applications.
        </div>
      )}

      {confirmRemoveOpen && resume && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Remove current resume?</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              This removes <strong>{resume.originalFilename}</strong> from your profile. If it is
              not attached to any submitted job applications, it will be permanently deleted. Any
              existing applications that already used it will remain unaffected.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => setConfirmRemoveOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => void handleRemove()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {isRemoving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Remove Resume
              </button>
            </div>
          </div>
        </div>
      )}

      {resume && (
        <>
          <ResumeViewerModal
            open={viewerOpen}
            filename={resume.originalFilename}
            viewUrl={getMyResumeViewUrl()}
            downloadUrl={getMyResumeDownloadUrl()}
            onClose={() => setViewerOpen(false)}
          />
          <ResumeExtractionModal
            open={extractOpen}
            activeResumeId={resume.id}
            activeResumeFilename={resume.originalFilename}
            currentProfile={currentProfile}
            onClose={() => setExtractOpen(false)}
            onSaved={(updated, changedFields) => {
              onProfileUpdated(updated);
              setError(null);
              setSuccess(
                changedFields.length > 0
                  ? `Saved extracted suggestions for: ${changedFields.join(', ')}.`
                  : 'No new changes were needed — all selected items were already present in your profile.',
              );
            }}
            onStaleVersion={(msg) => {
              setError(msg);
              void fetchMyResume()
                .then((res) => setResume(res.resume))
                .catch(() => undefined);
            }}
          />
        </>
      )}
    </section>
  );
}
