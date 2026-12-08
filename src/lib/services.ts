import "server-only";
import { createFdaDataSource } from "@core/fda-source.ts";
import { buildMockFixtures } from "@core/fda-fixtures.ts";
import { createDocumentExtractor } from "@core/extraction.ts";
import { createMonitorRepo, createRiskRepo } from "@core/supabase-repo.ts";
import { evaluateRiskContext, recomputeSupplierRisk } from "@core/risk-service.ts";
import { err, ok } from "@core/result.ts";
import { hasServiceRole, serverEnv } from "@/lib/env";
import { createUserClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/admin";

export const today = () => new Date().toISOString().slice(0, 10);

/** Live FDA adapter when FDA_DD_USER/FDA_DD_KEY are set, deterministic mock otherwise. */
export const fdaSource = () => createFdaDataSource(serverEnv.fda(), buildMockFixtures(today()));
/** OpenAI extractor when OPENAI_API_KEY is set, mock otherwise. */
export const extractor = () => createDocumentExtractor(serverEnv.ai());

export const monitorRepo = () => createMonitorRepo(createServiceClient(), today);

/**
 * Recompute a supplier's risk (service role, explicitly org-scoped) and persist it. Never throws.
 * Without SUPABASE_SERVICE_ROLE_KEY it computes the same result through the user's RLS client
 * and returns it WITHOUT saving (risk columns are server-write-only), so pages still explain scores.
 */
export async function recomputeRisk(orgId: string, supplierId: string) {
  if (!hasServiceRole()) {
    const ctx = await createRiskRepo(await createUserClient()).loadRiskContext(orgId, supplierId, today());
    return ctx.ok ? ok({ ...evaluateRiskContext(ctx.value, today()), persisted: false }) : err(ctx.error.code, ctx.error.message);
  }
  const r = await recomputeSupplierRisk(createRiskRepo(createServiceClient()), orgId, supplierId, today());
  if (!r.ok) console.error(JSON.stringify({ at: "recomputeRisk", orgId, supplierId, error: r.error }));
  return r;
}
