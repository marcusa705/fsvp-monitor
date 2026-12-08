"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";

export function SignPlan({ planId }: { planId: string }) {
  const router = useRouter();
  const [text, setText] = useState("I have reviewed the hazard analysis and the verification activities for this food and foreign supplier and approve this FSVP.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function sign() {
    setBusy(true); setError(null);
    const r = await api(`/api/plans/${planId}/sign`, { method: "POST", json: { attestation: text } });
    setBusy(false);
    if (!r.ok) setError(r.error.message); else router.refresh();
  }
  return (
    <div className="space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} />
      {error ? <ErrorNote message={error} /> : null}
      <Button variant="success" onClick={sign} disabled={busy || text.trim().length < 20}>{busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}Sign as Qualified Individual</Button>
    </div>
  );
}
