import { parentPort, workerData } from 'node:worker_threads';
import { extractText, getDocumentProxy } from 'unpdf';

interface PdfWorkerInput {
  pdfBytes: Uint8Array;
  maxPages: number;
  maxTextChars: number;
}

type PdfWorkerOutput =
  | {
      ok: true;
      text: string;
      pageCount: number;
      charCount: number;
    }
  | {
      ok: false;
      code:
        | 'EMPTY_FILE'
        | 'MALFORMED_PDF'
        | 'ENCRYPTED_PDF'
        | 'PDF_TOO_MANY_PAGES'
        | 'PDF_TEXT_LIMIT_EXCEEDED'
        | 'EXTRACTION_FAILED';
      message: string;
    };

function postResult(result: PdfWorkerOutput): void {
  parentPort?.postMessage(result);
}

function isEncryptedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: string; message?: string; code?: number };
  if (record.name === 'PasswordException') return true;
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return msg.includes('password') || msg.includes('encrypted');
}

async function run(): Promise<void> {
  const input = workerData as PdfWorkerInput | null;
  if (
    !input ||
    !(input.pdfBytes instanceof Uint8Array) ||
    typeof input.maxPages !== 'number' ||
    typeof input.maxTextChars !== 'number'
  ) {
    postResult({
      ok: false,
      code: 'EXTRACTION_FAILED',
      message: 'Invalid worker input payload.',
    });
    return;
  }

  if (input.pdfBytes.byteLength === 0) {
    postResult({
      ok: false,
      code: 'EMPTY_FILE',
      message: 'PDF file is empty.',
    });
    return;
  }

  let doc: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    doc = await getDocumentProxy(input.pdfBytes, {
      verbosity: 0,
    });

    const pageCount = doc.numPages;
    if (!Number.isInteger(pageCount) || pageCount < 1) {
      postResult({
        ok: false,
        code: 'MALFORMED_PDF',
        message: 'PDF document contains no readable pages.',
      });
      return;
    }

    if (pageCount > input.maxPages) {
      postResult({
        ok: false,
        code: 'PDF_TOO_MANY_PAGES',
        message: `PDF has ${pageCount} pages, which exceeds the maximum of ${input.maxPages} pages for autofill.`,
      });
      return;
    }

    const { text: pages } = await extractText(doc, { mergePages: false });
    const joined = Array.isArray(pages) ? pages.join('\n\n') : String(pages ?? '');

    if (joined.length > input.maxTextChars) {
      postResult({
        ok: false,
        code: 'PDF_TEXT_LIMIT_EXCEEDED',
        message: `Extracted PDF text exceeds the maximum allowed limit of ${input.maxTextChars} characters.`,
      });
      return;
    }

    postResult({
      ok: true,
      text: joined,
      pageCount,
      charCount: joined.length,
    });
  } catch (err) {
    if (isEncryptedError(err)) {
      postResult({
        ok: false,
        code: 'ENCRYPTED_PDF',
        message: 'Password-protected or encrypted PDFs cannot be extracted for autofill.',
      });
      return;
    }

    postResult({
      ok: false,
      code: 'MALFORMED_PDF',
      message: 'Unable to parse PDF content. Ensure the file is a valid text-based PDF.',
    });
  } finally {
    if (doc) {
      await doc.cleanup().catch(() => undefined);
    }
  }
}

run().catch(() => {
  postResult({
    ok: false,
    code: 'EXTRACTION_FAILED',
    message: 'Unexpected error while parsing PDF document.',
  });
});
