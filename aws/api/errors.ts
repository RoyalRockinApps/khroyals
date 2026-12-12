/**
 * Errors in PostgREST's shape ({ code, message, details, hint }) with its HTTP statuses, so supabase-js and the app's
 * errorText() read an AWS answer exactly like a Supabase one.
 */
export type ErrorBody = { code: string; message: string; details: string | null; hint: string | null };

export class ApiError extends Error {
  constructor(readonly status: number, readonly body: ErrorBody) {
    super(body.message);
  }
}

export const apiError = (status: number, code: string, message: string, details: string | null = null, hint: string | null = null) =>
  new ApiError(status, { code, message, details, hint });

/** PostgREST's table from SQLSTATE to HTTP status (docs: "Errors" → "SQL errors"). */
export function statusFor(code: string, signedIn: boolean): number {
  if (/^PT[1-5][0-9]{2}$/.test(code)) return Number(code.slice(2));   // raise sqlstate 'PT401': the status itself
  if (code === '42501') return signedIn ? 403 : 401;
  if (code === '23503' || code === '23505') return 409;
  if (code === '25006') return 405;
  if (code === '42883' || code === '42P01') return 404;
  if (code === 'P0001') return 400;
  if (code === '42P17') return 500;
  const head = code.slice(0, 2);
  if (head === '08' || head === '53') return 503;
  if (head === '0L' || head === '0P' || head === '28') return 403;
  if (head === '54') return 413;
  if (['09', '25', '2D', '38', '39', '3B', '40', '55', '57', '58', 'F0', 'HV', 'P0', 'XX'].includes(head)) return 500;
  return 400;
}

/** A database error (node-postgres and PGlite both carry code / message / detail / hint) as the API's answer. */
export function fromDbError(e: unknown, signedIn: boolean): ApiError {
  if (e instanceof ApiError) return e;
  const err = e as { code?: string; message?: string; detail?: string; hint?: string };
  if (typeof err?.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code)) {
    return apiError(statusFor(err.code, signedIn), err.code, err.message ?? 'Database error', err.detail ?? null, err.hint ?? null);
  }
  // Not from the database (a bug or a dropped connection): say nothing about the inside.
  return apiError(500, 'PGRST000', 'Something went wrong on the server. Try again.');
}
