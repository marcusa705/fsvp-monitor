"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RadioTower } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/components/client-api";

export function MonitorButton({ supplierId }: { supplierId?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  async function run() {
    setBusy(true); setMsg(null);
    const r = await api<{ status: string; suppliers_checked: number; new_events: number; alerts_created: number; source_errors: unknown[] }>("/api/monitor/run", { method: "POST", json: { supplierId } });
    setBusy(false);
    if (!r.ok) return setMsg({ text: r.error.message, error: true });
    setMsg({ text: `${r.data.status}: ${r.data.suppliers_checked} checked, ${r.data.new_events} new FDA records, ${r.data.alerts_created} alerts`, error: r.data.status !== "succeeded" });
    router.refresh();
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" onClick={run} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <RadioTower />} Run FDA check now</Button>
      {msg ? <p className={`text-xs ${msg.error ? "text-expiring" : "text-muted-foreground"}`} role="status">{msg.text}</p> : null}
    </div>
  );
}
