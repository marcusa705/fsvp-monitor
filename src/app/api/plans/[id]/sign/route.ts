import { fail, must, parse, route } from "@/lib/api";
import { signBody } from "@/lib/schemas";
import { validateHazardAnalysis, validateVerificationChoice, type HazardAnalysis } from "@core/hazard-analysis.ts";
import { fromPostgresError } from "@core/result.ts";
import { recomputeRisk } from "@/lib/services";

/**
 * POST /api/plans/:id/sign — QI sign-off. Checked here (clear field errors) AND in the
 * database (sign_fsvp_plan is the only way to sign; it re-checks the QI and hashes the plan).
 */
export const POST = route("sign_plan", async (req, { user, db, params }) => {
  const { attestation } = parse(signBody, await req.json().catch(() => ({})));
  const plan = must(await db.from("fsvp_plans").select("id,supplier_id,status,hazard_analysis_json,verification_type,verification_frequency,verification_justification").eq("id", params.id).maybeSingle(), "Plan not found");
  if (plan.status !== "draft") fail("CONFLICT", "This plan is already signed");
  const ha = plan.hazard_analysis_json as HazardAnalysis;
  const fe = { ...validateHazardAnalysis(ha), ...validateVerificationChoice(ha, { type: plan.verification_type, frequency: plan.verification_frequency, justification: plan.verification_justification }) };
  if (Object.keys(fe).length) fail("VALIDATION", "The plan is incomplete — fix these items before signing", { fieldErrors: fe });
  const r = await db.rpc("sign_fsvp_plan", { p_plan_id: plan.id, p_attestation: attestation });
  if (r.error) { const e = fromPostgresError(r.error); fail(e.code, e.message); }
  await recomputeRisk(user.organization_id, plan.supplier_id);
  return r.data;
});
