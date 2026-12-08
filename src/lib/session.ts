import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createUserClient } from "@/lib/supabase/server";
import type { UserRole } from "@core/types.ts";
import type { Actor } from "@core/permissions.ts";

export interface SessionUser extends Actor {
  id: string;
  email: string;
  full_name: string;
  organization_id: string;
  organization_name: string;
}

/** The signed-in user's profile (RLS-scoped), or null. Cached per request. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const db = await createUserClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return null;
  const { data } = await db.from("users")
    .select("id,email,full_name,role,qi_designated,qi_credentials,organization_id,is_active,organizations(name)")
    .eq("id", auth.user.id).maybeSingle();
  if (!data || !data.is_active) return null;
  const org = data.organizations as unknown as { name: string } | null;
  return {
    id: data.id, email: data.email, full_name: data.full_name, role: data.role as UserRole,
    qi_designated: data.qi_designated, qi_credentials: data.qi_credentials as Actor["qi_credentials"],
    organization_id: data.organization_id, organization_name: org?.name ?? "",
  };
});

export async function requireUser(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  return u;
}
