"use client";
import { useState } from "react";
import { FileArchive, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** FDA Audit Readiness Mode: one click compiles the inspection binder (ZIP or merged PDF). */
export function ExportButton({ supplierId, compact }: { supplierId?: string; compact?: boolean }) {
  const [busy, setBusy] = useState<"zip" | "pdf" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  async function run(format: "zip" | "pdf") {
    setBusy(format); setError(null); setWarn(null);
    try {
      const qs = new URLSearchParams({ format, ...(supplierId ? { supplierId } : {}) });
      const res = await fetch(`/api/export/binder?${qs}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? `Export failed (HTTP ${res.status})`);
      }
      const gaps = Number(res.headers.get("x-binder-warnings") ?? 0);
      if (gaps) setWarn(`${gaps} gap(s) noted in the index`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `fsvp-binder.${format}`;
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-1">
        <Button onClick={() => run("zip")} disabled={!!busy} className="bg-alert hover:bg-alert/90" title="Signed FSVP plans, hazard analyses, QI credentials and valid certificates, indexed with SHA-256 hashes">
          {busy === "zip" ? <Loader2 className="animate-spin" /> : <FileArchive />} {compact ? "FDA export" : "FDA Inspection Export (ZIP)"}
        </Button>
        <Button variant="outline" onClick={() => run("pdf")} disabled={!!busy}>{busy === "pdf" ? <Loader2 className="animate-spin" /> : null}PDF</Button>
      </div>
      {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : warn ? <p className="text-xs text-expiring">{warn}</p> : null}
    </div>
  );
}
