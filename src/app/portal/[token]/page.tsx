import { ShieldCheck } from "lucide-react";
import { PortalUpload } from "@/components/portal-upload";
import { loadPortal } from "@/lib/portal";
import { label } from "@/lib/format";

export const metadata = { title: "Secure document upload" };
export const dynamic = "force-dynamic";

/** Public page behind a supplier's magic link: no account needed, scoped to one supplier. */
export default async function PortalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await loadPortal(token);
  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-center gap-2"><ShieldCheck className="h-6 w-6 text-compliant" /><span className="font-semibold">Secure document upload</span></div>
        {!r.ok ? <div className="rounded-lg border border-red-200 bg-white p-6 text-red-800" role="alert">{r.error.message}</div> : (
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <h1 className="text-lg font-semibold">{r.value.company} requests documents from {r.value.supplier}</h1>
            {r.value.message ? <p className="mt-2 rounded-md bg-slate-50 p-3 text-sm">{r.value.message}</p> : null}
            <p className="mt-2 text-sm text-muted-foreground">Requested: {r.value.doc_types.map(label).join(", ")} · link valid until {new Date(r.value.expires_at).toUTCString().slice(0, 16)} · {r.value.uploads_left} upload(s) left</p>
            <PortalUpload token={token} docTypes={r.value.doc_types} />
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">Files are stored privately and reviewed by the importer&apos;s food safety team. PDF, JPG, PNG, Word or Excel, up to 25 MB.</p>
      </div>
    </main>
  );
}
