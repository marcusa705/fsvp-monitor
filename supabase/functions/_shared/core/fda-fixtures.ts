/**
 * Deterministic mock FDA data for development, demos and tests.
 * FEIs match supabase/seed.sql. All firms, FEIs and reference numbers are FICTIONAL
 * (Import Alert 16-129 is a real alert number used for realism; the listing is not).
 * Dates are computed relative to "today" so the demo never goes stale.
 */
import type { FdaRecord, MockFixtures } from "./fda-source.ts";
import { addDays, isoDate } from "./dates.ts";

export const SEED_FEI = {
  frantoio: "3012845571",
  mekong: "3009377412",
  aguacates: "3004563201",
  andes: "3011198764",
  malabar: "3006781123",
  anatolia: "3010442290",
  salmones: "3003120987",
  siam: "3007659940",
} as const;

const rec = (r: Partial<FdaRecord> & Pick<FdaRecord, "source" | "external_id" | "title">): FdaRecord => ({
  event_date: null, classification: null, summary: r.title, url: null, severity: "low", needs_match_review: false,
  matched_fei: null, firm_name: null, country: null, product_code: null, is_active: true, details: { fixture: true }, ...r,
});

export function buildMockFixtures(today: string = isoDate(new Date())): MockFixtures {
  const d = (n: number) => addDays(today, -n);
  return {
    byFei: {
      [SEED_FEI.frantoio]: [
        rec({ source: "inspection", external_id: "MOCK-INS-IT-1101", event_date: d(540), classification: "NAI", title: "FDA inspection classified NAI", summary: "Foreign food inspection - Olive oil", matched_fei: SEED_FEI.frantoio }),
      ],
      [SEED_FEI.mekong]: [
        rec({ source: "import_refusal", external_id: "MOCK-REF-VN-2201", event_date: d(120), classification: "Charges NITROFURAN", title: "FDA import refusal", summary: "Shrimp, frozen, peeled - FDA sampled", severity: "critical", matched_fei: SEED_FEI.mekong, product_code: "16J--17" }),
        rec({ source: "import_refusal", external_id: "MOCK-REF-VN-2202", event_date: d(95), classification: "Charges VETDRUGRES", title: "FDA import refusal", summary: "Shrimp, frozen, raw", severity: "critical", matched_fei: SEED_FEI.mekong, product_code: "16J--17" }),
      ],
      [SEED_FEI.aguacates]: [
        rec({ source: "inspection", external_id: "MOCK-INS-MX-3301", event_date: d(700), classification: "VAI", title: "FDA inspection classified VAI", summary: "Produce Safety - Avocados", severity: "medium", matched_fei: SEED_FEI.aguacates }),
        rec({ source: "citation", external_id: "MOCK-INS-MX-3301-21CFR112.111", event_date: d(700), classification: "21 CFR 112.111", title: "Form FDA 483 citation", summary: "Sanitation of harvest containers not documented", severity: "medium", matched_fei: SEED_FEI.aguacates }),
      ],
      [SEED_FEI.andes]: [
        rec({ source: "inspection", external_id: "MOCK-INS-PE-4401", event_date: d(400), classification: "NAI", title: "FDA inspection classified NAI", summary: "Foreign food inspection - Grains", matched_fei: SEED_FEI.andes }),
      ],
      [SEED_FEI.malabar]: [
        rec({ source: "warning_letter", external_id: "MOCK-WL-IN-5501", event_date: d(70), classification: "Warning Letter", title: "FDA Warning Letter", summary: "Salmonella in ground black pepper; inadequate preventive controls (21 CFR 117)", severity: "critical", matched_fei: SEED_FEI.malabar }),
        rec({ source: "inspection", external_id: "MOCK-INS-IN-5500", event_date: d(150), classification: "OAI", title: "FDA inspection classified OAI", summary: "Foreign food inspection - Spices", severity: "critical", matched_fei: SEED_FEI.malabar }),
      ],
      [SEED_FEI.anatolia]: [
        // NOT in seed.sql: running the monitor creates this as a NEW alert (demo of the rules engine).
        rec({ source: "citation", external_id: "MOCK-INS-TR-6601-21CFR117.35", event_date: d(10), classification: "21 CFR 117.35", title: "Form FDA 483 citation", summary: "Pest control in drying area", severity: "medium", matched_fei: SEED_FEI.anatolia }),
      ],
      [SEED_FEI.salmones]: [],
      [SEED_FEI.siam]: [],
    },
    byName: [],
    recalls: [],
    importAlerts: [
      {
        feis: [SEED_FEI.mekong],
        productCodePrefixes: [],
        countries: [],
        record: rec({
          source: "import_alert", external_id: "IA-16-129:3009377412", event_date: d(80), classification: "DWPE",
          title: "Import Alert 16-129 listing (DWPE)",
          summary: "Detention Without Physical Examination of aquaculture seafood products due to unapproved drugs (nitrofurans)",
          url: "https://www.accessdata.fda.gov/cms_ia/importalert_33.html", severity: "critical",
        }),
      },
    ],
    registrations: {
      [SEED_FEI.frantoio]: { status: "Active", registration_number: "11873462910", renewed_on: d(40) },
      [SEED_FEI.mekong]: { status: "Active", registration_number: "17720498123", renewed_on: d(60) },
      [SEED_FEI.aguacates]: { status: "Active", registration_number: "13391048721", renewed_on: d(55) },
      [SEED_FEI.andes]: { status: "Active", registration_number: "19937710245", renewed_on: d(30) },
      [SEED_FEI.malabar]: { status: "Active", registration_number: "15520398811", renewed_on: d(45) },
      [SEED_FEI.anatolia]: { status: "Active", registration_number: "12209847756", renewed_on: d(20) },
    },
    firms: [
      { name: "Frantoio Colline Toscane S.r.l.", fei: SEED_FEI.frantoio, city: "Montalcino", country: "IT", address: "Via del Frantoio 12, Montalcino", inspections: 1, refusals: 0, recalls: 0, last_activity: d(540) },
      { name: "Mekong Delta Seafood JSC", fei: SEED_FEI.mekong, city: "Can Tho", country: "VN", address: "Tra Noc Industrial Zone, Can Tho", inspections: 0, refusals: 2, recalls: 0, last_activity: d(95) },
      { name: "Costa Verde Olive Cooperative", fei: "3018800421", city: "Jaén", country: "ES", address: "Carretera de Úbeda km 4, Jaén", inspections: 2, refusals: 0, recalls: 0, last_activity: d(300) },
    ],
  };
}
