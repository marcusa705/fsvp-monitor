/**
 * Document expiry escalation at 60, 30 and 7 days (daily Edge Function).
 * Decides which (document, threshold) pairs are due and not yet sent. Sending is
 * pluggable: an in-app notification always; an email hook (no-op until the new
 * email system is connected).
 */
import { daysBetween } from "./dates.ts";

export const THRESHOLDS = [60, 30, 7] as const;
export type Threshold = (typeof THRESHOLDS)[number];

export interface ExpiringDoc {
  id: string;
  organization_id: string;
  supplier_id: string;
  supplier_name: string;
  title: string;
  expiry_date: string;
}

/** The tightest threshold a document has crossed (e.g. 25 days left → 30). Expired docs → 7. */
export function dueThreshold(expiry: string, today: string): Threshold | null {
  const left = daysBetween(today, expiry);
  if (left > 60) return null;
  if (left <= 7) return 7;
  if (left <= 30) return 30;
  return 60;
}

/**
 * Only the tightest crossed threshold is sent, and only once; if the job was down
 * for a while we never send a stale 60-day notice after the 30-day one is due.
 */
export function planEscalations(docs: ExpiringDoc[], alreadySent: Map<string, Set<number>>, today: string) {
  const out: { doc: ExpiringDoc; threshold: Threshold; daysLeft: number }[] = [];
  for (const d of docs) {
    const t = dueThreshold(d.expiry_date, today);
    if (t === null) continue;
    const sent = alreadySent.get(d.id) ?? new Set<number>();
    if (sent.has(t) || [...sent].some((s) => s < t)) continue;
    out.push({ doc: d, threshold: t, daysLeft: daysBetween(today, d.expiry_date) });
  }
  return out;
}

export interface NotificationHook {
  /** Called for each escalation. Return a provider id or null. Must not throw. */
  send(e: { organization_id: string; subject: string; body: string; recipients: string[] }): Promise<{ channel: string; id: string | null }>;
}

/** Default hook: nothing is emailed until the new email system is plugged in. */
export const NoopEmailHook: NotificationHook = {
  async send() {
    return { channel: "in_app", id: null };
  },
};

export function escalationText(e: { doc: ExpiringDoc; daysLeft: number }) {
  const when = e.daysLeft < 0 ? `expired ${-e.daysLeft} day(s) ago` : e.daysLeft === 0 ? "expires today" : `expires in ${e.daysLeft} day(s)`;
  return {
    title: `${e.doc.supplier_name}: ${e.doc.title} ${when}`,
    body: `Request an updated copy from the supplier (use an upload link). Expiry date ${e.doc.expiry_date}.`,
  };
}
