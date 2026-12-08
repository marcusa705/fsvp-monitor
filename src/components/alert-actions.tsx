"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/components/client-api";

export function AlertActions({ alertId, status }: { alertId: string; status: string }) {
  const router = useRouter();
  const [resolving, setResolving] = useState(false);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const patch = async (body: Record<string, unknown>) => {
    const r = await api(`/api/alerts/${alertId}`, { method: "PATCH", json: body });
    if (!r.ok) setErr(r.error.message); else { setResolving(false); router.refresh(); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {status === "open" ? <Button size="sm" variant="outline" onClick={() => patch({ status: "acknowledged" })}>Acknowledge</Button> : null}
      {resolving ? (<><Input className="h-8 w-64" placeholder="Resolution note (required)" value={note} onChange={(e) => setNote(e.target.value)} /><Button size="sm" onClick={() => patch({ status: "resolved", resolution_note: note })} disabled={note.trim().length < 5}>Resolve</Button></>)
        : <Button size="sm" variant="outline" onClick={() => setResolving(true)}>Resolve…</Button>}
      {err ? <span className="text-xs text-red-700" role="alert">{err}</span> : null}
    </span>
  );
}
