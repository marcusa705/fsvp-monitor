import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { createUserClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

async function signIn(formData: FormData) {
  "use server";
  const db = await createUserClient();
  const next = String(formData.get("next") || "/dashboard");
  const { error } = await db.auth.signInWithPassword({ email: String(formData.get("email")), password: String(formData.get("password")) });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}&next=${encodeURIComponent(next)}`);
  redirect(next.startsWith("/") ? next : "/dashboard");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center bg-navy p-6">
      <form action={signIn} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-8 shadow-2xl">
        <div className="flex items-center gap-2 text-navy">
          <ShieldCheck className="h-7 w-7 text-compliant" />
          <div><h1 className="text-xl font-bold">Vettly</h1><p className="text-xs text-muted-foreground">FSVP compliance for U.S. food importers</p></div>
        </div>
        <input type="hidden" name="next" value={sp.next ?? "/dashboard"} />
        <Field label="Work email"><Input name="email" type="email" required autoComplete="username" /></Field>
        <Field label="Password"><Input name="password" type="password" required autoComplete="current-password" /></Field>
        {sp.error ? <p className="rounded-md bg-red-50 p-2 text-sm text-red-700" role="alert">{sp.error}</p> : null}
        <Button className="w-full" type="submit">Sign in</Button>
        <p className="text-center text-xs text-muted-foreground">Demo: qi@harborvine.test / VettlyDemo!2026</p>
      </form>
    </main>
  );
}
