import "server-only";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { HTTP_STATUS, fromPostgresError, type AppError } from "@core/result.ts";
import { can, whyNot, type Action } from "@core/permissions.ts";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";

/** Thrown inside handlers to return a typed error. */
export class ApiError extends Error {
  constructor(public readonly error: AppError) {
    super(error.message);
  }
}
export const fail = (code: AppError["code"], message: string, extra: Partial<AppError> = {}): never => {
  throw new ApiError({ code, message, ...extra });
};

/** Unwrap a Supabase response or throw a typed error. */
export function must<T>(r: { data: T; error: { code?: string; message?: string } | null }, notFound = "Not found"): NonNullable<T> {
  if (r.error) throw new ApiError(fromPostgresError(r.error));
  if (r.data === null || r.data === undefined) throw new ApiError({ code: "NOT_FOUND", message: notFound });
  return r.data as NonNullable<T>;
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fieldErrors: Record<string, string> = {};
  for (const i of r.error.issues) fieldErrors[i.path.join(".") || "_"] ??= i.message;
  throw new ApiError({ code: "VALIDATION", message: "Please fix the highlighted fields", fieldErrors });
}

export interface Ctx {
  user: SessionUser;
  db: Awaited<ReturnType<typeof createUserClient>>;
  params: Record<string, string>;
}

/**
 * Wraps a route handler: authenticates, checks the permission server-side,
 * converts every failure into { error: { code, message, fieldErrors? } } with the
 * right HTTP status, and logs unexpected errors with a correlation id.
 */
export function route(permission: Action, handler: (req: Request, ctx: Ctx) => Promise<Response | unknown>) {
  return async (req: Request, context: { params: Promise<Record<string, string>> }) => {
    const requestId = crypto.randomUUID();
    try {
      const user = await getSessionUser();
      if (!user) return json({ error: { code: "UNAUTHENTICATED", message: "Please sign in" } }, 401);
      if (!can(user, permission)) return json({ error: { code: "FORBIDDEN", message: whyNot(user, permission) ?? "Not allowed" } }, 403);
      const out = await handler(req, { user, db: await createUserClient(), params: (await context.params) ?? {} });
      return out instanceof Response ? out : json({ data: out ?? null });
    } catch (e) {
      if (e instanceof ApiError) return json({ error: e.error }, HTTP_STATUS[e.error.code]);
      console.error(JSON.stringify({ requestId, route: new URL(req.url).pathname, error: e instanceof Error ? e.stack : String(e) }));
      return json({ error: { code: "INTERNAL", message: `Something went wrong (ref ${requestId.slice(0, 8)})` } }, 500);
    }
  };
}

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status });
