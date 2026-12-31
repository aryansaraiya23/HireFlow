import { describe, expect, it } from 'vitest';
import { parseMessageLinks, type MessageTextSegment } from '../../client/src/lib/linkify.js';

function reconstruct(segments: MessageTextSegment[]): string {
  return segments.map((s) => s.value).join('');
}

function getLinks(text: string): Array<{ value: string; href: string }> {
  return parseMessageLinks(text)
    .filter((s): s is Extract<MessageTextSegment, { type: 'link' }> => s.type === 'link')
    .map(({ value, href }) => ({ value, href }));
}

describe('parseMessageLinks', () => {
  it('handles empty and ordinary text without false positives', () => {
    expect(parseMessageLinks('')).toEqual([]);

    const ordinaryInputs = [
      'Hello, let us schedule an interview tomorrow at 10:30am.',
      'We use Node.js, React, and PostgreSQL in production.',
      'Contact example.com or email hr@example.com for details.',
      'Ratio is 3/4 and version is 2.1.0.',
    ];

    for (const input of ordinaryInputs) {
      const segments = parseMessageLinks(input);
      expect(segments).toEqual([{ type: 'text', value: input }]);
      expect(reconstruct(segments)).toBe(input);
    }
  });

  it('detects URL-only messages for http and https including localhost', () => {
    const httpsUrl = 'https://hireflow.example.com/jobs/123';
    expect(parseMessageLinks(httpsUrl)).toEqual([
      { type: 'link', value: httpsUrl, href: httpsUrl },
    ]);

    const httpUrl = 'http://example.org/docs';
    expect(parseMessageLinks(httpUrl)).toEqual([
      { type: 'link', value: httpUrl, href: httpUrl },
    ]);

    const localUrl = 'http://localhost:5173/messages?tab=all';
    expect(parseMessageLinks(localUrl)).toEqual([
      { type: 'link', value: localUrl, href: localUrl },
    ]);
  });

  it('detects URLs embedded in normal text and preserves surrounding text', () => {
    const input = 'Please join via https://meet.example.com/abc-def before 2pm.';
    const segments = parseMessageLinks(input);
    expect(segments).toEqual([
      { type: 'text', value: 'Please join via ' },
      { type: 'link', value: 'https://meet.example.com/abc-def', href: 'https://meet.example.com/abc-def' },
      { type: 'text', value: ' before 2pm.' },
    ]);
    expect(reconstruct(segments)).toBe(input);
  });

  it('detects multiple URLs in a single message', () => {
    const input = 'Repo: https://github.com/org/repo and docs at http://docs.example.com/guide!';
    const links = getLinks(input);
    expect(links).toEqual([
      { value: 'https://github.com/org/repo', href: 'https://github.com/org/repo' },
      { value: 'http://docs.example.com/guide', href: 'http://docs.example.com/guide' },
    ]);
    expect(reconstruct(parseMessageLinks(input))).toBe(input);
  });

  it('preserves query parameters, fragments, and balanced parentheses', () => {
    const queryUrl = 'https://example.com/search?q=engineer&sort=date#results';
    const wikiUrl = 'https://en.wikipedia.org/wiki/Function_(mathematics)';
    const input = `See ${queryUrl} and (${wikiUrl}).`;

    const links = getLinks(input);
    expect(links).toEqual([
      { value: queryUrl, href: queryUrl },
      { value: wikiUrl, href: wikiUrl },
    ]);
    expect(reconstruct(parseMessageLinks(input))).toBe(input);
  });

  it('excludes trailing punctuation and unmatched closing brackets', () => {
    const cases: Array<[string, string]> = [
      ['Check https://example.com.', 'https://example.com'],
      ['Visit https://example.com, then reply.', 'https://example.com'],
      ['Go to https://example.com!', 'https://example.com'],
      ['Is it https://example.com?', 'https://example.com'],
      ['Ref: https://example.com;', 'https://example.com'],
      ['Link: "https://example.com"', 'https://example.com'],
      ["Link: 'https://example.com'", 'https://example.com'],
      ['(https://example.com/path)', 'https://example.com/path'],
      ['[https://example.com/path]', 'https://example.com/path'],
      ['{https://example.com/path}', 'https://example.com/path'],
    ];

    for (const [input, expected] of cases) {
      const segments = parseMessageLinks(input);
      expect(getLinks(input).map((l) => l.value)).toEqual([expected]);
      expect(reconstruct(segments)).toBe(input);
    }
  });

  it('preserves line breaks verbatim around URLs', () => {
    const input = 'Line 1\nhttps://example.com/one\r\nLine 2: https://example.com/two\nDone.';
    const segments = parseMessageLinks(input);
    expect(segments).toEqual([
      { type: 'text', value: 'Line 1\n' },
      { type: 'link', value: 'https://example.com/one', href: 'https://example.com/one' },
      { type: 'text', value: '\r\nLine 2: ' },
      { type: 'link', value: 'https://example.com/two', href: 'https://example.com/two' },
      { type: 'text', value: '\nDone.' },
    ]);
    expect(reconstruct(segments)).toBe(input);
  });

  it('rejects dangerous, invalid, or prefixed non-URL strings', () => {
    const unsafeInputs = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert("xss")',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'vbscript:msgbox(1)',
      'ftp://files.example.com/archive.zip',
      'javascript:https://evil.example.com',
      'foohttps://example.com',
      'https://',
      'https://.',
      'https://notadomain',
    ];

    for (const input of unsafeInputs) {
      const segments = parseMessageLinks(input);
      expect(getLinks(input)).toEqual([]);
      expect(reconstruct(segments)).toBe(input);
    }
  });

  it('handles very long URLs with query strings accurately', () => {
    const longParam = 'a'.repeat(300);
    const longUrl = `https://example.com/path/to/resource?token=${longParam}`;
    const input = `Open ${longUrl}`;
    const links = getLinks(input);
    expect(links).toEqual([{ value: longUrl, href: longUrl }]);
    expect(reconstruct(parseMessageLinks(input))).toBe(input);
  });
});
