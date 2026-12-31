export type MessageTextSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string };

// Matches http(s):// URLs preceded by start-of-string, whitespace, or opening delimiters.
// Runs up to whitespace or obvious angle/quote delimiters; trailing punctuation is trimmed below.
const URL_PATTERN = /(^|[\s([{"'<])((https?:\/\/)[^\s<>"'`]+)/gi;

const SIMPLE_TRAILING_PUNCTUATION = /[.,!?;:'"]$/;

function countChar(value: string, char: string): number {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === char) count += 1;
  }
  return count;
}

function stripTrailingPunctuation(raw: string): string {
  let url = raw;

  while (url.length > 0) {
    if (SIMPLE_TRAILING_PUNCTUATION.test(url)) {
      url = url.slice(0, -1);
      continue;
    }

    const last = url[url.length - 1];
    if (last === ')' && countChar(url, ')') > countChar(url, '(')) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ']' && countChar(url, ']') > countChar(url, '[')) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === '}' && countChar(url, '}') > countChar(url, '{')) {
      url = url.slice(0, -1);
      continue;
    }

    break;
  }

  return url;
}

function isValidHttpUrl(candidate: string): string | null {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    const host = parsed.hostname;
    if (!host) return null;

    const isLocalhost = host.toLowerCase() === 'localhost';
    const isIpv6 = host.startsWith('[') && host.endsWith(']');
    const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
    const hasValidDomain =
      host.includes('.') &&
      !host.startsWith('.') &&
      !host.endsWith('.') &&
      host.split('.').every((label) => label.length > 0);

    if (!isLocalhost && !isIpv4 && !isIpv6 && !hasValidDomain) {
      return null;
    }

    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Splits plain message text into alternating literal text and validated http/https link segments.
 * Preserves all surrounding text, whitespace, line breaks, and stripped trailing punctuation verbatim.
 */
export function parseMessageLinks(text: string): MessageTextSegment[] {
  if (!text) return [];

  const segments: MessageTextSegment[] = [];
  let cursor = 0;

  URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = URL_PATTERN.exec(text)) !== null) {
    const prefix = match[1] ?? '';
    const rawCandidate = match[2] ?? '';
    const urlStart = match.index + prefix.length;

    const cleanCandidate = stripTrailingPunctuation(rawCandidate);
    const href = cleanCandidate.length > 0 ? isValidHttpUrl(cleanCandidate) : null;

    if (!href) {
      continue;
    }

    if (urlStart > cursor) {
      segments.push({ type: 'text', value: text.slice(cursor, urlStart) });
    }

    segments.push({ type: 'link', value: cleanCandidate, href });
    cursor = urlStart + cleanCandidate.length;
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', value: text.slice(cursor) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}
