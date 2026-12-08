import "server-only";
import { createFdaDataSource } from "@core/fda-source.ts";
import { buildMockFixtures } from "@core/fda-fixtures.ts";
import { createDocumentExtractor } from "@core/extraction.ts";
import { createMonitorRepo, createRiskRepo } from "@core/supabase-repo.ts";
import { recomputeSupplierRisk } from "@core/risk-service.ts";
import { serverEnv } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/admin";

export const today = () => new Date().toISOString().slice(0, 10);

/** Live FDA adapter when FDA_DD_USER/FDA_DD_KEY are set, deterministic mock otherwise. */
export const fdaSource = () => createFdaDataSource(serverEnv.fda(), buildMockFixtures(today()));
/** OpenAI extractor when OPENAI_API_KEY is set, mock otherwise. */
export const extractor = () => createDocumentExtractor(serverEnv.ai());

export const monitorRepo = () => createMonitorRepo(createServiceClient(), today);

/** Recompute a supplier's risk (service role, explicitly org-scoped). Never throws. */
export async function recomputeRisk(orgId: string, supplierId: string) {
  const r = await recomputeSupplierRisk(createRiskRepo(createServiceClient()), orgId, supplierId, today());
  if (!r.ok) console.error(JSON.stringify({ at: "recomputeRisk", orgId, supplierId, error: r.error }));
  return r;
}
