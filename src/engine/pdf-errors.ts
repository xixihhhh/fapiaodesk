export type PdfPasswordReason = 'NEED_PASSWORD' | 'INCORRECT_PASSWORD';

/**
 * Structured error thrown when a PDF requires a password or the supplied password was rejected.
 * Kept in a zero-dependency module so UI code can check `isPdfPasswordError` without pulling
 * `pdfjs-dist` into the initial entry chunk.
 */
export class PdfPasswordError extends Error {
  readonly code: PdfPasswordReason;
  readonly fileName?: string;

  constructor(code: PdfPasswordReason, message?: string, fileName?: string) {
    super(
      message ??
        (code === 'INCORRECT_PASSWORD'
          ? 'Incorrect PDF password'
          : 'PDF is password-protected'),
    );
    this.name = 'PdfPasswordError';
    this.code = code;
    this.fileName = fileName;
  }
}

export function isPdfPasswordError(err: unknown): err is PdfPasswordError {
  return (
    err instanceof PdfPasswordError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { name?: string }).name === 'PdfPasswordError')
  );
}
