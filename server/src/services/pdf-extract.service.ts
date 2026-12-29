import { Worker, type ResourceLimits } from 'node:worker_threads';
import { AppError } from '../middleware/errorHandler.js';
import { MAX_RESUME_BYTES } from './resume.service.js';

export const MAX_PDF_PAGES = 15;
export const MAX_EXTRACTED_TEXT_CHARS = 50_000;
export const MIN_USABLE_ALNUM_CHARS = 30;
export const MAX_CONCURRENT_PDF_WORKERS = 2;
export const DEFAULT_PDF_WORKER_TIMEOUT_MS = 10_000;

export const DEFAULT_PDF_WORKER_RESOURCE_LIMITS: ResourceLimits = {
  maxOldGenerationSizeMb: 128,
  maxYoungGenerationSizeMb: 16,
  stackSizeMb: 4,
};

export interface PdfExtractionResult {
  text: string;
  pageCount: number;
  charCount: number;
}

export interface PdfExtractionOptions {
  workerUrl?: URL;
  timeoutMs?: number;
  maxPages?: number;
  maxTextChars?: number;
  resourceLimits?: ResourceLimits;
}

type WorkerErrorCode =
  | 'EMPTY_FILE'
  | 'MALFORMED_PDF'
  | 'ENCRYPTED_PDF'
  | 'PDF_TOO_MANY_PAGES'
  | 'PDF_TEXT_LIMIT_EXCEEDED'
  | 'EXTRACTION_FAILED';

type ValidWorkerMessage =
  | {
      ok: true;
      text: string;
      pageCount: number;
      charCount: number;
    }
  | {
      ok: false;
      code: WorkerErrorCode;
      message: string;
    };

let activeWorkers = 0;

export function getActivePdfWorkerCount(): number {
  return activeWorkers;
}

function isValidWorkerMessage(msg: unknown): msg is ValidWorkerMessage {
  if (typeof msg !== 'object' || msg === null) return false;
  const record = msg as Record<string, unknown>;
  if (record.ok === true) {
    return (
      typeof record.text === 'string' &&
      typeof record.pageCount === 'number' &&
      Number.isInteger(record.pageCount) &&
      record.pageCount >= 1 &&
      typeof record.charCount === 'number' &&
      record.charCount >= 0
    );
  }
  if (record.ok === false) {
    return (
      typeof record.code === 'string' &&
      typeof record.message === 'string' &&
      [
        'EMPTY_FILE',
        'MALFORMED_PDF',
        'ENCRYPTED_PDF',
        'PDF_TOO_MANY_PAGES',
        'PDF_TEXT_LIMIT_EXCEEDED',
        'EXTRACTION_FAILED',
      ].includes(record.code)
    );
  }
  return false;
}

function mapWorkerErrorToAppError(code: WorkerErrorCode, message: string): AppError {
  switch (code) {
    case 'EMPTY_FILE':
      return new AppError(message, 400, 'EMPTY_FILE');
    case 'PDF_TOO_MANY_PAGES':
      return new AppError(message, 422, 'PDF_TOO_MANY_PAGES');
    case 'PDF_TEXT_LIMIT_EXCEEDED':
      return new AppError(message, 422, 'PDF_TEXT_LIMIT_EXCEEDED');
    case 'ENCRYPTED_PDF':
      return new AppError(message, 422, 'ENCRYPTED_PDF');
    case 'MALFORMED_PDF':
      return new AppError(message, 422, 'MALFORMED_PDF');
    default:
      return new AppError(message, 500, 'EXTRACTION_FAILED');
  }
}

function resolveDefaultWorkerUrl(): URL {
  // In compiled dist/ this resolves to pdf-worker.js; in Node 24 TS/Vitest it resolves to pdf-worker.ts
  return new URL(
    import.meta.url.endsWith('.ts') ? './pdf-worker.ts' : './pdf-worker.js',
    import.meta.url,
  );
}

/**
 * Extracts text from a PDF buffer inside an isolated Node.js Worker Thread with:
 * - explicit V8 resourceLimits (note: constrains V8 heap/stack, NOT total OS RSS or native allocations)
 * - hard wall-clock timeout that forcefully terminates the worker
 * - bounded concurrency (MAX_CONCURRENT_PDF_WORKERS)
 * - strict message validation and crash/exit handling
 */
