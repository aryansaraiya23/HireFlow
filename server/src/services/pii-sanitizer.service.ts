export const MAX_GEMINI_INPUT_CHARS = 20_000;

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()"',;]+/gi;
const PROFILE_LINK_RE =
  /\b(?:linkedin\.com|github\.com|gitlab\.com|bitbucket\.org|twitter\.com|x\.com|medium\.com|behance\.net|dribbble\.com)\/[^\s<>()"',;]+/gi;

// Matches phone numbers with at least 7 digits while avoiding 4-digit year ranges like "2020 - 2024"
const PHONE_RE =
  /(?<![a-zA-Z0-9])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,5}[\s.-]\d{3,5}(?:[\s.-]\d{1,4})?(?![a-zA-Z0-9])|(?<!\d)\+\d{7,15}(?!\d)|(?<!\d)\d{10,12}(?!\d)/g;

const LABELED_ADDRESS_RE =
  /^\s*(?:address|home\s+address|permanent\s+address|residential\s+address|mailing\s+address|residence|street)\s*[:\-]\s*.+$/gim;

const STREET_ADDRESS_LINE_RE =
  /^\s*\d{1,5}[A-Za-z]?(?:[\s,/-]+[A-Za-z0-9.'-]+){1,5}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Lane|Ln\.?|Drive|Dr\.?|Court|Ct\.?|Circle|Cir\.?|Parkway|Pkwy\.?|Way|Apt\.?|Apartment|Suite|Ste\.?|Floor|Fl\.?|Sector|Block|Nagar|Colony|Marg)\b.*$/gim;

const PIN_OR_ZIP_LINE_RE =
  /^\s*(?=.*(?:,|street|st\.?|road|rd\.?|ave|sector|nagar|apt|suite|floor|flat|house))(?=.*\b(?:\d{5}(?:-\d{4})?|\d{6})\b).{10,140}$/gim;

// Words that must never be mistaken for a person's name in header-line redaction
const NON_NAME_HEADER_TERMS = new Set([
  'summary',
  'profile',
  'objective',
  'about',
  'skills',
  'technical',
  'experience',
  'employment',
  'education',
  'qualifications',
  'projects',
  'certifications',
  'achievements',
  'awards',
  'languages',
  'resume',
  'curriculum',
  'vitae',
  'cv',
  'engineer',
  'developer',
  'architect',
  'manager',
  'analyst',
  'scientist',
  'designer',
  'consultant',
  'specialist',
  'software',
  'senior',
  'junior',
  'lead',
  'staff',
  'principal',
  'full',
  'stack',
  'frontend',
  'backend',
  'data',
  'cloud',
  'devops',
  'product',
  'research',
  'intern',
  'director',
  'president',
  'associate',
  'contact',
  'email',
  'phone',
  'mobile',
  'linkedin',
  'github',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function redactKnownName(text: string, fullName: string | null | undefined): string {
  if (!fullName) return text;
  const trimmed = fullName.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2) return text;

  let result = text;

  // 1. Always redact the full known name (case-insensitive, word boundary)
  const fullNamePattern = new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'gi');
  result = result.replace(fullNamePattern, '[NAME]');

  // 2. Redact individual name parts (>= 3 chars) conservatively:
  //    skip common resume/role/tech tokens so legitimate skills or titles stay intact.
  const parts = trimmed.split(' ').filter((p) => {
    const lower = p.toLowerCase();
    return p.length >= 3 && !NON_NAME_HEADER_TERMS.has(lower);
  });

  // Only strip individual parts on the header region (first 4 non-empty lines)
  // to avoid deleting employers or words that happen to share a first/last name.
  if (parts.length > 0) {
    const lines = result.split(/\r?\n/);
    let nonEmptySeen = 0;
    for (let i = 0; i < lines.length && nonEmptySeen < 4; i++) {
      if (lines[i].trim().length === 0) continue;
      nonEmptySeen += 1;
      for (const part of parts) {
        const partRe = new RegExp(`\\b${escapeRegExp(part)}\\b`, 'gi');
        lines[i] = lines[i].replace(partRe, '[NAME]');
      }
    }
    result = lines.join('\n');
  }

  return result;
}

function redactHeaderNameLine(text: string): string {
  const lines = text.split(/\r?\n/);
  let nonEmptySeen = 0;

  for (let i = 0; i < lines.length && nonEmptySeen < 2; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    nonEmptySeen += 1;

    // Conservative check: standalone 2-4 capitalized/uppercase words, no digits, no punctuation
    const tokens = trimmed.split(/\s+/);
    if (tokens.length < 2 || tokens.length > 4) continue;
    if (/[\d@:/|•,;]/.test(trimmed)) continue;

    const allLookLikeNameTokens = tokens.every((tok) => {
      if (NON_NAME_HEADER_TERMS.has(tok.toLowerCase())) return false;
      return /^[A-Z][a-zA-Z.'-]{1,24}$/.test(tok) || /^[A-Z]{2,24}$/.test(tok);
    });

    if (allLookLikeNameTokens) {
      lines[i] = '[NAME]';
    }
  }

  return lines.join('\n');
}

/**
 * Strips directly identifiable personal information (name, email, phone, URLs,
 * and recognizable physical addresses) before sending extracted text to Gemini.
 * Does NOT log input or output.
 */
export function sanitizeResumeTextForLlm(
  rawText: string,
  knownCandidateName?: string | null,
): string {
  let text = rawText.replace(/\u0000/g, '').replace(/\r\n/g, '\n');

  // Redact contact info and links first
  text = text.replace(EMAIL_RE, '[EMAIL]');
  text = text.replace(URL_RE, '[URL]');
  text = text.replace(PROFILE_LINK_RE, '[URL]');
  text = text.replace(LABELED_ADDRESS_RE, '[ADDRESS]');
  text = text.replace(STREET_ADDRESS_LINE_RE, '[ADDRESS]');
  text = text.replace(PIN_OR_ZIP_LINE_RE, '[ADDRESS]');
  text = text.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    // Preserve short numeric ranges (e.g., 2020-2024 has 8 digits with 4-4 pattern)
    if (/^\d{4}[\s.-]\d{4}$/.test(match.trim())) {
      const [a, b] = match.trim().split(/[\s.-]/).map(Number);
      if (a >= 1950 && a <= 2099 && b >= 1950 && b <= 2099) {
        return match;
      }
    }
    return digits.length >= 7 ? '[PHONE]' : match;
  });

  // Redact candidate name conservatively
  text = redactKnownName(text, knownCandidateName);
  text = redactHeaderNameLine(text);

  // Collapse excessive blank lines and cap length before sending externally
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > MAX_GEMINI_INPUT_CHARS) {
    text = text.slice(0, MAX_GEMINI_INPUT_CHARS);
  }

  return text;
}
