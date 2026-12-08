"use client";
import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { label } from "@/lib/format";

const LANGS = ["English", "Spanish", "Portuguese", "French", "Italian", "Turkish", "Vietnamese", "Thai", "Chinese", "Hindi", "Other"];

export function PortalUpload({ token, docTypes }: { token: string; docTypes: string[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState(docTypes[0] ?? "other");
  const [lang, setLang] = useState("English");
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    if (!file) return;
    setBusy(true); setError(null);
    const fd = new FormData();
    fd.set("file", file); fd.set("doc_type", type); fd.set("language", lang); if (expires) fd.set("expires_on", expires);
    try {
      const res = await fetch(`/api/portal/${token}`, { method: "POST", body: fd });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error?.message ?? "Upload failed. Please try again.");
      setDone(done + 1); setFile(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-4 space-y-3">
      {done ? <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-4 w-4" />{done} file(s) received — thank you. You can upload another.</p> : null}
      <Field label="Document type"><NativeSelect value={type} onChange={(e) => setType(e.target.value)}>{docTypes.map((t) => <option key={t} value={t}>{label(t)}</option>)}</NativeSelect></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Language of the document"><NativeSelect value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map((l) => <option key={l}>{l}</option>)}</NativeSelect></Field>
        <Field label="Expiry date (if any)"><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
      </div>
      <Field label="File"><Input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
      <Button onClick={send} disabled={!file || busy}>{busy ? <Loader2 className="animate-spin" /> : null}Upload</Button>
    </div>
  );
}