export async function extractPdfTextInWorker(
  pdfBuffer: Buffer,
  options: PdfExtractionOptions = {},
): Promise<PdfExtractionResult> {
  if (!pdfBuffer || pdfBuffer.length === 0) {
    throw new AppError('PDF file is empty.', 400, 'EMPTY_FILE');
  }
  if (pdfBuffer.length > MAX_RESUME_BYTES) {
    throw new AppError('Resume PDF must be 2 MB or smaller.', 413, 'FILE_TOO_LARGE');
  }
  const header = pdfBuffer.subarray(0, 8).toString('ascii');
  if (pdfBuffer.length < 8 || !/^%PDF-[12]\.\d/.test(header)) {
    throw new AppError('Uploaded file is not a valid PDF document.', 422, 'MALFORMED_PDF');
  }

  if (activeWorkers >= MAX_CONCURRENT_PDF_WORKERS) {
    throw new AppError(
      'Resume extraction is currently busy. Please try again in a few moments.',
      429,
      'EXTRACTION_BUSY',
    );
  }

  const workerUrl = options.workerUrl ?? resolveDefaultWorkerUrl();
  const timeoutMs = options.timeoutMs ?? DEFAULT_PDF_WORKER_TIMEOUT_MS;
  const maxPages = options.maxPages ?? MAX_PDF_PAGES;
  const maxTextChars = options.maxTextChars ?? MAX_EXTRACTED_TEXT_CHARS;
  const resourceLimits: ResourceLimits = {
    ...DEFAULT_PDF_WORKER_RESOURCE_LIMITS,
    ...options.resourceLimits,
  };

  // Pass a standalone Uint8Array copy so we never mutate or share the caller's Buffer
  const pdfCopy = new Uint8Array(pdfBuffer.length);
  pdfCopy.set(pdfBuffer);

  activeWorkers += 1;

  return new Promise<PdfExtractionResult>((resolve, reject) => {
    let settled = false;
    let worker: Worker | null = null;
    let timer: NodeJS.Timeout | null = null;

    const cleanup = (terminateWorker: boolean) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (terminateWorker && worker) {
        const w = worker;
        worker = null;
        void w.terminate().catch(() => undefined);
      } else {
        worker = null;
      }
      activeWorkers = Math.max(0, activeWorkers - 1);
    };

    const fail = (err: AppError, terminateWorker = true) => {
      if (settled) return;
      settled = true;
      cleanup(terminateWorker);
      reject(err);
    };

    const succeed = (result: PdfExtractionResult) => {
      if (settled) return;
      settled = true;
      cleanup(true);
      resolve(result);
    };

    try {
      worker = new Worker(workerUrl, {
        workerData: {
          pdfBytes: pdfCopy,
          maxPages,
          maxTextChars,
        },
        resourceLimits,
      });
    } catch {
      fail(new AppError('Failed to initialize PDF parser worker.', 500, 'EXTRACTION_FAILED'), false);
      return;
    }

    timer = setTimeout(() => {
      fail(
        new AppError(
          'PDF text extraction timed out. Ensure the file is a simple text-based PDF.',
          422,
          'EXTRACTION_TIMEOUT',
        ),
        true,
      );
    }, timeoutMs);
    timer.unref?.();

    worker.on('message', (msg: unknown) => {
      if (settled) return;
      if (!isValidWorkerMessage(msg)) {
        fail(
          new AppError(
            'PDF parser worker returned an invalid response.',
            500,
            'EXTRACTION_FAILED',
          ),
          true,
        );
        return;
      }
      if (!msg.ok) {
        fail(mapWorkerErrorToAppError(msg.code, msg.message), true);
        return;
      }
      if (msg.text.length > maxTextChars) {
        fail(
          new AppError(
            `Extracted PDF text exceeds the maximum allowed limit of ${maxTextChars} characters.`,
            422,
            'PDF_TEXT_LIMIT_EXCEEDED',
          ),
          true,
        );
        return;
      }
      const alnumCount = (msg.text.match(/[a-zA-Z0-9]/g) ?? []).length;
      if (alnumCount < MIN_USABLE_ALNUM_CHARS) {
        fail(
          new AppError(
            'No usable text could be extracted from this PDF. Scanned or image-only PDFs remain uploadable and viewable, but a text-based PDF is required for profile autofill.',
            422,
            'SCANNED_OR_UNREADABLE_PDF',
          ),
          true,
        );
        return;
      }
      succeed({
        text: msg.text,
        pageCount: msg.pageCount,
        charCount: msg.charCount,
      });
    });

    worker.on('error', (err: Error & { code?: string }) => {
      if (settled) return;
      if (err.code === 'ERR_WORKER_OUT_OF_MEMORY') {
        fail(
          new AppError(
            'PDF parsing exceeded memory limits. Please upload a simpler text-based PDF.',
            422,
            'EXTRACTION_MEMORY_LIMIT',
          ),
          true,
        );
        return;
      }
      fail(
        new AppError(
          'PDF parser worker encountered an unexpected error.',
          422,
          'EXTRACTION_FAILED',
        ),
        true,
      );
    });

    worker.on('exit', (code) => {
      if (settled) return;
      fail(
        new AppError(
          code === 0
            ? 'PDF parser worker exited without returning a result.'
            : 'PDF parser worker terminated abnormally.',
          422,
          'EXTRACTION_FAILED',
        ),
        false,
      );
    });
  });
}
