/**
 * NetSuite vendor sync helpers (Vettly 1 netsuite-sync). The Edge Function does
 * the OAuth 1.0a calls; these pure parts are shared and unit-tested.
 */
import type { ApprovalStatus } from "./types.ts";

/** customlist_fsvp_status internal ids. "conditional" has no NetSuite value yet → Watch (3). */
export const TO_NETSUITE: Record<ApprovalStatus, string> = { pending: "1", approved: "2", conditional: "3", watch: "3", hold: "4", not_required: "5" };
const CAUTION: Record<ApprovalStatus, number> = { not_required: 1, approved: 2, pending: 3, conditional: 4, watch: 4, hold: 5 };

/** One vendor bought by several companies gets the most cautious status. */
export const mostCautious = (statuses: ApprovalStatus[]): ApprovalStatus | null =>
  statuses.length ? [...statuses].sort((a, b) => CAUTION[b] - CAUTION[a])[0] : null;

export const normalizeFei = (raw: unknown): string | null => {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length >= 6 && d.length <= 10 ? d : null;
};

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** OAuth 1.0a (HMAC-SHA256) Authorization header for NetSuite token-based auth. */
export async function netsuiteAuthHeader(
  method: string, url: string,
  c: { account: string; consumerKey: string; consumerSecret: string; tokenId: string; tokenSecret: string },
  nonce = crypto.randomUUID().replace(/-/g, ""), timestamp = Math.floor(Date.now() / 1000).toString(),
): Promise<string> {
  const u = new URL(url);
  const oauth: Record<string, string> = {
    oauth_consumer_key: c.consumerKey, oauth_token: c.tokenId, oauth_signature_method: "HMAC-SHA256",
    oauth_timestamp: timestamp, oauth_nonce: nonce, oauth_version: "1.0",
  };
  const params: [string, string][] = [...Object.entries(oauth), ...u.searchParams.entries()];
  const paramStr = params.map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`).join("&");
  const base = [method.toUpperCase(), enc(`${u.origin}${u.pathname}`), enc(paramStr)].join("&");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${enc(c.consumerSecret)}&${enc(c.tokenSecret)}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(base)))));
  const hdr: Record<string, string> = { realm: c.account.toUpperCase(), ...oauth, oauth_signature: sig };
  return "OAuth " + Object.entries(hdr).map(([k, v]) => `${k}="${enc(v)}"`).join(", ");
}
