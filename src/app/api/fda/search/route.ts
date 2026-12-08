import { fail, route } from "@/lib/api";
import { fdaSource } from "@/lib/services";

/** GET /api/fda/search?q=&country= — firm type-ahead against FDA records (Vettly 1 onboarding). */
export const GET = route("read", async (req) => {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 120);
  const country = url.searchParams.get("country");
  if (q.trim().length < 3) return [];
  const r = await fdaSource().searchFirms(q, country && /^[A-Z]{2}$/.test(country) ? country : null);
  if (!r.ok) fail(r.error.code, r.error.message);
  return r.ok ? r.value : [];
});
