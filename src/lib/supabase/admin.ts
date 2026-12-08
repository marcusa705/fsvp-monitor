import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "@/lib/env";

/**
 * SERVICE-ROLE client (bypasses RLS). Only used AFTER the route has authenticated
 * the user and authorised the action, and always with an explicit
 * organization_id filter: risk recompute, monitor runs, portal uploads, invites.
 */
export function createServiceClient() {
  return createClient(publicEnv.supabaseUrl(), serverEnv.serviceRoleKey(), { auth: { persistSession: false, autoRefreshToken: false } });
}
