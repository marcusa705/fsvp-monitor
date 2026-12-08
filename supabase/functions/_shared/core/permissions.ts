/**
 * Role-aware permissions. The UI uses `can()` to hide controls; API routes call
 * `requirePermission()`; the database enforces the same rules again with RLS,
 * guard triggers and the SECURITY DEFINER signing functions.
 */
import type { UserRole } from "./types.ts";

export type Action =
  | "read"
  | "edit_records"          // suppliers, products, documents, CAPA, verification…
  | "confirm_document"
  | "sign_plan"              // FSVP plan / supplier evaluation sign-off
  | "close_capa"
  | "manage_users"
  | "edit_org_settings"
  | "run_monitor"
  | "export_binder"
  | "create_upload_link"
  | "void_record";

export interface Actor {
  role: UserRole;
  qi_designated: boolean;
  qi_credentials: { basis?: string | null } | null;
}

const hasQiBasis = (a: Actor) => !!a.qi_credentials?.basis && String(a.qi_credentials.basis).trim() !== "";
export const isSigningQi = (a: Actor) => (a.role === "Qualified_Individual" || (a.role === "Admin" && a.qi_designated)) && hasQiBasis(a);

export function can(a: Actor | null | undefined, action: Action): boolean {
  if (!a) return false;
  const writer = a.role === "Admin" || a.role === "Qualified_Individual";
  switch (action) {
    case "read":
    case "export_binder":
      return true;
    case "edit_records":
    case "confirm_document":
    case "create_upload_link":
    case "void_record":
      return writer;
    case "sign_plan":
    case "close_capa":
      return isSigningQi(a);
    case "manage_users":
    case "edit_org_settings":
    case "run_monitor":
      return a.role === "Admin";
  }
}

export function whyNot(a: Actor | null | undefined, action: Action): string | null {
  if (can(a, action)) return null;
  if (!a) return "Sign in first";
  if (action === "sign_plan" || action === "close_capa") {
    if (a.role === "Viewer") return "Viewers cannot sign";
    if (a.role === "Admin" && !a.qi_designated) return "Only a Qualified Individual can sign. An Admin can be designated as QI in Settings → QI roster.";
    return "Add your QI qualifications (21 CFR 1.503) in Settings → QI roster before signing";
  }
  if (a.role === "Viewer") return "Viewers have read-only access";
  return "Only an Admin can do this";
}
