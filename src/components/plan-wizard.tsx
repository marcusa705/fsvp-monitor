"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import { CHEMICAL_SUBTYPES, EVALUATION_FACTORS, HAZARD_KINDS, riskRating, suggestsControl, validateHazardAnalysis, validateVerificationChoice, verificationGuidance, type Hazard, type IntendedUse } from "@core/hazard-analysis.ts";
import { HAZARD_CONTROLLERS, type VerificationFrequency, type VerificationType } from "@core/types.ts";
import { label } from "@/lib/format";
import { cn } from "@/lib/utils";

type Product = { id: string; name: string; supplier_id: string; hazard_category: string; is_rte: boolean; intended_use: string | null };
const STEPS = ["Product & intended use", "Hazard analysis", "Verification activity", "Review & sign-off"];

/** Starting points by product category (QI edits every row). */
const TEMPLATES: Record<string, Partial<Hazard>[]> = {
  seafood: [{ kind: "biological", hazard: "Listeria monocytogenes (RTE)", severity: 5, likelihood: 2, sahcodha: true }, { kind: "chemical", chemical_subtype: "drug_residue", hazard: "Unapproved aquaculture drug residues", severity: 4, likelihood: 3, sahcodha: true }, { kind: "physical", hazard: "Shell fragments", severity: 1, likelihood: 3, sahcodha: false }],
  spices: [{ kind: "biological", hazard: "Salmonella", severity: 5, likelihood: 3, sahcodha: true }, { kind: "chemical", chemical_subtype: "heavy_metal", hazard: "Lead", severity: 4, likelihood: 2, sahcodha: false }, { kind: "physical", hazard: "Stones, metal", severity: 2, likelihood: 2, sahcodha: false }],
  fresh_produce: [{ kind: "biological", hazard: "Listeria / Salmonella on surface", severity: 4, likelihood: 2, sahcodha: true }, { kind: "chemical", chemical_subtype: "pesticide", hazard: "Pesticide residues", severity: 2, likelihood: 2, sahcodha: false }, { kind: "physical", hazard: "Foreign material", severity: 1, likelihood: 1, sahcodha: false }],
  default: [{ kind: "biological", hazard: "", severity: 3, likelihood: 1, sahcodha: false }, { kind: "chemical", chemical_subtype: "other", hazard: "", severity: 2, likelihood: 1, sahcodha: false }, { kind: "physical", hazard: "", severity: 2, likelihood: 1, sahcodha: false }],
};
const newHazard = (h: Partial<Hazard> = {}): Hazard => {
  const base: Hazard = { id: crypto.randomUUID(), kind: "biological", chemical_subtype: null, hazard: "", severity: 3, likelihood: 1, sahcodha: false, requires_control: false, controlled_by: "not_applicable", control_measure: null, rationale: "", ...h };
  const ctl = suggestsControl(base);
  return { ...base, requires_control: h.requires_control ?? ctl, controlled_by: h.controlled_by ?? (ctl ? "supplier" : "not_applicable") };
};

