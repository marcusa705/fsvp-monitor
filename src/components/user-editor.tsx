"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";

type U = { id: string; full_name: string; role: string; qi_designated: boolean; is_active: boolean; qi_credentials: Record<string, unknown> | null };

export function UserEditor({ user, isAdmin, isSelf }: { user: U; isAdmin: boolean; isSelf: boolean }) {
  const router = useRouter();
  const c = user.qi_credentials ?? {};
  const [f, setF] = useState({ role: user.role, qi_designated: user.qi_designated, is_active: user.is_active, basis: (c.basis as string) ?? "", education: (c.education as string) ?? "", training_date: (c.training_date as string) ?? "", experience: (c.experience as string) ?? "", languages: Array.isArray(c.languages) ? (c.languages as string[]).join(", ") : "", credential_expires: (c.credential_expires as string) ?? "" });
  const [error, setError] = useState<string | null>(null);
  async function save() {
    const r = await api(`/api/users/${user.id}`, { method: "PATCH", json: {
      ...(isAdmin && !isSelf ? { role: f.role, is_active: f.is_active } : {}), ...(isAdmin ? { qi_designated: f.qi_designated } : {}),
      qi_credentials: { ...c, basis: f.basis || null, education: f.education || null, training_date: f.training_date || null, experience: f.experience || null, languages: f.languages.split(",").map((x) => x.trim()).filter(Boolean), credential_expires: f.credential_expires || null },
    } });
    if (!r.ok) setError(r.error.message); else router.refresh();
  }
  return (
    <Dialog>
      <DialogTrigger asChild><Button size="sm" variant="outline">Edit</Button></DialogTrigger>
      <DialogContent title={user.full_name} description="Role and 21 CFR 1.503 qualifications (education, training or experience, language skills)">
        <div className="grid gap-3 sm:grid-cols-2">
          {isAdmin && !isSelf ? <Field label="Role"><NativeSelect value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option>Admin</option><option value="Qualified_Individual">Qualified Individual</option><option>Viewer</option></NativeSelect></Field> : null}
          {isAdmin ? <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={f.qi_designated} onChange={(e) => setF({ ...f, qi_designated: e.target.checked })} />Admin is also a designated QI</label> : null}
          <Field label="Qualification basis (required to sign)" className="sm:col-span-2"><Input value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })} placeholder="e.g. FSPCA FSVP course, certificate #" /></Field>
          <Field label="Education"><Input value={f.education} onChange={(e) => setF({ ...f, education: e.target.value })} /></Field>
          <Field label="Training date"><Input type="date" value={f.training_date} onChange={(e) => setF({ ...f, training_date: e.target.value })} /></Field>
          <Field label="Experience" className="sm:col-span-2"><Textarea className="min-h-9" value={f.experience} onChange={(e) => setF({ ...f, experience: e.target.value })} /></Field>
          <Field label="Languages (comma separated)" hint="A QI must be able to read records in the supplier's language"><Input value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} /></Field>
          <Field label="Credential expires"><Input type="date" value={f.credential_expires} onChange={(e) => setF({ ...f, credential_expires: e.target.value })} /></Field>
          {isAdmin && !isSelf ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Active</label> : null}
        </div>
        {error ? <ErrorNote className="mt-3" message={error} /> : null}
        <Button className="mt-4" onClick={save}>Save</Button>
      </DialogContent>
    </Dialog>
  );
}
