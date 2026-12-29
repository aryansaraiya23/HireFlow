import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  extractMyResume,
  saveProfileResumeSuggestions,
  type CandidateProfile,
  type EducationEntry,
  type ExperienceEntry,
  type ExtractionFallbackReason,
  type ExtractionProcessingMode,
  type ResumeExtractionResult,
} from '../../lib/api';
import {
  mergeEducationEntries,
  mergeExperienceEntries,
  mergeSkills,
  type MergeOperation,
} from '../../lib/resumeMerge';

interface ResumeExtractionModalProps {
  open: boolean;
  activeResumeId: string;
  activeResumeFilename: string;
  currentProfile: CandidateProfile;
  onClose: () => void;
  onSaved: (updatedProfile: CandidateProfile, changedFields: string[]) => void;
  onStaleVersion: (message: string) => void;
}

type ModalStage = 'choose' | 'extracting' | 'preview' | 'error' | 'stale';

interface SelectableEntry<T> {
  selected: boolean;
  entry: T;
}

const FALLBACK_LABELS: Record<ExtractionFallbackReason, string> = {
  missing_api_key: 'Gemini API key is not configured on this server',
  quota_exceeded: 'Gemini Free Tier quota is temporarily exhausted',
  model_unavailable: 'Configured Gemini model is currently unavailable',
  timeout: 'Gemini request timed out',
  provider_error: 'Gemini returned an unexpected error',
  invalid_response: 'Gemini output failed validation',
};