export function PlanWizard({ suppliers, products, defaultSupplierId, canSign, signBlockedReason }: {
  suppliers: { id: string; name: string }[]; products: Product[]; defaultSupplierId?: string; canSign: boolean; signBlockedReason: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [supplierId, setSupplierId] = useState(defaultSupplierId ?? "");
  const [productId, setProductId] = useState("");
  const [use, setUse] = useState<IntendedUse>({ ready_to_eat: true, further_processing: false, kill_step_by: "none", consumers: "general", description: "" });
  const [hazards, setHazards] = useState<Hazard[]>([]);
  const [factors, setFactors] = useState<string[]>(["raw_materials", "intended_use"]);
  const [reliedOn, setReliedOn] = useState("");
  const [vType, setVType] = useState<VerificationType | "">("");
  const [vFreq, setVFreq] = useState<VerificationFrequency | "">("");
  const [justification, setJustification] = useState("");
  const [attestation, setAttestation] = useState("I have reviewed the hazard analysis and the verification activities for this food and foreign supplier and approve this FSVP.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const product = products.find((p) => p.id === productId);
  const ha = { hazards, factors_considered: factors, relied_on_party: reliedOn || null };
  const haErrors = useMemo(() => validateHazardAnalysis(ha), [hazards, factors]); // eslint-disable-line react-hooks/exhaustive-deps
  const guidance = useMemo(() => verificationGuidance(ha), [hazards]); // eslint-disable-line react-hooks/exhaustive-deps
  const vErrors = validateVerificationChoice(ha, { type: vType || null, frequency: vFreq || null, justification });
  const step0ok = !!supplierId && !!productId && use.description.trim().length > 0;
  const stepOk = [step0ok, Object.keys(haErrors).length === 0, Object.keys(vErrors).length === 0, true];

  function pickProduct(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    if (!p) return;
    setUse((u) => ({ ...u, ready_to_eat: p.is_rte, further_processing: !p.is_rte, kill_step_by: p.is_rte ? "none" : "customer", description: p.intended_use ?? u.description }));
    if (!hazards.length) setHazards((TEMPLATES[p.hazard_category] ?? TEMPLATES.default).map(newHazard));
  }
  const upd = (i: number, patch: Partial<Hazard>) => setHazards((hs) => hs.map((h, j) => {
    if (j !== i) return h;
    const n = { ...h, ...patch };
    if (("severity" in patch || "likelihood" in patch || "sahcodha" in patch) && !("requires_control" in patch)) n.requires_control = n.requires_control || suggestsControl(n);
    if (n.requires_control && n.controlled_by === "not_applicable") n.controlled_by = "supplier";
    return n;
  }));
  function next() {
    if (!stepOk[step]) { setShowErrors(true); return; }
    setShowErrors(false);
    if (step === 1 && !vType && guidance.defaultType) { setVType(guidance.defaultType); setVFreq(guidance.defaultFrequency ?? ""); }
    setStep(step + 1);
  }
  async function save(sign: boolean) {
    setBusy(true); setError(null);
    const draft = await api<{ id: string }>("/api/plans", { method: "POST", json: {
      supplier_id: supplierId, product_id: productId, intended_use: use, hazard_analysis: ha,
      verification_type: vType || null, verification_frequency: vFreq || null, verification_justification: justification || null,
    } });
    if (!draft.ok) { setBusy(false); setError(draft.error.message); return; }
    if (sign) {
      const s = await api(`/api/plans/${draft.data.id}/sign`, { method: "POST", json: { attestation } });
      if (!s.ok) { setBusy(false); setError(`Draft saved, but signing failed: ${s.error.message}`); router.push(`/fsvp-plans/${draft.data.id}`); return; }
    }
    router.push(`/fsvp-plans/${draft.data.id}`);
  }
  const err = (k: string) => (showErrors ? haErrors[k] ?? vErrors[k] : undefined);

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2">{STEPS.map((s, i) => (
        <li key={s} className={cn("flex items-center gap-2 rounded-full border px-3 py-1 text-sm", i === step ? "border-navy bg-navy text-white" : i < step ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-500")}>
          {i < step ? <Check className="h-3.5 w-3.5" /> : <span className="text-xs">{i + 1}</span>}{s}</li>))}</ol>

      <Card><CardContent className="space-y-4 p-6">
        {step === 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Foreign supplier"><NativeSelect value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setProductId(""); setHazards([]); }}><option value="">Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
            <Field label="Food (product)"><NativeSelect value={productId} onChange={(e) => pickProduct(e.target.value)} disabled={!supplierId}><option value="">Choose…</option>{products.filter((p) => p.supplier_id === supplierId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect></Field>
            <Field label="Ready to eat?" hint="RTE foods have no kill step after import, which raises the bar for verification">
              <NativeSelect value={use.ready_to_eat ? "yes" : "no"} onChange={(e) => setUse({ ...use, ready_to_eat: e.target.value === "yes", further_processing: e.target.value !== "yes" })}><option value="yes">Ready to eat</option><option value="no">Further processing before eating</option></NativeSelect></Field>
            <Field label="Kill step / hazard control applied by"><NativeSelect value={use.kill_step_by} onChange={(e) => setUse({ ...use, kill_step_by: e.target.value as IntendedUse["kill_step_by"] })}><option value="none">No one (eaten as is)</option><option value="importer">Us (importer)</option><option value="customer">Our customer</option><option value="consumer">Consumer cooking</option></NativeSelect></Field>
            <Field label="Consumers"><NativeSelect value={use.consumers} onChange={(e) => setUse({ ...use, consumers: e.target.value as IntendedUse["consumers"] })}><option value="general">General public</option><option value="food_service">Food service</option><option value="infants">Infants / young children</option><option value="immunocompromised">Immunocompromised</option></NativeSelect></Field>
            <Field label="Intended use" error={showErrors && !use.description.trim() ? "Describe how the food will be used" : undefined}><Input value={use.description} onChange={(e) => setUse({ ...use, description: e.target.value })} placeholder="e.g. Retail bottles, used as is" /></Field>
            {showErrors && (!supplierId || !productId) ? <ErrorNote className="md:col-span-2" message="Choose a supplier and a product" /> : null}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Evaluate known or reasonably foreseeable hazards (21 CFR 1.504). Severity × likelihood ≥ 8, or any SAHCODHA hazard, suggests the hazard requires control.</p>
            {err("hazards") || err("kinds.biological") || err("kinds.chemical") || err("kinds.physical") ? <ErrorNote message={[err("hazards"), err("kinds.biological"), err("kinds.chemical"), err("kinds.physical")].filter(Boolean).join(" · ")} /> : null}
            <div className="space-y-3">{hazards.map((h, i) => (
              <div key={h.id} className="grid gap-2 rounded-md border border-slate-200 p-3 md:grid-cols-12">
                <Field label="Type" className="md:col-span-2"><NativeSelect value={h.kind} onChange={(e) => upd(i, { kind: e.target.value as Hazard["kind"], chemical_subtype: e.target.value === "chemical" ? "other" : null })}>{HAZARD_KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}</NativeSelect></Field>
                {h.kind === "chemical" ? <Field label="Chemical type" className="md:col-span-2" error={err(`hazards.${i}.chemical_subtype`)}><NativeSelect value={h.chemical_subtype ?? ""} onChange={(e) => upd(i, { chemical_subtype: e.target.value as Hazard["chemical_subtype"] })}>{CHEMICAL_SUBTYPES.map((k) => <option key={k} value={k}>{label(k)}</option>)}</NativeSelect></Field> : null}
                <Field label="Hazard" className={h.kind === "chemical" ? "md:col-span-4" : "md:col-span-6"} error={err(`hazards.${i}.hazard`)}><Input value={h.hazard} onChange={(e) => upd(i, { hazard: e.target.value })} /></Field>
                <Field label="Severity" className="md:col-span-1"><NativeSelect value={h.severity} onChange={(e) => upd(i, { severity: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</NativeSelect></Field>
                <Field label="Likelihood" className="md:col-span-1"><NativeSelect value={h.likelihood} onChange={(e) => upd(i, { likelihood: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</NativeSelect></Field>
                <div className="flex items-end justify-between md:col-span-2"><Badge tone={riskRating(h) >= 12 ? "red" : riskRating(h) >= 8 ? "amber" : "green"}>Rating {riskRating(h)}</Badge><Button size="icon" variant="ghost" onClick={() => setHazards(hazards.filter((_, j) => j !== i))} aria-label="Remove hazard"><Trash2 /></Button></div>
                <label className="flex items-center gap-2 text-sm md:col-span-3"><input type="checkbox" checked={h.sahcodha} onChange={(e) => upd(i, { sahcodha: e.target.checked })} /> SAHCODHA (serious adverse health consequences or death)</label>
                <label className="flex items-center gap-2 text-sm md:col-span-3"><input type="checkbox" checked={h.requires_control} onChange={(e) => upd(i, { requires_control: e.target.checked, controlled_by: e.target.checked ? (h.controlled_by === "not_applicable" ? "supplier" : h.controlled_by) : "not_applicable" })} /> Requires a control{err(`hazards.${i}.requires_control`) ? <span className="text-xs text-red-600">{err(`hazards.${i}.requires_control`)}</span> : null}</label>
                <Field label="Controlled by" className="md:col-span-6" error={err(`hazards.${i}.controlled_by`)}><NativeSelect value={h.controlled_by} onChange={(e) => upd(i, { controlled_by: e.target.value as Hazard["controlled_by"] })}>{HAZARD_CONTROLLERS.map((c) => <option key={c} value={c}>{label(c)}</option>)}</NativeSelect></Field>
                <Field label="Rationale / control measure" className="md:col-span-12" error={err(`hazards.${i}.rationale`)}><Input value={h.rationale} onChange={(e) => upd(i, { rationale: e.target.value })} placeholder="Why this hazard does or does not require control, and how it is controlled" /></Field>
              </div>))}</div>
            <Button variant="outline" onClick={() => setHazards([...hazards, newHazard()])}><Plus /> Add hazard</Button>
            <Field label="Factors considered (21 CFR 1.504(c))" error={err("factors_considered")}>
              <div className="grid gap-1 text-sm sm:grid-cols-2">{EVALUATION_FACTORS.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={factors.includes(k)} onChange={(e) => setFactors(e.target.checked ? [...factors, k] : factors.filter((x) => x !== k))} />{l}</label>)}</div>
            </Field>
            <Field label="Analysis prepared by another entity? (optional)" hint="1.504(d): you may rely on another entity's analysis if the QI reviews and assesses it"><Input value={reliedOn} onChange={(e) => setReliedOn(e.target.value)} /></Field>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <div className={cn("rounded-md border p-4 text-sm", guidance.defaultType === "onsite_audit" ? "border-red-200 bg-red-50 text-red-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
              <p className="mb-1 font-semibold">Regulatory guidance</p><ul className="list-disc space-y-0.5 pl-5">{guidance.prompts.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Verification activity" error={err("verification_type")}><NativeSelect value={vType} onChange={(e) => setVType(e.target.value as VerificationType)}><option value="">Choose…</option>{guidance.allowed.map((t) => <option key={t} value={t}>{label(t)}{t === guidance.defaultType ? " (default)" : ""}</option>)}</NativeSelect></Field>
              <Field label="Frequency" error={err("verification_frequency")}><NativeSelect value={vFreq} onChange={(e) => setVFreq(e.target.value as VerificationFrequency)}><option value="">Choose…</option>{["per_shipment", "monthly", "quarterly", "semiannual", "annual"].map((f) => <option key={f} value={f}>{label(f)}</option>)}</NativeSelect></Field>
              <Field label="Justification (21 CFR 1.506(d))" className="md:col-span-2" error={err("verification_justification")} hint="Base it on the hazard evaluation and the supplier's performance (procedures, FDA compliance, track record)"><Textarea value={justification} onChange={(e) => setJustification(e.target.value)} /></Field>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4 text-sm">
            <dl className="grid gap-2 md:grid-cols-2">
              <div><dt className="text-muted-foreground">Supplier / food</dt><dd className="font-medium">{suppliers.find((s) => s.id === supplierId)?.name} — {product?.name}</dd></div>
              <div><dt className="text-muted-foreground">Intended use</dt><dd>{use.ready_to_eat ? "Ready to eat" : "Further processing"} · {use.description}</dd></div>
              <div><dt className="text-muted-foreground">Hazards</dt><dd>{hazards.length} evaluated · {hazards.filter((h) => h.requires_control).length} require control · {hazards.filter((h) => h.sahcodha).length} SAHCODHA</dd></div>
              <div><dt className="text-muted-foreground">Verification</dt><dd>{label(vType)} · {label(vFreq)}</dd></div>
            </dl>
            <Field label="Attestation"><Textarea value={attestation} onChange={(e) => setAttestation(e.target.value)} /></Field>
            {!canSign ? <p className="rounded-md bg-amber-50 p-3 text-amber-900">{signBlockedReason} You can save a draft for a Qualified Individual to sign.</p> : (
              <p className="flex items-center gap-2 text-muted-foreground"><ShieldCheck className="h-4 w-4 text-compliant" />Signing records your name, credentials and a SHA-256 hash of this plan. Signed plans cannot be edited — changes create a new version.</p>)}
            {error ? <ErrorNote message={error} /> : null}
            <div className="flex gap-2"><Button variant="outline" onClick={() => save(false)} disabled={busy}>Save draft</Button>{canSign ? <Button variant="success" onClick={() => save(true)} disabled={busy || attestation.trim().length < 20}>{busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}Sign as Qualified Individual</Button> : null}</div>
          </div>
        ) : null}
      </CardContent></Card>

      <div className="flex justify-between">
        <Button variant="outline" onClick={() => setStep(step - 1)} disabled={step === 0}><ChevronLeft /> Back</Button>
        {step < 3 ? <Button onClick={next}>Next <ChevronRight /></Button> : null}
      </div>
    </div>
  );
}
