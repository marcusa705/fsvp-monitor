/**
 * Typed, explicit errors shared by API routes, adapters and Edge Functions.
 * Every failure carries a stable `code` the UI can switch on and a human message.
 * Pure TypeScript (no runtime deps) so it runs in Node (Next.js) and Deno (Edge).
 */

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_BAD_RESPONSE"
  | "NOT_CONFIGURED"
  | "INTERNAL";

export interface AppError {
  code: ErrorCode;
  message: string;
  /** Field-level problems for forms, keyed by field path. */
  fieldErrors?: Record<string, string>;
  /** Extra machine-readable context (never secrets). */
  details?: Record<string, unknown>;
}

export type Result<T, E = AppError> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = (
  code: ErrorCode,
  message: string,
  extra: Pick<AppError, "fieldErrors" | "details"> = {},
): Result<never> => ({ ok: false, error: { code, message, ...extra } });

export const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 422,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UPSTREAM_UNAVAILABLE: 503,
  UPSTREAM_BAD_RESPONSE: 502,
  NOT_CONFIGURED: 501,
  INTERNAL: 500,
};

/**
 * Map a PostgreSQL / PostgREST error to an AppError. Our migrations raise with
 * specific SQLSTATEs (42501 permission, 23514 check, P0002 not found, 55000 state).
 */
export function fromPostgresError(e: { code?: string; message?: string; details?: string } | null | undefined): AppError {
  const message = e?.message ?? "Database error";
  switch (e?.code) {
    case "42501":
      return { code: "FORBIDDEN", message };
    case "28000":
      return { code: "UNAUTHENTICATED", message };
    case "P0002":
    case "PGRST116":
      return { code: "NOT_FOUND", message };
    case "23505":
      return { code: "CONFLICT", message: "A record with these details already exists" };
    case "23503":
      return { code: "VALIDATION", message: "A linked record does not exist or belongs to another organization" };
    case "23514":
    case "22023":
    case "22P02":
    case "23502":
      return { code: "VALIDATION", message };
    case "55000":
      return { code: "CONFLICT", message };
    default:
      return { code: "INTERNAL", message };
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
