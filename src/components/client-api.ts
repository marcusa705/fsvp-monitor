"use client";
/** Browser helper: calls our API routes and returns typed results (never throws). */
import type { AppError } from "@core/result.ts";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: AppError };

export async function api<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<ApiResult<T>> {
  const { json, ...rest } = init;
  try {
    const res = await fetch(url, {
      ...rest,
      headers: json !== undefined ? { "Content-Type": "application/json", ...(rest.headers ?? {}) } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.error) return { ok: false, error: body?.error ?? { code: "INTERNAL", message: `Request failed (HTTP ${res.status})` } };
    return { ok: true, data: body.data as T };
  } catch {
    return { ok: false, error: { code: "UPSTREAM_UNAVAILABLE", message: "Network error — check your connection and try again" } };
  }
}