export function ResumeExtractionModal({
  open,
  activeResumeId,
  activeResumeFilename,
  currentProfile,
  onClose,
  onSaved,
  onStaleVersion,
}: ResumeExtractionModalProps) {
  const [stage, setStage] = useState<ModalStage>('choose');
  const [chosenMode, setChosenMode] = useState<ExtractionProcessingMode>('gemini');
  const [geminiConsent, setGeminiConsent] = useState(false);
  const [result, setResult] = useState<ResumeExtractionResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Field selection & operations (Summary is Replace-only; others default to Add to existing)
  const [selectSummary, setSelectSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState('');

  const [selectSkills, setSelectSkills] = useState(false);
  const [skillsOp, setSkillsOp] = useState<MergeOperation>('append');
  const [skillsDraft, setSkillsDraft] = useState<string[]>([]);
  const [newSkillInput, setNewSkillInput] = useState('');

  const [selectExperience, setSelectExperience] = useState(false);
  const [experienceOp, setExperienceOp] = useState<MergeOperation>('append');
  const [experienceDraft, setExperienceDraft] = useState<SelectableEntry<ExperienceEntry>[]>([]);

  const [selectEducation, setSelectEducation] = useState(false);
  const [educationOp, setEducationOp] = useState<MergeOperation>('append');
  const [educationDraft, setEducationDraft] = useState<SelectableEntry<EducationEntry>[]>([]);

  // If the candidate's current resume changes while preview is open, immediately invalidate!
  useEffect(() => {
    if (!open) return;
    if (result && result.resumeVersionId !== activeResumeId) {
      setResult(null);
      setStage('stale');
      setErrorMessage(
        'Your current resume changed while this preview was open. Suggestions were discarded — please re-run extraction on your latest resume.',
      );
    }
  }, [open, activeResumeId, result]);

  useEffect(() => {
    if (!open) return;
    setStage('choose');
    setGeminiConsent(false);
    setResult(null);
    setErrorMessage(null);
    setErrorCode(null);
    setSaveError(null);
  }, [open]);

  if (!open) return null;

  const hydratePreview = (res: ResumeExtractionResult) => {
    const { suggestions } = res;
    setSummaryDraft(suggestions.summary);
    setSelectSummary(suggestions.summary.trim().length >= 10);

    setSkillsDraft(suggestions.skills);
    setSkillsOp('append');
    setSelectSkills(suggestions.skills.length > 0);
    setNewSkillInput('');

    setExperienceDraft(suggestions.experience.map((entry) => ({ selected: true, entry: { ...entry } })));
    setExperienceOp('append');
    setSelectExperience(suggestions.experience.length > 0);

    setEducationDraft(suggestions.education.map((entry) => ({ selected: true, entry: { ...entry } })));
    setEducationOp('append');
    setSelectEducation(suggestions.education.length > 0);
  };

  const runExtraction = async (mode: ExtractionProcessingMode) => {
    if (mode === 'gemini' && !geminiConsent) {
      setErrorMessage('Please confirm the Gemini Free Tier consent checkbox before proceeding.');
      return;
    }

    setChosenMode(mode);
    setStage('extracting');
    setErrorMessage(null);
    setErrorCode(null);
    setSaveError(null);

    try {
      const res = await extractMyResume({
        processingMode: mode,
        ...(mode === 'gemini' ? { geminiConsentAccepted: true } : {}),
      });
      setResult(res);
      hydratePreview(res);
      setStage('preview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to extract information from resume.';
      const code = err instanceof ApiClientError ? err.code : null;
      setErrorCode(code);
      setErrorMessage(msg);
      if (code === 'STALE_RESUME_VERSION') {
        setStage('stale');
        onStaleVersion(msg);
      } else {
        setStage('error');
      }
    }
  };

  const hasAnyUsefulSuggestion =
    Boolean(result) &&
    (result!.suggestions.summary.trim().length > 0 ||
      result!.suggestions.skills.length > 0 ||
      result!.suggestions.experience.length > 0 ||
      result!.suggestions.education.length > 0);

  const selectedExpEntries = experienceDraft.filter((i) => i.selected).map((i) => i.entry);
  const selectedEduEntries = educationDraft.filter((i) => i.selected).map((i) => i.entry);

  const skillsMergePreview = mergeSkills(currentProfile.skills, skillsDraft, skillsOp);
  const expMergePreview = mergeExperienceEntries(
    currentProfile.experience,
    selectedExpEntries,
    experienceOp,
  );
  const eduMergePreview = mergeEducationEntries(
    currentProfile.education,
    selectedEduEntries,
    educationOp,
  );

  const nothingSelectedToSave =
    !selectSummary && !selectSkills && !selectExperience && !selectEducation;

  const handleSaveSelected = async () => {
    if (!result || isSaving || nothingSelectedToSave) return;
    if (result.resumeVersionId !== activeResumeId) {
      setStage('stale');
      setErrorMessage(
        'Your current resume changed. Please re-run extraction before saving suggestions.',
      );
      return;
    }

    setSaveError(null);
    const resumeSuggestions: {
      summary?: { operation: 'replace'; value: string };
      skills?: { operation: 'replace' | 'append'; value: string[] };
      experience?: { operation: 'replace' | 'append'; value: ExperienceEntry[] };
      education?: { operation: 'replace' | 'append'; value: EducationEntry[] };
    } = {};

    if (selectSummary) {
      if (summaryDraft.trim().length < 10) {
        setSaveError('Summary must be at least 10 characters (or uncheck Summary to skip it).');
        return;
      }
      resumeSuggestions.summary = { operation: 'replace', value: summaryDraft.trim() };
    }

    if (selectSkills) {
      if (skillsDraft.length === 0) {
        setSaveError('Add at least one skill (or uncheck Skills to skip it).');
        return;
      }
      resumeSuggestions.skills = { operation: skillsOp, value: skillsDraft };
    }

    if (selectExperience) {
      if (selectedExpEntries.length === 0 && experienceOp === 'append') {
        setSaveError('Select at least one experience entry (or uncheck Experience to skip it).');
        return;
      }
      resumeSuggestions.experience = { operation: experienceOp, value: selectedExpEntries };
    }

    if (selectEducation) {
      if (selectedEduEntries.length === 0 && educationOp === 'append') {
        setSaveError('Select at least one education entry (or uncheck Education to skip it).');
        return;
      }
      resumeSuggestions.education = { operation: educationOp, value: selectedEduEntries };
    }

    setIsSaving(true);
    try {
      const saved = await saveProfileResumeSuggestions({
        expectedResumeVersionId: result.resumeVersionId,
        resumeSuggestions,
      });
      onSaved(saved.profile, saved.changedFields);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save selected suggestions.';
      if (err instanceof ApiClientError && err.code === 'STALE_RESUME_VERSION') {
        setResult(null);
        setStage('stale');
        setErrorMessage(msg);
        onStaleVersion(msg);
      } else {
        setSaveError(msg);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddSkill = () => {
    const cleaned = newSkillInput.trim();
    if (!cleaned) return;
    if (!skillsDraft.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillsDraft((prev) => [...prev, cleaned]);
    }
    setNewSkillInput('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Extract profile information from resume"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4 backdrop-blur-xs"
      onClick={() => {
        if (stage !== 'extracting' && !isSaving) onClose();
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">Extract Profile Information</h2>
            <p className="truncate text-xs text-slate-500">
              Source PDF: <span className="font-medium text-slate-700">{activeResumeFilename}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={stage === 'extracting' || isSaving}
            onClick={onClose}
            aria-label="Close extraction modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {stage === 'choose' && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                Choose how you want to extract suggested profile fields (<strong>Summary</strong>,{' '}
                <strong>Skills</strong>, <strong>Experience</strong>, and <strong>Education</strong>
                ) from your current resume PDF. Nothing is saved to your profile until you review
                and explicitly click Save.
              </p>

              {/* Option 1: Gemini AI with explicit disclosure & consent checkbox */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-indigo-950">
                  <Sparkles className="h-4 w-4 text-indigo-600" />
                  Option 1: Google Gemini AI (Free Tier)
                </div>
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <p className="leading-relaxed">
                    <strong>Privacy disclosure:</strong> Before sending text externally, HireFlow
                    redacts detected personal identifiers (name, email, phone, URLs, and addresses).
                    The remaining resume content is sent to{' '}
                    <strong>Google&apos;s Gemini API Free Tier</strong>, where submitted content may
                    be used by Google to improve its products.
                  </p>
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={geminiConsent}
                    onChange={(e) => setGeminiConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    I understand and explicitly consent to sending my redacted resume text to Google
                    Gemini API Free Tier for extraction.
                  </span>
                </label>
                <button
                  type="button"
                  disabled={!geminiConsent}
                  onClick={() => void runExtraction('gemini')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Extract with Gemini AI
                </button>
              </div>

              {/* Option 2: Local deterministic parser (no external transfer) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Cpu className="h-4 w-4 text-slate-600" />
                  Option 2: Local Deterministic Extraction (No External AI)
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  Runs entirely on HireFlow&apos;s server using rule-based heading and date parsing.
                  No resume text leaves HireFlow and no Gemini consent is required. Results may be
                  more limited for unstructured resumes.
                </p>
                <button
                  type="button"
                  onClick={() => void runExtraction('deterministic')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  Extract Locally (No AI)
                </button>
              </div>
            </div>
          )}

          {stage === 'extracting' && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {chosenMode === 'gemini'
                  ? 'Parsing PDF and extracting fields with Gemini AI…'
                  : 'Parsing PDF locally with deterministic rules…'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                PDF text is extracted in an isolated worker thread. Do not replace or remove your
                resume while this runs.
              </p>
            </div>
          )}

          {(stage === 'error' || stage === 'stale') && (
            <div className="space-y-4">
              <div
                className={`flex items-start gap-2.5 rounded-xl border p-4 text-xs ${
                  stage === 'stale'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    {stage === 'stale'
                      ? 'Resume Changed — Preview Discarded'
                      : errorCode === 'RATE_LIMITED'
                        ? 'Rate Limit Reached'
                        : errorCode === 'EXTRACTION_IN_PROGRESS'
                          ? 'Extraction Already In Progress'
                          : 'Extraction Failed'}
                  </p>
                  <p className="mt-1">{errorMessage}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setErrorCode(null);
                    setStage('choose');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {stage === 'stale' ? 'Extract from Current Resume' : 'Try Again'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>
          )}

          {stage === 'preview' && result && (
            <div className="space-y-5">
              {/* Source badge & privacy / fallback notice */}
              <div
                className={`rounded-xl border p-3.5 text-xs ${
                  result.source === 'gemini'
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      result.source === 'gemini'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-700 text-white'
                    }`}
                  >
                    {result.source === 'gemini' ? (
                      <>
                        <Sparkles className="h-3 w-3" />
                        Extracted with Gemini ({result.modelUsed})
                      </>
                    ) : (
                      <>
                        <Cpu className="h-3 w-3" />
                        Extracted locally (deterministic)
                      </>
                    )}
                  </span>
                  {result.fallbackReason && (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-900">
                      Fallback used: {FALLBACK_LABELS[result.fallbackReason]}
                    </span>
                  )}
                  {result.geminiRequestSent && result.source === 'deterministic' && (
                    <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950">
                      Redacted text was sent to Gemini
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed opacity-90">
                  {result.privacyNotice.disclosure}
                </p>
              </div>

              {result.warnings && result.warnings.messages.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Some extracted content was shortened or omitted — please review before saving
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                      {result.warnings.messages.map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {!hasAnyUsefulSuggestion && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-semibold">No useful information detected</p>
                    <p className="mt-0.5">
                      No profile fields were confidently extracted from this PDF. Your saved profile
                      remains completely unchanged.
                    </p>
                  </div>
                </div>
              )}

              {saveError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              {/* 1. Summary (Replace-only) */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={selectSummary}
                      disabled={result.suggestions.summary.trim().length === 0 && !selectSummary}
                      onChange={(e) => setSelectSummary(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Summary
                  </label>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                    Operation: Replace only
                  </span>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                  <strong className="text-slate-700">Currently saved:</strong>{' '}
                  {currentProfile.summary || 'None'}
                </div>
                <textarea
                  value={summaryDraft}
                  onChange={(e) => setSummaryDraft(e.target.value)}
                  rows={3}
                  disabled={!selectSummary}
                  placeholder="No summary extracted — leave unchecked to keep your saved summary."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                />
              </div>

              {/* 2. Skills (Add to existing default / Replace) */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={selectSkills}
                      disabled={skillsDraft.length === 0 && !selectSkills}
                      onChange={(e) => setSelectSkills(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Skills ({skillsDraft.length} suggested)
                  </label>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="skills-op"
                        checked={skillsOp === 'append'}
                        onChange={() => setSkillsOp('append')}
                      />
                      Add to existing
                    </label>
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="skills-op"
                        checked={skillsOp === 'replace'}
                        onChange={() => setSkillsOp('replace')}
                      />
                      Replace
                    </label>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                  <strong className="text-slate-700">Currently saved:</strong>{' '}
                  {currentProfile.skills.join(', ') || 'None'}
                </div>
                {skillsDraft.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {skillsDraft.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700"
                      >
                        {skill}
                        <button
                          type="button"
                          aria-label={`Remove skill ${skill}`}
                          onClick={() =>
                            setSkillsDraft((prev) => prev.filter((item) => item !== skill))
                          }
                          className="text-indigo-500 hover:text-indigo-800"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {selectSkills && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newSkillInput}
                      onChange={(e) => setNewSkillInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSkill();
                        }
                      }}
                      placeholder="Add a skill to this suggestion…"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddSkill}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  </div>
                )}
                {selectSkills && skillsOp === 'append' && skillsMergePreview.skippedDuplicates > 0 && (
                  <p className="text-[11px] text-slate-500">
                    {skillsMergePreview.skippedDuplicates} exact duplicate skill(s) will be skipped
                    case-insensitively.
                  </p>
                )}
              </div>

              {/* 3. Experience (Add to existing default / Replace) */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={selectExperience}
                      disabled={experienceDraft.length === 0 && !selectExperience}
                      onChange={(e) => setSelectExperience(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Experience ({selectedExpEntries.length}/{experienceDraft.length} selected)
                  </label>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="exp-op"
                        checked={experienceOp === 'append'}
                        onChange={() => setExperienceOp('append')}
                      />
                      Add to existing
                    </label>
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="exp-op"
                        checked={experienceOp === 'replace'}
                        onChange={() => setExperienceOp('replace')}
                      />
                      Replace
                    </label>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                  <strong className="text-slate-700">Currently saved:</strong>{' '}
                  {currentProfile.experience.length === 0
                    ? 'None'
                    : currentProfile.experience
                        .map((e) => `${e.title} @ ${e.company} (${e.startDate})`)
                        .join('; ')}
                </div>
                {experienceDraft.map((item, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setExperienceDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, selected: e.target.checked } : row,
                              ),
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                        />
                        Entry #{idx + 1}
                      </label>
                      <button
                        type="button"
                        aria-label={`Remove experience entry ${idx + 1}`}
                        onClick={() =>
                          setExperienceDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={item.entry.title}
                        placeholder="Title"
                        onChange={(e) =>
                          setExperienceDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, title: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={item.entry.company}
                        placeholder="Company"
                        onChange={(e) =>
                          setExperienceDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, company: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={item.entry.startDate}
                        placeholder="Start date"
                        onChange={(e) =>
                          setExperienceDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, startDate: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={item.entry.endDate ?? ''}
                        placeholder="End date (optional)"
                        onChange={(e) =>
                          setExperienceDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, endDate: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={item.entry.description ?? ''}
                      placeholder="Description (optional)"
                      onChange={(e) =>
                        setExperienceDraft((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, entry: { ...row.entry, description: e.target.value } }
                              : row,
                          ),
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
                {selectExperience &&
                  experienceOp === 'append' &&
                  expMergePreview.skippedDuplicates > 0 && (
                    <p className="text-[11px] text-slate-500">
                      {expMergePreview.skippedDuplicates} exact duplicate experience entry(s) will
                      be skipped.
                    </p>
                  )}
              </div>

              {/* 4. Education (Add to existing default / Replace) */}
              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-900">
                    <input
                      type="checkbox"
                      checked={selectEducation}
                      disabled={educationDraft.length === 0 && !selectEducation}
                      onChange={(e) => setSelectEducation(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Education ({selectedEduEntries.length}/{educationDraft.length} selected)
                  </label>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="edu-op"
                        checked={educationOp === 'append'}
                        onChange={() => setEducationOp('append')}
                      />
                      Add to existing
                    </label>
                    <label className="flex items-center gap-1">
                      <input
                        type="radio"
                        name="edu-op"
                        checked={educationOp === 'replace'}
                        onChange={() => setEducationOp('replace')}
                      />
                      Replace
                    </label>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                  <strong className="text-slate-700">Currently saved:</strong>{' '}
                  {currentProfile.education.length === 0
                    ? 'None'
                    : currentProfile.education
                        .map((e) => `${e.degree} @ ${e.institution} (${e.startYear})`)
                        .join('; ')}
                </div>
                {educationDraft.map((item, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            setEducationDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, selected: e.target.checked } : row,
                              ),
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                        />
                        Entry #{idx + 1}
                      </label>
                      <button
                        type="button"
                        aria-label={`Remove education entry ${idx + 1}`}
                        onClick={() =>
                          setEducationDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={item.entry.institution}
                        placeholder="Institution"
                        onChange={(e) =>
                          setEducationDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, institution: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={item.entry.degree}
                        placeholder="Degree"
                        onChange={(e) =>
                          setEducationDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, degree: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        value={item.entry.fieldOfStudy ?? ''}
                        placeholder="Field of study (optional)"
                        onChange={(e) =>
                          setEducationDraft((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, entry: { ...row.entry, fieldOfStudy: e.target.value } }
                                : row,
                            ),
                          )
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={item.entry.startYear}
                          placeholder="Start year"
                          onChange={(e) =>
                            setEducationDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, entry: { ...row.entry, startYear: e.target.value } }
                                  : row,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          value={item.entry.endYear ?? ''}
                          placeholder="End year"
                          onChange={(e) =>
                            setEducationDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, entry: { ...row.entry, endYear: e.target.value } }
                                  : row,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                ))}
                {selectEducation &&
                  educationOp === 'append' &&
                  eduMergePreview.skippedDuplicates > 0 && (
                    <p className="text-[11px] text-slate-500">
                      {eduMergePreview.skippedDuplicates} exact duplicate education entry(s) will
                      be skipped.
                    </p>
                  )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {stage === 'preview' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
            <p className="text-[11px] text-slate-500">
              Unselected fields will remain completely unchanged.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving || nothingSelectedToSave}
                onClick={() => void handleSaveSelected()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Save Selected Changes
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
