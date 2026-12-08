/**
 * document-expiry-escalation — daily (pg_cron 11:43 UTC).
 * Escalates confirmed documents at 60, 30 and 7 days before expiry (and once more if
 * already expired). Each (document, threshold) is sent once (unique constraint), and a
 * stale wider threshold is never sent after a tighter one.
 * Delivery: in-app notification now. Email is OUT OF SCOPE for this prototype — the
 * NotificationHook is the single place the new email system plugs in.
 */
import { escalationText, NoopEmailHook, planEscalations, type ExpiringDoc, type NotificationHook } from "../_shared/core/expiry.ts";
import { addDays } from "../_shared/core/dates.ts";
import { errorMessage } from "../_shared/core/result.ts";
import { authorize, errorResponse, json, serviceClient, todayIso } from "../_shared/http.ts";

const emailHook: NotificationHook = NoopEmailHook; // ← plug the new email provider in here

Deno.serve(async (req) => {
  try {
    const db = serviceClient();
    const caller = await authorize(req, db);
    if ("code" in caller) return errorResponse(caller);
    const today = todayIso();
    let q = db.from("compliance_documents")
      .select("id,organization_id,supplier_id,title,expiry_date,suppliers(name)")
      .eq("status", "active").is("voided_at", null).not("expiry_date", "is", null)
      .lte("expiry_date", addDays(today, 60)).gte("expiry_date", addDays(today, -30));
    if (caller.kind === "admin") q = q.eq("organization_id", caller.organizationId);
    const { data: docs, error } = await q;
    if (error) return errorResponse({ code: "INTERNAL", message: error.message });
    const ids = (docs ?? []).map((d) => d.id);
    const sentRows = ids.length ? (await db.from("document_expiry_notifications").select("document_id,threshold_days").in("document_id", ids)).data ?? [] : [];
    const sent = new Map<string, Set<number>>();
    for (const r of sentRows) sent.set(r.document_id, (sent.get(r.document_id) ?? new Set()).add(r.threshold_days));

    const plan = planEscalations((docs ?? []).map((d) => ({ ...d, supplier_name: (d.suppliers as unknown as { name: string })?.name ?? "Supplier" }) as ExpiringDoc), sent, today);
    let delivered = 0;
    const failures: { document_id: string; error: string }[] = [];
    for (const e of plan) {
      const { title, body } = escalationText(e);
      const severity = e.threshold === 7 ? "high" : e.threshold === 30 ? "medium" : "low";
      const n = await db.from("notifications").insert({ organization_id: e.doc.organization_id, title, body, severity });
      if (n.error) { failures.push({ document_id: e.doc.id, error: n.error.message }); continue; }
      const hook = await emailHook.send({ organization_id: e.doc.organization_id, subject: title, body, recipients: [] }).catch(() => ({ channel: "in_app", id: null }));
      const rec = await db.from("document_expiry_notifications").insert({ organization_id: e.doc.organization_id, document_id: e.doc.id, threshold_days: e.threshold, channel: hook.channel, provider_message_id: hook.id });
      if (rec.error && rec.error.code !== "23505") failures.push({ document_id: e.doc.id, error: rec.error.message });
      else delivered++;
    }
    return json({ data: { checked: docs?.length ?? 0, escalated: delivered, failures } }, failures.length ? 207 : 200);
  } catch (e) {
    console.error(JSON.stringify({ fn: "document-expiry-escalation", fatal: errorMessage(e) }));
    return errorResponse({ code: "INTERNAL", message: "Escalation failed; see function logs" });
  }
});
