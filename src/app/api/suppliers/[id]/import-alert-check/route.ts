import { z } from "zod";
import { must, parse, route } from "@/lib/api";
import { recomputeRisk } from "@/lib/services";

const body = z.object({ listed: z.boolean(), alert_number: z.string().trim().regex(/^\d{2}-\d{2,3}$/, "Format 16-129").optional().or(z.literal("")), note: z.string().max(1000).optional() })
  .refine((b) => !b.listed || !!b.alert_number, { message: "Enter the import alert number", path: ["alert_number"] });

/** Import alerts have no FDA API: staff record each check (Vettly 1 behaviour). */
export const POST = route("edit_records", async (req, { user, db, params }) => {
  const b = parse(body, await req.json().catch(() => ({})));
  const s = must(await db.from("suppliers").select("id,name,approval_status").eq("id", params.id).maybeSingle(), "Supplier not found");
  const now = new Date().toISOString();
  if (b.listed) {
    const ref = `IA-${b.alert_number}:manual`;
    const ev = must(await db.from("fda_events").upsert({ organization_id: user.organization_id, supplier_id: s.id, source: "import_alert", external_id: ref, event_date: now.slice(0, 10), classification: "DWPE", summary: b.note || `Listed on Import Alert ${b.alert_number}`, url: "https://www.accessdata.fda.gov/cms_ia/ialist.html" }, { onConflict: "organization_id,supplier_id,source,external_id" }).select("id").single());
    must(await db.from("regulatory_alerts").upsert({ organization_id: user.organization_id, supplier_id: s.id, event_id: ev.id, alert_type: "import_alert", fda_reference_id: ref, title: `Import Alert ${b.alert_number} listing (recorded manually)`, summary: b.note || "Supplier found on an FDA import alert", severity: "critical", match_basis: "fei", event_date: now.slice(0, 10) }, { onConflict: "organization_id,supplier_id,alert_type,fda_reference_id", ignoreDuplicates: true }).select("id"));
  }
  must(await db.from("suppliers").update({
    import_alert_checked_at: now, import_alert_checked_by: user.email, import_alert_note: b.note || (b.listed ? `Listed on ${b.alert_number}` : "Not listed"),
    ...(b.listed ? { reevaluation_required: true, reevaluation_reason: `Import Alert ${b.alert_number}`, reevaluation_since: now, ...(s.approval_status === "approved" ? { approval_status: "watch" } : {}) } : {}),
  }).eq("id", s.id).select("id").single());
  await recomputeRisk(user.organization_id, s.id);
  return { ok: true };
});
