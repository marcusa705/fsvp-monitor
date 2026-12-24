// Vettly (VICS Foods and its sister companies) — V1.
// Static single-page app. Supabase Auth for sign-in; row-level security limits data to active staff,
// editors/admins can change records, viewers read only. Nothing in this app deletes records.
import { createClient } from "./supabase.js"; // official @supabase/supabase-js, bundled locally

// Invite and password-reset emails land here with "type=invite|recovery" in the address; remember it before sign-in clears it.
let AUTH_TYPE = (/[#&?]type=(invite|recovery)/.exec(location.hash + location.search) || [])[1] || null;
const SUPABASE_URL = "https://djwcwobvvjjspnegzasn.supabase.co";
const SUPABASE_KEY = "sb_publishable_ZMBomW7KtoMuEFnGKfajlg_cSlI433f"; // publishable key: safe in the browser
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// ---------- vocabulary ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $("#view");
const STATUSES = ["pending", "approved", "conditional", "watch", "hold", "not_required"];
const STATUS_LABEL = { pending: "Pending", approved: "Approved", conditional: "Conditional", watch: "Watch", hold: "On Hold", not_required: "Not required" };
const STATUS_HELP = { pending: "Not approved yet", approved: "OK to buy", conditional: "OK to buy with conditions", watch: "OK to buy, keep an eye on it", hold: "Do not buy", not_required: "FSVP doesn't apply" };
const LINK_STATUS = { pending: "Pending", approved: "Approved", conditional: "Conditional", on_hold: "On Hold", archived: "Archived" };
const ITEM_TYPE = { finished_sku: "Finished SKU", ingredient: "Ingredient", packaging: "Packaging" };
const CONTROLLED_BY = { supplier: "The foreign supplier", supplier_raw_material_supplier: "The supplier's raw-material supplier", importer: "Us (the importer)", customer: "Our customer", not_applicable: "No hazard needs control" };
const ACTIVITY = { onsite_audit: "Onsite audit", sampling_testing: "Sampling & testing", records_review: "COA / records review", other: "Other" };
const SOURCE = { lab_test: "Failed lab test", certificate_expiry: "Expired certificate", audit_gap: "Audit finding / gap", fda_finding: "FDA finding", discrepancy: "Discrepancy", other: "Other" };
const DOC_TYPES = ["Certificate (GFSI/other)", "Audit report", "COA / lab results", "Hazard analysis", "Supplier questionnaire", "Specification", "Customer assurance", "Corrective action evidence",
  "Conflict-of-interest statement", "Small-supplier assurance (every 2 years)", "CFIA / foreign regulator good standing", "FDA process filing (FCE/SID)", "Other"];
// Company-level documents (no supplier) also get these types.
const INTERNAL_DOC_TYPES = ["Label artwork", "FSVP written procedure", "Broker FSVP-importer instructions", "QI training record", "DUNS confirmation"];
// Documents that must be renewed on a fixed cycle get a default expiry when none is entered.
const DOC_DEFAULT_YEARS = { "Small-supplier assurance (every 2 years)": 2, "Customer assurance": 1, "Conflict-of-interest statement": 1, "CFIA / foreign regulator good standing": 1 };
const defaultExpiry = (type, given) => given || (DOC_DEFAULT_YEARS[type] ? addYears(DOC_DEFAULT_YEARS[type]) : null);
// FSVP pathway for each food from each supplier (21 CFR 1.501-1.513).
const PATHWAYS = {
  full: "Full FSVP (hazard analysis, evaluation, verification)",
  exempt: "Exempt (1.501) — give the section and reason",
  haccp: "Juice or seafood HACCP importer rules (1.501(b))",
  customer_control: "Hazard controlled by us or our customer (1.507)",
  small_supplier: "Small supplier / very small importer (1.512)",
  recognized_system: "Recognized food safety system, e.g. Canada (1.513)",
};
const PATHWAY_SHORT = { full: "Full FSVP", exempt: "Exempt", haccp: "Juice/seafood HACCP", customer_control: "Customer control (1.507)", small_supplier: "Small supplier (1.512)", recognized_system: "Recognized system (1.513)" };
const SUPPLIER_TYPE = { manufacturer: "Makes the food (manufacturer / grower)", trader: "Trader, exporter or distributor", unknown: "Not confirmed yet" };
const LANGS = ["English", "Portuguese", "Spanish", "French", "Dutch", "Arabic", "Hindi", "Thai", "Chinese", "Sinhala", "Urdu", "Other"];
const ROLES = { admin: "Admin — everything, including users and accuracy decisions", editor: "Employee — view everything, add suppliers and records", viewer: "Viewer — read only" };
const ROLE_NAME = { admin: "Admin", editor: "Employee", viewer: "Viewer" };
const SUP_TABS = [["overview", "Overview & Risk"], ["items", "Linked SKUs & Items"], ["verification", "Verification Schedule & History"], ["reevaluations", "3-Year Reevaluations"], ["documents", "Documents & Translations"], ["capas", "CAPAs"]];
let me = null, myRole = "viewer";

// ---------- helpers ----------
// Only plain web links from FDA data become clickable (no javascript: or other schemes).
const httpUrl = (u) => /^https?:\/\//i.test(String(u ?? ""));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Local calendar date (not UTC: after ~7 pm Eastern the UTC date is already tomorrow).
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const addDays = (n, from = today()) => { const d = new Date(from + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const addYears = (n, from = today()) => { const d = new Date(String(from).slice(0, 10) + "T12:00:00"); d.setFullYear(d.getFullYear() + n); return d.toISOString().slice(0, 10); };
const fmtDate = (d) => d ? new Date(String(d).length === 10 ? d + "T12:00:00" : d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—";
const fmtDateTime = (d) => d ? new Date(d).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—";
const daysUntil = (d) => Math.round((new Date(String(d).slice(0, 10) + "T12:00:00") - new Date(today() + "T12:00:00")) / 864e5);
const badge = (tone, label) => `<span class="badge b-${esc(tone)}">${esc(label)}</span>`;
const statusBadge = (s) => badge(s, STATUS_LABEL[s] ?? s);
const linkBadge = (s) => badge(s === "on_hold" ? "hold" : s, LINK_STATUS[s] ?? s);
const dueBadge = (d) => {
  if (!d) return "—";
  const n = daysUntil(d);
  if (n < 0) return `${fmtDate(d)} ${badge("overdue", `${-n}d overdue`)}`;
  if (n === 0) return `${fmtDate(d)} ${badge("overdue", "today")}`;
  if (n <= 30) return `${fmtDate(d)} ${badge("warning", `in ${n}d`)}`;
  return fmtDate(d);
};
const fdaProfile = (fei) => `https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${encodeURIComponent(fei)}`;
const go = (hash) => { location.hash = hash; };
const qs = () => new URLSearchParams(location.hash.split("?")[1] ?? "");
let STATUS_NOTE = 0; // when setSupplierStatus last showed "ask an admin" (see below)
function toast(msg, ms = 3500) {
  // Don't cover the "ask an admin to change the status" note with a routine success message right after it.
  if (Date.now() - STATUS_NOTE < 1500 && ms <= 5000) return; const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), ms); }
// A slow or dropped connection (database busy, network blip) is retried by the page loader before anyone sees it.
const transientErr = (e) => e?.code === "57014" || /statement timeout|timed out|Failed to fetch|NetworkError|Load failed|\b50[234]\b/i.test(String(e?.message ?? e ?? ""));
async function q(promise) { const { data, error } = await promise; if (error) { if (!transientErr(error)) toast("Error: " + error.message, 7000); throw error; } return data; }
const formData = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? (v.trim() || null) : v]));
const opts = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("");
const empty = (title, text, btn = "") => `<div class="empty-box"><strong>${esc(title)}</strong><p>${esc(text)}</p>${btn}</div>`;
const head = (title, help, right = "") => `<div class="page-head"><div><h1>${esc(title)}</h1>${help ? `<p class="help">${esc(help)}</p>` : ""}</div><div class="actions">${right}</div></div>`;
const linkBtn = (hash, label, cls = "") => `<a class="btn ${cls}" href="${esc(hash)}">${esc(label)}</a>`;
// Per-user features (Marcus, Dec 14): Admin → Users & access has a checkbox per feature per person. staff.features keeps
// only the boxes changed from the person's access-level defaults; the database (has_feature) uses the same rule.
const FEATURES = [
  ["Everyday work", [["discovery", "Product discovery"], ["add_suppliers", "Add suppliers & facilities"], ["records", "Add documents & records"], ["import_history", "Import history"]]],
  ["Supplier decisions", [["fsvp_status", "Change FSVP status"], ["confirm_fei", "Confirm FEI numbers & FDA matches"], ["close_alerts", "Close FDA alerts"], ["archive", "Archive / restore suppliers"]]],
  ["Admin pages", [["reports", "Reports"], ["health", "System health"], ["email", "Email notifications"], ["audit", "Audit trail"]]],
];
const FEATURE_DEFAULT = { editor: ["discovery", "add_suppliers", "records", "import_history"], viewer: ["discovery", "import_history"] };
const featureDefault = (role, k) => role === "admin" || (FEATURE_DEFAULT[role] ?? []).includes(k);
const featureOn = (u, k) => (u?.features && k in u.features ? !!u.features[k] : featureDefault(u?.role, k));
let myStaff = null;
const can = (k) => featureOn(myStaff ?? { role: myRole }, k);
const canEdit = () => can("records") || can("add_suppliers");
// Admin controls (Dec 14, Marcus): changes that decide whether Vettly's data is accurate are admins only (supplier status,
// FEI numbers, confirming FDA matches, closing FDA alerts, archive / delete / restore). The database enforces the same rule.
const isAdmin = () => myRole === "admin";
// Supplier FSVP status is admins only. When an editor's action would change it (signing an evaluation, a hold), their
// record is still saved and they're told an admin needs to update the status.
// Returns true when the status was changed, false when an admin still needs to do it (callers keep that message on screen).
async function setSupplierStatus(id, status) {
  if (!can("fsvp_status")) { STATUS_NOTE = Date.now(); toast(`Saved. Only an admin can change the supplier's status, so ask an admin to set it to "${STATUS_LABEL[status] ?? status}".`, 8000); return false; }
  await q(sb.from("suppliers").update({ fsvp_status: status }).eq("id", id));
  return true;
}
// Round initials badge (supplier "profile picture"); color picked from the name so it stays the same.
const AV_COLORS = ["#2563EB", "#7C3AED", "#DB2777", "#EA580C", "#059669", "#0891B2", "#4F46E5", "#B45309"];
const avatar = (name = "") => { const w = String(name).replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean); const ini = ((w[0]?.[0] ?? "?") + (w[1]?.[0] ?? "")).toUpperCase(); let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `<span class="avatar" style="background:${AV_COLORS[h % AV_COLORS.length]}" aria-hidden="true">${esc(ini)}</span>`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---------- data: small dataset, load what a page needs in one go ----------
// A page load that finishes after the user has already moved to another page must not paint over it.
let ROUTE_SEQ = 0;
const superseded = (seq) => { if (seq !== ROUTE_SEQ) throw Object.assign(new Error("Page changed"), { superseded: true }); };
async function loadAll() {
  const seq = ROUTE_SEQ;
  const t = (name, order, asc = true) => q(sb.from(name).select("*").order(order, { ascending: asc }));
  let [suppliers, items, links, hazards, evals, verifs, cas, assur, docs, events, alerts, qis, due] = await Promise.all([
    t("suppliers", "name"), t("items", "code"), t("supplier_foods", "name"), t("hazard_analyses", "analysis_date", false),
    t("fsvp_evaluations", "evaluation_date", false), t("verification_activities", "created_at", false), t("corrective_actions", "opened_on", false),
    t("customer_assurances", "assurance_received_on", false), t("supplier_documents", "uploaded_at", false), t("fda_events", "event_date", false),
    t("alerts", "created_at", false), t("qualified_individuals", "full_name"), t("due_items", "due_on"),
  ]);
  // Facilities (plants) per supplier, Dec 1. A missing table or a failed load just means "no facilities" here.
  const facilities = await sb.from("supplier_facilities").select("*").order("name").then((r) => (r.error ? [] : r.data ?? []), () => []);
  superseded(seq);
  MENU_SUPS = suppliers.filter((x) => x.fsvp_status !== "not_required" && !x.archived_at); MENU_ARCH = suppliers.filter((x) => x.fsvp_status !== "not_required" && x.archived_at && !x.hidden_at); MENU_HIDDEN = suppliers.filter((x) => x.hidden_at); MENU_EVENTS = events; MENU_LINKS = links; MENU_FACS = facilities.filter((f) => !f.archived_at); // keeps the left-menu list, its score dots and "linked to FDA" current (facilities too, Dec 8)
  const D = filterToCompany({ suppliers, items, links, hazards, evals, verifs, cas, assur, docs, events, alerts, qis, due });
  // Voided records (entered in error, duplicates…) are kept forever but hidden from working views.
  D.voided = {};
  for (const k of ["links", "hazards", "evals", "verifs", "cas", "docs", "assur"]) { D.voided[k] = D[k].filter((r) => r.voided_at); D[k] = D[k].filter((r) => !r.voided_at); }
  const voidIds = new Set(Object.values(D.voided).flat().map((r) => r.id));
  D.due = D.due.filter((d) => !voidIds.has(d.ref_id));
  ({ suppliers, items, links, hazards } = D);
  D.sup = Object.fromEntries(suppliers.map((s) => [s.id, s]));
  D.item = Object.fromEntries(items.map((i) => [i.id, i]));
  D.link = Object.fromEntries(links.map((l) => [l.id, l]));
  D.qi = Object.fromEntries(qis.map((x) => [x.id, x]));
  D.linkName = (l) => { if (!l) return "All items"; const it = D.item[l.item_id]; return it ? `${it.code} · ${it.name}` : l.name; };
  D.linkById = (id) => (id ? D.linkName(D.link[id]) : "All items");
  D.activeLinks = (sid) => links.filter((l) => l.supplier_id === sid && l.active && l.link_status !== "archived");
  D.itemHAs = (itemId) => hazards.filter((h) => h.item_id === itemId);
  // Archived suppliers (swiped away in the left panel) keep every record but leave the working views. See #/archived.
  const arch = new Set(D.suppliers.filter((s) => s.archived_at).map((s) => s.id));
  D.archived = { suppliers: D.suppliers.filter((s) => s.archived_at && !s.hidden_at) }; D.hidden = D.suppliers.filter((s) => s.hidden_at); // "deleted from view": still archived, nothing erased
  if (arch.size) {
    D.suppliers = D.suppliers.filter((s) => !arch.has(s.id));
    for (const k of ["links", "events", "alerts", "verifs", "docs", "hazards", "evals", "cas", "assur"]) D[k] = D[k].filter((r) => !arch.has(r.supplier_id));
    D.due = D.due.filter((d) => !arch.has(d.supplier_id));
  }
  D.facilities = facilities.filter((f) => !f.archived_at && D.sup[f.supplier_id] && (!CO || f.company_id === CO));
  D.facOf = (sid) => D.facilities.filter((f) => f.supplier_id === sid);
  buildSearchIndex(D);
  return D;
}

// The hard guardrail: is this supplier (or one of its items) blocked, and which SKUs does it hit?
function guardrail(D, s) {
  const links = D.activeLinks(s.id);
  const reasons = [], affected = new Set();
  if (s.fsvp_status === "hold") { reasons.push("the supplier is On Hold"); links.forEach((l) => affected.add(l.id)); }
  links.filter((l) => l.link_status === "on_hold").forEach((l) => { reasons.push(`${D.linkName(l)} is On Hold${l.hold_reason ? " (" + l.hold_reason + ")" : ""}`); affected.add(l.id); });
  const expired = D.due.filter((d) => d.supplier_id === s.id && ["audit_due", "verification_due"].includes(d.kind) && d.due_on && daysUntil(d.due_on) < 0);
  for (const d of expired) {
    reasons.push(`${d.item} expired ${fmtDate(d.due_on)}`);
    if (d.kind === "audit_due") affected.add(d.ref_id);
    else { const v = D.verifs.find((x) => x.id === d.ref_id); v?.food_id ? affected.add(v.food_id) : links.forEach((l) => affected.add(l.id)); }
  }
  return reasons.length ? { reasons, affected: [...affected].map((id) => D.link[id]).filter(Boolean) } : null;
}
const guardrailBanner = (D, s, g = guardrail(D, s)) => g ? `<div class="banner critical guard" role="alert">
  <div><strong>⚠ Do not purchase until resolved:</strong> ${esc(g.reasons.join("; "))}.
  <div class="affected"><strong>Affected SKUs:</strong> ${g.affected.length ? g.affected.map((l) => `<span class="chip">${esc(D.linkName(l))}</span>`).join(" ") : "all items from this supplier"}</div></div>
</div>` : "";

// Setup steps for a supplier (keeps navigation obvious)
function steps(D, s) {
  const links = D.activeLinks(s.id);
  const haOk = (l) => D.hazards.some((h) => (h.item_id && h.item_id === l.item_id) || h.food_id === l.id);
  const evalOk = (l) => D.evals.some((e) => e.food_id === l.id && e.signed_at) && l.next_evaluation_due && daysUntil(l.next_evaluation_due) >= 0;
  const verifs = D.verifs.filter((v) => v.supplier_id === s.id);
  const list = [
    { key: "items", label: "Items linked", done: links.length > 0, todo: "Link the items you buy from this supplier", go: `#/onboard?supplier=${s.id}` },
    { key: "items", label: "Hazard analysis", done: links.length > 0 && links.every(haOk), todo: "Do a hazard analysis for each item" },
    { key: "reevaluations", label: "Signed evaluation", done: links.length > 0 && links.every(evalOk) && !s.reevaluation_required, todo: s.reevaluation_required ? "Re-evaluate this supplier (FDA event)" : "Evaluate and sign for each item" },
    { key: "verification", label: "Verification", done: verifs.some((v) => v.status === "done") && !guardrail(D, s)?.reasons.some((r) => /expired/.test(r)), todo: "Complete a verification activity" },
    { key: "documents", label: "Documents", done: D.docs.some((d) => d.supplier_id === s.id && d.doc_status === "current" && d.review_status !== "pending_review"), todo: "Upload the certificate or audit report" },
  ];
  return { list, done: list.filter((x) => x.done).length, next: list.find((x) => !x.done) };
}

// A due verification is either a scheduled task (log its result) or the next round of a completed check (log a new one).
function verifHash(d, D) {
  const v = D.verifs.find((x) => x.id === d.ref_id);
  if (!v || v.status === "scheduled") return `#/suppliers/${d.supplier_id}/verification?task=${d.ref_id}`;
  return `#/suppliers/${d.supplier_id}/verification?type=${v.activity_type}&link=${v.food_id ?? ""}`;
}

// ---------- action queue: everything that needs doing, ranked by risk and urgency ----------
function actionQueue(D) {
  const rows = [];
  const add = (r) => rows.push(r);
  const supName = (id) => D.sup[id]?.name ?? "";
  for (const a of D.alerts.filter((a) => a.kind === "fda" && a.status !== "resolved")) {
    add({ prio: a.severity === "critical" ? 0 : 2, kind: "FDA finding", title: a.title, sid: a.supplier_id, item: "", due: a.created_at.slice(0, 10), dueText: `Found ${fmtDate(a.created_at)}`,
      actions: [[`#/suppliers/${a.supplier_id}/overview?event=${a.event_id ?? ""}`, "Review"]], alert: a });
  }
  for (const d of D.due) {
    const n = d.due_on ? daysUntil(d.due_on) : 0;
    const horizon = d.kind === "evaluation_due" ? 90 : 60;
    if (d.kind !== "reevaluation_required" && n > horizon) continue;
    const link = D.link[d.ref_id];
    const map = {
      reevaluation_required: ["Re-evaluate", [[`#/suppliers/${d.supplier_id}/reevaluations`, "Re-evaluate"]], 0],
      evaluation_due: ["3-year re-evaluation", [[`#/suppliers/${d.supplier_id}/reevaluations?link=${link ? d.ref_id : ""}`, "Re-evaluate"]], 2],
      audit_due: ["Onsite audit", [[`#/suppliers/${d.supplier_id}/verification?link=${d.ref_id}&type=onsite_audit`, "Log Verification"]], 1],
      verification_due: ["Verification", [[verifHash(d, D), "Log Verification"]], 2],
      document_expiring: ["Certificate / document", [[d.supplier_id ? `#/suppliers/${d.supplier_id}/documents?renew=${d.ref_id}` : `#/vault?doc=${d.ref_id}`, "Upload Renewal"]], 2],
      assurance_expiring: ["Customer assurance", [[`#/suppliers/${d.supplier_id}/items?assurance=${d.ref_id}`, "Renew Assurance"]], 3],
      corrective_action_due: ["CAPA", [[`#/capas/${d.ref_id}`, "Update CAPA"]], 2],
    }[d.kind];
    if (!map) continue;
    let prio = map[2];
    if (d.kind !== "reevaluation_required") prio = n < 0 ? Math.min(prio, 1) : n <= 30 ? prio : prio + 1;
    if (d.kind === "audit_due" && n < 0) prio = 0;
    const actions = [...map[1]];
    // (Open CAPA action removed)
    add({ prio, kind: map[0], title: d.item, sid: d.supplier_id, item: link ? D.linkName(link) : "", due: d.due_on, dueText: dueBadge(d.due_on), actions });
  }
  for (const d of D.docs.filter((d) => d.review_status === "pending_review" && d.doc_status === "current")) add({ prio: 1, kind: "Supplier upload", title: `Review supplier upload: ${d.doc_type}`, sid: d.supplier_id, item: d.item_id ? `${D.item[d.item_id]?.code ?? ""}` : "", due: d.uploaded_at?.slice(0, 10), dueText: `Received ${fmtDate(d.uploaded_at)}`, actions: [[`#/vault?doc=${d.id}`, "Review upload"]] });
  for (const c of D.cas.filter((c) => c.status === "pending_approval")) add({ prio: 1, kind: "CAPA approval", title: "Waiting for approval: " + c.issue, sid: c.supplier_id, item: c.food_id ? D.linkById(c.food_id) : "", due: c.due_date, dueText: dueBadge(c.due_date), actions: [[`#/capas/${c.id}`, "Approve & close"]] });
  for (const e of D.evals.filter((e) => !e.signed_at)) add({ prio: 2, kind: "Unsigned evaluation", title: "Evaluation needs a qualified individual's signature", sid: e.supplier_id, item: D.linkById(e.food_id), due: e.evaluation_date, dueText: fmtDate(e.evaluation_date), actions: [[`#/suppliers/${e.supplier_id}/reevaluations?sign=${e.id}`, "Sign"]] });
  for (const it of D.items.filter((i) => !i.archived_at)) {
    const used = D.links.some((l) => l.item_id === it.id && l.active && l.link_status !== "archived");
    if (!used) continue;
    const has = D.itemHAs(it.id);
    if (!has.length) add({ prio: 2, kind: "Hazard analysis", title: "No hazard analysis yet", sid: null, item: `${it.code} · ${it.name}`, itemId: it.id, due: null, dueText: "—", actions: [[`#/items/${it.id}?ha=new`, "Create HA"]] });
    else if (!has.some((h) => h.reviewed_at)) add({ prio: 2, kind: "Hazard analysis", title: "Hazard analysis not reviewed by a qualified individual", sid: null, item: `${it.code} · ${it.name}`, itemId: it.id, due: null, dueText: "—", actions: [[`#/items/${it.id}`, "Review HA"]] });
  }
  rows.forEach((r) => { r.supplier = r.sid ? supName(r.sid) : ""; });
  rows.sort((a, b) => a.prio - b.prio || String(a.due ?? "9999").localeCompare(String(b.due ?? "9999")));
  return rows;
}
const PRIO = [["critical", "Critical"], ["overdue", "High"], ["warning", "Medium"], ["muted", "Low"]];
function queueTable(rows, limit) {
  const list = limit ? rows.slice(0, limit) : rows;
  if (!list.length) return empty("You're all caught up", "Nothing is due, overdue or waiting on you.");
  return `<table class="queue stack"><thead><tr><th>Priority</th><th>What</th><th>Supplier</th><th>SKU / item</th><th>Due</th><th>Action</th></tr></thead><tbody>${list.map((r) => {
    const [tone, label] = PRIO[Math.min(r.prio, 3)];
    return `<tr><td>${badge(tone, label)}</td><td><div class="muted small">${esc(r.kind)}</div><strong>${esc(r.title)}</strong></td>
      <td>${r.sid ? `<a href="#/suppliers/${esc(r.sid)}">${esc(r.supplier)}</a>` : "—"}</td><td>${r.itemId ? `<a href="#/items/${esc(r.itemId)}">${esc(r.item)}</a>` : esc(r.item || "—")}</td>
      <td>${r.dueText}</td><td class="actions">${r.actions.filter(([h]) => canEdit() || !/capas\/new|sign=|ha=new/.test(h)).map(([h, l], i) => linkBtn(h, l, i === 0 ? "primary" : "")).join("")}${r.alert && can("close_alerts") ? `<button data-res="${esc(r.alert.id)}">Done</button>` : ""}</td></tr>`;
  }).join("")}</tbody></table>`;
}
function wireAlertDone(root = view) {
  $$("[data-res]", root).forEach((b) => b.addEventListener("click", async () => {
    const notes = await askText("What was done about this FDA finding? (saved with the record)");
    if (notes === null) return;
    await q(sb.from("alerts").update({ status: "resolved", resolution_notes: notes || null, acknowledged_by: me.email, acknowledged_at: new Date().toISOString() }).eq("id", b.dataset.res));
    toast("Marked as done."); route();
  }));
}

// In-page dialogs (work everywhere, including embedded previews)
function dialog(message, { input = false, choices = null } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement("div");
    d.className = "modal";
    d.innerHTML = `<div class="card modal-card" role="dialog" aria-modal="true"><p class="modal-msg"></p>${input ? '<textarea id="m-in"></textarea>' : ""}
      <div class="actions">${choices ? choices.map(([v, l], i) => `<button data-v="${esc(v)}" class="${i === 0 ? "primary" : ""}">${esc(l)}</button>`).join("") : `<button class="primary" data-v="__ok">OK</button><button data-v="__cancel">Cancel</button>`}</div></div>`;
    $(".modal-msg", d).textContent = message;
    document.body.appendChild(d);
    $$("button", d).forEach((b) => b.addEventListener("click", () => {
      d.remove();
      const v = b.dataset.v;
      resolve(choices ? v : v === "__ok" ? (input ? $("#m-in", d)?.value ?? "" : true) : input ? null : false);
    }));
    ($("#m-in", d) || $("button", d)).focus();
  });
}
const askYes = (m) => dialog(m);
const askText = (m) => dialog(m, { input: true });
const askChoice = (m, choices) => dialog(m, { choices });
// ---------- sign-in ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  await setSession(session);
  sb.auth.onAuthStateChange((ev, s) => {
    if (ev === "PASSWORD_RECOVERY") { AUTH_TYPE = "recovery"; return setSession(s); }
    if ((s?.user?.id ?? null) !== (me?.id ?? null)) setSession(s);
  });
}
// Sign-in chooser (Dec 24): every time Vettly is opened or someone signs in, pick FSVP, Food safety or Container tracking.
// Only FSVP is built. A link straight to a page (e.g. a supplier link in an email) skips the cards.
let HUB_PICKED = false;
const hubPicked = () => HUB_PICKED || !["", "#", "#/", "#/home"].includes(location.hash);
function showHub() {
  $("#app").classList.add("hidden"); $("#hub").classList.remove("hidden");
  $("#hub-hi").textContent = `Hi ${(me?.email ?? "").split("@")[0].replace(/^./, (c) => c.toUpperCase())}`;
}
function pickArea(area) {
  if (area !== "fsvp") return;
  HUB_PICKED = true;
  $("#hub").classList.add("hidden"); $("#app").classList.remove("hidden");
  if (!location.hash || location.hash === "#/") location.hash = "#/home";
  setSession({ user: me });
}
document.addEventListener("click", (e) => {
  const c = e.target.closest("#hub [data-area]"); if (c) return pickArea(c.dataset.area);
  const b = e.target.closest("#app .brand"); if (b) { e.preventDefault(); HUB_PICKED = false; showHub(); }
});
async function setSession(session) {
  me = session?.user ?? null;
  $("#login").classList.toggle("hidden", !!me);
  $("#app").classList.toggle("hidden", !me);
  if (!me) { $("#hub").classList.add("hidden"); HUB_PICKED = false; return; }
  $("#user-email").textContent = me.email;
  const staff = (await sb.from("staff").select("*").eq("email", me.email.toLowerCase()).maybeSingle()).data;
  if (!staff || staff.active === false) { view.innerHTML = `<div class="card"><h2>No access</h2><p>${esc(me.email)} doesn't have access to the FSVP app. Ask an admin to add you under Admin → Users & access.</p></div>`; return; }
  if (AUTH_TYPE) return setPasswordScreen();
  myRole = staff.role ?? "editor"; myStaff = staff;
  document.body.classList.toggle("viewer", !canEdit());
  $("#admin-menu").classList.toggle("hidden", !(myRole === "admin" || can("email") || can("health")));
  for (const [nav, ok] of [["admin/users", isAdmin()], ["admin/companies", isAdmin()], ["admin/email", can("email")], ["admin/system", can("health")]]) document.querySelector(`[data-nav="${nav}"]`)?.classList.toggle("hidden", !ok);
  $("#reporting-link")?.classList.toggle("hidden", !can("reports"));
  document.querySelector('[data-nav="discovery"]')?.classList.toggle("hidden", !can("discovery"));
  $("#role-label").textContent = { admin: "Admin", editor: "Employee", viewer: "Viewer (read only)" }[myRole];
  await loadCompanies();
  loadSupplierMenu();
  if (!hubPicked()) return showHub();
  if (!COMPANIES.length && myRole !== "admin") { view.innerHTML = `<div class="card"><h2>No company yet</h2><p>You're signed in, but no company has been assigned to you. Ask an admin to tick your company under Admin → Users &amp; access.</p></div>`; return; }
  route();
  paintHealthDot();
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#login-email").value.trim(), password = $("#login-password").value;
  if (!password) return ($("#login-msg").textContent = "Enter your password, or use the sign-in link.");
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $("#login-msg").textContent = error ? error.message : "";
});
$("#magic-link").addEventListener("click", async () => {
  const email = $("#login-email").value.trim();
  if (!email) return ($("#login-msg").textContent = "Enter your work email first.");
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
  $("#login-msg").textContent = error ? error.message : "Check your email for a sign-in link.";
});
$("#sign-out").addEventListener("click", () => sb.auth.signOut());
$("#forgot").addEventListener("click", async () => {
  const email = $("#login-email").value.trim();
  if (!email) return ($("#login-msg").textContent = "Enter your work email first, then click Forgot password.");
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $("#login-msg").textContent = error ? error.message : "If that email has access, a password reset link is on its way.";
});

// First visit from an invite email, or a password reset: choose a password before continuing
function setPasswordScreen() {
  $("#login").classList.add("hidden"); $("#app").classList.add("hidden");
  if ($("#setpw")) return;
  const d = document.createElement("div");
  d.className = "login"; d.id = "setpw";
  d.innerHTML = `<form class="card login-card"><div class="login-logo">V</div><h1>${AUTH_TYPE === "invite" ? "Welcome to Vettly" : "Choose a new password"}</h1>
    <p class="muted">${esc(me.email)}</p>
    <label>New password<input type="password" name="p1" minlength="10" required autocomplete="new-password"></label>
    <label>Type it again<input type="password" name="p2" minlength="10" required autocomplete="new-password"></label>
    <p class="hint">At least 10 characters. Avoid passwords you use elsewhere.</p>
    <button class="primary" type="submit">Save password and continue</button><p class="msg"></p></form>`;
  document.body.appendChild(d);
  $("form", d).addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.p1.value !== f.p2.value) return ($(".msg", d).textContent = "The two passwords don't match.");
    const { error } = await sb.auth.updateUser({ password: f.p1.value });
    if (error) return ($(".msg", d).textContent = error.message);
    AUTH_TYPE = null; d.remove(); history.replaceState(null, "", location.pathname + "#/");
    toast("Password saved. You're signed in."); setSession((await sb.auth.getSession()).data.session);
  });
}
// A menu link to the page you're already on: close the phone menu and reload that page (the hash doesn't change, so the router wouldn't run).
document.addEventListener("click", (e) => {
  const l = e.target.closest('#sidebar a[href^="#/"], .mobilebar a[href^="#/"]');
  if (!l || l.getAttribute("href") !== location.hash) return;
  e.preventDefault();
  document.body.classList.remove("menu-open"); $("#menu-toggle").setAttribute("aria-expanded", "false");
  route(); scrollTo(0, 0);
});
$("#menu-toggle").addEventListener("click", () => {
  const open = document.body.classList.toggle("menu-open");
  $("#menu-toggle").setAttribute("aria-expanded", String(open));
});

async function runCheck(supplierId) {
  toast("Checking FDA… this takes about 10–30 seconds.", 30000);
  const { data, error } = await sb.functions.invoke("fda-monitor", { body: supplierId ? { supplier_id: supplierId } : {} });
  if (error) return toast("Check failed: " + error.message, 7000);
  toast(`Checked ${plural(data.suppliers_checked, "supplier")}. ${plural(data.new_events, "new FDA record")}.`);
  route();
}

// ---------- router ----------
// Page changes without the screen jumping (Dec 24). The old page stays on screen (faded) until the new one draws, instead of
// blanking to "Loading…" first. Going to a different page starts at the top; reopening the same screen with a filter or
// a scorecard tile (?fda=…) keeps your place, unless that page scrolls to what you clicked.
let SWAP = null, SWAP_KEY = null;
// (Pages that scroll to what you clicked, e.g. #fda or an event, have already moved the page by now: leave that alone.)
const swapDrawn = (s) => { s.drawn = true; view.classList.remove("is-loading"); if (!s.same && window.scrollY === s.y) window.scrollTo(0, 0); };
const swapObs = new MutationObserver(() => { const s = SWAP; if (s && !s.drawn) swapDrawn(s); });
function beginSwap(key) {
  if (SWAP) finishSwap(SWAP);
  const same = key === SWAP_KEY && view.childElementCount > 0 && !view.querySelector(":scope > p.muted:only-child");
  SWAP_KEY = key;
  const s = SWAP = { same, y: window.scrollY, drawn: false };
  if (!view.childElementCount) { view.innerHTML = `<p class="muted">Loading…</p>`; }
  else { view.style.minHeight = view.offsetHeight + "px"; view.classList.add("is-loading"); } // hold the height so the browser can't shift the scroll position mid-swap
  swapObs.observe(view, { childList: true });
  return s;
}
function finishSwap(s) {
  if (!s || s !== SWAP) return;
  swapObs.takeRecords(); swapObs.disconnect(); SWAP = null;
  if (!s.drawn) swapDrawn(s);
  view.classList.remove("is-loading");
  requestAnimationFrame(() => { view.style.minHeight = ""; });
}
window.addEventListener("hashchange", route);
function route() {
  if (!me) return;
  const [path] = (location.hash || "#/").split("?");
  const parts = path.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [page = "", id, sub] = parts;
  const navKey = page === "admin" ? "admin/" + (id ?? "") : page;
  $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === navKey));
  document.body.dataset.page = page === "suppliers" && !id ? "suppliers-list" : page;
  openActiveGroup();
  paintSupplierMenu();
  if (!supplierContext()) { $("#submenu").innerHTML = ""; delete $("#submenu").dataset.sid; }
  document.body.classList.remove("menu-open"); $("#menu-toggle").setAttribute("aria-expanded", "false");
  ROUTE_SEQ++;
  const swap = beginSwap(page + "/" + (id ?? ""));
  const pages = {
    "": homePage,
    home: homePage,
    reporting: reportingPage,
    discovery: discoveryPage,
    fsvp: () => (id === "compare" ? compareSuppliers() : fsvpMatrix()),
    command: commandCenter,
    program: programPage,
    voided: voidedPage,
    archived: archivedPage,
    suppliers: () => (id === "new" ? supplierNew() : id ? supplierWorkspace(id, sub ?? "overview") : homePage()), // All-suppliers page removed (Marcus, Dec 1)
    items: () => (id ? itemScreen(id) : itemsList()),
    onboard: onboardWizard,
    capas: () => (id === "new" ? capaNew() : id ? capaDetail(id) : capasList()),
    vault: documentVault,
    calendar: calendarPage,
    greenlight: readinessPage,
    monitoring: monitoringPage,
    team: team,
    admin: () => ({ email: adminEmail, users: adminUsers, companies: adminCompanies, setup: adminSetup, audit: adminAudit, import: adminImport, system: adminSystem }[id] ?? adminUsers)(),
  };
  // Up to 2 quiet retries (after 1.5 s, then 4 s) when the database or network is briefly slow.
  const startHash = location.hash;
  const run = (tries) => (pages[page] ?? homePage)().then(() => { wireAlertDone(); refreshCount(); finishSwap(swap); { const t = document.querySelector("#view :is(.tabs, .dtabs, .rp-tabs, .focus-tabs) .active"), strip = t?.parentElement; if (strip && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = t.offsetLeft - (strip.clientWidth - t.offsetWidth) / 2; /* phones: slide the tab strip so the open tab shows, without moving the page */ } }).catch(async (e) => {
    finishSwap(swap);
    if (e?.superseded) return; // the user already went to another page
    if (tries < 2 && transientErr(e) && location.hash === startHash) { await new Promise((r) => setTimeout(r, tries ? 4000 : 1500)); if (location.hash === startHash) return run(tries + 1); return; }
    console.error(e);
    if (location.hash !== startHash) return;
    view.innerHTML = transientErr(e)
      ? `<div class="card"><h2>This page is taking longer than usual</h2><p class="muted">Vettly is busy for a moment. Your data is safe.</p><p><button class="primary" id="page-retry">Try again</button> <a href="#/home">Back to Home</a></p></div>`
      : `<div class="card"><h2>Something went wrong</h2><p>${esc(e.message)}</p><p><a href="#/home">Back to Home</a></p></div>`;
    $("#page-retry")?.addEventListener("click", () => route());
  });
  run(0);
}
const ISO_COUNTRIES = "AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GH GI GL GM GN GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MP MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VC VE VG VN VU WS XK YE ZA ZM ZW";
// ---------- Product discovery (Dec 12, Marcus): search a product, see which foreign manufacturers ship it to the US ----------
// Source: FDA import entry records since Oct 2021 (fda_firm_products + fda_firms, loaded nightly by import-job/ingest.py).
async function discoveryPage() {
  if (needFeature("discovery", "Product discovery")) return;
  const P = qs(), term = (P.get("q") ?? "").trim(), cc = (P.get("country") ?? "").toUpperCase(), since = P.get("since") ?? "";
  const cName = (c) => COUNTRY_NAME[c] ?? (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c); } catch { return c; } })();
  const countries = ISO_COUNTRIES.split(" ").map((c) => [c, cName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  view.innerHTML = `<h1>Product discovery</h1>
    <p class="muted">Find foreign manufacturers that ship a product to the US, from FDA's import records since October 2021.</p>
    ${can("health") ? `<section class="card fda-health" id="disc-fresh" aria-live="polite"><div class="hl-row"><span class="hl-dot hl-wait" aria-hidden="true"></span><div class="hl-main"><strong>Checking FDA shipment data…</strong></div></div></section>` : ""}
    <form class="card disc-form" id="disc-form">
      <label class="disc-q">Product<input name="q" value="${esc(term)}" placeholder="e.g. corn grits, coconut milk, olive oil, or an FDA product code" autocomplete="off" required></label>
      <label>Country<select name="country"><option value="">Any country</option>${countries.map(([c, n]) => `<option value="${c}" ${c === cc ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
      <label>Shipped<select name="since"><option value="">Any time since Oct 2021</option><option value="365" ${since === "365" ? "selected" : ""}>In the last 12 months</option><option value="730" ${since === "730" ? "selected" : ""}>In the last 2 years</option></select></label>
      <button class="primary" type="submit">Search</button>
    </form>
    <div id="disc-results">${term ? `<p class="muted">Searching FDA records…</p>` : ""}</div>`;
  if (can("health")) paintDiscoveryFreshness(); // admins only, like System health (Marcus, Dec 12)
  discoverySuggest($("#disc-form [name=q]"), $("#disc-form"));
  $("#disc-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target), p = new URLSearchParams();
    for (const k of ["q", "country", "since"]) if (String(f.get(k) ?? "").trim()) p.set(k, String(f.get(k)).trim());
    location.hash = `#/discovery?${p}`;
  });
  if (!term) return;
  const sinceDate = since ? new Date(Date.now() - Number(since) * 864e5).toISOString().slice(0, 10) : null;
  let rows;
  try { rows = await q(sb.rpc("discover_products", { p_q: term, p_country: cc || null, p_since: sinceDate })); }
  catch (e) { $("#disc-results").innerHTML = `<div class="card"><p>Couldn't search FDA records right now: ${esc(e.message ?? e)}</p></div>`; return; }
  // Manufacturers already in Vettly (by supplier or facility FEI).
  const mine = new Map();
  for (const sup of MENU_SUPS ?? []) if (sup.fei_number) mine.set(String(sup.fei_number), sup);
  for (const f of MENU_FACS ?? []) if (f.fei_number && !f.archived_at) { const sup = (MENU_SUPS ?? []).find((x) => x.id === f.supplier_id); if (sup) mine.set(String(f.fei_number), sup); }
  const box = $("#disc-results");
  if (!rows.length) { box.innerHTML = `<div class="card"><p>No manufacturers found for “${esc(term)}”${cc ? ` in ${esc(cName(cc))}` : ""}. Try a shorter or more general word (FDA's product names are like “CORN, HOMINY GRITS”).</p></div>`; return; }
  box.innerHTML = `<label class="disc-sort-m">Sort by<select id="disc-sort-m">${[["lines:-1", "Most shipment lines"], ["lines:1", "Fewest shipment lines"], ["last:-1", "Shipped most recently"], ["last:1", "Shipped longest ago"], ["risk:-1", "Most FDA problems"], ["risk:1", "Fewest FDA problems"], ["name:1", "Manufacturer A–Z"], ["name:-1", "Manufacturer Z–A"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
    <p class="small"><strong>${rows.length}${rows.length === 100 ? "+" : ""} manufacturer${rows.length === 1 ? "" : "s"}</strong> found, most shipments first.</p>
    <div class="card disc-card"><div class="table-wrap"><table class="fac-table stack">
      <thead><tr>${[["name", "Manufacturer"], ["fei", "FEI"], ["risk", "FDA record"], ["prods", "Matching products"], ["lines", "Shipment lines"], ["last", "Last shipped"]]
        .map(([k, l]) => `<th><button type="button" class="sort${k === "lines" ? " on" : ""}" data-dsort="${k}">${l}<span class="sarrow">${k === "lines" ? " ▼" : ""}</span></button></th>`).join("")}<th></th></tr></thead>
      <tbody id="disc-body">${rows.map((r, i) => {
        const sup = mine.get(String(r.fei_number)), prods = r.products ?? [];
        return `<tr data-name="${esc(String(r.name ?? "").toLowerCase())}" data-fei="${esc(r.fei_number)}" data-prods="${prods.length}" data-lines="${Number(r.lines_total) || 0}" data-last="${esc(r.last_seen ?? "")}" data-risk="-1">
          <td><strong>${esc(r.name)}</strong><div class="muted small">${esc([r.city, cName(r.country)].filter(Boolean).join(", "))}</div></td>
          <td data-l="FEI" class="nowrap"><a href="https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${esc(r.fei_number)}" target="_blank" rel="noopener">${esc(r.fei_number)} ↗</a></td>
          <td data-l="FDA record" data-disc-risk="${esc(r.fei_number)}"><span class="muted small">Checking FDA…</span></td>
          <td data-l="Products">${prods.slice(0, 2).map((p) => `<div>${esc(p.desc)} <span class="muted small">(${esc(p.code)})</span></div>`).join("")}${prods.length > 2 ? `<div class="muted small">+${prods.length - 2} more matching</div>` : ""}
            <details class="disc-prods" data-fei="${esc(r.fei_number)}" data-match="${esc(JSON.stringify([...new Set(prods.map((p) => String(p.desc ?? "").trim().toUpperCase()))]))}"><summary>All products they ship ▾</summary><div class="disc-prods-list"><span class="muted small">Loading…</span></div></details></td>
          <td data-l="Shipment lines" class="nowrap">${r.lines_total}</td>
          <td data-l="Last shipped" class="nowrap">${fmtDate(r.last_seen)}</td>
          <td class="nowrap">${sup ? `<a href="#/suppliers/${esc(sup.id)}/overview">In Vettly →</a>` : can("add_suppliers") ? `<button type="button" class="link" data-disc-add="${i}">Add to Vettly</button>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="help small">Shipment lines are FDA import entry lines for the matching products (one shipment is often several lines), from every US importer, not only VICS. FEI links open the firm's FDA profile.</p>
      <p class="help small">FDA record: inspections, warning letters and other FDA actions for this FEI, and every import refusal of this manufacturer's products (FDA's refusal list plus its shipment records, which name the manufacturer even when FDA filed the refusal under another firm). Import alerts aren't included: FDA doesn't publish them as data.</p></div>`;
  paintDiscoveryRisk(rows.map((r) => r.fei_number));
  // "All products they ship": every product this manufacturer ships to the US, loaded when opened (Marcus, Dec 12).
  $$("details.disc-prods", box).forEach((d) => d.addEventListener("toggle", () => { if (d.open && !d.dataset.loaded) loadFirmProducts(d); }));
  // Phones (no column titles): the same sorting from a "Sort by" list.
  $("#disc-sort-m", box)?.addEventListener("change", (e) => {
    const [k, d] = e.target.value.split(":");
    sortBy.key = k; sortBy.dir = -Number(d); // the click below flips it back to d
    $(`[data-dsort="${k}"]`, box).click();
  });
  // Click a column title to sort by it; click again to reverse (Marcus, Dec 12). Rows are moved, not redrawn, so FDA
  // tags and open refusal lists stay as they are.
  const sortBy = { key: "lines", dir: -1 };
  $$("[data-dsort]", box).forEach((btn) => btn.addEventListener("click", () => {
    const k = btn.dataset.dsort;
    sortBy.dir = sortBy.key === k ? -sortBy.dir : (k === "name" || k === "fei" ? 1 : -1);
    sortBy.key = k;
    const num = (tr) => Number(tr.dataset[k]) || 0, str = (tr) => tr.dataset[k] ?? "";
    const cmp = k === "name" || k === "last" ? (a2, b2) => str(a2).localeCompare(str(b2)) : (a2, b2) => num(a2) - num(b2);
    const body = $("#disc-body", box);
    [...body.rows].sort((a2, b2) => sortBy.dir * cmp(a2, b2) || Number(b2.dataset.lines) - Number(a2.dataset.lines)).forEach((tr) => body.appendChild(tr));
    const m = $("#disc-sort-m", box); if (m) m.value = `${k}:${sortBy.dir}`;
    $$("[data-dsort]", box).forEach((x) => { const on = x.dataset.dsort === k; x.classList.toggle("on", on); $(".sarrow", x).textContent = on ? (sortBy.dir > 0 ? " ▲" : " ▼") : ""; });
  }));
  box.querySelectorAll("[data-disc-add]").forEach((b) => b.addEventListener("click", async () => {
    const r = rows[Number(b.dataset.discAdd)];
    // New supplier, or another facility (plant) of a supplier already in Vettly (Marcus, Dec 12).
    const how = await askChoice(`Add ${r.name} to Vettly as:`, [["new", "A new supplier"], ["existing", "A facility of an existing supplier"], ["cancel", "Cancel"]]);
    if (how === "cancel") return;
    const firm = { name: r.name, fei: String(r.fei_number), city: r.city, country: r.country, address: [r.line1, r.city].filter(Boolean).join(", "),
      full_address: [r.line1, r.line2, r.city, cName(r.country)].filter(Boolean).join("\n"), inspections: 0, recalls: 0, refusals: 0 };
    if (how === "existing") return pickSupplierForFacility(firm, cName);
    openAddSupplier({ fdaFirm: { name: r.name, fei: String(r.fei_number), city: r.city, country: r.country, address: [r.line1, r.city].filter(Boolean).join(", "),
      full_address: [r.line1, r.line2, r.city, cName(r.country)].filter(Boolean).join("\n"), inspections: 0, recalls: 0, refusals: 0 } });
  }));
}

// "A facility of an existing supplier": pick the supplier (likely matches first: same company name apart from
// Ltd / S.A. / E.I.R.L. and the like), then its page opens with "Add a facility" filled in from FDA.
let PENDING_FAC = null;
function pickSupplierForFacility(firm, cName) {
  const sups = (MENU_SUPS ?? []).filter((x) => !x.archived_at && !x.hidden_at && (!CO || x.company_id === CO));
  const fs = facSig(firm.name);
  const score = (x) => {
    const xs = facSig(x.name);
    if (!fs.length || !xs.length || xs[0] !== fs[0]) return 0;
    const [a, b] = xs.length <= fs.length ? [xs, fs] : [fs, xs];
    return (a.every((w) => b.includes(w)) ? 2 : 1) + (x.country && firm.country && x.country === firm.country ? 1 : 0);
  };
  const likely = sups.map((x) => [x, score(x)]).filter(([, v]) => v > 0).sort((p, q2) => q2[1] - p[1]).map(([x]) => x);
  const d = document.createElement("div");
  d.className = "modal";
  d.innerHTML = `<div class="card modal-card fac-pick" role="dialog" aria-modal="true" aria-label="Choose the supplier">
    <h2>Which supplier is this a facility of?</h2>
    <p class="muted small">${esc(firm.name)} · FEI ${esc(firm.fei)}${firm.country ? ` · ${esc(cName(firm.country))}` : ""}</p>
    ${likely.length ? `<div class="fac-pick-h">Likely the same company</div><div class="fac-pick-list" data-list="likely"></div>` : ""}
    <label class="fac-pick-search">Find a supplier<input type="search" placeholder="Type a supplier name" autocomplete="off"></label>
    <div class="fac-pick-list" data-list="all"></div>
    <div class="actions"><button type="button" data-x>Cancel</button></div></div>`;
  document.body.appendChild(d);
  const row = (x) => `<button type="button" data-sid="${esc(x.id)}"><strong>${esc(x.name)}</strong><span class="muted small">${esc([x.country ? cName(x.country) : null, x.fei_number ? `FEI ${x.fei_number}` : null].filter(Boolean).join(" · "))}</span></button>`;
  if (likely.length) $("[data-list=likely]", d).innerHTML = likely.slice(0, 5).map(row).join("");
  const input = $("input", d), all = $("[data-list=all]", d);
  const draw = () => {
    const t = input.value.trim().toLowerCase();
    all.innerHTML = t ? (sups.filter((x) => x.name.toLowerCase().includes(t)).slice(0, 12).map(row).join("") || `<p class="muted small">No supplier with that name.</p>`) : "";
  };
  input.addEventListener("input", draw);
  d.addEventListener("click", (e) => {
    if (e.target.closest("[data-x]") || e.target === d) return d.remove();
    const b = e.target.closest("[data-sid]"); if (!b) return;
    d.remove();
    PENDING_FAC = { sid: b.dataset.sid, firm };
    location.hash = `#/suppliers/${b.dataset.sid}/overview`;
  });
  d.addEventListener("keydown", (e) => { if (e.key === "Escape") d.remove(); });
  (likely.length ? $("[data-sid]", d) : input).focus();
}

// FDA record tag per result (fda-risk: FDA Data Dashboard by FEI). Shows nothing it can't back up: if FDA doesn't answer
// in full, the cell says the check is unavailable rather than "no findings".
async function paintDiscoveryRisk(feis) {
  const cells = () => $$("[data-disc-risk]");
  let firms = null;
  for (let attempt = 0; attempt < 2 && !firms; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 4000));
    if (!cells().length) return; // left the page
    try { const { data, error } = await sb.functions.invoke("fda-risk", { body: { feis: feis.slice(0, 100) } }); if (!error && data?.firms) firms = data.firms; } catch { /* retried, then shown below */ }
  }
  if (!firms) {
    for (const td of cells()) td.innerHTML = `<span class="muted small">FDA is slow to answer.</span> <button type="button" class="link small" data-disc-retry>Try again</button>`;
    $$("[data-disc-retry]").forEach((b) => b.addEventListener("click", () => {
      for (const td of cells()) td.innerHTML = `<span class="muted small">Checking FDA…</span>`;
      paintDiscoveryRisk(feis);
    }));
    return;
  }
  for (const td of cells()) {
    const f = firms[td.dataset.discRisk];
    if (!f) continue;
    const tags = [];
    if (f.actions) tags.push(`<span class="rp-pill rp-bad">${f.actions === 1 ? esc(/warning/i.test(f.last_action_type ?? "") ? "Warning letter" : f.last_action_type || "FDA action") : `${f.actions} FDA actions`}${f.last_action ? ` · ${esc(fmtDate(f.last_action))}` : ""}</span>`);
    if (f.refusals) {
      const extra = f.refusals - (f.refusals_listed ?? f.refusals);
      tags.push(`<details class="disc-ref" data-ref-fei="${esc(td.dataset.discRisk)}"><summary><span class="rp-pill rp-bad">${f.refusals} import refusal${f.refusals === 1 ? "" : "s"}${f.last_refusal ? ` · last ${esc(fmtDate(f.last_refusal))}` : ""} ▾</span></summary><div class="disc-ref-list"><span class="muted small">Loading refusals…</span></div></details>${extra ? `<div class="muted small">${extra} of these only in FDA shipment records</div>` : ""}`);
    }
    const cls = String(f.last_classification ?? "").match(/\b(OAI|VAI|NAI)\b/)?.[1];
    if (f.inspections && cls) tags.push(`<span class="rp-pill ${cls === "OAI" ? "rp-bad" : cls === "VAI" ? "rp-warn" : "rp-ok"}" title="${cls === "OAI" ? "Official Action Indicated: serious violations" : cls === "VAI" ? "Voluntary Action Indicated: violations found" : "No Action Indicated: no violations"}">Last inspection ${cls}${f.last_inspection ? ` · ${esc(fmtDate(f.last_inspection))}` : ""}</span>`);
    else if (f.inspections) tags.push(`<span class="rp-pill">${f.inspections} inspection${f.inspections === 1 ? "" : "s"}</span>`);
    // Sort value for "FDA record": FDA actions, then refusals, then the last inspection's result (higher = worse).
    const clsScore = { OAI: 3, VAI: 2, NAI: 1 }[cls] ?? 0;
    td.closest("tr").dataset.risk = String(f.actions * 1e6 + f.refusals * 10 + clsScore);
    td.innerHTML = tags.join(" ") || `<span class="rp-pill rp-ok" title="FDA has no inspections, import refusals or warning letters / FDA actions under this FEI. Recalls aren't checked here.">No FDA record</span>`;
  }
  // Refusals dropdown: each refused line for that manufacturer, loaded when opened.
  $$("details.disc-ref").forEach((d) => d.addEventListener("toggle", () => { if (d.open && !d.dataset.loaded) loadDiscRefusals(d); }));
}
// When the FDA shipment data behind Product discovery was last refreshed (same rule as the System health check).
async function paintDiscoveryFreshness() {
  const el = $("#disc-fresh"); if (!el) return;
  const { data: st } = await sb.rpc("fda_data_status");
  if (!el.isConnected) return;
  const when = (t) => (t ? esc(fmtDateTime(t)) : "not yet");
  const ok = !!st?.working;
  el.innerHTML = `<div class="hl-row"><span class="hl-dot hl-${!st ? "bad" : ok ? "ok" : "bad"}" aria-hidden="true"></span><div class="hl-main">
      <strong>${!st ? "Couldn't read the FDA data status" : ok ? "FDA product data is working" : "FDA product data isn't updating"}</strong>
      ${st ? `<div class="muted small">Last refreshed ${when(st.last_refresh)} · last checked FDA for new records ${when(st.last_check)}</div>
      <div class="muted small">FDA posts new import records once a month; Vettly checks for them every 6 hours${st.months_loaded < st.months_expected ? ` · loading earlier months: ${st.months_loaded} of ${st.months_expected} done` : ""}${ok ? "" : ` · <a href="#/admin/system">See System health</a>`}</div>` : ""}</div>
    <button type="button" class="link" id="disc-fresh-now">Check now</button></div>`;
  $("#disc-fresh-now").addEventListener("click", () => { el.querySelector(".hl-dot").className = "hl-dot hl-wait"; paintDiscoveryFreshness(); });
}
// Suggestions under the Product box while typing: FDA product names that match (everyday words understood, e.g.
// ketchup -> CATSUP), close spellings, and related products from the same FDA category. Picking one searches it.
function discoverySuggest(input, form) {
  const box = document.createElement("div");
  box.className = "disc-sugg hidden"; box.setAttribute("role", "listbox"); box.id = "disc-sugg";
  input.setAttribute("aria-controls", box.id); input.setAttribute("aria-autocomplete", "list");
  input.parentElement.style.position = "relative"; input.parentElement.appendChild(box);
  const nice = (n) => n.charAt(0) + n.slice(1).toLowerCase();
  let timer = 0, seq = 0, items = [], active = -1;
  const close = () => { box.classList.add("hidden"); active = -1; };
  const pick = (name) => { input.value = nice(name); close(); form.requestSubmit(); };
  const paint = () => box.querySelectorAll("[data-i]").forEach((b) => b.classList.toggle("on", Number(b.dataset.i) === active));
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      const my = ++seq;
      const { data } = await sb.rpc("suggest_products", { p_q: q });
      if (my !== seq || document.activeElement !== input) return;
      items = data ?? [];
      if (!items.length) { close(); return; }
      const head = { match: "", spelling: "Did you mean", related: "Related products" };
      let last = null;
      box.innerHTML = items.map((r, i) => {
        const h = r.kind !== last && head[r.kind] ? `<div class="disc-sugg-h">${head[r.kind]}</div>` : "";
        last = r.kind;
        return `${h}<button type="button" role="option" data-i="${i}">${esc(nice(r.name))}</button>`;
      }).join("");
      box.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("mousedown", (e) => { e.preventDefault(); pick(items[Number(b.dataset.i)].name); }));
      active = -1; box.classList.remove("hidden");
    }, 200);
  });
  input.addEventListener("keydown", (e) => {
    if (box.classList.contains("hidden")) return;
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(items.length - 1, active + 1); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(-1, active - 1); paint(); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(items[active].name); }
    else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}
async function loadFirmProducts(d) {
  const box = d.querySelector(".disc-prods-list");
  box.innerHTML = `<span class="muted small">Loading…</span>`;
  const { data, error } = await sb.rpc("firm_products", { p_fei: Number(d.dataset.fei) });
  if (error || !data) { box.innerHTML = `<span class="muted small">Couldn't load the list.</span> <button type="button" class="link small">Try again</button>`; box.querySelector("button").addEventListener("click", () => loadFirmProducts(d)); return; }
  d.dataset.loaded = "1";
  let match = []; try { match = JSON.parse(d.dataset.match || "[]"); } catch {}
  const nice = (n) => n.charAt(0) + n.slice(1).toLowerCase();
  d.querySelector("summary").textContent = `All ${data.length} product${data.length === 1 ? "" : "s"} they ship ▴`;
  box.innerHTML = `<ol class="disc-prods-items">${data.map((p) => {
    const m = match.includes(String(p.description ?? "").trim().toUpperCase());
    return `<li class="${m ? "is-match" : ""}"><div>${esc(nice(String(p.description ?? "")))}${m ? ` <span class="rp-pill rp-ok">matches your search</span>` : ""}</div>
      <div class="muted small">${p.lines_total} shipment line${p.lines_total === 1 ? "" : "s"} · last ${esc(fmtDate(p.last_seen))} · ${esc((p.codes ?? []).join(", "))}</div></li>`;
  }).join("")}</ol><p class="muted small">FDA import records since October 2021, from every US importer.</p>`;
}
async function loadDiscRefusals(d) {
  const box = d.querySelector(".disc-ref-list");
  box.innerHTML = `<span class="muted small">Loading refusals…</span>`;
  let list = null;
  try { const { data, error } = await sb.functions.invoke("fda-risk", { body: { refusals_for: d.dataset.refFei } }); if (!error && data?.refusals) list = data.refusals; } catch { /* below */ }
  if (!list) { box.innerHTML = `<span class="muted small">FDA is slow to answer.</span> <button type="button" class="link small">Try again</button>`; box.querySelector("button").addEventListener("click", () => loadDiscRefusals(d)); return; }
  d.dataset.loaded = "1";
  const where = (r) => r.source === "list" ? "" : r.source === "other_fei"
    ? `<div class="muted small">FDA filed this under ${esc(r.filed_under_name ?? "another firm")}${r.filed_under_fei ? ` (FEI ${esc(r.filed_under_fei)})` : ""}</div>`
    : `<div class="muted small">Only in FDA's shipment records (${esc(r.disposition ?? "refused")}); not on FDA's public refusal list, so product and charge aren't published</div>`;
  box.innerHTML = list.length ? `<ol class="disc-ref-items">${list.map((r) => `<li>
      <div><strong>${esc(r.date ? fmtDate(r.date) : "Date not given")}</strong>${r.product ? ` · ${esc(r.product)}` : ""}${r.product_code ? ` <span class="muted small">(${esc(r.product_code)})</span>` : ""}</div>
      <div class="muted small">${r.charges ? `FDA charge ${esc(r.charges)} · ` : ""}${r.fda_sampled ? "FDA tested a sample · " : ""}Shipment ${esc(r.shipment_id ?? "—")}</div>
      ${where(r)}</li>`).join("")}</ol>
    <p class="muted small">Charge numbers are FDA's refusal charge codes, as FDA lists them.</p>` : `<span class="muted small">No refusals found.</span>`;
}

let lastQueue = 0;
function refreshCount() { const el = $("#queue-count"); if (!el) return; el.textContent = lastQueue; el.classList.toggle("hidden", !lastQueue); }

// ---------- Command Center ----------
async function commandCenter() {
  const D = await loadAll();
  const rows = actionQueue(D);
  lastQueue = rows.filter((r) => r.prio <= 1).length;
  const overdueVer = D.due.filter((d) => ["audit_due", "verification_due"].includes(d.kind) && d.due_on && daysUntil(d.due_on) < 0);
  const expiring = D.due.filter((d) => ["document_expiring", "assurance_expiring"].includes(d.kind) && d.due_on && daysUntil(d.due_on) <= 30);
  const openCapas = D.cas.filter((c) => c.status !== "closed");
  const usedItems = D.items.filter((i) => !i.archived_at && D.links.some((l) => l.item_id === i.id && l.active && l.link_status !== "archived"));
  const unreviewed = usedItems.filter((i) => !D.itemHAs(i.id).some((h) => h.reviewed_at));
  const blocked = D.suppliers.filter((s) => guardrail(D, s));
  const kpi = (n, label, hash, sub = "") => `<a class="kpi ${n ? "hot" : ""}" href="${hash}"><div class="n">${n}</div><div class="l">${esc(label)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</a>`;
  const hb = await healthBanner();
  view.innerHTML = `
    ${hb}
    ${head("Command Center", "What needs doing, ranked by risk and urgency.", canEdit() ? linkBtn("#/onboard", "+ Onboard supplier", "primary") : "")}
    <div class="kpis">
      ${kpi(overdueVer.length, "Overdue Verifications", "#/?show=verif")}
      ${kpi(expiring.length, "Expiring Within 30 Days", "#/?show=expiring", expiring.filter((d) => daysUntil(d.due_on) < 0).length ? `${expiring.filter((d) => daysUntil(d.due_on) < 0).length} already expired` : "")}
      ${kpi(openCapas.length, "Open CAPAs", "#/capas")}
      ${kpi(unreviewed.length, "Unreviewed Hazard Analyses", "#/items?filter=unreviewed")}
    </div>
    ${blocked.length ? `<div class="banner critical"><div><strong>${plural(blocked.length, "supplier")} blocked from purchasing:</strong> ${blocked.map((s) => `<a href="#/suppliers/${s.id}">${esc(s.name)}</a>`).join(", ")}</div></div>` : ""}
    <div class="card"><div class="card-head"><h2>Action Queue</h2><span class="muted">${plural(rows.length, "item")}</span></div>
      <div class="toolbar"><select id="q-filter" aria-label="Filter queue">${opts([["", "Everything"], ["verif", "Verifications & audits"], ["expiring", "Expiring documents & assurances"], ["capa", "CAPAs"], ["fda", "FDA findings"], ["eval", "Evaluations"], ["ha", "Hazard analyses"]], qs().get("show") ?? "")}</select></div>
      <div id="queue"></div></div>
    <p class="muted small">FDA data is checked every day at 6:17 AM ET; reminders are generated every Monday.</p>`;
  const groups = { verif: ["Onsite audit", "Verification"], expiring: ["Certificate / document", "Customer assurance", "Supplier upload"], capa: ["CAPA", "CAPA approval"], fda: ["FDA finding"], eval: ["Re-evaluate", "3-year re-evaluation", "Unsigned evaluation"], ha: ["Hazard analysis"] };
  const draw = () => { const f = $("#q-filter").value; $("#queue").innerHTML = queueTable(f ? rows.filter((r) => groups[f].includes(r.kind)) : rows); wireAlertDone($("#queue")); };
  $("#q-filter").addEventListener("change", draw);
  draw();
}

// ---------- Supplier workspace ----------
async function supplierWorkspace(id, tab) {
  const D = await loadAll();
  const s = D.sup[id];
  if (!s) { view.innerHTML = `<div class="card">${CO ? empty(`Not in ${coName(CO)}`, "This supplier belongs to another company. Choose that company (or All my companies) in the Company box at the top.", linkBtn("#/suppliers", "All suppliers")) : empty("Supplier not found", "It may have been archived, or it belongs to a company you don't have access to.", linkBtn("#/suppliers", "All suppliers"))}</div>`; return; }
  const links = D.activeLinks(id);
  const g = guardrail(D, s);
  const st = steps(D, s);
  const P = qs();
  const myCAs = D.cas.filter((c) => c.supplier_id === id);
  const openCAs = myCAs.filter((c) => c.status !== "closed").length;
  const qiOpts = (sel) => opts([["", D.qis.filter((x) => x.active).length ? "— choose —" : "Add people on the Qualified individuals page"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])], sel);
  const linkOpts = (sel, allowAll = false) => opts([...(allowAll ? [["", "All items from this supplier"]] : []), ...links.map((l) => [l.id, D.linkName(l)])], sel);
  const noLinks = `<div class="note">This supplier has no items linked yet. ${canEdit() ? `<a href="#/onboard?supplier=${id}">Link an item →</a>` : ""}</div>`;

  renderSupplierTabs(id, tab, openCAs);

  view.innerHTML = `
    ${supplierFocusHeader(D, s, tab, openCAs)}
    ${s.hidden_at ? hiddenBanner(s) : ""}
    ${facilityBar(D, s, tab)}
    <div class="card sup-head hidden">
      <div class="sup-title">
        <h1>${esc(s.name)}</h1>
        <dl class="facts">
          ${multiCo() ? `<div><dt>Company</dt><dd>${esc(coName(s.company_id))}</dd></div>` : ""}
          ${s.source === "manual" ? `<div><dt>Source</dt><dd>${badge("info", "Added by hand — not in NetSuite")}</dd></div>` : ""}
          <div><dt>Country</dt><dd>${esc(s.country ?? "—")}</dd></div>
          <div><dt>FDA FEI</dt><dd>${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">${esc(s.fei_number)} ↗</a>` : badge("warning", "Missing")}</dd></div>
          <div><dt>DUNS</dt><dd>${esc(s.duns ?? "—")}</dd></div>
          <div><dt>Status</dt><dd>${statusBadge(s.fsvp_status)}</dd></div>
          <div><dt>Risk tier</dt><dd>${s.risk_level ? badge(s.risk_level === "high" ? "critical" : s.risk_level === "medium" ? "warning" : "ok", s.risk_level[0].toUpperCase() + s.risk_level.slice(1)) : "Not set"}</dd></div>
          <div><dt>Next 3-year reevaluation</dt><dd>${dueBadge(s.next_evaluation_due)}</dd></div>
        </dl>
      </div>
      <div class="actions">
        <button id="run-one">Check FDA now</button>
      </div>
    </div>
    ${guardrailBanner(D, s, g)}
    ${s.reevaluation_required ? `<div class="banner critical"><div><strong>Re-evaluation required.</strong> ${esc(reevalText(s.reevaluation_reason))} (since ${fmtDate(s.reevaluation_since)}). FDA expects a prompt re-evaluation.</div></div>` : ""}
    ${s.fsvp_status === "not_required" ? `<div class="banner"><div><strong>FSVP not required</strong> for this supplier. ${esc(s.notes ?? "")}</div></div>` : `
    <div class="card steps-card hidden">
      <div class="steps">${st.list.map((x, i) => `<a class="step ${x.done ? "done" : ""}" href="${x.go ?? `#/suppliers/${id}/${x.key}`}"><span class="dot">${x.done ? "✓" : i + 1}</span>${esc(x.label)}</a>`).join("")}</div>
      ${st.next ? `<div class="next"><span><strong>Next step:</strong> ${esc(st.next.todo)}</span>${linkBtn(st.next.go ?? `#/suppliers/${id}/${st.next.key}`, "Do this next →", "primary")}</div>` : `<div class="next done"><strong>✓ Setup complete.</strong> Renewals will show up in the Command Center.</div>`}
    </div>`}
    <nav class="tabs" aria-label="Supplier sections">${SUP_TABS.map(([k, l]) => `<a href="#/suppliers/${id}/${k}" class="${k === tab ? "active" : ""}">${l}</a>`).join("")}</nav>
    <div id="tab-body"></div>`;
  setTimeout(paintFacilityFda); // live FDA summary on each facility card (0k_facilities.js)
  syncFacilitiesFromFda(id); // add any plants FDA lists for this supplier (once per session)
  if (PENDING_FAC?.sid === id) { const x = PENDING_FAC; PENDING_FAC = null; setTimeout(() => openFacilityForm(D, s, null, x.firm)); } // from Product discovery
  $("#run-one").addEventListener("click", () => runCheck(id));
  const body = $("#tab-body");
  const done = (msg) => { toast(msg); route(); };

  const T = {
    // ----- Overview & Risk -----
    overview() {
      const fk = FDA_TILES.find((t) => t.key === P.get("fda"));
      const ev = D.events.filter((e) => e.supplier_id === id && !e.match_rejected && (!fk || fk.srcs.includes(e.source)));
      const recent = ev.filter((e) => e.event_date && daysUntil(e.event_date) > -3 * 365);
      const crit = recent.filter((e) => ["compliance_action", "warning_letter", "import_refusal"].includes(e.source) || /OAI|^Class I$/.test(e.classification ?? ""));
      const high = links.filter((l) => l.sahcodha).length;
      body.innerHTML = `
      ${fdaScorecard(D, s)}
      ${feiSuggestions(s)}
      ${ffrCard(s)}
      <div class="card hidden" id="sup-details-card"><h2>Supplier details</h2>
        <form id="sup-form" class="form-grid">
          <label>FSVP status<select name="fsvp_status" ${can("fsvp_status") ? "" : "disabled title=\"Only an admin can change this\""}>${opts(STATUSES.map((x) => [x, `${STATUS_LABEL[x]} — ${STATUS_HELP[x]}`]), s.fsvp_status)}</select></label>
          <label>What kind of supplier?<select name="supplier_type">${opts(Object.entries(SUPPLIER_TYPE), s.supplier_type ?? "unknown")}</select><span class="hint">FSVP covers the plant that makes the food. For traders, name the manufacturer on each item.</span></label>
          <label>Risk tier<select name="risk_level">${opts([["", "Not set"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]], s.risk_level)}</select></label>
          <label>FDA FEI<input name="fei_number" inputmode="numeric" value="${esc(s.fei_number ?? "")}" ${can("confirm_fei") ? "" : "readonly title=\"Only an admin can change this\""}></label>
          <label>DUNS<input name="duns" value="${esc(s.duns ?? "")}"></label>
          <label>Supplier contact name<input name="contact_name" value="${esc(s.contact_name ?? "")}"></label>
          <label>Supplier contact email<input type="email" name="contact_email" value="${esc(s.contact_email ?? "")}"><span class="hint">Used for one-click document requests.</span></label>
          <label>Next 3-year reevaluation<input type="date" name="next_evaluation_due" value="${esc(s.next_evaluation_due ?? "")}"></label>
          <label class="wide">Why FSVP doesn't apply <span class="muted small">(only when status is "Not required")</span><input name="exemption_basis" value="${esc(s.exemption_basis ?? "")}" placeholder="e.g. Packaging only — not food; or 1.501(e) alcoholic beverage"></label>
          <label class="wide">Notes<textarea name="notes">${esc(s.notes ?? "")}</textarea></label>
          <div class="wide edit-only"><button class="primary" type="submit">Save details</button></div>
        </form></div>
      <details class="card fda-drop" id="fda" ${P.get("event") || fk ? "open" : ""}><summary class="card-head"><h2>FDA records${fk ? " — " + esc(fk.label) : ""} <span class="muted small">(${ev.length})</span></h2>${fk ? linkBtn(`#/suppliers/${id}/overview`, "Show all FDA records") : ""}</summary>
        <p class="help">Pulled automatically every day. ${s.fei_number ? "" : "<strong>No FEI yet, so only recalls are checked (by company name).</strong>"} ${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">FDA firm profile, incl. import alerts ↗</a>` : ""}</p>
        ${ev.length ? ev.map((e) => `<div class="event ${["compliance_action", "warning_letter", "import_refusal"].includes(e.source) || /OAI|^Class I$/.test(e.classification ?? "") ? "critical" : /VAI|Class II/.test(e.classification ?? "") || e.source === "citation" ? "warning" : ""} ${P.get("event") === e.id ? "focus" : ""}" id="ev-${esc(e.id)}">
          <strong>${esc(EV_LABEL[e.source] ?? e.source.replace(/_/g, " "))}</strong> ${e.classification ? badge("muted", clsLabel(e.classification)) : ""} <span class="muted">${fmtDate(e.event_date)} · FDA ID ${esc(e.external_id)}</span>
          <div>${esc(e.summary)}</div>
          <div class="actions">${httpUrl(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">View at FDA ↗</a>` : ""}</div>
          ${e.needs_match_review ? `<div class="match"><span>Matched by company name. <strong>Is this really this supplier?</strong></span>${can("confirm_fei") ? `<button data-match="${esc(e.id)}" data-ok="1">Yes, it's them</button><button data-match="${esc(e.id)}" data-ok="0">No, different company</button>` : `<span class="muted small">An admin needs to confirm this.</span>`}</div>` : ""}
        </div>`).join("") : empty("No FDA records found", "Nothing on file at FDA for this supplier so far.")}
      </details>`;
      if (fk) setTimeout(() => $("#fda")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      $("#sup-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        d.fei_number = d.fei_number ? Number(String(d.fei_number).replace(/\D/g, "")) : null;
        d.exemption_basis = d.exemption_basis || null;
        if (d.fsvp_status === "not_required" && !d.exemption_basis) return toast("Say why FSVP doesn't apply (for example \"packaging only\" or the exemption section).", 7000);
        await q(sb.from("suppliers").update(d).eq("id", id));
        done("Saved.");
      });
      $$("[data-match]", body).forEach((b) => b.addEventListener("click", async () => {
        const ok = b.dataset.ok === "1";
        await q(sb.from("fda_events").update({ needs_match_review: false, match_rejected: !ok, reviewed_by: me.email, reviewed_at: new Date().toISOString() }).eq("id", b.dataset.match));
        if (!ok) await q(sb.from("alerts").update({ status: "resolved", resolution_notes: "FDA record was for a different company", acknowledged_by: me.email, acknowledged_at: new Date().toISOString() }).eq("event_id", b.dataset.match).neq("status", "resolved"));
        done(ok ? "Confirmed as this supplier." : "Marked as a different company and hidden.");
      }));
      wireScorecard(D, s, done);
      $("#ffr-ov-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = formData(e.target), num = String(d.ffr_number ?? "").replace(/\D/g, "");
        if (num && num.length !== 11) return toast("An FDA food registration number has 11 digits.", 6000);
        await q(sb.from("suppliers").update({ ffr_number: num || null, ffr_status: d.ffr_status || (num ? "registered" : null), ffr_renewed_on: d.ffr_renewed_on || null }).eq("id", id));
        done("Registration saved.");
      });
      if (P.get("event")) $("#ev-" + P.get("event"))?.scrollIntoView({ block: "center" });
      else if (fk) $("#fda")?.scrollIntoView({ block: "start" });
    },

    // ----- Linked SKUs & Items -----
    items() {
      const aFocus = P.get("assurance");
      const assur = D.assur.filter((a) => a.supplier_id === id);
      const showAssur = assur.length || links.some((l) => l.controlled_by === "customer");
      body.innerHTML = `
      <div class="card"><div class="card-head"><h2>Linked SKUs & items</h2>${canEdit() ? linkBtn(`#/onboard?supplier=${id}`, "+ Link an item", "primary") : ""}</div>
        <p class="help">Each item you buy from this supplier. FSVP covers each item from each supplier separately.</p>
        ${links.length ? `<table class="stack"><thead><tr><th>Item</th><th>FSVP pathway</th><th>Status</th><th>High-risk</th><th>Hazards controlled by</th><th>Hazard analysis</th><th>Next reevaluation</th><th></th></tr></thead><tbody>${links.map((l) => {
          const it = D.item[l.item_id] ?? {};
          const has = D.hazards.filter((h) => h.item_id === l.item_id || h.food_id === l.id);
          return `<tr><td><a href="#/items/${esc(l.item_id)}"><strong>${esc(D.linkName(l))}</strong></a>${(it.allergens ?? []).length ? `<div>${it.allergens.map((a) => badge("muted", a)).join(" ")}</div>` : ""}</td>
            <td>${l.fsvp_pathway ? esc(PATHWAY_SHORT[l.fsvp_pathway]) + (l.pathway_section ? `<div class="muted small">${esc(l.pathway_section)}</div>` : "") : badge("warning", "Not recorded")}${l.manufacturer_name ? `<div class="muted small">Made by ${esc(l.manufacturer_name)}${l.manufacturer_fei ? " · FEI " + esc(l.manufacturer_fei) : ""}</div>` : s.supplier_type === "trader" ? `<div>${badge("warning", "Manufacturer unknown")}</div>` : ""}</td><td>${linkBadge(l.link_status)}${l.hold_reason ? `<div class="muted small">${esc(l.hold_reason)}</div>` : ""}</td>
            <td>${l.sahcodha ? badge("critical", "SAHCODHA") + (l.audit_alternative ? `<div class="muted small">Audit alternative on file</div>` : "") : "No"}</td>
            <td>${esc(CONTROLLED_BY[l.controlled_by] ?? "—")}</td>
            <td>${has.length ? (has.some((h) => h.reviewed_at) ? badge("ok", "Reviewed") : badge("warning", "Not reviewed")) : badge("overdue", "Missing")}</td>
            <td>${l.next_evaluation_due ? dueBadge(l.next_evaluation_due) : badge("warning", "Not evaluated")}</td><td></td></tr>`;
        }).join("")}</tbody></table>` : noLinks}
      </div>
      ${links.length && canEdit() ? `<div class="card"><h2>Change an item's sourcing status, pathway or manufacturer</h2>
        <form id="link-form" class="form-grid">
          <label>Item<select name="link_id">${linkOpts()}</select></label>
          <label>Status<select name="link_status">${opts(Object.entries(LINK_STATUS).filter(([k]) => k !== "archived"))}</select></label>
          <label>High-risk (SAHCODHA)?<select name="sahcodha">${opts([["false", "No"], ["true", "Yes"]])}</select></label>
          <label>Hazards controlled by<select name="controlled_by">${opts([["", "—"], ...Object.entries(CONTROLLED_BY)])}</select></label>
          <label class="wide">FSVP pathway<select name="fsvp_pathway">${opts([["", "— not recorded yet —"], ...Object.entries(PATHWAYS)])}</select><span class="hint">Which part of the FSVP rule this item follows. Exempt and special pathways need the section and a reason.</span></label>
          <label>Rule section (e.g. 1.501(e))<input name="pathway_section"></label>
          <label>Why this pathway applies<input name="pathway_reason"></label>
          <label>Manufacturer / grower<input name="manufacturer_name"><span class="hint">The plant that makes it, if this supplier is a trader.</span></label>
          <label>Manufacturer country<input name="manufacturer_country" maxlength="40"></label>
          <label>Manufacturer FEI<input name="manufacturer_fei" inputmode="numeric"></label>
          <label class="wide">Reason (required for On Hold)<input name="hold_reason"></label>
          <label class="wide">Written justification if a high-risk item won't get an annual onsite audit<textarea name="audit_alternative"></textarea></label>
          <div class="wide"><button class="primary" type="submit">Save</button> <button type="button" id="archive-link">Archive this link</button> <span class="muted small">Archiving hides it but keeps all records.</span></div>
        </form></div>` : ""}
      ${showAssur ? `<div class="card" id="assurances"><h2>Customer assurances</h2>
        <p class="help">Needed when <strong>your customer</strong> controls a hazard (for example, they cook a raw product). Tell them in writing the food isn't processed to control it, and get their written assurance. Renew every year.</p>
        ${assur.length ? `<table class="stack"><thead><tr><th>Customer</th><th>Item</th><th>Hazard</th><th>Received</th><th>Valid until</th></tr></thead><tbody>${assur.map((a) => `<tr class="${a.id === aFocus ? "focus" : ""}"><td><strong>${esc(a.customer_name)}</strong></td><td>${esc(D.linkById(a.food_id))}</td><td>${esc(a.hazards ?? "")}</td><td>${fmtDate(a.assurance_received_on)}</td><td>${dueBadge(a.valid_until)}</td></tr>`).join("")}</tbody></table>` : ""}
        <form id="as-form" class="form-grid edit-only">
          <label>Customer<input name="customer_name" required value="${esc(assur.find((a) => a.id === aFocus)?.customer_name ?? "")}"></label>
          <label>Item<select name="food_id">${linkOpts(assur.find((a) => a.id === aFocus)?.food_id, true)}</select></label>
          <label>Hazard the customer controls<input name="hazards" value="${esc(assur.find((a) => a.id === aFocus)?.hazards ?? "")}"></label>
          <label>Received on<input type="date" name="assurance_received_on" value="${today()}"></label>
          <label>Valid until (default 1 year)<input type="date" name="valid_until"></label>
          <label class="check wide"><input type="checkbox" name="signed" value="true"> Both parties signed the written assurance (needed for 1.507)</label>
          <label class="wide">Disclosure statement we give them<textarea name="disclosure_statement">${esc(assur.find((a) => a.id === aFocus)?.disclosure_statement ?? "")}</textarea></label>
          <div class="wide"><button class="primary" type="submit">${aFocus ? "Save renewal" : "Add assurance"}</button> <span class="muted small">Upload the signed letter under Documents & Translations.</span></div>
        </form></div>` : ""}`;
      const lf = $("#link-form");
      if (lf) {
        const fill = () => { const l = D.link[lf.link_id.value]; lf.link_status.value = l.link_status; lf.sahcodha.value = String(!!l.sahcodha); lf.controlled_by.value = l.controlled_by ?? ""; lf.hold_reason.value = l.hold_reason ?? ""; lf.audit_alternative.value = l.audit_alternative ?? ""; for (const k of ["fsvp_pathway", "pathway_section", "pathway_reason", "manufacturer_name", "manufacturer_country", "manufacturer_fei"]) lf[k].value = l[k] ?? ""; };
        lf.link_id.addEventListener("change", fill); fill();
        lf.addEventListener("submit", async (e) => {
          e.preventDefault();
          const d = formData(lf); const lid = d.link_id; delete d.link_id; d.sahcodha = d.sahcodha === "true";
          if (d.link_status === "on_hold" && !d.hold_reason) return toast("Give a reason for the hold.");
          if (["exempt", "haccp", "small_supplier", "recognized_system", "customer_control"].includes(d.fsvp_pathway) && !d.pathway_reason) return toast("Write down why this pathway applies — FDA asks for the basis.", 6000);
          for (const k of ["fsvp_pathway", "pathway_section", "pathway_reason", "manufacturer_name", "manufacturer_country"]) d[k] = d[k] || null;
          d.manufacturer_fei = d.manufacturer_fei ? Number(String(d.manufacturer_fei).replace(/\D/g, "")) : null;
          await q(sb.from("supplier_foods").update(d).eq("id", lid));
          done("Item status saved.");
        });
        $("#archive-link").addEventListener("click", async () => {
          if (!(await askYes(`Archive ${D.linkName(D.link[lf.link_id.value])} for this supplier? It stops showing up and getting reminders, but every record is kept.`))) return;
          await q(sb.from("supplier_foods").update({ link_status: "archived", active: false }).eq("id", lf.link_id.value));
          done("Link archived. Records kept.");
        });
      }
      $("#as-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        d.valid_until ||= addYears(1, d.assurance_received_on || today());
        d.signed = !!e.target.signed?.checked; // "default 1 year", as the label says
        await q(sb.from("customer_assurances").insert({ ...d, supplier_id: id }));
        done("Assurance saved.");
      });
      if (aFocus) $("#assurances")?.scrollIntoView();
    },

    // ----- Verification Schedule & History -----
    verification() {
      const all = D.verifs.filter((v) => v.supplier_id === id);
      const sched = all.filter((v) => v.status === "scheduled").sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
      const hist = all.filter((v) => v.status === "done").sort((a, b) => String(b.activity_date).localeCompare(String(a.activity_date)));
      const dueHere = D.due.filter((d) => d.supplier_id === id && ["audit_due", "verification_due"].includes(d.kind));
      const task = sched.find((v) => v.id === P.get("task"));
      const preLink = task?.food_id ?? P.get("link") ?? "";
      const preType = task?.activity_type ?? P.get("type") ?? "records_review";
      body.innerHTML = `
      <div class="card"><h2>Schedule</h2>
        <p class="help">What's due and when. High-risk (SAHCODHA) items need an onsite audit every year unless a written alternative is on file.</p>
        ${dueHere.length || sched.length ? `<table class="stack"><thead><tr><th>Due</th><th>Activity</th><th>Item</th><th></th></tr></thead><tbody>
          ${dueHere.filter((d) => d.kind === "audit_due" || !sched.some((v) => v.id === d.ref_id)).map((d) => `<tr><td>${dueBadge(d.due_on)}</td><td>${esc(d.item)}</td><td>${esc(d.kind === "audit_due" ? D.linkById(d.ref_id) : D.linkById(D.verifs.find((v) => v.id === d.ref_id)?.food_id))}</td><td class="edit-only">${linkBtn(`#/suppliers/${id}/verification?${d.kind === "audit_due" ? `link=${d.ref_id}&type=onsite_audit` : `type=${D.verifs.find((v) => v.id === d.ref_id)?.activity_type ?? ""}&link=${D.verifs.find((v) => v.id === d.ref_id)?.food_id ?? ""}`}`, "Log Verification", "primary")}</td></tr>`).join("")}
          ${sched.map((v) => `<tr class="${v.id === task?.id ? "focus" : ""}"><td>${dueBadge(v.due_date)}</td><td>${esc(ACTIVITY[v.activity_type])} ${badge("open", "Scheduled")}${v.notes ? `<div class="muted small">${esc(v.notes)}</div>` : ""}</td><td>${esc(D.linkById(v.food_id))}</td><td class="edit-only">${linkBtn(`#/suppliers/${id}/verification?task=${v.id}`, "Log result", "primary")}</td></tr>`).join("")}
        </tbody></table>` : empty("Nothing scheduled", "Schedule a task below, or onboarding will create them for you.")}
      </div>
      <div class="card edit-only" id="log"><h2>${task ? "Log the result of this task" : "Log a verification activity"}</h2>
        ${links.length ? `<form id="vf-form" class="form-grid">
          <label>Item<select name="food_id">${linkOpts(preLink, true)}</select></label>
          <label>Activity<select name="activity_type">${opts(Object.entries(ACTIVITY), preType)}</select></label>
          <label>Date done<input type="date" name="activity_date" value="${today()}" required></label>
          <label>Result<select name="result">${opts([["pass", "Pass"], ["conditional", "Conditional"], ["fail", "Fail — opens a CAPA"]])}</select></label>
          <label>Performed by (auditor / lab)<input name="performed_by"></label>
          <label>Qualified individual<select name="qi_id">${qiOpts()}</select></label>
          <label>Next due<input type="date" name="next_due" value="${preType === "onsite_audit" ? addYears(1) : ""}"><span class="hint">You'll be reminded before it's due.</span></label>
          <label class="wide">Notes<textarea name="notes"></textarea></label>
          <div class="wide"><button class="primary" type="submit">Save</button></div>
        </form>` : noLinks}
      </div>
      <div class="card edit-only"><details><summary><strong>Schedule a future task</strong></summary>
        ${links.length ? `<form id="sch-form" class="form-grid" style="margin-top:12px">
          <label>Item<select name="food_id">${linkOpts("", true)}</select></label>
          <label>Activity<select name="activity_type">${opts(Object.entries(ACTIVITY))}</select></label>
          <label>Due date<input type="date" name="due_date" value="${addDays(30)}" required></label>
          <label class="wide">Notes<input name="notes"></label>
          <div class="wide"><button class="primary" type="submit">Schedule</button></div>
        </form>` : noLinks}</details></div>
      <div class="card"><h2>History</h2>${hist.length ? `<table class="stack"><thead><tr><th>Date</th><th>Activity</th><th>Item</th><th>By</th><th>Result</th><th>Next due</th><th></th></tr></thead><tbody>${hist.map((v) => `<tr><td>${fmtDate(v.activity_date)}</td><td>${esc(ACTIVITY[v.activity_type] ?? v.activity_type)}</td><td>${esc(D.linkById(v.food_id))}</td><td>${esc(D.qi[v.qi_id]?.full_name ?? v.performed_by ?? "")}</td><td>${v.result ? badge(v.result, v.result) : "—"}</td><td>${dueBadge(v.next_due)}</td><td></td></tr>`).join("")}</tbody></table>` : empty("No completed activities yet", "Log the first one above.")}</div>`;
      $("#vf-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        if (task) {
          await q(sb.from("verification_activities").update({ ...d, status: "done" }).eq("id", task.id));
        } else {
          await q(sb.from("verification_activities").insert({ ...d, status: "done", supplier_id: id }));
        }
        if (d.result === "fail") {
          toast("Saved. A CAPA was opened automatically.");
          const ca = (await q(sb.from("corrective_actions").select("*").eq("supplier_id", id).order("created_at", { ascending: false }).limit(1)))[0];
          if (ca) return go(`#/capas/${ca.id}?fresh=1`);
        }
        done("Verification saved.");
      });
      $("#sch-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        await q(sb.from("verification_activities").insert({ ...formData(e.target), status: "scheduled", supplier_id: id }));
        done("Task scheduled.");
      });
      if (task || P.get("link") || P.get("type")) $("#log")?.scrollIntoView();
    },

    // ----- 3-Year Reevaluations -----
    reevaluations() {
      const evs = D.evals.filter((e) => e.supplier_id === id);
      const signId = P.get("sign");
      body.innerHTML = `
      <div class="card"><h2>Reevaluation status by item</h2>
        <p class="help">Each item from this supplier is evaluated at least every 3 years, and promptly after a serious FDA event. A qualified individual signs each one.</p>
        ${links.length ? `<table class="stack"><thead><tr><th>Item</th><th>Status</th><th>Last evaluated</th><th>Next due</th></tr></thead><tbody>${links.map((l) => `<tr><td><strong>${esc(D.linkName(l))}</strong></td><td>${linkBadge(l.link_status)}</td><td>${fmtDate(l.last_evaluation_date)}</td><td>${l.next_evaluation_due ? dueBadge(l.next_evaluation_due) : badge("warning", "Not evaluated")}</td></tr>`).join("")}</tbody></table>` : noLinks}
      </div>
      ${evs.some((e) => !e.signed_at) ? `<div class="card"><h2>Waiting for signature</h2>${evs.filter((e) => !e.signed_at).map((e) => `<div class="todo ${e.id === signId ? "focus" : ""}"><div><strong>${fmtDate(e.evaluation_date)} · ${esc(D.linkById(e.food_id))}</strong> · ${esc(e.conclusion ?? "")}</div>
        <form class="sign-form actions edit-only" data-id="${esc(e.id)}"><select name="qi" required aria-label="Qualified individual">${qiOpts()}</select><button class="primary" type="submit">Sign</button></form></div>`).join("")}</div>` : ""}
      <div class="card edit-only" id="new-eval"><h2>New evaluation</h2>
        ${links.length ? `<form id="eval-form">
          <div class="form-grid">
            <label>Item<select name="food_id" required>${linkOpts(P.get("link"))}</select></label>
            <label>Evaluation date<input type="date" name="evaluation_date" value="${today()}" required></label>
            <label>Result<select name="conclusion" required>${opts([["approved", "Approved — OK to buy"], ["conditional", "Conditional — OK with conditions"], ["rejected", "Rejected — put On Hold"]])}</select></label>
            <label>Next reevaluation (default 3 years)<input type="date" name="next_due_date"></label>
          </div>
          <div class="checklist"><strong>What did you consider?</strong>
            ${["Hazard analysis for this item", "Who controls the hazards (supplier, us, or our customer)", "Supplier's food safety procedures and practices", "FDA compliance: warning letters, import alerts, recalls, refusals, inspections", "Supplier's food safety history: tests, audits, how fast they fix problems", "Other factors: storage and transport"].map((c, i) => `<label class="check"><input type="checkbox" name="chk${i}" value="${esc(c)}"> ${esc(c)}</label>`).join("")}</div>
          <label>Hazards identified<textarea name="hazards_identified"></textarea></label>
          <label>Controls in place (and who applies them)<textarea name="controls_applied"></textarea></label>
          <label>FDA compliance history<textarea name="compliance_history_review">${esc(D.events.filter((e) => e.supplier_id === id && !e.match_rejected).slice(0, 4).map((e) => `${e.source.replace(/_/g, " ")} ${e.classification ?? ""} ${e.event_date ?? ""}`.trim()).join("; "))}</textarea></label>
          <label>Verification you'll use (and how often)<textarea name="verification_activity"></textarea></label>
          <label id="cond-wrap" class="hidden">Conditions to meet (one per line — each becomes a task due in 30 days)<textarea name="conditions"></textarea></label>
          <label>Notes<textarea name="notes"></textarea></label>
          <div class="sign-box"><label>Signed by (qualified individual)<select name="signed_by_qi">${qiOpts()}</select></label>
            <label class="check"><input type="checkbox" name="sign" value="1"> I am this qualified individual and I sign this evaluation</label></div>
          <button class="primary" type="submit">Save evaluation</button>
        </form>` : noLinks}</div>
      <div class="card"><h2>History</h2>${evs.length ? `<table class="stack"><thead><tr><th>Date</th><th>Item</th><th>Result</th><th>Signed</th><th>Next due</th><th>Details</th></tr></thead><tbody>${evs.map((v) => `<tr><td>${fmtDate(v.evaluation_date)}</td><td>${esc(D.linkById(v.food_id))}</td><td>${badge(v.conclusion ?? "muted", v.conclusion ?? "—")}</td><td>${v.signed_at ? `${esc(v.signature_name ?? "")}<div class="muted small">${fmtDateTime(v.signed_at)}</div>` : badge("warning", "Unsigned")}</td><td>${fmtDate(v.next_due_date)}</td>
        <td><details><summary>View</summary>${[["Hazards", v.hazards_identified], ["Controls", v.controls_applied], ["FDA history", v.compliance_history_review], ["Verification", v.verification_activity], ["Notes", v.notes]].filter(([, x]) => x).map(([k, x]) => `<p><strong>${k}:</strong> ${esc(x).replace(/\n/g, "<br>")}</p>`).join("")}</details></td></tr>`).join("")}</tbody></table>` : empty("No evaluations yet", "Your first one goes in the form above.")}</div>`;
      const ef = $("#eval-form");
      if (ef) {
        ef.conclusion.addEventListener("change", () => $("#cond-wrap").classList.toggle("hidden", ef.conclusion.value !== "conditional"));
        ef.addEventListener("submit", async (e) => {
          e.preventDefault();
          const d = formData(ef);
          const checked = Object.keys(d).filter((k) => k.startsWith("chk")).map((k) => "✓ " + d[k]);
          Object.keys(d).filter((k) => k.startsWith("chk")).forEach((k) => delete d[k]);
          const conditions = (d.conditions ?? "").split("\n").map((x) => x.trim()).filter(Boolean); delete d.conditions;
          const sign = d.sign === "1"; delete d.sign;
          if (sign && !d.signed_by_qi) return toast("Choose the qualified individual who is signing.");
          if (!sign) d.signed_by_qi = null;
          d.notes = [checked.length ? "Considered:\n" + checked.join("\n") : null, conditions.length ? "Conditions:\n" + conditions.map((c) => "• " + c).join("\n") : null, d.notes].filter(Boolean).join("\n\n") || null;
          d.qi_id = d.signed_by_qi; d.evaluated_by = D.qi[d.signed_by_qi]?.full_name ?? me.email;
          if (sign) { d.signed_at = new Date().toISOString(); d.signature_name = D.qi[d.signed_by_qi].full_name; }
          await q(sb.from("fsvp_evaluations").insert({ ...d, supplier_id: id }));
          for (const c of conditions) await q(sb.from("verification_activities").insert({ supplier_id: id, food_id: d.food_id, activity_type: "other", status: "scheduled", due_date: addDays(30), notes: "Condition: " + c }));
          if (sign) {
            const ls = { approved: "approved", conditional: "conditional", rejected: "on_hold" }[d.conclusion];
            await q(sb.from("supplier_foods").update({ link_status: ls, hold_reason: ls === "on_hold" ? "Evaluation rejected" : null }).eq("id", d.food_id));
            if (["pending", "conditional", "approved"].includes(s.fsvp_status) && d.conclusion !== "rejected") {
              const next = d.conclusion === "approved" && links.filter((l) => l.id !== d.food_id).every((l) => l.link_status === "approved") ? "approved" : "conditional";
              if (next !== s.fsvp_status) await setSupplierStatus(id, next);
            }
          }
          done(sign ? "Evaluation saved and signed." : "Evaluation saved. It still needs a qualified individual's signature.");
        });
      }
      $$(".sign-form", body).forEach((f) => f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const qi = D.qi[f.qi.value];
        if (!(await askYes(`Sign this evaluation as ${qi.full_name}? Your name and the time are recorded.`))) return;
        const ev = D.evals.find((x) => x.id === f.dataset.id);
        await q(sb.from("fsvp_evaluations").update({ signed_by_qi: qi.id, signed_at: new Date().toISOString(), signature_name: qi.full_name, qi_id: ev.qi_id ?? qi.id }).eq("id", f.dataset.id));
        const ls = { approved: "approved", conditional: "conditional", rejected: "on_hold" }[ev.conclusion];
        if (ev.food_id && ls) await q(sb.from("supplier_foods").update({ link_status: ls }).eq("id", ev.food_id));
        done("Signed.");
      }));
      if (P.get("link") || P.get("sign")) (signId ? $(".focus", body) : $("#new-eval"))?.scrollIntoView();
    },

    // ----- Documents & Translations -----
    documents() {
      const docs = D.docs.filter((d) => d.supplier_id === id);
      const current = docs.filter((d) => d.doc_status === "current" && !d.translation_of);
      const renew = docs.find((d) => d.id === P.get("renew"));
      const translate = docs.find((d) => d.id === P.get("translate"));
      const fname = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
      const needsEn = current.filter((d) => !d.has_english_translation);
      body.innerHTML = `
      ${needsEn.length ? `<div class="banner"><div><strong>${plural(needsEn.length, "document")} need an English translation.</strong> FDA can ask for English versions of FSVP records.</div></div>` : ""}
      <div class="card edit-only" id="upload"><h2>${renew ? "Upload renewal" : translate ? "Upload English translation" : "Upload a document"}</h2>
        ${renew ? `<p class="note">Replaces <strong>${esc(fname(renew))}</strong> (version ${renew.version_number}). The old version is kept and marked superseded.</p>` : ""}
        ${translate ? `<p class="note">English translation of <strong>${esc(fname(translate))}</strong> (${esc(translate.language)}).</p>` : ""}
        <form id="doc-form" class="form-grid">
          <label>File<input type="file" name="file" required></label>
          <label>Type<select name="doc_type">${opts(DOC_TYPES.map((t) => [t, t]), renew?.doc_type ?? translate?.doc_type)}</select></label>
          <label>Item<select name="food_id">${linkOpts(renew?.food_id ?? translate?.food_id ?? "", true)}</select></label>
          <label>Language<select name="language">${opts(LANGS.map((l) => [l, l]), translate ? "English" : renew?.language ?? "English")}</select></label>
          <label>Expires on<input type="date" name="expires_on"><span class="hint">Reminder 60 days before. Assurances and conflict-of-interest statements get a renewal date automatically if left blank.</span></label>
          <label>Certificate / reference number<input name="reference_no" value="${esc(renew ? "" : translate?.reference_no ?? "")}"></label>
          <label>This is an English translation of<select name="translation_of">${opts([["", "— not a translation —"], ...current.filter((d) => d.language !== "English").map((d) => [d.id, `${fname(d)} (${d.language})`])], translate?.id)}</select></label>
          <input type="hidden" name="supersedes" value="${esc(renew?.id ?? "")}">
          <div class="wide"><button class="primary" type="submit">Upload</button> <span class="muted small">Files are private to FSVP staff and are never deleted.</span></div>
        </form></div>
      <div class="card"><h2>Current documents</h2>${current.length ? `<table class="stack"><thead><tr><th>Document</th><th>Type</th><th>Item</th><th>Language</th><th>Expires</th><th>Version</th><th></th></tr></thead><tbody>${current.map((d) => {
          const tr = docs.find((t) => t.translation_of === d.id);
          return `<tr><td>${esc(fname(d))}${d.reference_no ? `<div class="muted small">Ref ${esc(d.reference_no)}</div>` : ""}${tr ? `<div class="muted small">English translation: ${esc(fname(tr))}</div>` : ""}</td><td>${esc(d.doc_type)}</td><td>${esc(D.linkById(d.food_id))}</td>
          <td>${esc(d.language)} ${d.has_english_translation ? "" : badge("overdue", "Needs English")}${d.review_status === "pending_review" ? " " + badge("warning", "Awaiting QA review") : ""}</td><td>${dueBadge(d.expires_on)}</td><td>v${d.version_number}</td>
          <td class="actions"><button data-open="${esc(d.file_path)}">Open</button>${canEdit() ? linkBtn(`#/suppliers/${id}/documents?renew=${d.id}`, "Upload renewal") + (d.has_english_translation ? "" : linkBtn(`#/suppliers/${id}/documents?translate=${d.id}`, "Add translation", "primary")) : ""}</td></tr>`;
        }).join("")}</tbody></table>` : empty("No documents yet", "Upload certificates, audit reports and COAs above.")}
        ${docs.some((d) => d.doc_status !== "current") ? `<details><summary>Older versions (${docs.filter((d) => d.doc_status !== "current").length})</summary><table><tbody>${docs.filter((d) => d.doc_status !== "current").map((d) => `<tr><td>${esc(fname(d))}</td><td>v${d.version_number} · ${esc(d.doc_status)}</td><td>${fmtDate(d.uploaded_at)}</td><td><button data-open="${esc(d.file_path)}">Open</button></td></tr>`).join("")}</tbody></table></details>` : ""}
      </div>`;
      $("#doc-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target), file = fd.get("file");
        if (!file?.name) return;
        const path = `${id}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
        toast("Uploading…", 20000);
        await q(sb.storage.from("fsvp-documents").upload(path, file, { upsert: false }));
        const link = D.link[fd.get("food_id")];
        await q(sb.from("supplier_documents").insert({ supplier_id: id, doc_type: fd.get("doc_type"), file_path: path, food_id: fd.get("food_id") || null, item_id: link?.item_id ?? null,
          language: fd.get("language"), expires_on: defaultExpiry(fd.get("doc_type"), fd.get("expires_on")), reference_no: fd.get("reference_no") || null, translation_of: fd.get("translation_of") || null, supersedes: fd.get("supersedes") || null, uploaded_by: me.email }));
        toast("Uploaded."); go(`#/suppliers/${id}/documents`);
      });
      $$("[data-open]", body).forEach((b) => b.addEventListener("click", async () => {
        const { signedUrl } = await q(sb.storage.from("fsvp-documents").createSignedUrl(b.dataset.open, 120));
        window.open(signedUrl, "_blank", "noopener");
      }));
      if (renew || translate) $("#upload")?.scrollIntoView();
    },

    // ----- CAPAs -----
    // ----- Import history: every FDA entry line for this supplier's FEIs, one sub-tab per facility FEI -----
    imports() { if (can("import_history")) paintImportEntries(body, s, P.get("fei")); else body.innerHTML = `<div class="card">${empty("No access", "You don't have access to Import history. An admin can turn it on for you under Users & access.")}</div>`; },
    capas() {
      body.innerHTML = `<div class="card"><div class="card-head"><h2>CAPAs for this supplier</h2></div>${capaTable(D, myCAs)}</div>`;
    },
  };
  (T[tab] ?? T.overview)();
}

// Plain-English names for FDA record types and inspection outcomes.
const EV_LABEL = { inspection: "Inspection", citation: "Form 483 citation", compliance_action: "Compliance action", warning_letter: "Warning letter", import_refusal: "Import refusal", import_alert: "Import alert", recall: "Recall" };
const CLS_LABEL = { NAI: "NAI · no action needed", VAI: "VAI · voluntary fixes", OAI: "OAI · official action" };
const clsLabel = (c) => CLS_LABEL[String(c ?? "").match(/\b(OAI|VAI|NAI)\b/)?.[1]] ?? c ?? "Not classified";
// ---------- Items ----------
const itemFields = (it = {}) => `
  <label>Code / SKU<input name="code" required value="${esc(it.code ?? "")}" placeholder="e.g. ING-1042"></label>
  <label>Name<input name="name" required value="${esc(it.name ?? "")}" placeholder="e.g. Roasted cashews W320"></label>
  <label>Type<select name="item_type">${opts(Object.entries(ITEM_TYPE), it.item_type ?? "ingredient")}</select></label>
  <label>HS code<input name="hs_code" value="${esc(it.hs_code ?? "")}" placeholder="e.g. 0801.32"></label>
  <label class="wide">Allergens (comma-separated)<input name="allergens" value="${esc((it.allergens ?? []).join(", "))}" placeholder="e.g. tree nuts, milk"></label>
  <label class="wide">Description<input name="description" value="${esc(it.description ?? "")}"></label>`;
const labelFields = (it = {}) => `
  <label class="wide">Ingredient statement<textarea name="ingredient_statement" placeholder="Ingredients: …">${esc(it.ingredient_statement ?? "")}</textarea></label>
  <label class="wide">Allergen statement<input name="allergen_statement" value="${esc(it.allergen_statement ?? "")}" placeholder="Contains: tree nuts (cashew)"></label>
  <label class="wide">May contain / precautionary<input name="may_contain" value="${esc(it.may_contain ?? "")}" placeholder="May contain peanuts"></label>
  <label class="wide">Label claims<input name="label_claims" value="${esc(it.label_claims ?? "")}" placeholder="e.g. Organic, Kosher, Gluten-free"></label>
  <label class="wide">Label notes<textarea name="label_notes">${esc(it.label_notes ?? "")}</textarea></label>`;
const itemFromForm = (d) => { const o = { code: d.code, name: d.name, item_type: d.item_type, hs_code: d.hs_code, description: d.description, allergens: (d.allergens ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) };
  for (const k of ["ingredient_statement", "allergen_statement", "may_contain", "label_claims", "label_notes"]) if (k in d) o[k] = d[k]; return o; };

async function itemsList() {
  const D = await loadAll();
  const f = qs().get("filter") ?? "";
  const rows = D.items.filter((i) => !i.archived_at).map((i) => {
    const links = D.links.filter((l) => l.item_id === i.id && l.active && l.link_status !== "archived");
    const has = D.itemHAs(i.id);
    return { i, links, ha: !has.length ? "missing" : has.some((h) => h.reviewed_at) ? "reviewed" : "unreviewed" };
  });
  view.innerHTML = `${head("Products", "Finished SKUs, ingredients and packaging, and the suppliers each one comes from.", canEdit() ? linkBtn("#/items?new=1", "+ New item", "primary") : "")}
    ${qs().get("new") && canEdit() ? (coForNew() ? `<div class="card"><h2>New item${multiCo() ? ` for ${esc(coName(coForNew()))}` : ""}</h2><form id="item-new" class="form-grid">${itemFields()}<div class="wide"><button class="primary" type="submit">Create item</button></div></form></div>` : pickCompanyFirst("A new item")) : ""}
    <div class="toolbar"><input id="i-search" type="search" placeholder="Search code, name, HS code or allergen…" aria-label="Search items">
      <select id="i-filter" aria-label="Show">${opts([["", "All items"], ["unreviewed", "Hazard analysis missing or unreviewed"], ["finished_sku", "Finished SKUs"], ["ingredient", "Ingredients"], ["packaging", "Packaging"], ["unmapped", "Not linked to a supplier"]], f)}</select><span id="i-count" class="muted"></span></div>
    <div class="card" style="padding:0"><table class="stack"><thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Allergens</th><th>Suppliers</th><th>Hazard analysis</th></tr></thead><tbody id="i-body"></tbody></table></div>`;
  const draw = () => {
    const t = $("#i-search").value.toLowerCase(), fl = $("#i-filter").value;
    const list = rows.filter((r) => (!fl || (fl === "unreviewed" ? r.ha !== "reviewed" && r.links.length : fl === "unmapped" ? !r.links.length : r.i.item_type === fl)) &&
      (!t || [r.i.code, r.i.name, r.i.hs_code, ...(r.i.allergens ?? [])].some((x) => String(x ?? "").toLowerCase().includes(t))));
    $("#i-count").textContent = `${list.length} shown`;
    $("#i-body").innerHTML = list.map((r) => `<tr class="click" data-href="#/items/${r.i.id}"><td><a href="#/items/${r.i.id}"><strong>${esc(r.i.code)}</strong></a></td><td>${esc(r.i.name)}${coTag(r.i.company_id)}</td><td>${esc(ITEM_TYPE[r.i.item_type])}</td>
      <td>${(r.i.allergens ?? []).map((a) => badge("muted", a)).join(" ") || "—"}</td><td>${r.links.length ? r.links.map((l) => esc(D.sup[l.supplier_id]?.name ?? "")).join(", ") : badge("muted", "None")}</td>
      <td>${{ missing: badge("overdue", "Missing"), unreviewed: badge("warning", "Not reviewed"), reviewed: badge("ok", "Reviewed") }[r.ha]}</td></tr>`).join("") || `<tr><td colspan="6">${empty(D.items.length ? "No items match" : "No items yet", D.items.length ? "Try another search." : "Create items one at a time, bulk import them, or add them while onboarding a supplier.")}</td></tr>`;
    $$("tr.click", $("#i-body")).forEach((tr) => tr.addEventListener("click", (e) => { if (e.target.tagName !== "A") go(tr.dataset.href); }));
  };
  $("#i-search").addEventListener("input", draw); $("#i-filter").addEventListener("change", draw); draw();
  $("#item-new")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const company_id = requireCompany("A new item"); if (!company_id) return;
    const [row] = await q(sb.from("items").insert({ ...itemFromForm(formData(e.target)), company_id }).select());
    toast("Item created."); go(`#/items/${row.id}`);
  });
}

async function itemScreen(id) {
  const D = await loadAll();
  const it = D.item[id];
  if (!it) { view.innerHTML = `<div class="card">${empty(CO ? `Not in ${coName(CO)}` : "Item not found", CO ? "This item belongs to another company. Choose that company (or All my companies) in the Company box at the top." : "", linkBtn("#/items", "All items"))}</div>`; return; }
  const links = D.links.filter((l) => l.item_id === id && l.link_status !== "archived");
  const has = D.hazards.filter((h) => h.item_id === id || links.some((l) => l.id === h.food_id));
  const newHA = qs().get("ha") === "new" || !has.length;
  view.innerHTML = `<a href="#/items" class="back">← All items</a>
    <div class="card sup-head"><div class="sup-title"><h1>${esc(it.name)}</h1>
      <dl class="facts">
        <div><dt>Code</dt><dd><strong>${esc(it.code)}</strong></dd></div>
        <div><dt>Type</dt><dd>${esc(ITEM_TYPE[it.item_type])}</dd></div>
        <div><dt>HS code</dt><dd>${esc(it.hs_code ?? "—")}</dd></div>
        <div><dt>Allergens</dt><dd>${(it.allergens ?? []).map((a) => badge("critical", a)).join(" ") || "None listed"}</dd></div>
        <div><dt>Suppliers</dt><dd>${links.length}</dd></div>
      </dl>${it.description ? `<p class="muted">${esc(it.description)}</p>` : ""}</div>
      <div class="actions edit-only">${linkBtn(`#/onboard?item=${id}`, "+ Map to a supplier", "primary")}<button id="edit-item">Edit item</button></div></div>
    <form id="item-form" class="card form-grid hidden">${itemFields(it)}${labelFields(it)}<div class="wide"><button class="primary" type="submit">Save item</button> <button type="button" id="archive-item">Archive item</button></div></form>
    <div class="card"><div class="card-head"><h2>Allergens & label</h2><button class="edit-only" id="edit-label">Edit label details</button></div>
      <dl class="facts label-facts">
        <div class="wide"><dt>Ingredient statement</dt><dd>${esc(it.ingredient_statement ?? "—")}</dd></div>
        <div><dt>Allergen statement</dt><dd>${esc(it.allergen_statement ?? "—")}</dd></div>
        <div><dt>May contain</dt><dd>${esc(it.may_contain ?? "—")}</dd></div>
        <div><dt>Label claims</dt><dd>${esc(it.label_claims ?? "—")}</dd></div>
        ${it.label_notes ? `<div class="wide"><dt>Notes</dt><dd>${esc(it.label_notes)}</dd></div>` : ""}
      </dl>
      ${(it.allergens ?? []).length && it.allergen_statement && !(it.allergens ?? []).every((a) => it.allergen_statement.toLowerCase().includes(a.split(" ")[0])) ? `<p class="note">Check the allergen statement: it doesn't mention every allergen tagged on this item (${esc(it.allergens.join(", "))}).</p>` : ""}
      ${(it.allergens ?? []).length && !it.allergen_statement && it.item_type === "finished_sku" ? `<p class="note">This finished SKU has allergens tagged but no allergen statement yet.</p>` : ""}
    </div>
    <div class="card"><h2>Mapped suppliers</h2>${links.length ? `<table class="stack"><thead><tr><th>Supplier</th><th>Sourcing status</th><th>High-risk</th><th>Hazards controlled by</th><th>Next reevaluation</th><th>Guardrail</th><th></th></tr></thead><tbody>${links.map((l) => {
      const s = D.sup[l.supplier_id]; const g = s ? guardrail(D, s) : null; const hit = g?.affected.some((a) => a.id === l.id);
      return `<tr><td><a href="#/suppliers/${l.supplier_id}/items"><strong>${esc(s?.name ?? "")}</strong></a><div class="muted small">${esc(s?.country ?? "")}</div></td><td>${linkBadge(l.link_status)}</td><td>${l.sahcodha ? badge("critical", "SAHCODHA") : "No"}</td><td>${esc(CONTROLLED_BY[l.controlled_by] ?? "—")}</td><td>${l.next_evaluation_due ? dueBadge(l.next_evaluation_due) : badge("warning", "Not evaluated")}</td><td>${hit ? badge("critical", "Do not purchase") : badge("ok", "OK")}</td><td></td></tr>`;
    }).join("")}</tbody></table>` : empty("Not mapped to any supplier", "Map it to the supplier(s) you buy it from.", canEdit() ? linkBtn(`#/onboard?item=${id}`, "Map to a supplier", "primary") : "")}</div>
    <div class="card"><div class="card-head"><h2>Supporting evidence</h2>${canEdit() ? linkBtn(`#/vault?upload=1&item=${id}`, "+ Upload", "primary") : ""}</div>
      ${(() => { const ev = D.docs.filter((d) => d.doc_status === "current" && (d.item_id === id || links.some((l) => l.id === d.food_id))); const fn = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
        return ev.length ? `<table class="stack"><thead><tr><th>Document</th><th>Type</th><th>From</th><th>Language</th><th>Expires</th><th></th></tr></thead><tbody>${ev.map((d) => `<tr><td>${esc(fn(d))}${d.reference_no ? `<div class="muted small">Ref ${esc(d.reference_no)}</div>` : ""}</td><td>${esc(d.doc_type)}</td><td>${esc(D.sup[d.supplier_id]?.name ?? `${coLabel(d.company_id)} internal`)}</td><td>${esc(d.language ?? "")} ${d.has_english_translation || d.translation_of ? "" : badge("overdue", "Needs English")}</td><td>${dueBadge(d.expires_on)}</td><td><a class="btn" href="#/vault?doc=${d.id}">View</a></td></tr>`).join("")}</tbody></table>`
          : empty("No documents yet", "Upload specs, COAs, certificates or label artwork for this item."); })()}
    </div>
    <div class="card"><h2>Hazard analyses</h2>
      <p class="help">What could make this item unsafe, and who controls it. A qualified individual reviews each one. Use "Applies to" when one supplier's process changes the hazards.</p>
      ${has.length ? has.map((h) => `<div class="ha"><div class="ha-head"><strong>${fmtDate(h.analysis_date)}</strong> · ${esc(h.food_id ? "Only for " + (D.sup[D.link[h.food_id]?.supplier_id]?.name ?? "one supplier") : "All suppliers")} · prepared by ${esc(D.qi[h.qi_id]?.full_name ?? h.prepared_by ?? "")}
          ${h.reviewed_at ? badge("ok", `Reviewed by ${D.qi[h.reviewed_by_qi]?.full_name ?? ""} ${fmtDate(h.reviewed_at)}`) : badge("warning", "Not reviewed")}</div>
        <dl class="facts">${[["Biological", h.biological_hazards], ["Chemical", h.chemical_hazards], ["Physical", h.physical_hazards], ["Needs a control?", h.hazards_requiring_control == null ? "—" : h.hazards_requiring_control ? "Yes" : "No"], ["Controlled by", CONTROLLED_BY[h.controlled_by] ?? "—"]].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v || "—")}</dd></div>`).join("")}</dl>
        ${!h.reviewed_at && canEdit() ? `<form class="review-form actions" data-id="${esc(h.id)}"><select name="qi" required aria-label="Reviewer">${opts([["", "Reviewed by…"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])])}</select><button class="primary" type="submit">Mark reviewed</button></form>` : ""}</div>`).join("") : ""}
      <details class="edit-only" ${newHA ? "open" : ""}><summary><strong>${has.length ? "Add a new hazard analysis" : "Create the hazard analysis"}</strong></summary>
        <form id="ha-form" class="form-grid" style="margin-top:12px">${haFields(D, links)}<div class="wide"><button class="primary" type="submit">Save hazard analysis</button></div></form></details>
    </div>`;
  $("#edit-item")?.addEventListener("click", () => $("#item-form").classList.toggle("hidden"));
  $("#edit-label")?.addEventListener("click", () => { $("#item-form").classList.remove("hidden"); $("#item-form [name=ingredient_statement]").focus(); });
  $("#item-form").addEventListener("submit", async (e) => { e.preventDefault(); await q(sb.from("items").update(itemFromForm(formData(e.target))).eq("id", id)); toast("Saved."); route(); });
  $("#archive-item")?.addEventListener("click", async () => {
    if (!(await askYes(`Archive ${it.code}? It's hidden from lists, but every record is kept.`))) return;
    await q(sb.from("items").update({ archived_at: new Date().toISOString() }).eq("id", id)); toast("Archived. Records kept."); go("#/items");
  });
  $("#ha-form")?.addEventListener("submit", async (e) => { e.preventDefault(); await saveHA(D, it, formData(e.target)); toast("Hazard analysis saved."); go(`#/items/${id}`); });
  $$(".review-form").forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    await q(sb.from("hazard_analyses").update({ reviewed_by_qi: f.qi.value, reviewed_at: new Date().toISOString() }).eq("id", f.dataset.id));
    toast("Marked reviewed."); route();
  }));
}
const haFields = (D, links = []) => `
  <label>Date<input type="date" name="analysis_date" value="${today()}"></label>
  <label>Prepared by (qualified individual)<select name="qi_id">${opts([["", "—"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])])}</select></label>
  ${links.length > 1 ? `<label>Applies to<select name="food_id">${opts([["", "All suppliers of this item"], ...links.map((l) => [l.id, "Only " + (D.sup[l.supplier_id]?.name ?? "")])])}</select></label>` : ""}
  <label class="wide">Biological hazards<textarea name="biological_hazards" placeholder="e.g. Salmonella, Listeria"></textarea></label>
  <label class="wide">Chemical hazards (allergens, pesticides, mycotoxins…)<textarea name="chemical_hazards"></textarea></label>
  <label class="wide">Physical hazards<textarea name="physical_hazards" placeholder="e.g. metal, glass, stones"></textarea></label>
  <label>Does any hazard need a control?<select name="hazards_requiring_control">${opts([["true", "Yes"], ["false", "No"]])}</select></label>
  <label>Who controls it?<select name="controlled_by">${opts(Object.entries(CONTROLLED_BY))}</select></label>
  <label class="check wide"><input type="checkbox" name="sahcodha" value="1"> High-risk (SAHCODHA): a hazard could cause serious illness or death — needs an annual onsite audit</label>
  <label class="check wide"><input type="checkbox" name="review_now" value="1"> Reviewed now by the qualified individual above</label>
  <label class="wide">Notes<textarea name="notes"></textarea></label>`;
async function saveHA(D, it, d) {
  const sah = d.sahcodha === "1", reviewNow = d.review_now === "1";
  delete d.sahcodha; delete d.review_now;
  d.hazards_requiring_control = d.hazards_requiring_control === "true";
  if (reviewNow && !d.qi_id) { toast("Choose the qualified individual to mark it reviewed."); throw new Error("Pick a qualified individual"); }
  const sid = d.food_id ? D.link[d.food_id]?.supplier_id : D.links.find((l) => l.item_id === it.id)?.supplier_id;
  if (!sid) { toast("Map this item to a supplier first."); throw new Error("Map the item to a supplier first"); }
  const row = { ...d, item_id: it.id, supplier_id: sid, product: `${it.code} · ${it.name}`, prepared_by: D.qi[d.qi_id]?.full_name ?? me.email };
  if (reviewNow) { row.reviewed_by_qi = d.qi_id; row.reviewed_at = new Date().toISOString(); }
  const [ha] = await q(sb.from("hazard_analyses").insert(row).select());
  const targets = D.links.filter((l) => l.item_id === it.id && (!d.food_id || l.id === d.food_id));
  for (const l of targets) await q(sb.from("supplier_foods").update({ controlled_by: d.controlled_by, sahcodha: sah || l.sahcodha, sahcodha_hazards: sah ? d.biological_hazards : l.sahcodha_hazards }).eq("id", l.id));
  return ha;
}

// ---------- Flow A: onboard a supplier & link an item ----------
async function onboardWizard() {
  if (!canEdit()) { view.innerHTML = `<div class="card">${empty("Read-only access", "Ask an admin for Employee access to onboard suppliers.")}</div>`; return; }
  const D = await loadAll();
  const P = qs();
  const W = { sid: P.get("supplier") ?? "", itemId: P.get("item") ?? "", newItem: null, ha: null, haNew: null, tasks: [], step: 1 };
  const render = () => {
    const s = D.sup[W.sid], it = W.itemId ? D.item[W.itemId] : W.newItem;
    const existingHA = it?.id ? D.itemHAs(it.id) : [];
    const ha = W.haNew ?? existingHA.find((h) => h.id === W.ha) ?? existingHA[0];
    const stepsBar = ["Supplier", "Item", "Hazard analysis", "Verification tasks", "Qualified individual review"].map((l, i) => `<span class="wstep ${i + 1 === W.step ? "current" : i + 1 < W.step ? "done" : ""}"><b>${i + 1 < W.step ? "✓" : i + 1}</b>${l}</span>`).join("");
    let bodyHtml = "";
    if (W.step === 1) bodyHtml = `<h2>1. Which supplier?</h2><p class="help">Pick the supplier you're onboarding.</p>
      <label>Supplier<select id="w-sup" required>${opts([["", "— choose —"], ...D.suppliers.filter((x) => x.fsvp_status !== "not_required").map((x) => [x.id, `${x.name} (${x.country ?? ""})${multiCo() && !CO ? " — " + coLabel(x.company_id) : ""}`])], W.sid)}</select></label>
      <p class="muted small">Not in the list? Add it with + Add supplier first.</p>`;
    if (W.step === 2) bodyHtml = `<h2>2. Which item do you buy from ${esc(s.name)}?</h2>
      <label>Existing item<select id="w-item">${opts([["", "— choose, or create a new one below —"], ...D.items.filter((i) => !i.archived_at && i.company_id === s.company_id).map((i) => [i.id, `${i.code} · ${i.name} (${ITEM_TYPE[i.item_type]})`])], W.itemId)}</select></label>${multiCo() ? `<p class="muted small">Showing ${esc(coName(s.company_id))} items — ${esc(s.name)} is set up under that company.</p>` : ""}
      <details ${W.newItem ? "open" : ""}><summary><strong>Or create a new item</strong></summary><div class="form-grid" id="w-newitem" style="margin-top:12px">${itemFields(W.newItem ?? {})}</div></details>
      ${W.itemId && D.links.some((l) => l.item_id === W.itemId && l.supplier_id === W.sid) ? `<p class="note">This item is already linked to ${esc(s.name)}. Continuing updates the existing link.</p>` : ""}`;
    if (W.step === 3) bodyHtml = `<h2>3. Hazard analysis for ${esc(it.code)} · ${esc(it.name)}</h2>
      ${existingHA.length ? `<p class="help">This item already has a hazard analysis. Use it, or create a new one.</p>
        <label>Use<select id="w-ha">${opts([...existingHA.map((h) => [h.id, `${fmtDate(h.analysis_date)} — controlled by ${CONTROLLED_BY[h.controlled_by] ?? "?"}${h.reviewed_at ? " (reviewed)" : " (not reviewed)"}`]), ["new", "Create a new hazard analysis"]], W.haNew ? "new" : ha?.id)}</select></label>` : `<p class="help">No hazard analysis yet for this item. Create it now. It decides which verification is needed.</p>`}
      <div id="w-haform" class="form-grid ${existingHA.length && !W.haNew ? "hidden" : ""}">${haFields(D)}</div>`;
    if (W.step === 4) {
      const needs = ha?.hazards_requiring_control !== false;
      bodyHtml = `<h2>4. Verification tasks</h2>
        <p class="help">${!needs ? "The hazard analysis found no hazard that needs a control, so no supplier verification is required. You can still add a task." : ha.controlled_by === "customer" ? "Your customer controls the hazard, so you'll need their written assurance (added after onboarding, under Linked SKUs & Items) rather than supplier verification." : ha.controlled_by === "importer" ? "VICS controls the hazard, so supplier verification isn't required, but document your own control." : "Based on the hazard analysis, these tasks are proposed. Adjust the dates or untick any you don't need."}</p>
        <table class="stack"><thead><tr><th>Include</th><th>Activity</th><th>Due</th><th>Why</th></tr></thead><tbody>${W.tasks.map((t, i) => `<tr><td><input type="checkbox" data-t="${i}" ${t.on ? "checked" : ""} aria-label="Include"></td><td><select data-ty="${i}">${opts(Object.entries(ACTIVITY), t.type)}</select></td><td><input type="date" data-d="${i}" value="${t.due}"></td><td class="muted small">${esc(t.why)}</td></tr>`).join("")}</tbody></table>
        <button id="w-addtask" type="button">+ Add another task</button>
        <p class="note">A 3-year re-evaluation will be scheduled automatically from the date of the evaluation in the next step (${fmtDate(addYears(3))} if done today).</p>`;
    }
    if (W.step === 5) bodyHtml = `<h2>5. Qualified individual review</h2>
      <p class="help">Review the supplier's performance and the risk of this item, then approve, approve with conditions, or leave it pending.</p>
      <div class="summary"><div><strong>Supplier:</strong> ${esc(s.name)} ${statusBadge(s.fsvp_status)}${s.fei_number ? "" : " " + badge("warning", "No FEI")}</div><div><strong>Item:</strong> ${esc(it.code)} · ${esc(it.name)}</div>
        <div><strong>Hazards:</strong> ${esc([ha?.biological_hazards, ha?.chemical_hazards, ha?.physical_hazards].filter(Boolean).join("; ") || "—")} · controlled by ${esc(CONTROLLED_BY[ha?.controlled_by] ?? "—")}${(W.haNew?.sahcodha ?? false) || D.links.find((l) => l.item_id === it.id)?.sahcodha ? " · " + badge("critical", "SAHCODHA") : ""}</div>
        <div><strong>Tasks:</strong> ${W.tasks.filter((t) => t.on).map((t) => `${ACTIVITY[t.type]} by ${fmtDate(t.due)}`).join(", ") || "None"}</div>
        <div><strong>FDA history:</strong> ${plural(D.events.filter((e) => e.supplier_id === W.sid && !e.match_rejected).length, "record")} ${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">FDA profile ↗</a>` : ""}</div></div>
      <div class="form-grid" id="w-review">
        <label>Decision<select name="decision">${opts([["approved", "Approve"], ["conditional", "Approve with conditions"], ["pending", "Not yet — save and finish later"]])}</select></label>
        <label>Qualified individual<select name="qi">${opts([["", D.qis.filter((x) => x.active).length ? "— choose —" : "Add people under Qualified individuals"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])])}</select></label>
        <label class="wide hidden" id="w-cond">Conditions (one per line — each becomes a task due in 30 days)<textarea name="conditions"></textarea></label>
        <label class="wide">Evaluation notes<textarea name="notes"></textarea></label>
        <label class="check wide"><input type="checkbox" name="sign" value="1"> I am this qualified individual and I sign this evaluation</label>
      </div>`;
    view.innerHTML = `${head("Onboard a supplier & link an item", "Five short steps. Nothing is saved until you finish the last one.")}
      <div class="wsteps">${stepsBar}</div>
      <div class="card wizard">${bodyHtml}
        <div class="wnav">${W.step > 1 ? `<button id="w-back" type="button">← Back</button>` : `<span></span>`}<button id="w-next" class="primary" type="button">${W.step === 5 ? "Finish" : "Next →"}</button></div></div>`;
    $("#w-back")?.addEventListener("click", () => { W.step--; render(); });
    $("#w-next").addEventListener("click", next);
    $("#w-ha")?.addEventListener("change", (e) => { const isNew = e.target.value === "new"; $("#w-haform").classList.toggle("hidden", !isNew); W.ha = isNew ? null : e.target.value; W.haNew = isNew ? {} : null; });
    $("#w-addtask")?.addEventListener("click", () => { readTasks(); W.tasks.push({ on: true, type: "records_review", due: addDays(30), why: "Added by you" }); render(); });
    const dec = $("#w-review [name=decision]");
    dec?.addEventListener("change", () => $("#w-cond").classList.toggle("hidden", dec.value !== "conditional"));
  };
  const readTasks = () => W.tasks.forEach((t, i) => { const c = $(`[data-t="${i}"]`); if (c) { t.on = c.checked; t.type = $(`[data-ty="${i}"]`).value; t.due = $(`[data-d="${i}"]`).value; } });
  const readFields = (root) => Object.fromEntries($$("input,select,textarea", root).filter((el) => el.name).map((el) => [el.name, el.type === "checkbox" ? (el.checked ? el.value : null) : el.value.trim() || null]));
  async function next() {
    if (W.step === 1) { W.sid = $("#w-sup").value; if (!W.sid) return toast("Choose a supplier."); }
    if (W.step === 2) {
      W.itemId = $("#w-item").value;
      if (!W.itemId) {
        const d = readFields($("#w-newitem"));
        if (!d.code || !d.name) return toast("Choose an item, or enter a code and name for a new one.");
        if (D.items.some((i) => i.code.toLowerCase() === d.code.toLowerCase())) return toast("That code already exists. Choose it from the list instead.");
        W.newItem = { ...itemFromForm(d), company_id: D.sup[W.sid].company_id };
      } else W.newItem = null;
      const it = W.itemId ? D.item[W.itemId] : null;
      W.haNew = it && D.itemHAs(it.id).length ? null : {};
    }
    if (W.step === 3) {
      if (W.haNew) { const d = readFields($("#w-haform")); W.haNew = { ...d, sahcodha: d.sahcodha === "1", hazards_requiring_control: d.hazards_requiring_control !== "false" }; }
      const ha = W.haNew ?? D.hazards.find((h) => h.id === W.ha) ?? D.itemHAs(W.itemId)[0];
      W.ha = W.haNew ? null : ha.id;
      const sah = W.haNew ? W.haNew.sahcodha : !!D.links.find((l) => l.item_id === W.itemId)?.sahcodha;
      W.tasks = [];
      if (ha.hazards_requiring_control !== false && ["supplier", "supplier_raw_material_supplier"].includes(ha.controlled_by)) {
        if (sah) W.tasks.push({ on: true, type: "onsite_audit", due: addDays(60), why: "High-risk (SAHCODHA) hazard: annual onsite audit is the default" });
        W.tasks.push({ on: true, type: "records_review", due: addDays(30), why: ha.controlled_by === "supplier" ? "Review COAs / food safety records for the controlled hazard" : "Review how the supplier verifies its raw-material supplier" });
        W.tasks.push({ on: !sah, type: "sampling_testing", due: addDays(45), why: "Test a shipment for the hazard" });
      }
    }
    if (W.step === 4) readTasks();
    if (W.step === 5) return finish();
    W.step++; render();
  }
  async function finish() {
    const r = readFields($("#w-review"));
    const sign = r.sign === "1" && r.decision !== "pending";
    if (r.decision !== "pending" && !r.qi) return toast("Choose the qualified individual.");
    if (r.decision !== "pending" && !sign) return toast("Tick the signature box to approve, or choose 'Not yet'.");
    $("#w-next").disabled = true; toast("Saving…", 20000);
    const s = D.sup[W.sid];
    let item = W.itemId ? D.item[W.itemId] : (await q(sb.from("items").insert(W.newItem).select()))[0];
    let link = D.links.find((l) => l.item_id === item.id && l.supplier_id === W.sid);
    if (!link) link = (await q(sb.from("supplier_foods").insert({ supplier_id: W.sid, item_id: item.id, name: item.name }).select()))[0];
    else if (!link.active || link.link_status === "archived") await q(sb.from("supplier_foods").update({ active: true, link_status: "pending" }).eq("id", link.id));
    if (W.haNew) {
      const D2 = { ...D, links: [...D.links.filter((l) => l.id !== link.id), link], link: { ...D.link, [link.id]: link } };
      await saveHA(D2, item, { ...W.haNew, sahcodha: W.haNew.sahcodha ? "1" : null, hazards_requiring_control: String(W.haNew.hazards_requiring_control) });
    } else {
      const ha = D.hazards.find((h) => h.id === W.ha);
      if (ha) await q(sb.from("supplier_foods").update({ controlled_by: ha.controlled_by }).eq("id", link.id));
    }
    for (const t of W.tasks.filter((t) => t.on)) await q(sb.from("verification_activities").insert({ supplier_id: W.sid, food_id: link.id, activity_type: t.type, status: "scheduled", due_date: t.due, notes: t.why }));
    const conditions = (r.conditions ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
    if (r.decision !== "pending") {
      const qi = D.qi[r.qi];
      await q(sb.from("fsvp_evaluations").insert({ supplier_id: W.sid, food_id: link.id, evaluation_date: today(), conclusion: r.decision, qi_id: qi.id, evaluated_by: qi.full_name,
        signed_by_qi: qi.id, signed_at: new Date().toISOString(), signature_name: qi.full_name,
        notes: [conditions.length ? "Conditions:\n" + conditions.map((c) => "• " + c).join("\n") : null, r.notes].filter(Boolean).join("\n\n") || null }));
      for (const c of conditions) await q(sb.from("verification_activities").insert({ supplier_id: W.sid, food_id: link.id, activity_type: "other", status: "scheduled", due_date: addDays(30), notes: "Condition: " + c }));
      await q(sb.from("supplier_foods").update({ link_status: r.decision }).eq("id", link.id));
      if (["pending", "approved", "conditional"].includes(s.fsvp_status)) await setSupplierStatus(W.sid, r.decision === "approved" && s.fsvp_status !== "conditional" ? "approved" : "conditional");
    }
    toast(r.decision === "pending" ? "Saved. Finish the hazard analysis and sign-off in the item's panel." : "Onboarded and signed.", 5000);
    go(pairHash(link.id, "hazards"));
  }
  if (W.sid && W.itemId) W.step = 3; else if (W.sid) W.step = 2;
  if (W.step === 3) W.haNew = D.itemHAs(W.itemId).length ? null : {};
  render();
}
// ---------- Flow B: CAPAs ----------
const CAPA_STATUS = { open: "Open", in_progress: "In progress", pending_approval: "Waiting for approval", closed: "Closed" };
const capaTone = (c) => c.status === "closed" ? "resolved" : c.status === "pending_approval" ? "warning" : c.due_date && daysUntil(c.due_date) < 0 ? "overdue" : "open";
function capaTable(D, list) {
  if (!list.length) return empty("No CAPAs", "One opens automatically when a verification fails, or open one from any alert or record.");
  return `<table class="stack"><thead><tr><th>Opened</th><th>Issue</th><th>Source</th><th>Supplier / item</th><th>Status</th><th>Due</th></tr></thead><tbody>${list.map((c) => `<tr class="click" data-href="#/capas/${c.id}">
    <td>${fmtDate(c.opened_on)}</td><td><a href="#/capas/${c.id}"><strong>${esc(c.issue)}</strong></a></td><td>${esc(SOURCE[c.source_type] ?? "—")}</td>
    <td>${esc(D.sup[c.supplier_id]?.name ?? "")}<div class="muted small">${esc(c.food_id ? D.linkById(c.food_id) : "")}</div></td>
    <td>${badge(capaTone(c), CAPA_STATUS[c.status])}${c.hold_placed !== "none" ? " " + badge("hold", c.hold_placed === "supplier" ? "Supplier on hold" : "Item on hold") : ""}</td><td>${c.status === "closed" ? fmtDate(c.closed_on) : dueBadge(c.due_date)}</td></tr>`).join("")}</tbody></table>`;
}
function wireRows(root = view) { $$("tr.click", root).forEach((tr) => tr.addEventListener("click", (e) => { if (e.target.tagName !== "A") go(tr.dataset.href); })); }

async function capasList() {
  const D = await loadAll();
  const f = qs().get("status") ?? "active";
  const list = D.cas.filter((c) => f === "all" || (f === "active" ? c.status !== "closed" : c.status === f));
  view.innerHTML = `${head("CAPAs", "Corrective and preventive actions: what went wrong, containment, root cause, the fix, and sign-off that it worked.", "")}
    <div class="toolbar"><select id="c-filter" aria-label="Show">${opts([["active", "Not closed"], ["open", "Open"], ["in_progress", "In progress"], ["pending_approval", "Waiting for approval"], ["closed", "Closed"], ["all", "All"]], f)}</select></div>
    <div class="card" style="padding:0">${capaTable(D, list)}</div>`;
  $("#c-filter").addEventListener("change", (e) => go(`#/capas?status=${e.target.value}`));
  wireRows();
}

async function capaNew() {
  if (!canEdit()) { view.innerHTML = `<div class="card">${empty("Read-only access", "Ask an admin for Employee access.")}</div>`; return; }
  const D = await loadFsvp();
  const P = qs();
  const sid = P.get("supplier") ?? "";
  const trig = P.get("trigger") ?? (P.get("source") === "fda_finding" ? "fda_alert" : P.get("source") === "certificate_expiry" ? "expired_audit" : P.get("verification") ? "failed_verification" : "manual");
  const back = P.get("back");
  view.innerHTML = `<a href="${back ? pairHash(back, "capa") : "#/capas"}" class="back">← Back</a>${head("Open a CAPA", "Supplier, item and trigger are filled in. Log containment now; root cause and the fix can come later.")}
    <form id="capa-form" class="card">
      <div class="form-grid">
        <label>What triggered it?<select name="trigger_ref" required>${opts(Object.entries(CAPA_TRIGGER), trig)}</select></label>
        <label>Severity<select name="severity">${opts(Object.entries(SEVERITY), P.get("severity") ?? "major")}</select><span class="hint">Critical flags the item for immediate reevaluation.</span></label>
        <label>Supplier<select name="supplier_id" required>${opts([["", "— choose —"], ...D.suppliers.map((s) => [s.id, s.name])], sid)}</select></label>
        <label>Item<select name="food_id" id="c-link"></select></label>
        <label>Owner<input name="owner" value="${esc(me.email)}"></label>
        <label>Due date<input type="date" name="due_date" value="${addDays(30)}"></label>
        <label class="wide">What's the problem?<textarea name="issue" required>${esc(P.get("issue") ?? "")}</textarea></label>
        <label class="wide">Step 1 — Containment: what was done right away, and which lots are affected<textarea name="containment" placeholder="e.g. Quarantined lot 2231 in the warehouse; stopped new POs"></textarea></label>
        <label class="wide">Affected lots<input name="affected_lots" value="${esc(P.get("lots") ?? "")}" placeholder="e.g. 2231, 2232"></label>
      </div>
      <fieldset class="hold"><legend>Hold</legend>
        <label class="check"><input type="radio" name="hold" value="none" ${(P.get("hold") ?? "none") === "none" ? "checked" : ""}> No hold</label>
        <label class="check"><input type="radio" name="hold" value="lots" ${P.get("hold") === "lots" ? "checked" : ""}> Hold the affected lots only</label>
        <label class="check"><input type="radio" name="hold" value="item" ${P.get("hold") === "item" ? "checked" : ""}> Hold this item from this supplier</label>
        <label class="check"><input type="radio" name="hold" value="supplier" ${P.get("hold") === "supplier" ? "checked" : ""}> Hold the whole supplier (all items)</label>
        <p class="hint">A hold stays locked until containment is logged and a Qualified Individual signs off that the fix worked.</p>
      </fieldset>
      <input type="hidden" name="alert_id" value="${esc(P.get("alert") ?? "")}"><input type="hidden" name="verification_id" value="${esc(P.get("verification") ?? "")}">
      <button class="primary" type="submit">Save CAPA</button>
    </form>`;
  const f = $("#capa-form");
  const fillLinks = () => { $("#c-link").innerHTML = opts([["", "All items / not item-specific"], ...D.activeLinks(f.supplier_id.value).map((l) => [l.id, D.linkName(l)])], P.get("link")); };
  f.supplier_id.addEventListener("change", fillLinks); fillLinks();
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(f); const hold = d.hold; delete d.hold;
    if (hold === "item" && !d.food_id) return toast("Choose the item to hold, or hold the whole supplier.");
    if (hold === "lots" && !d.affected_lots) return toast("List the lots to hold.");
    const lotList = (d.affected_lots ?? "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
    const [ca] = await q(sb.from("corrective_actions").insert({ ...d, source_type: TRIGGER_SOURCE[d.trigger_ref] ?? "other", hold_placed: hold === "lots" ? "item" : hold, status: d.containment ? "in_progress" : "open" }).select());
    let held = hold !== "none";
    // Not an admin: the supplier isn't actually on hold yet, so don't record one (the admin note stays on screen).
    if (hold === "supplier" && !(await setSupplierStatus(d.supplier_id, "hold"))) { held = false; await q(sb.from("corrective_actions").update({ hold_placed: "none" }).eq("id", ca.id)); }
    if (hold === "item" && D.link[d.food_id]?.link_status !== "on_hold") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: "CAPA: " + d.issue.slice(0, 80), hold_scope: "pair" }).eq("id", d.food_id));
    if (hold === "lots") for (const lot of lotList) await q(sb.from("lot_holds").insert({ supplier_id: d.supplier_id, food_id: d.food_id, lot_number: lot, reason: d.issue.slice(0, 200), capa_id: ca.id }));
    if (P.get("coa")) await q(sb.from("coa_results").update({ capa_id: ca.id }).eq("id", P.get("coa")));
    if (d.alert_id) await q(sb.from("alerts").update({ status: "acknowledged", acknowledged_by: me.email, acknowledged_at: new Date().toISOString() }).eq("id", d.alert_id).eq("status", "open"));
    toast(held ? "CAPA opened and hold placed." : "CAPA opened."); go(`#/capas/${ca.id}`);
  });
}

async function capaDetail(id) {
  const D = await loadFsvp();
  const c = D.cas.find((x) => x.id === id);
  if (!c) { view.innerHTML = `<div class="card">${empty("CAPA not found", "", linkBtn("#/capas", "All CAPAs"))}</div>`; return; }
  const s = D.sup[c.supplier_id];
  const closed = c.status === "closed";
  const lots = D.lotHolds.filter((x) => x.capa_id === c.id);
  const fresh = qs().get("fresh");
  const stages = [["Containment & lots", !!c.containment], ["Root cause", !!c.root_cause], ["Supplier corrective action", !!(c.action_taken || c.supplier_cap)], ["FSVP update check", c.fsvp_update_required != null], ["QI sign-off & close", closed]];
  const yn = (v) => (v == null ? "" : v ? "true" : "false");
  view.innerHTML = `<a href="${c.food_id ? pairHash(c.food_id, "capa") : "#/capas"}" class="back">← Back</a>
    ${fresh ? `<div class="banner"><div><strong>A failed verification opened this CAPA.</strong> Should purchasing stop while you fix it?</div><div class="actions"><button data-hold="item" ${c.food_id ? "" : "disabled"}>Hold this item</button><button data-hold="supplier">Hold whole supplier</button><button data-hold="none">No hold</button></div></div>` : ""}
    <div class="card sup-head"><div><h1>${esc(c.issue)}</h1>
      <div class="badges">${badge(capaTone(c), CAPA_STATUS[c.status])} ${badge(c.severity === "critical" ? "critical" : "warning", SEVERITY[c.severity] ?? "")} ${esc(CAPA_TRIGGER[c.trigger_ref] ?? SOURCE[c.source_type] ?? "")} · <a href="#/suppliers/${c.supplier_id}/capas">${esc(s?.name ?? "")}</a>${c.food_id ? " · " + esc(D.linkById(c.food_id)) : ""} · opened ${fmtDate(c.opened_on)}${c.hold_placed !== "none" ? " · " + badge("hold", c.hold_placed === "supplier" ? "Supplier on hold" : "Item / lots on hold") : ""}</div></div></div>
    <div class="capa-steps">${stages.map(([l, done], i) => `<span class="wstep ${done ? "done" : ""}"><b>${done ? "✓" : i + 1}</b>${l}</span>`).join("")}</div>
    ${lots.length ? `<div class="card"><h2>Lots on hold</h2><p>${lots.map((x) => `${esc(x.lot_number)} ${x.status === "on_hold" ? badge("hold", "on hold") : badge("ok", "released")}`).join(" · ")}</p></div>` : ""}
    <form id="capa-edit" class="card"><div class="form-grid">
      <label>Owner<input name="owner" value="${esc(c.owner ?? "")}" ${closed ? "disabled" : ""}></label>
      <label>Due date<input type="date" name="due_date" value="${esc(c.due_date ?? "")}" ${closed ? "disabled" : ""}></label>
      <label>Severity<select name="severity" ${closed ? "disabled" : ""}>${opts(Object.entries(SEVERITY), c.severity)}</select></label>
      <label class="wide">1 · Containment (what was done right away)<textarea name="containment" ${closed ? "disabled" : ""}>${esc(c.containment ?? "")}</textarea></label>
      <label class="wide">Affected lots<input name="affected_lots" value="${esc(c.affected_lots ?? "")}" ${closed ? "disabled" : ""}></label>
      <label class="wide">2 · Root cause<textarea name="root_cause" ${closed ? "disabled" : ""}>${esc(c.root_cause ?? "")}</textarea></label>
      <label class="wide">3 · Supplier corrective action plan<textarea name="supplier_cap" ${closed ? "disabled" : ""}>${esc(c.supplier_cap ?? "")}</textarea></label>
      <label class="wide">Corrective action taken<textarea name="action_taken" ${closed ? "disabled" : ""}>${esc(c.action_taken ?? "")}</textarea></label>
      <label>4 · Does the hazard analysis or verification plan need to change?<select name="fsvp_update_required" ${closed ? "disabled" : ""}>${opts([["", "— answer —"], ["false", "No"], ["true", "Yes"]], yn(c.fsvp_update_required))}</select></label>
      <label class="wide">What changes in the FSVP?<textarea name="fsvp_update_notes" ${closed ? "disabled" : ""}>${esc(c.fsvp_update_notes ?? "")}</textarea></label>
      <label class="wide">Notes<textarea name="notes" ${closed ? "disabled" : ""}>${esc(c.notes ?? "")}</textarea></label>
    </div>${closed ? "" : `<div class="edit-only actions"><button class="primary" type="submit">Save</button>${c.fsvp_update_required ? (c.food_id ? linkBtn(pairHash(c.food_id, "hazards"), "Update the FSVP for this item") : "") : ""}</div>`}</form>
    ${!closed ? `<div class="card"><h2>5 · QI effectiveness sign-off</h2>
      ${AM_QI ? `<form id="capa-approve" class="form-grid">
        <label>Did the fix work?<select name="effectiveness_verified" required>${opts([["true", "Yes — effective"], ["false", "No — keep working"]])}</select></label>
        ${c.hold_placed === "supplier" ? `<label>Then set the supplier to<select name="lift_supplier">${opts([["", "Keep On Hold"], ["approved", "Approved"], ["conditional", "Conditional"], ["watch", "Watch"]])}</select></label>` : ""}
        ${c.food_id && D.link[c.food_id]?.link_status === "on_hold" ? `<label>Then set the item to<select name="lift_item">${opts([["", "Keep On Hold"], ["approved", "Approved"], ["conditional", "Conditional"]])}</select></label>` : ""}
        ${lots.some((x) => x.status === "on_hold") ? `<label class="check wide"><input type="checkbox" name="release_lots" checked> Release the held lots</label>` : ""}
        <label class="wide">Sign-off notes<textarea name="notes"></textarea></label>
        <div class="wide"><button class="primary" type="submit">Sign off as Qualified Individual</button></div></form>`
      : `<p class="muted">Only a Qualified Individual can sign off. Before sign-off: containment, root cause, corrective action and the FSVP update check must be filled in. The hold stays locked until then.</p>`}</div>` : ""}
    ${closed ? `<div class="card"><h2>Closed</h2><p>Signed off ${fmtDateTime(c.approved_at)} by ${esc(D.qi[c.approver_qi]?.full_name ?? c.approved_by ?? "")}. Fix effective: <strong>${c.effectiveness_verified ? "Yes" : "No"}</strong>.</p></div>` : ""}`;
  $$("[data-hold]").forEach((b) => b.addEventListener("click", async () => {
    const h = b.dataset.hold;
    if (h === "supplier" && !(await setSupplierStatus(c.supplier_id, "hold"))) return; // admin note stays on screen; nothing recorded
    if (h === "item") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: "CAPA: " + c.issue.slice(0, 80), hold_scope: "pair" }).eq("id", c.food_id));
    if (h !== "none") await q(sb.from("corrective_actions").update({ hold_placed: h }).eq("id", id));
    toast(h === "none" ? "No hold placed." : "Hold placed."); go(`#/capas/${id}`);
  }));
  $("#capa-edit").addEventListener("submit", async (e) => {
    e.preventDefault(); const d = formData(e.target);
    d.fsvp_update_required = d.fsvp_update_required == null ? null : d.fsvp_update_required === "true";
    if (c.status === "open" && d.containment) d.status = "in_progress";
    await q(sb.from("corrective_actions").update(d).eq("id", id)); toast("Saved."); route();
  });
  $("#capa-approve")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(e.target); const ok = d.effectiveness_verified === "true";
    const cur = formData($("#capa-edit"));
    if (ok && (!cur.containment || !cur.root_cause || !(cur.action_taken || cur.supplier_cap) || cur.fsvp_update_required == null)) return toast("Fill in containment, root cause, corrective action and the FSVP update check — then save — before signing off.", 7000);
    const patch = ok ? { ...cur, fsvp_update_required: cur.fsvp_update_required === "true", action_taken: cur.action_taken || cur.supplier_cap, status: "closed", effectiveness_verified: true, closed_on: today(), closed_by: me.email, approved_at: new Date().toISOString() }
                     : { status: "in_progress", effectiveness_verified: false };
    if (d.notes) patch.notes = [c.notes, `QI sign-off (${fmtDate(today())}, ${me.email}): ${d.notes}`].filter(Boolean).join("\n");
    await q(sb.from("corrective_actions").update(patch).eq("id", id));
    if (ok) {
      if (e.target.release_lots?.checked) for (const x of lots.filter((x) => x.status === "on_hold")) await q(sb.from("lot_holds").update({ status: "released" }).eq("id", x.id));
      // The supplier and item choices are separate selects; apply each one on its own.
      if (d.lift_supplier && c.hold_placed === "supplier") await setSupplierStatus(c.supplier_id, d.lift_supplier);
      if (d.lift_item && c.food_id) {
        const l = D.link[c.food_id];
        if (l?.hold_scope === "facility") await q(sb.rpc("release_facility_hold", { p_supplier: c.supplier_id }));
        else await q(sb.from("supplier_foods").update({ link_status: d.lift_item, hold_reason: null, hold_scope: null, status_before_hold: null }).eq("id", c.food_id));
      }
    }
    toast(ok ? "Signed off and closed." : "Kept open for more work."); route();
  });
}

// ---------- Qualified individuals ----------
async function team() {
  const qis = await q(sb.from("qualified_individuals").select("*").order("full_name"));
  view.innerHTML = `${head("Qualified individuals", "The people who do FSVP work: hazard analyses, evaluations, verification and CAPA approval. FDA expects each to have the training or experience for it, and to read the language of the records they review.")}
    <div class="card">${qis.length ? `<table class="stack"><thead><tr><th>Name</th><th>Role</th><th>Training</th><th>Languages</th><th>Status</th><th></th></tr></thead><tbody>${qis.map((x) => `<tr><td><strong>${esc(x.full_name)}</strong><div class="muted small">${esc(x.email ?? "No email (can't approve CAPAs)")}</div></td><td>${esc(x.role ?? "")}</td><td>${esc(x.training ?? "")}${x.training_date ? `<div class="muted small">${fmtDate(x.training_date)}</div>` : ""}</td><td>${esc(x.languages ?? "")}</td><td>${x.active ? badge("ok", "Active") : badge("muted", "Inactive")}</td>
      <td class="edit-only"><button data-toggle="${esc(x.id)}" data-active="${x.active}">${x.active ? "Mark inactive" : "Mark active"}</button></td></tr>`).join("")}</tbody></table>` : empty("No one added yet", "Add the people who do hazard analyses, evaluations and audits.")}</div>
    <div class="card edit-only"><h2>Add a qualified individual</h2>
      <form id="qi-form" class="form-grid">
        <label>Full name<input name="full_name" required></label>
        <label>Email (their sign-in email, needed to approve CAPAs)<input type="email" name="email"></label>
        <label>Role<input name="role" placeholder="e.g. QA Manager, PCQI"></label>
        <label>Languages they read<input name="languages" placeholder="e.g. English, Portuguese"></label>
        <label>Training<input name="training" placeholder="e.g. FSPCA FSVP course"></label>
        <label>Training date<input type="date" name="training_date"></label>
        <label class="wide">Education<input name="education"></label>
        <label class="wide">Relevant experience<textarea name="experience"></textarea></label>
        <div class="wide"><button class="primary" type="submit">Add person</button></div>
      </form></div>`;
  $("#qi-form")?.addEventListener("submit", async (e) => { e.preventDefault(); await q(sb.from("qualified_individuals").insert(formData(e.target))); toast("Added."); route(); });
  $$("[data-toggle]").forEach((b) => b.addEventListener("click", async () => { await q(sb.from("qualified_individuals").update({ active: b.dataset.active !== "true" }).eq("id", b.dataset.toggle)); route(); }));
}

// ---------- Admin: users & access ----------
const noAccess = (what) => { view.innerHTML = `<div class="card">${empty("No access", `You don't have access to ${what}. An admin can turn it on for you under Users & access.`)}</div>`; return true; };
const needFeature = (k, what) => (can(k) ? false : noAccess(what));
const adminOnly = () => { if (myRole !== "admin") { view.innerHTML = `<div class="card">${empty("Admins only", "Ask an admin if you need this.")}</div>`; return true; } return false; };
async function adminUsers() {
  if (adminOnly()) return;
  const [staff, sc] = await Promise.all([q(sb.from("staff").select("*").order("email")), q(sb.from("staff_companies").select("*"))]);
  view.innerHTML = `${head("Users & access", "Who can sign in to the FSVP app and what they can do. Only admins can add users or change access. Turning someone off keeps their history; nobody is ever deleted.", `<button class="primary" id="add-user-btn">+ Add user</button>`)}
    <div class="card"><table class="stack"><thead><tr><th>Person</th><th>Access level</th><th>Companies</th><th>Status</th><th></th></tr></thead><tbody>${staff.map((u) => `<tr>
      <td><strong>${esc(u.full_name ?? u.email)}</strong><div class="muted small">${esc(u.email)}</div></td>
      <td><select data-role="${esc(u.email)}" aria-label="Access level for ${esc(u.email)}" ${u.email === me.email.toLowerCase() ? "disabled" : ""}>${opts(Object.entries(ROLES), u.role)}</select></td>
      <td>${companyChecks(u, sc)}</td>
      <td>${u.active ? badge("ok", "Active") : badge("muted", "Access off")}</td>
      <td>${u.email === me.email.toLowerCase() ? `<span class="muted small">That's you</span>` : `<button data-active="${esc(u.email)}" data-to="${!u.active}">${u.active ? "Turn access off" : "Turn access on"}</button>`}</td></tr>`).join("")}</tbody></table></div>
    <div class="card" id="add-user"><h2>Add a user</h2>
      <p class="help">They get an email with a link to set their password, then they can sign in. Pick what they can do and which companies they can see.</p>
      <form id="invite" class="form-grid">
        <label>Work email<input type="email" name="email" required></label>
        <label>Name<input name="full_name"></label>
        <label>Access level<select name="role">${opts(Object.entries(ROLES), "editor")}</select></label>
        ${activeCompanies().length ? `<fieldset class="wide co-checks"><legend>Companies they can see <span class="muted small">(admins always see all)</span></legend>${activeCompanies().map((c) => `<label class="check"><input type="checkbox" name="co" value="${c.id}" ${CO === c.id || activeCompanies().length === 1 ? "checked" : ""}> ${esc(c.name)}</label>`).join("")}</fieldset>` : ""}
        <div class="wide"><button class="primary" type="submit">Add user and send invite</button> <span class="muted small">Admins only. If they already have a login, their access is simply turned on.</span></div>
      </form></div>
    <div class="card"><h2>What each level can do</h2><table><tbody>
      <tr><th>Admin</th><td>Everything employees can do, plus: manage users, email notifications, system health and reports; change a supplier's FSVP status; confirm FEI numbers and FDA matches; close FDA alerts; archive, delete or restore suppliers; see the audit trail.</td></tr>
      <tr><th>Employee</th><td>See every supplier, FDA scorecard, alert and import history, use Product discovery, and add suppliers, facilities, documents and records. Can't make the admin decisions above.</td></tr>
      <tr><th>Viewer</th><td>See everything, change nothing. Good for purchasing or auditors.</td></tr></tbody></table>
      <p class="muted small"><strong>Features:</strong> each person's access level ticks a starting set; use the Features box above to turn any one on or off for just that person (admins always have everything).</p>
      <p class="muted small">Employees and viewers only see the companies ticked for them. Admins see every company. The database enforces these rules too, not just the screens.</p>
      <p class="muted small">Signing evaluations and approving CAPAs also requires being listed as a qualified individual.</p></div>
    <div class="card feat-card" id="features"><div class="feat-head"><h2>Features</h2>
      <label>Person<select id="feat-who">${staff.filter((u) => u.active).map((u) => `<option value="${esc(u.email)}">${esc(u.full_name ?? u.email)}${u.role === "admin" ? " (admin)" : ""}</option>`).join("")}</select></label></div>
      <div id="feat-grid"></div></div>`;
  const call = async (body) => {
    const { data, error } = await sb.functions.invoke("admin-users", { body });
    let msg = data;
    if (error) { try { msg = await error.context.json(); } catch { msg = { error: error.message }; } }
    if (msg?.error) { toast(msg.error, 7000); return false; }
    toast(msg?.note ?? "Saved."); return true;
  };
  $$("[data-role]").forEach((s) => s.addEventListener("change", async () => { if (await call({ action: "update", email: s.dataset.role, role: s.value })) route(); }));
  $$("[data-active]").forEach((b) => b.addEventListener("click", async () => {
    const on = b.dataset.to === "true";
    if (!on && !(await askYes(`Turn off access for ${b.dataset.active}? They can't sign in to the app, but everything they did stays on record.`))) return;
    const u = staff.find((x) => x.email === b.dataset.active);
    if (await call({ action: "update", email: u.email, role: u.role, active: on })) route();
  }));
  $("#add-user-btn").addEventListener("click", () => { $("#add-user").scrollIntoView({ behavior: "smooth", block: "start" }); setTimeout(() => $("#invite [name=email]").focus(), 300); });
  $("#invite").addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(e.target), cos = [...e.target.querySelectorAll('input[name="co"]:checked')].map((x) => x.value);
    delete d.co;
    if (d.role !== "admin" && activeCompanies().length && !cos.length) return toast("Tick at least one company, or they won't see anything.", 6000);
    if (!(await call({ action: "invite", ...d, redirect_to: location.origin + location.pathname }))) return;
    if (d.role !== "admin") for (const id of cos) await setStaffCompany(d.email.trim().toLowerCase(), id, true);
    route();
  });
  // Features card: pick a person, tick boxes; save only what differs from their access-level defaults.
  const who = $("#feat-who"), grid = $("#feat-grid");
  const drawFeat = () => {
    const u = staff.find((x) => x.email === who.value); if (!u) return;
    grid.innerHTML = featureGrid(u);
    $$("[data-feat]", grid).forEach((cb) => cb.addEventListener("change", async () => {
      const f = { ...(u.features ?? {}) }, k = cb.dataset.feat;
      if (cb.checked === featureDefault(u.role, k)) delete f[k]; else f[k] = cb.checked;
      cb.disabled = true;
      const { error } = await sb.from("staff").update({ features: f }).eq("email", u.email);
      cb.disabled = false;
      if (error) { cb.checked = !cb.checked; return toast("Couldn't save: " + error.message, 6000); }
      u.features = f;
      if (u.email === me.email.toLowerCase() && myStaff) myStaff.features = f;
      const label = FEATURES.flatMap(([, l]) => l).find(([x]) => x === k)?.[1] ?? k;
      toast(`${label} ${cb.checked ? "turned on" : "turned off"} for ${u.full_name ?? u.email}.`);
    }));
  };
  if (who) { who.addEventListener("change", drawFeat); drawFeat(); }
  $$("[data-sc-email]").forEach((cb) => cb.addEventListener("change", async () => {
    await setStaffCompany(cb.dataset.scEmail, cb.dataset.scCo, cb.checked);
    toast(`${cb.checked ? "Added" : "Removed"} ${coName(cb.dataset.scCo)} for ${cb.dataset.scEmail}.`); route();
  }));
}

function featureGrid(u) {
  return `<div class="feat-grid">${FEATURES.map(([g, list]) => `<fieldset><legend>${esc(g)}</legend>${list.map(([k, l]) =>
    `<label class="check"><input type="checkbox" data-feat="${k}" ${featureOn(u, k) ? "checked" : ""}> ${esc(l)}</label>`).join("")}</fieldset>`).join("")}</div>
    <p class="muted small">Their access level ticks a starting set (admins start with everything); any box you change saves right away and applies to this person only. Managing users stays with admins.</p>`;
}

// ---------- Admin: audit trail ----------
const TABLE_LABEL = { suppliers: "Supplier", items: "Item", supplier_foods: "Supplier–item link", hazard_analyses: "Hazard analysis", fsvp_evaluations: "Evaluation", verification_activities: "Verification", corrective_actions: "CAPA", customer_assurances: "Customer assurance", supplier_documents: "Document", qualified_individuals: "Qualified individual", alerts: "Alert", fda_events: "FDA record", staff: "User access", export_packet: "Inspection packet" };
async function adminAudit() {
  if (needFeature("audit", "the audit trail")) return;
  const P = qs();
  let query = sb.from("audit_trail_events").select("*").order("at", { ascending: false }).limit(300);
  if (P.get("table")) query = query.eq("table_name", P.get("table"));
  if (P.get("actor")) query = query.eq("actor", P.get("actor"));
  // Day boundaries in the viewer's own time zone (the database stores UTC).
  if (P.get("from")) query = query.gte("at", new Date(P.get("from") + "T00:00:00").toISOString());
  if (P.get("to")) query = query.lt("at", new Date(addDays(1, P.get("to")) + "T00:00:00").toISOString());
  const rows = await q(query);
  const skip = new Set(["updated_at", "created_at"]);
  const changes = (r) => {
    if (r.action === "export_packet") return esc(`${r.details?.file ?? ""}: ${r.details?.suppliers ?? 0} supplier(s), ${r.details?.documents ?? 0} file(s)`);
    if (r.action === "insert") return "Created";
    const keys = Object.keys(r.after ?? {}).filter((k) => !skip.has(k) && JSON.stringify(r.before?.[k]) !== JSON.stringify(r.after?.[k]));
    return keys.map((k) => `<div><strong>${esc(k.replace(/_/g, " "))}:</strong> <span class="old">${esc(JSON.stringify(r.before?.[k]) ?? "—").slice(0, 80)}</span> → ${esc(JSON.stringify(r.after?.[k]) ?? "—").slice(0, 80)}</div>`).join("") || "No visible change";
  };
  const label = (r) => r.after?.name ?? r.after?.issue ?? r.after?.title ?? r.after?.code ?? r.after?.email ?? r.after?.full_name ?? r.after?.file_path?.split("/").pop() ?? "";
  view.innerHTML = `${head("Audit trail", "Every change to a compliance record: who, when, and what it was before. Nothing here can be edited or removed.")}
    <form id="af" class="toolbar card">
      <select name="table" aria-label="Record type">${opts([["", "All record types"], ...Object.entries(TABLE_LABEL)], P.get("table"))}</select>
      <input name="actor" placeholder="User email" value="${esc(P.get("actor") ?? "")}" aria-label="User">
      <label class="inline">From <input type="date" name="from" value="${esc(P.get("from") ?? "")}"></label>
      <label class="inline">To <input type="date" name="to" value="${esc(P.get("to") ?? "")}"></label>
      <button class="primary" type="submit">Filter</button>
    </form>
    <div class="card" style="padding:0">${rows.length ? `<table class="stack"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th><th>Change</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${fmtDateTime(r.at)}</td><td>${esc(r.actor)}</td><td>${esc(TABLE_LABEL[r.table_name] ?? r.table_name)} ${badge(r.action === "insert" ? "ok" : r.action === "export_packet" ? "info" : "muted", r.action === "insert" ? "created" : r.action === "export_packet" ? "exported" : "changed")}</td><td>${esc(label(r))}</td><td class="small">${changes(r)}</td></tr>`).join("")}</tbody></table>` : empty("No matching changes", "Try a wider date range.")}</div>
    <p class="muted small">Showing the latest ${rows.length} entries.</p>`;
  $("#af").addEventListener("submit", (e) => { e.preventDefault(); const d = formData(e.target); go("#/admin/audit?" + new URLSearchParams(Object.entries(d).filter(([, v]) => v)).toString()); });
}

// ---------- Admin: bulk import (CSV or pasted from Excel) ----------
function parseTable(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const split = (line) => { if (sep === "\t") return line.split("\t"); const out = []; let cur = "", inQ = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (inQ) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') inQ = false; else cur += ch; } else if (ch === '"') inQ = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
  const hdr = split(lines[0]).map((h) => h.trim().toLowerCase().replace(/[^a-z_ ]/g, "").replace(/ +/g, "_"));
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [hdr[i], v.trim()])));
}
async function adminImport() {
  if (adminOnly()) return;
  if (!coForNew()) { view.innerHTML = head("Bulk import", "Load many items at once.") + pickCompanyFirst("Each imported item"); return; }
  const D = await loadAll();
  view.innerHTML = `${head("Bulk import", `Load many items at once from a CSV file, or copy the cells from Excel and paste them here.${multiCo() ? ` Items go to ${coName(coForNew())}.` : ""}`)}
    <div class="card"><h2>Items</h2>
      <p class="help">Columns (first row = headers): <code>code</code>, <code>name</code>, <code>type</code> (finished_sku, ingredient or packaging), <code>hs_code</code>, <code>allergens</code> (separated by ;), <code>description</code>, and optionally <code>supplier_vendor_id</code> (NetSuite vendor number) to link the item to that supplier. Existing codes are updated, never deleted.</p>
      <div class="actions"><input type="file" id="imp-file" accept=".csv,.tsv,.txt" aria-label="CSV file"><button id="imp-template">Copy a blank template</button></div>
      <label>Or paste here<textarea id="imp-text" rows="8" placeholder="code,name,type,hs_code,allergens,description,supplier_vendor_id"></textarea></label>
      <button class="primary" id="imp-check">Check rows</button>
      <div id="imp-out"></div></div>`;
  $("#imp-file").addEventListener("change", async (e) => { const f = e.target.files[0]; if (f) $("#imp-text").value = await f.text(); });
  $("#imp-template").addEventListener("click", async () => { try { await navigator.clipboard.writeText("code,name,type,hs_code,allergens,description,supplier_vendor_id\n"); toast("Template copied. Paste it into Excel or a text file."); } catch { $("#imp-text").value = "code,name,type,hs_code,allergens,description,supplier_vendor_id\n"; } });
  $("#imp-check").addEventListener("click", () => {
    const rows = parseTable($("#imp-text").value);
    const byCode = Object.fromEntries(D.items.map((i) => [i.code.toLowerCase(), i]));
    const byVendor = Object.fromEntries(D.suppliers.map((s) => [String(s.netsuite_vendor_id), s]));
    const checked = rows.map((r, n) => {
      const errs = [];
      if (!r.code) errs.push("missing code"); if (!r.name) errs.push("missing name");
      const type = (r.type ?? "ingredient").toLowerCase().replace(/ /g, "_");
      if (!ITEM_TYPE[type]) errs.push(`unknown type "${r.type}"`);
      const sup = r.supplier_vendor_id ? byVendor[r.supplier_vendor_id] : null;
      if (r.supplier_vendor_id && !sup) errs.push(`no supplier with vendor # ${r.supplier_vendor_id}`);
      return { n: n + 2, r, type, sup, errs, existing: r.code ? byCode[r.code.toLowerCase()] : null };
    });
    const ok = checked.filter((c) => !c.errs.length);
    $("#imp-out").innerHTML = rows.length ? `<table class="stack"><thead><tr><th>Row</th><th>Code</th><th>Name</th><th>Type</th><th>Supplier</th><th>Result</th></tr></thead><tbody>${checked.map((c) => `<tr><td>${c.n}</td><td>${esc(c.r.code)}</td><td>${esc(c.r.name)}</td><td>${esc(ITEM_TYPE[c.type] ?? c.r.type)}</td><td>${esc(c.sup?.name ?? "")}</td><td>${c.errs.length ? badge("overdue", c.errs.join("; ")) : c.existing ? badge("info", "Will update") : badge("ok", "Will create")}</td></tr>`).join("")}</tbody></table>
      <button class="primary" id="imp-go" ${ok.length ? "" : "disabled"}>Import ${plural(ok.length, "row")}</button> ${checked.length - ok.length ? `<span class="muted">${checked.length - ok.length} row(s) with problems will be skipped.</span>` : ""}` : empty("Nothing to import", "Paste rows or choose a file.");
    $("#imp-go")?.addEventListener("click", async () => {
      $("#imp-go").disabled = true;
      let created = 0, updated = 0, linked = 0;
      for (const c of ok) {
        const row = { code: c.r.code, name: c.r.name, item_type: c.type, hs_code: c.r.hs_code || null, description: c.r.description || null, allergens: (c.r.allergens ?? "").split(/[;|]/).map((a) => a.trim().toLowerCase()).filter(Boolean) };
        let item = c.existing;
        if (item) { await q(sb.from("items").update(row).eq("id", item.id)); updated++; }
        else { item = (await q(sb.from("items").insert({ ...row, company_id: coForNew() }).select()))[0]; created++; }
        if (c.sup && !D.links.some((l) => l.item_id === item.id && l.supplier_id === c.sup.id)) { await q(sb.from("supplier_foods").insert({ supplier_id: c.sup.id, item_id: item.id, name: item.name })); linked++; }
      }
      toast(`Imported: ${created} created, ${updated} updated, ${linked} linked to suppliers.`, 6000); go("#/items");
    });
  });
}

// ---------- Admin: system ----------
async function adminSystem() {
  if (needFeature("health", "System health")) return;
  const [fda, health] = await Promise.all([
    q(sb.from("monitor_runs").select("*").order("started_at", { ascending: false }).limit(15)),
    latestHealth(),
  ]);
  const errs = (e) => (e ?? []).map((x) => esc(x.note ?? `${x.supplier ?? x.vendor ?? ""} ${x.step ?? x.source ?? ""}: ${x.error ?? ""}`)).join("<br>");
  view.innerHTML = `${head("System", "Automatic jobs, connections and system health.")}
    ${healthCard(health)}
    <div class="card"><div class="card-head"><h2>FDA checks</h2><button id="run-fda" class="primary">Run FDA check now</button></div><p class="help">Every day at 6:17 AM ET.</p>
      <table class="stack"><thead><tr><th>When</th><th>Result</th><th>Suppliers</th><th>New records</th><th>Notes</th></tr></thead><tbody>${fda.map((r) => `<tr><td>${fmtDateTime(r.started_at)}</td><td>${badge(r.status ?? "muted", r.status ?? "running")}</td><td>${r.suppliers_checked ?? "—"}</td><td>${r.new_events ?? "—"}</td><td class="muted small">${errs(r.errors)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>Reminders</h2><p>Every Monday the app creates reminders: 90 days before a 3-year re-evaluation, 60 days before a document or customer assurance expires or a verification/audit is due, and 7 days before a CAPA is due.</p></div>
    <div class="card"><h2>Security checklist</h2><ul>
      <li>Public sign-ups turned off in Supabase (Authentication → Sign In / Providers).</li>
      <li>Leaked-password protection turned on in Supabase (Authentication → Attack Protection).</li>
      <li>Only people on Users & access can see data, even if someone else gets a login.</li>
      <li>Records can't be deleted; the audit trail can't be edited.</li></ul></div>`;
  $("#run-fda").addEventListener("click", () => runCheck());
  $("#run-health")?.addEventListener("click", async (e) => {
    e.target.disabled = true; toast("Running the health check…", 15000);
    const { data, error } = await sb.rpc("run_health_check_now");
    if (error) { e.target.disabled = false; return toast("Health check failed to run: " + error.message, 7000); }
    toast(`Health check: ${HEALTH_LABEL[data?.status] ?? data?.status}.`); route();
  });
}

// On phones, tables marked .stack show each cell with its column name.
new MutationObserver(() => {
  for (const c of $$(".stack td:not([data-l])")) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest("table").rows[0].cells[i]?.textContent || "";
  }
}).observe(document.body, { childList: true, subtree: true });
// ---------- Global search (top of every screen) ----------
let searchIndex = [];
function buildSearchIndex(D) {
  const fname = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
  searchIndex = [
    ...D.suppliers.map((s) => ({ group: "Suppliers", label: s.name, sub: [s.country, s.fei_number && "FEI " + s.fei_number, s.duns && "DUNS " + s.duns, s.netsuite_vendor_id && "NetSuite " + s.netsuite_vendor_id].filter(Boolean).join(" · "), hay: [s.name, s.fei_number, s.duns, s.netsuite_vendor_id, s.country].join(" "), hash: `#/suppliers/${s.id}` })),
    ...D.items.filter((i) => !i.archived_at).map((i) => ({ group: "Items & SKUs", label: `${i.code} · ${i.name}`, sub: [ITEM_TYPE[i.item_type], i.hs_code && "HS " + i.hs_code, (i.allergens ?? []).join(", ")].filter(Boolean).join(" · "), hay: [i.code, i.name, i.hs_code, ...(i.allergens ?? [])].join(" "), hash: `#/items/${i.id}` })),
    ...D.docs.filter((d) => d.doc_status === "current").map((d) => ({ group: "Documents", label: fname(d), sub: [d.reference_no && "Ref " + d.reference_no, d.doc_type, D.sup[d.supplier_id]?.name ?? `${coLabel(d.company_id)} internal`].filter(Boolean).join(" · "), hay: [fname(d), d.reference_no, d.doc_type, D.sup[d.supplier_id]?.name].join(" "), hash: `#/vault?doc=${d.id}` })),
    ...D.cas.map((c) => ({ group: "CAPAs", label: c.issue, sub: [CAPA_STATUS[c.status], D.sup[c.supplier_id]?.name].filter(Boolean).join(" · "), hay: [c.issue, D.sup[c.supplier_id]?.name].join(" "), hash: `#/capas/${c.id}` })),
  ].map((r) => ({ ...r, hay: r.hay.toLowerCase() }));
}
function wireSearch() {
  const input = $("#gsearch"), box = $("#gresults");
  if (!input || !box) return; // top search bar removed; the left panel has "Find a supplier"
  let hits = [], sel = 0;
  const close = () => { box.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); };
  const open = (h) => { input.blur(); close(); input.value = ""; go(h); };
  const draw = async () => {
    const t = input.value.trim().toLowerCase();
    if (!t) return close();
    if (!searchIndex.length) buildSearchIndex(await loadAll());
    const words = t.split(/\s+/);
    hits = searchIndex.filter((r) => words.every((w) => r.hay.includes(w))).slice(0, 24);
    sel = 0;
    const groups = [...new Set(hits.map((h) => h.group))];
    box.innerHTML = hits.length ? groups.map((g) => `<div class="g-group">${esc(g)}</div>` + hits.map((h, i) => h.group === g ? `<a class="g-hit ${i === sel ? "sel" : ""}" href="${esc(h.hash)}" data-i="${i}" role="option"><strong>${esc(h.label)}</strong><span>${esc(h.sub)}</span></a>` : "").join("")).join("")
      : `<div class="g-empty">No matches for “${esc(input.value)}”</div>`;
    box.classList.remove("hidden"); input.setAttribute("aria-expanded", "true");
    $$(".g-hit", box).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); open(hits[+a.dataset.i].hash); }));
  };
  input.addEventListener("input", draw);
  input.addEventListener("focus", () => input.value && draw());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { close(); input.blur(); }
    if (!hits.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      $$(".g-hit", box).forEach((a) => a.classList.toggle("sel", +a.dataset.i === sel));
      $(`.g-hit[data-i="${sel}"]`, box)?.scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter") { e.preventDefault(); open(hits[sel].hash); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".gsearch")) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); } });
}
wireSearch();

// Where a due item takes you
function dueHash(d, D) {
  if (!d.supplier_id) return `#/vault?doc=${d.ref_id}`;
  return {
    reevaluation_required: `#/suppliers/${d.supplier_id}/reevaluations`, evaluation_due: `#/suppliers/${d.supplier_id}/reevaluations?link=${D.link[d.ref_id] ? d.ref_id : ""}`,
    audit_due: `#/suppliers/${d.supplier_id}/verification?link=${d.ref_id}&type=onsite_audit`, verification_due: verifHash(d, D),
    document_expiring: `#/suppliers/${d.supplier_id}/documents?renew=${d.ref_id}`, assurance_expiring: `#/suppliers/${d.supplier_id}/items?assurance=${d.ref_id}`,
    corrective_action_due: `#/capas/${d.ref_id}`,
  }[d.kind] ?? `#/suppliers/${d.supplier_id}`;
}
const DUE_LABEL = { reevaluation_required: "Re-evaluate", evaluation_due: "3-yr reevaluation", audit_due: "Onsite audit", verification_due: "Verification", document_expiring: "Document expires", assurance_expiring: "Assurance expires", corrective_action_due: "CAPA due" };
const DUE_TONE = { reevaluation_required: "critical", evaluation_due: "info", audit_due: "hold", verification_due: "open", document_expiring: "warning", assurance_expiring: "warning", corrective_action_due: "overdue" };

// ---------- Verification calendar (all suppliers) ----------
async function calendarPage() {
  const D = await loadAll();
  const P = qs();
  const month = P.get("m") ?? today().slice(0, 7);
  const kinds = (P.get("k") ?? "").split(",").filter(Boolean);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
  const startPad = (first.getDay() + 6) % 7; // Monday first
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const events = D.due.filter((d) => d.due_on && (!kinds.length || kinds.includes(d.kind)));
  const inMonth = events.filter((d) => d.due_on.startsWith(month)).sort((a, b) => a.due_on.localeCompare(b.due_on));
  const overdue = events.filter((d) => daysUntil(d.due_on) < 0 && !d.due_on.startsWith(month));
  const byDay = {}; inMonth.forEach((d) => (byDay[+d.due_on.slice(8, 10)] ??= []).push(d));
  const label = first.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const chip = (d) => `<a class="ev b-${DUE_TONE[d.kind]}" href="${esc(dueHash(d, D))}" title="${esc(d.item + " — " + (d.supplier_name ?? ""))}">${esc(DUE_LABEL[d.kind])}: ${esc(d.supplier_name ?? "")}</a>`;
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push(`<div class="day pad"></div>`);
  for (let day = 1; day <= daysIn; day++) {
    const iso = `${month}-${String(day).padStart(2, "0")}`, ev = byDay[day] ?? [];
    cells.push(`<div class="day ${iso === today() ? "today" : ""}"><div class="dnum">${day}</div>${ev.slice(0, 3).map(chip).join("")}${ev.length > 3 ? `<a class="more" href="#cal-${day}">+${ev.length - 3} more</a>` : ""}</div>`);
  }
  const kindLink = (k) => { const set = new Set(kinds); set.has(k) ? set.delete(k) : set.add(k); return `#/calendar?m=${month}${set.size ? "&k=" + [...set].join(",") : ""}`; };
  view.innerHTML = `${head("Verification calendar", "Everything coming due: audits, verifications, reevaluations, expiring documents and CAPA deadlines.")}
    <div class="card">
      <div class="cal-head">
        <div class="actions">${linkBtn(`#/calendar?m=${shift(-1)}${kinds.length ? "&k=" + kinds.join(",") : ""}`, "← Prev")}${linkBtn(`#/calendar${kinds.length ? "?k=" + kinds.join(",") : ""}`, "Today")}${linkBtn(`#/calendar?m=${shift(1)}${kinds.length ? "&k=" + kinds.join(",") : ""}`, "Next →")}</div>
        <h2>${esc(label)}</h2>
        <div class="chips">${Object.keys(DUE_LABEL).map((k) => `<a class="chip ${kinds.includes(k) ? "on" : ""}" href="${kindLink(k)}">${esc(DUE_LABEL[k])}</a>`).join("")}</div>
      </div>
      ${overdue.length ? `<div class="banner critical"><div><strong>${plural(overdue.length, "item")} overdue from earlier months:</strong> ${overdue.slice(0, 6).map((d) => `<a href="${esc(dueHash(d, D))}">${esc(d.item)} (${esc(d.supplier_name ?? "")})</a>`).join(", ")}${overdue.length > 6 ? "…" : ""}</div></div>` : ""}
      <div class="cal"><div class="dow">Mon</div><div class="dow">Tue</div><div class="dow">Wed</div><div class="dow">Thu</div><div class="dow">Fri</div><div class="dow">Sat</div><div class="dow">Sun</div>${cells.join("")}</div>
    </div>
    <div class="card"><h2>${esc(label)} — list</h2>${inMonth.length ? `<table class="stack"><thead><tr><th>Date</th><th>What</th><th>Supplier</th><th></th></tr></thead><tbody>${inMonth.map((d) => `<tr id="cal-${+d.due_on.slice(8, 10)}"><td>${dueBadge(d.due_on)}</td><td>${badge(DUE_TONE[d.kind], DUE_LABEL[d.kind])} ${esc(d.item)}</td><td>${esc(d.supplier_name ?? "")}</td><td>${linkBtn(dueHash(d, D), "Open", "primary")}</td></tr>`).join("")}</tbody></table>` : empty("Nothing due this month", "Use Next → to look ahead.")}</div>`;
}

// ---------- Monitoring: day-to-day checks and lab/test results ----------
async function monitoringPage() {
  const D = await loadAll();
  const P = qs();
  const f = { type: P.get("type") ?? "", result: P.get("result") ?? "", supplier: P.get("supplier") ?? "", status: P.get("status") ?? "" };
  const list = D.verifs.filter((v) => (!f.type || v.activity_type === f.type) && (!f.result || v.result === f.result) && (!f.supplier || v.supplier_id === f.supplier) && (!f.status || v.status === f.status))
    .sort((a, b) => String(b.activity_date ?? b.due_date ?? "").localeCompare(String(a.activity_date ?? a.due_date ?? "")));
  const done90 = D.verifs.filter((v) => v.status === "done" && v.activity_date && daysUntil(v.activity_date) >= -90);
  const kpi = (n, l, hash, hot) => `<a class="kpi ${hot && n ? "hot" : ""}" href="${hash}"><div class="n">${n}</div><div class="l">${esc(l)}</div></a>`;
  view.innerHTML = `${head("Verification activities", "Supplier verification activities (21 CFR 1.506): day-to-day checks and lab/test results across all suppliers. A failed result opens a CAPA and offers a hold.")}
    <div class="kpis">
      ${kpi(done90.length, "Checks logged (90 days)", "#/monitoring?status=done")}
      ${kpi(done90.filter((v) => v.result === "fail").length, "Failed (90 days)", "#/monitoring?result=fail", true)}
      ${kpi(D.verifs.filter((v) => v.status === "scheduled" && v.due_date && daysUntil(v.due_date) <= 30).length, "Scheduled next 30 days", "#/monitoring?status=scheduled")}
      ${kpi(D.cas.filter((c) => c.status !== "closed").length, "Open CAPAs", "#/capas", true)}
    </div>
    <div class="card edit-only"><details ${P.get("log") ? "open" : ""}><summary><strong>+ Log a check or lab result</strong></summary>
      <form id="mon-form" class="form-grid" style="margin-top:12px">
        <label>Supplier<select name="supplier_id" required>${opts([["", "— choose —"], ...D.suppliers.filter((s) => s.fsvp_status !== "not_required").map((s) => [s.id, s.name])], f.supplier)}</select></label>
        <label>Item<select name="food_id" id="mon-link"></select></label>
        <label>Check<select name="activity_type">${opts(Object.entries(ACTIVITY), "sampling_testing")}</select></label>
        <label>Date<input type="date" name="activity_date" value="${today()}" required></label>
        <label>Result<select name="result">${opts([["pass", "Pass"], ["conditional", "Conditional"], ["fail", "Fail — opens a CAPA"]])}</select></label>
        <label>Lab / performed by<input name="performed_by"></label>
        <label>Next due<input type="date" name="next_due"></label>
        <label class="wide">Results / notes<textarea name="notes" placeholder="e.g. Salmonella: not detected in 375 g; aflatoxin 2.1 ppb"></textarea></label>
        <div class="wide"><button class="primary" type="submit">Save</button> <span class="muted small">Attach the lab report under the supplier's Documents & Translations.</span></div>
      </form></details></div>
    <form id="mon-filter" class="toolbar">
      <select name="type" aria-label="Check type">${opts([["", "All checks"], ...Object.entries(ACTIVITY)], f.type)}</select>
      <select name="result" aria-label="Result">${opts([["", "Any result"], ["pass", "Pass"], ["conditional", "Conditional"], ["fail", "Fail"]], f.result)}</select>
      <select name="status" aria-label="Status">${opts([["", "Done and scheduled"], ["done", "Done"], ["scheduled", "Scheduled"]], f.status)}</select>
      <select name="supplier" aria-label="Supplier">${opts([["", "All suppliers"], ...D.suppliers.filter((s) => D.verifs.some((v) => v.supplier_id === s.id)).map((s) => [s.id, s.name])], f.supplier)}</select>
    </form>
    <div class="card" style="padding:0">${list.length ? `<table class="stack"><thead><tr><th>Date</th><th>Check</th><th>Supplier</th><th>Item</th><th>Result</th><th>Notes</th><th></th></tr></thead><tbody>${list.map((v) => `<tr>
      <td>${v.status === "scheduled" ? dueBadge(v.due_date) : fmtDate(v.activity_date)}</td><td>${esc(ACTIVITY[v.activity_type] ?? v.activity_type)}${v.status === "scheduled" ? " " + badge("open", "Scheduled") : ""}</td>
      <td><a href="#/suppliers/${v.supplier_id}/verification">${esc(D.sup[v.supplier_id]?.name ?? "")}</a></td><td>${esc(D.linkById(v.food_id))}</td>
      <td>${v.result ? badge(v.result, v.result) : "—"}</td><td class="small">${esc(v.notes ?? "")}</td>
      <td class="actions edit-only">${v.status === "scheduled" ? linkBtn(`#/suppliers/${v.supplier_id}/verification?task=${v.id}`, "Log result", "primary") : v.result && v.result !== "pass" ? (D.cas.some((c) => c.verification_id === v.id) ? linkBtn(`#/capas/${D.cas.find((c) => c.verification_id === v.id).id}`, "View CAPA") : "") : ""}</td></tr>`).join("")}</tbody></table>` : empty("No checks match", "Log the first one above, or change the filters.")}</div>`;
  const mf = $("#mon-form");
  if (mf) {
    const fill = () => { $("#mon-link").innerHTML = opts([["", "All items"], ...D.activeLinks(mf.supplier_id.value).map((l) => [l.id, D.linkName(l)])]); };
    mf.supplier_id.addEventListener("change", fill); fill();
    mf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const d = formData(mf);
      await q(sb.from("verification_activities").insert({ ...d, status: "done" }));
      if (d.result === "fail") {
        const ca = (await q(sb.from("corrective_actions").select("*").eq("supplier_id", d.supplier_id).order("created_at", { ascending: false }).limit(1)))[0];
        toast("Saved. A CAPA was opened."); if (ca) return go(`#/capas/${ca.id}?fresh=1`);
      }
      toast("Check saved."); go("#/monitoring");
    });
  }
  $("#mon-filter").addEventListener("change", (e) => { const d = formData(e.currentTarget); go("#/monitoring?" + new URLSearchParams(Object.entries(d).filter(([, v]) => v)).toString()); });
}

// ---------- Document vault: every document in one place ----------
async function documentVault() {
  const D = await loadAll();
  const P = qs();
  const fname = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
  const focus = P.get("doc");
  view.innerHTML = `${head("Documents", "Every certificate, report, COA, spec and label in one place.", (canEdit() ? linkBtn("#/vault?upload=1", "+ Upload", "primary") : ""))}
    ${P.get("upload") && canEdit() ? `<div class="card"><h2>Upload a document</h2><form id="vu-form" class="form-grid">
      <label>File<input type="file" name="file" required></label>
      <label>Type<select name="doc_type">${opts([...DOC_TYPES, ...INTERNAL_DOC_TYPES].map((t) => [t, t]))}</select></label>
      <label>Supplier<select name="supplier_id">${opts([["", coForNew() ? `${coLabel(coForNew())} internal (no supplier)` : "Internal (pick a company at the top first)"], ...D.suppliers.map((s) => [s.id, s.name + (multiCo() && !CO ? " — " + coLabel(s.company_id) : "")])], P.get("supplier"))}</select></label>
      <label>Item<select name="item_id">${opts([["", "Not item-specific"], ...D.items.filter((i) => !i.archived_at).map((i) => [i.id, `${i.code} · ${i.name}`])], P.get("item"))}</select></label>
      <label>Certificate / reference number<input name="reference_no"></label>
      <label>Language<select name="language">${opts(LANGS.map((l) => [l, l]), "English")}</select></label>
      <label>Expires on<input type="date" name="expires_on"></label>
      <div class="wide"><button class="primary" type="submit">Upload</button></div></form></div>` : ""}
    <div class="toolbar">
      <input id="dv-search" type="search" placeholder="Search file, reference no., supplier, item…" value="${esc(P.get("q") ?? "")}" aria-label="Search documents">
      <select id="dv-type" aria-label="Type">${opts([["", "All types"], ...[...DOC_TYPES, ...INTERNAL_DOC_TYPES].map((t) => [t, t])])}</select>
      <select id="dv-show" aria-label="Show">${opts([["current", "Current versions"], ["pending", "Supplier uploads awaiting review"], ["attention", "Needs attention (expired, expiring, no English)"], ["noen", "Needs English translation"], ["expiring", "Expired or expiring in 60 days"], ["all", "All versions"]], P.get("show") ?? "current")}</select>
      <span id="dv-count" class="muted"></span>
    </div>
    <div class="card" style="padding:0"><table class="stack"><thead><tr><th>Document</th><th>Type</th><th>Supplier</th><th>Item</th><th>Language</th><th>Expires</th><th>Version</th><th></th></tr></thead><tbody id="dv-body"></tbody></table></div>`;
  const itemOf = (d) => D.item[d.item_id] ?? D.item[D.link[d.food_id]?.item_id];
  const draw = () => {
    const t = $("#dv-search").value.trim().toLowerCase(), ty = $("#dv-type").value, sh = $("#dv-show").value;
    const exp = (d) => d.expires_on && daysUntil(d.expires_on) <= 60;
    const list = D.docs.filter((d) => (sh === "all" || d.doc_status === "current") && (!ty || d.doc_type === ty) &&
      (sh !== "pending" || d.review_status === "pending_review") && (sh !== "noen" || (!d.has_english_translation && !d.translation_of)) && (sh !== "expiring" || exp(d)) && (sh !== "attention" || exp(d) || (!d.has_english_translation && !d.translation_of)) &&
      (!t || [fname(d), d.reference_no, d.doc_type, D.sup[d.supplier_id]?.name, itemOf(d)?.code, itemOf(d)?.name].some((x) => String(x ?? "").toLowerCase().includes(t))));
    $("#dv-count").textContent = `${list.length} shown`;
    $("#dv-body").innerHTML = list.map((d) => `<tr class="${d.id === focus ? "focus" : ""}" id="doc-${esc(d.id)}">
      <td><strong>${esc(fname(d))}</strong>${d.reference_no ? `<div class="muted small">Ref ${esc(d.reference_no)}</div>` : ""}${d.translation_of ? `<div class="muted small">English translation</div>` : ""}</td>
      <td>${esc(d.doc_type)}</td><td>${d.supplier_id ? `<a href="#/suppliers/${d.supplier_id}/documents">${esc(D.sup[d.supplier_id]?.name ?? "")}</a>` : `<span class="muted">${esc(coLabel(d.company_id))} internal</span>`}</td>
      <td>${itemOf(d) ? `<a href="#/items/${itemOf(d).id}">${esc(itemOf(d).code)}</a>` : "—"}</td>
      <td>${esc(d.language ?? "English")} ${d.has_english_translation || d.translation_of ? "" : badge("overdue", "Needs English")}${d.review_status === "pending_review" ? `<div>${badge("warning", "Supplier upload — awaiting QA review")}</div>` : d.review_status === "rejected" ? `<div>${badge("muted", "Rejected")}</div>` : ""}</td>
      <td>${dueBadge(d.expires_on)}</td><td>v${d.version_number ?? 1}${d.doc_status !== "current" ? " " + badge("muted", d.doc_status) : ""}</td>
      <td class="actions"><button data-open="${esc(d.file_path)}">Open</button>${d.review_status === "pending_review" && canEdit() ? `<button class="primary" data-accept="${esc(d.id)}">Accept</button><button data-reject="${esc(d.id)}">Reject</button>` : ""}${d.supplier_id && canEdit() && d.doc_status === "current" ? linkBtn(`#/suppliers/${d.supplier_id}/documents?renew=${d.id}`, "Renew") : ""}</td></tr>`).join("")
      || `<tr><td colspan="8">${empty("No documents match", "Try another search or filter.")}</td></tr>`;
    $$("[data-accept]", $("#dv-body")).forEach((b) => b.addEventListener("click", () => reviewUpload(b.dataset.accept, true)));
    $$("[data-reject]", $("#dv-body")).forEach((b) => b.addEventListener("click", () => reviewUpload(b.dataset.reject, false)));
    $$("[data-open]", $("#dv-body")).forEach((b) => b.addEventListener("click", async () => {
      const { signedUrl } = await q(sb.storage.from("fsvp-documents").createSignedUrl(b.dataset.open, 120));
      window.open(signedUrl, "_blank", "noopener");
    }));
  };
  $("#dv-search").addEventListener("input", draw); $("#dv-type").addEventListener("change", draw); $("#dv-show").addEventListener("change", draw);
  draw();
  if (focus) $("#doc-" + focus)?.scrollIntoView({ block: "center" });
  $("#vu-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target), file = fd.get("file");
    if (!file?.name) return;
    const sid = fd.get("supplier_id") || null, itemId = fd.get("item_id") || null;
    const company_id = sid ? D.sup[sid]?.company_id : itemId ? D.item[itemId]?.company_id : requireCompany("An internal document");
    if (!company_id) return;
    const path = `${sid ?? "internal"}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
    toast("Uploading…", 20000);
    await q(sb.storage.from("fsvp-documents").upload(path, file, { upsert: false }));
    const link = sid && itemId ? D.links.find((l) => l.supplier_id === sid && l.item_id === itemId) : null;
    await q(sb.from("supplier_documents").insert({ company_id, supplier_id: sid, item_id: itemId, food_id: link?.id ?? null, doc_type: fd.get("doc_type"), file_path: path, reference_no: fd.get("reference_no") || null, language: fd.get("language"), expires_on: defaultExpiry(fd.get("doc_type"), fd.get("expires_on")), uploaded_by: me.email }));
    toast("Uploaded."); go(itemId && P.get("item") ? `#/items/${itemId}` : "#/vault");
  });
}

// ---------- Pre-Shipment "Green-Light" Gatekeeper ----------
// Before a PO is released or a container ships: is this supplier + SKU cleared through the expected arrival date?
const isCert = (d) => /certificate/i.test(d.doc_type);
function readiness(D, sid, itemId, arrival) {
  const s = D.sup[sid], it = D.item[itemId];
  const link = D.links.find((l) => l.supplier_id === sid && l.item_id === itemId && l.link_status !== "archived");
  const C = [];
  const add = (status, label, detail, need = null, fix = null, request = null) => C.push({ status, label, detail, need, fix, request });
  const by = (d) => fmtDate(d);
  const okThrough = (d) => d && d >= arrival;
  if (s.fsvp_status === "not_required") {
    if (s.exemption_basis) add("pass", "FSVP not required", s.exemption_basis);
    else add("warn", "FSVP marked not required, but no reason recorded", "FDA expects the basis in writing.", "The reason FSVP doesn't apply", [`#/suppliers/${sid}/overview`, "Add reason"]);
    return { light: C[0].status === "pass" ? "green" : "amber", checks: C, link };
  }
  // Exempt foods (1.501) and juice/seafood HACCP foods don't need the FSVP steps below.
  if (link && ["exempt", "haccp"].includes(link.fsvp_pathway)) {
    if (!link.pathway_reason) add("warn", `${PATHWAY_SHORT[link.fsvp_pathway]}: basis not written down`, "Record the section and why it applies.", "Pathway section and reason", [`#/suppliers/${sid}/items`, "Record the basis"]);
    else add("pass", PATHWAY_SHORT[link.fsvp_pathway], `${link.pathway_section ? link.pathway_section + " — " : ""}${link.pathway_reason}${link.fsvp_pathway === "haccp" ? ". Follow your HACCP importer file for this food." : ""}`);
    if (!s.fei_number && !link.manufacturer_fei) add("warn", "No FDA FEI number", "FDA findings can't be checked for this facility.", "The facility's FEI number", [`#/suppliers/${sid}/overview`, "Enter FEI"]);
    // A hold still blocks buying, whatever the pathway.
    if (s.fsvp_status === "hold") add("fail", "Supplier is On Hold", "Do not buy from this supplier until the hold is lifted.", "Close the CAPA and lift the hold", [`#/suppliers/${sid}/capas`, "View CAPAs"]);
    if (link.link_status === "on_hold") add("fail", "This SKU is On Hold for this supplier", link.hold_reason ?? "", "Close the CAPA and lift the item hold", [`#/suppliers/${sid}/capas`, "View CAPAs"]);
    const light = C.some((c) => c.status === "fail") ? "red" : C.some((c) => c.status === "warn") ? "amber" : "green";
    return { light, checks: C, link };
  }

  // 1. Supplier approval
  const st = s.fsvp_status;
  if (st === "approved") add("pass", "Supplier approved", "FSVP status is Approved.");
  else if (st === "conditional" || st === "watch") add("warn", `Supplier is ${STATUS_LABEL[st]}`, "Buying is allowed, but confirm the conditions are met.", "QA confirmation that the supplier's conditions are met", [`#/suppliers/${sid}/reevaluations`, "See conditions"]);
  else if (st === "hold") add("fail", "Supplier is On Hold", "Do not buy from this supplier until the hold is lifted.", "Close the CAPA and lift the hold", [`#/suppliers/${sid}/capas`, "View CAPAs"]);
  else add("fail", "Supplier not approved yet", "No signed FSVP approval for this supplier.", "A signed evaluation approving the supplier", [`#/suppliers/${sid}/reevaluations`, "Evaluate & sign"]);
  if (s.reevaluation_required) add("fail", "Re-evaluation required", s.reevaluation_reason ?? "Serious FDA event", "A new signed evaluation after the FDA event", [`#/suppliers/${sid}/reevaluations`, "Re-evaluate"]);

  // 2. This SKU from this supplier
  if (!link) {
    add("fail", "SKU not approved for this supplier", `${it.code} isn't linked to ${s.name}.`, "Onboard this SKU for this supplier (hazard analysis + signed evaluation)", [`#/onboard?supplier=${sid}&item=${itemId}`, "Onboard SKU"]);
  } else {
    const ls = link.link_status;
    if (ls === "on_hold") add("fail", "This SKU is On Hold for this supplier", link.hold_reason ?? "", "Close the CAPA and lift the item hold", [`#/suppliers/${sid}/capas`, "View CAPAs"]);
    else if (ls === "pending") add("fail", "SKU not approved for this supplier yet", "No signed evaluation for this supplier + SKU.", "A signed evaluation for this SKU", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "Evaluate & sign"]);
    else if (ls === "conditional") add("warn", "SKU approved with conditions", "Check the conditions before buying.", "QA confirmation that conditions are met", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "See conditions"]);
    else add("pass", "SKU approved for this supplier", "Signed approval on file.");
    // FSVP pathway and the real manufacturer
    if (!link.fsvp_pathway) add("warn", "FSVP pathway not recorded", "Say which part of the rule this item follows (full FSVP, 1.507, 1.512, 1.513…).", "The FSVP pathway for this item", [`#/suppliers/${sid}/items`, "Record pathway"]);
    else add("pass", `Pathway: ${PATHWAY_SHORT[link.fsvp_pathway]}`, link.pathway_reason ?? "");
    if (s.supplier_type === "trader" && !link.manufacturer_name) add("warn", "Manufacturer not identified", `${s.name} is a trader; FSVP covers the plant that makes ${it.code}.`, "The manufacturer's name, country and FEI", [`#/suppliers/${sid}/items`, "Add manufacturer"]);
    if (s.supplier_type === "unknown") add("warn", "Not confirmed whether the supplier makes the food", "Traders must name the manufacturer.", "Confirm manufacturer or trader", [`#/suppliers/${sid}/overview`, "Confirm"]);
    const curDoc = (type) => D.docs.some((d) => d.supplier_id === sid && d.doc_type === type && d.doc_status === "current" && !["rejected", "pending_review"].includes(d.review_status) && (!d.expires_on || okThrough(d.expires_on)));
    if (link.fsvp_pathway === "customer_control") {
      const ok = D.assur.some((a) => a.supplier_id === sid && (!a.food_id || a.food_id === link.id) && a.signed && a.valid_until && okThrough(a.valid_until));
      if (!ok) add("fail", "No current customer assurance (1.507)", "Your customer's signed written assurance must be current through arrival.", "Customer's annual written assurance", [`#/suppliers/${sid}/items`, "Add assurance"]);
      else add("pass", "Customer assurance current (1.507)", "");
    }
    if (link.fsvp_pathway === "small_supplier" && !curDoc("Small-supplier assurance (every 2 years)")) add("fail", "No current small-supplier assurance (1.512)", "Required every 2 years.", "Supplier's written assurance", [`#/suppliers/${sid}/documents`, "Upload"], { doc_type: "Small-supplier assurance (every 2 years)", what: "your signed written assurance that you qualify as a small supplier and comply with FDA requirements" });
    if (link.fsvp_pathway === "recognized_system" && !curDoc("CFIA / foreign regulator good standing")) add("fail", "No proof of good standing with the foreign regulator (1.513)", "e.g. a current CFIA licence.", "Proof of good compliance standing", [`#/suppliers/${sid}/documents`, "Upload"], { doc_type: "CFIA / foreign regulator good standing", what: "a copy of your current licence or letter of good standing from your food safety regulator" });
    const evs = D.evals.filter((e) => e.food_id === link.id).sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date));
    if (evs[0] && !evs[0].signed_at) add("fail", "Latest evaluation isn't signed", `Evaluation of ${by(evs[0].evaluation_date)} needs a qualified individual's signature.`, "QI signature on the evaluation", [`#/suppliers/${sid}/reevaluations?sign=${evs[0].id}`, "Sign"]);
    const due = link.next_evaluation_due ?? s.next_evaluation_due;
    if (due && !okThrough(due)) add("fail", "3-year reevaluation falls due before arrival", `Due ${by(due)}; arrival ${by(arrival)}.`, "Complete and sign the reevaluation", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "Re-evaluate"]);
    else if (due) add("pass", "3-year reevaluation current", `Valid until ${by(due)}.`);
  }

  // 3. Hazard analysis for this exact SKU
  // Same rule the database uses to approve a pairing: this pairing's HA, or an HA for this item from this supplier.
  const has = D.hazards.filter((h) => (link && h.food_id === link.id) || (h.item_id === itemId && h.supplier_id === sid));
  if (!has.length) add("fail", "No hazard analysis for this SKU", `${it.code} (${ITEM_TYPE[it.item_type]}) has no hazard analysis.`, "A hazard analysis for this exact SKU / pack format", [`#/items/${itemId}?ha=new`, "Create HA"]);
  else if (!has.some((h) => h.reviewed_at)) add("fail", "Hazard analysis not signed off", "No qualified individual has reviewed it.", "QI review / sign-off of the hazard analysis", [`#/items/${itemId}`, "Review HA"]);
  else add("pass", "Hazard analysis signed off", `Reviewed ${by(has.find((h) => h.reviewed_at).reviewed_at)} for ${it.code}.`);

  // 4. Annual audit for high-risk items
  if (link?.sahcodha && !link.audit_alternative) {
    const last = D.verifs.filter((v) => v.supplier_id === sid && v.status === "done" && v.result !== "fail" && v.activity_type === "onsite_audit" && (!v.food_id || v.food_id === link.id)).map((v) => v.activity_date).sort().pop();
    const validTo = last ? addYears(1, last) : null;
    if (!validTo || !okThrough(validTo)) add("fail", "Annual onsite audit not valid through arrival", last ? `Last audit ${by(last)} (valid to ${by(validTo)}).` : "No onsite audit on file for this high-risk SKU.", "A current onsite audit report", [`#/suppliers/${sid}/verification?link=${link.id}&type=onsite_audit`, "Log audit"], { doc_type: "Audit report", what: "a current food safety onsite audit report" });
    else add("pass", "Annual onsite audit current", `Valid to ${by(validTo)}.`);
  } else if (link?.sahcodha) add("pass", "Onsite audit alternative on file", link.audit_alternative);

  // 5. Lab tests & other verification due before arrival
  if (link) {
    const auditCovered = link.sahcodha && !link.audit_alternative;
    const pending = D.verifs.filter((v) => v.supplier_id === sid && v.status === "scheduled" && (!v.food_id || v.food_id === link.id) && v.due_date && v.due_date <= arrival && !(auditCovered && v.activity_type === "onsite_audit"));
    pending.forEach((v) => add("fail", `${ACTIVITY[v.activity_type]} due ${by(v.due_date)}`, v.notes ?? "Scheduled check not completed.", v.activity_type === "sampling_testing" ? "Lab result (COA) for this lot" : v.activity_type === "onsite_audit" ? "Onsite audit report" : "Completed check",
      [`#/suppliers/${sid}/verification?task=${v.id}`, "Log result"], v.activity_type === "onsite_audit" ? null : { doc_type: "COA / lab results", what: v.activity_type === "sampling_testing" ? "a certificate of analysis / lab test result for this lot" : "the records needed for our review" }));
    const lapsed = D.due.filter((d) => d.supplier_id === sid && d.kind === "verification_due" && d.due_on <= arrival && !pending.some((v) => v.id === d.ref_id))
      .filter((d) => { const v = D.verifs.find((x) => x.id === d.ref_id); return v && (!v.food_id || v.food_id === link.id); });
    lapsed.forEach((d) => add("fail", `${d.item} ${d.due_on < today() ? "(overdue)" : "before arrival"}`, `Due ${by(d.due_on)}.`, "Completed verification", [dueHash(d, D), "Log verification"]));
    // A failed verification stays unresolved until its CAPA is closed or a later check of the same kind passes.
    const inScope = (v) => v.supplier_id === sid && (!v.food_id || v.food_id === link.id);
    const failedOpen = D.verifs.filter((v) => inScope(v) && v.result === "fail"
      && !D.cas.some((c) => c.verification_id === v.id && c.status === "closed")
      && !D.verifs.some((w) => inScope(w) && w.activity_type === v.activity_type && w.status === "done" && w.result !== "fail" && (w.activity_date ?? "") > (v.activity_date ?? "")));
    failedOpen.forEach((v) => { const ca = D.cas.find((c) => c.verification_id === v.id);
      add("fail", `Failed ${(ACTIVITY[v.activity_type] ?? "verification").toLowerCase()} not resolved`, `${by(v.activity_date)}${ca ? " — CAPA still open." : " — no passing check since."}`,
        ca ? "Close the CAPA (fix verified)" : "A passing re-check (or a closed CAPA)", ca ? [`#/capas/${ca.id}`, "View CAPA"] : [`#/suppliers/${sid}/verification?link=${link.id}&type=${v.activity_type}`, "Log re-check"]); });
    if (!pending.length && !lapsed.length && !failedOpen.length) add("pass", "Verification & lab tests up to date", "Nothing due before arrival.");
  }

  // 6. Open CAPAs
  const capas = D.cas.filter((c) => c.supplier_id === sid && c.status !== "closed" && (!c.food_id || c.food_id === link?.id) && !c.verification_id);
  capas.forEach((c) => add(c.hold_placed !== "none" ? "fail" : "warn", "Open CAPA", c.issue, "CAPA closed by the approver", [`#/capas/${c.id}`, "View CAPA"]));

  // 7. Documents valid through arrival, in English
  const docs = D.docs.filter((d) => d.supplier_id === sid && d.doc_status === "current" && (D.docPairs ? docCovers(D, d, link ?? { id: null, supplier_id: sid }) || (!d.food_id && !link) : (!d.food_id || d.food_id === link?.id)) && (!d.item_id || d.item_id === itemId));
  const fname = (d) => d.file_path.split("/").pop().replace(/^(supplier-upload-)?\d+-/, "");
  docs.filter((d) => d.review_status !== "rejected" && d.expires_on && d.expires_on < arrival).forEach((d) => add("fail", `${d.doc_type} expires before arrival`, `${fname(d)}${d.reference_no ? " (ref " + d.reference_no + ")" : ""} expires ${by(d.expires_on)}.`, `Renewed ${d.doc_type.toLowerCase()} valid past ${by(arrival)}`, [`#/suppliers/${sid}/documents?renew=${d.id}`, "Upload renewal"], { doc_type: d.doc_type, what: `a renewed ${d.doc_type.toLowerCase()} valid beyond ${by(arrival)} (current one${d.reference_no ? " " + d.reference_no : ""} expires ${by(d.expires_on)})` }));
  docs.filter((d) => d.review_status === "accepted" && !d.has_english_translation && !d.translation_of).forEach((d) => add("fail", "English translation missing", `${fname(d)} is in ${d.language}.`, `English translation of ${fname(d)}`, [`#/suppliers/${sid}/documents?translate=${d.id}`, "Upload translation"], { doc_type: d.doc_type, what: `an English translation of "${fname(d)}" (${d.language})` }));
  docs.filter((d) => d.review_status === "pending_review").forEach((d) => add("warn", "Supplier upload waiting for QA review", `${fname(d)} (${d.doc_type}).`, "QA accepts or rejects the upload", [`#/vault?doc=${d.id}`, "Review upload"]));
  if (!docs.some((d) => isCert(d) && d.review_status === "accepted" && (!d.expires_on || okThrough(d.expires_on)))) add("warn", "No current food safety certificate on file", "e.g. BRCGS, SQF, FSSC 22000, IFS.", "Current GFSI certificate", [`#/suppliers/${sid}/documents`, "Upload"], { doc_type: "Certificate (GFSI/other)", what: "your current food safety certificate (BRCGS, SQF, FSSC 22000, IFS or similar) with its expiry date" });
  else if (!C.some((c) => /expires before arrival|English translation/.test(c.label))) add("pass", "Documents valid through arrival", `Certificates and files current past ${by(arrival)}, in English.`);

  // 8. FDA
  const fda = D.alerts.filter((a) => a.supplier_id === sid && a.kind === "fda" && a.status !== "resolved" && a.severity === "critical");
  fda.forEach((a) => add("fail", "Unresolved serious FDA finding", a.title, "Review the finding and record what was done", [`#/suppliers/${sid}/overview?event=${a.event_id ?? ""}`, "Review"]));
  if (!s.fei_number) add("warn", "No FDA FEI number", "Inspections and refusals can't be checked for this supplier.", "The facility's FEI number", [`#/suppliers/${sid}/overview`, "Enter FEI"], { doc_type: "Other", what: "the FDA FEI number of the facility that makes this product" });

  const light = C.some((c) => c.status === "fail") ? "red" : C.some((c) => c.status === "warn") ? "amber" : "green";
  return { light, checks: C, link };
}

const LIGHT = {
  green: ["Cleared", "Green light: OK to release the PO / ship.", "✓"],
  amber: ["Proceed with QA sign-off", "Amber: nothing blocks it, but QA should confirm the items below first.", "!"],
  red: ["Do not release", "Red light: fix the items below to turn this green.", "✕"],
};

const GL_SAVED = new Set(); // Green-Light presses already saved this session
async function readinessPage() {
  const D = await loadAll();
  const P = qs();
  const sid = P.get("supplier") ?? "", itemId = P.get("item") ?? "", arrival = P.get("arrival") ?? addDays(30), po = P.get("po") ?? "";
  const recent = (await q(sb.from("shipment_checks").select("*").order("checked_at", { ascending: false }).limit(40))).filter((r) => D.sup[r.supplier_id]).slice(0, 15);
  view.innerHTML = `${head("Shipment Green-Light", "Check a supplier + SKU before you release a purchase order or a container ships. You'll get a clear green, amber or red, and exactly what's needed to fix it.")}
    <form id="gl-form" class="card gl-form">
      <label>Supplier<select name="supplier" required>${opts([["", "— choose —"], ...D.suppliers.filter((s) => s.fsvp_status !== "not_required").map((s) => [s.id, s.name])], sid)}</select></label>
      <label>SKU / item<select name="item" required id="gl-item"></select></label>
      <label>Expected arrival<input type="date" name="arrival" value="${esc(arrival)}" required></label>
      <label>PO number (optional)<input name="po" value="${esc(po)}" placeholder="e.g. PO-10452"></label>
      <button class="primary big" type="submit">Check</button>
    </form>
    <div id="gl-out"></div>
    <div class="card"><h2>Recent checks</h2>${recent.length ? `<table class="stack"><thead><tr><th>When</th><th>Result</th><th>Supplier</th><th>SKU</th><th>Arrival</th><th>PO</th><th>By</th></tr></thead><tbody>${recent.map((r) => `<tr class="click" data-href="#/greenlight?supplier=${r.supplier_id}&item=${r.item_id ?? ""}&arrival=${r.arrival_date}&po=${encodeURIComponent(r.po_number ?? "")}"><td>${fmtDateTime(r.checked_at)}</td><td>${badge(r.result === "green" ? "ok" : r.result === "amber" ? "warning" : "critical", LIGHT[r.result][0])}</td><td>${esc(D.sup[r.supplier_id]?.name ?? "")}</td><td>${esc(D.item[r.item_id]?.code ?? "")}</td><td>${fmtDate(r.arrival_date)}</td><td>${esc(r.po_number ?? "")}</td><td class="small">${esc(r.checked_by)}</td></tr>`).join("")}</tbody></table>` : empty("No checks yet", "Every check is saved here as a record for the PO.")}</div>`;
  wireRows();
  const f = $("#gl-form");
  const fillItems = () => {
    const linked = D.activeLinks(f.supplier.value).map((l) => D.item[l.item_id]).filter(Boolean);
    const others = D.items.filter((i) => !i.archived_at && !linked.includes(i));
    $("#gl-item").innerHTML = opts([["", "— choose —"], ...linked.map((i) => [i.id, `${i.code} · ${i.name}`]), ...(others.length ? [["", "── not linked to this supplier ──"]] : []), ...others.map((i) => [i.id, `${i.code} · ${i.name} (not linked)`])], itemId);
  };
  f.supplier.addEventListener("change", fillItems); fillItems();
  f.addEventListener("submit", (e) => { e.preventDefault(); const d = formData(f); go(`#/greenlight?supplier=${d.supplier}&item=${d.item}&arrival=${d.arrival}${d.po ? "&po=" + encodeURIComponent(d.po) : ""}&run=${Date.now()}`); });
  if (!(sid && itemId && D.sup[sid] && D.item[itemId])) return;

  const R = readiness(D, sid, itemId, arrival);
  const [title, sub, icon] = LIGHT[R.light];
  const fails = R.checks.filter((c) => c.status !== "pass");
  // Save a check record only when the user pressed "Check" (run=…), once per press. Re-opening a recent check, the
  // 2-hour refresh and coming back to the tab just show the result again. A failed save never hides the result.
  const runId = P.get("run");
  let saved = null;
  if (runId && !GL_SAVED.has(runId)) {
    GL_SAVED.add(runId);
    try {
      saved = (await q(sb.from("shipment_checks").insert({ supplier_id: sid, item_id: itemId, food_id: R.link?.id ?? null, arrival_date: arrival, po_number: po || null, result: R.light,
        findings: R.checks.map((c) => ({ status: c.status, label: c.label, detail: c.detail, need: c.need })), checked_by: me.email.toLowerCase() }).select()))[0];
    } catch (e) { console.warn("Check not saved", e); }
  }
  const s = D.sup[sid], it = D.item[itemId];
  $("#gl-out").innerHTML = `
    <div class="light light-${R.light}" role="status">
      <div class="lamp" aria-hidden="true"><span class="l-red"></span><span class="l-amber"></span><span class="l-green"></span></div>
      <div><div class="light-title">${icon} ${esc(title)}</div><div>${esc(sub)}</div>
        <div class="light-meta">${esc(s.name)} · ${esc(it.code)} ${esc(it.name)} · arriving ${fmtDate(arrival)}${po ? " · " + esc(po) : ""}</div></div>
      <div class="actions"><button id="gl-copy">Copy summary</button></div>
    </div>
    ${fails.length ? `<div class="card"><h2>To turn this green (${fails.length})</h2>${fails.map((c, i) => `<div class="need need-${c.status}">
      <div class="need-main"><span class="need-ico">${c.status === "fail" ? "✕" : "!"}</span><div><strong>${esc(c.label)}</strong><div class="muted">${esc(c.detail ?? "")}</div>${c.need ? `<div class="need-what"><strong>Needed:</strong> ${esc(c.need)}</div>` : ""}</div></div>
      <div class="actions">${c.request && canEdit() ? `<button class="primary" data-req="${i}">Request from supplier</button>` : ""}${c.fix && (canEdit() || /vault|overview/.test(c.fix[0])) ? linkBtn(c.fix[0], c.fix[1], c.request ? "" : "primary") : ""}</div></div>`).join("")}</div>` : ""}
    <div class="card"><h2>All checks</h2><ul class="checks">${R.checks.map((c) => `<li class="${c.status === "pass" ? "ok" : "bad"}"><span>${c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✕"}</span><div><strong>${esc(c.label)}</strong> <span class="muted">${esc(c.detail ?? "")}</span></div></li>`).join("")}</ul>
      ${saved ? `<p class="muted small">Saved as check record ${esc(saved.id?.slice(0, 8) ?? "")} at ${fmtDateTime(saved.checked_at ?? new Date().toISOString())}.</p>` : ""}</div>`;
  $("#gl-copy").addEventListener("click", async () => {
    const txt = `Shipment Green-Light: ${title.toUpperCase()}\n${s.name} · ${it.code} ${it.name} · arrival ${fmtDate(arrival)}${po ? " · " + po : ""}\nChecked ${fmtDateTime(new Date().toISOString())} by ${me.email}\n\n` +
      R.checks.map((c) => `${c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✗"} ${c.label}${c.need && c.status !== "pass" ? " — needed: " + c.need : ""}`).join("\n");
    try { await navigator.clipboard.writeText(txt); toast("Summary copied. Paste it into your email or PO notes."); } catch { await askText("Copy this summary:"); }
  });
  $$("[data-req]").forEach((b) => b.addEventListener("click", () => requestFromSupplier(D, s, it, R.link, fails[+b.dataset.req].request)));
}

// One-click request: creates a secure, expiring upload link and a ready-to-send email
async function requestFromSupplier(D, s, it, link, rq) {
  const msg = `Please send ${rq.what} for ${it.code} · ${it.name}.`;
  const [r] = await q(sb.from("document_requests").insert({ supplier_id: s.id, item_id: it.id, food_id: link?.id ?? null, doc_type: rq.doc_type, message: msg }).select());
  const url = new URL("upload.html", location.href.split("#")[0]).href + "?t=" + r.token;
  const subject = `${coName(s.company_id) || "FSVP"} – document needed: ${rq.doc_type} (${it.code})`;
  const body = `Hello${s.contact_name ? " " + s.contact_name : ""},\n\nFor our FDA Foreign Supplier Verification Program records, ${msg.charAt(0).toLowerCase() + msg.slice(1)}\n\nYou can upload it securely here (no login needed; the link expires in 14 days):\n${url}\n\nThank you,\n${me.email}\nVICS Foods`;
  const d = document.createElement("div");
  d.className = "modal";
  d.innerHTML = `<div class="card modal-card wide-modal" role="dialog" aria-modal="true"><h2>Request link ready to send</h2>
    <p>A secure upload link was created for <strong>${esc(s.name)}</strong>. Send it by email; when they upload, the file shows up for QA review.</p>
    <label>Supplier email<input id="rq-email" type="email" value="${esc(s.contact_email ?? "")}" placeholder="supplier@example.com"></label>
    <label>Upload link<input id="rq-link" readonly value="${esc(url)}"></label>
    <label>Email<textarea id="rq-body" rows="9">${esc(body)}</textarea></label>
    <div class="actions"><a class="btn primary" id="rq-mail" href="#">Open in my email</a><button id="rq-copy">Copy email</button><button id="rq-close">Done</button></div>
    <p class="muted small">Tip: saving the supplier's email (Overview & Risk tab) fills it in next time.</p></div>`;
  document.body.appendChild(d);
  const mail = () => `mailto:${encodeURIComponent($("#rq-email", d).value)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent($("#rq-body", d).value)}`;
  $("#rq-mail", d).addEventListener("click", (e) => { e.preventDefault(); location.href = mail(); });
  $("#rq-copy", d).addEventListener("click", async () => { try { await navigator.clipboard.writeText(`To: ${$("#rq-email", d).value}\nSubject: ${subject}\n\n${$("#rq-body", d).value}`); toast("Email copied."); } catch { $("#rq-body", d).select(); } });
  $("#rq-close", d).addEventListener("click", async () => {
    const em = $("#rq-email", d).value.trim();
    if (em && em !== s.contact_email && canEdit()) await q(sb.from("suppliers").update({ contact_email: em }).eq("id", s.id));
    d.remove();
  });
}

// QA review of supplier uploads (Document vault)
async function reviewUpload(id, accept) {
  const note = accept ? "" : await askText("Why are you rejecting it? (kept with the record)");
  if (note === null) return;
  await q(sb.from("supplier_documents").update({ review_status: accept ? "accepted" : "rejected", reviewed_by: me.email, reviewed_at: new Date().toISOString(), ...(accept ? {} : { doc_status: "archived", review_note: note.trim() || null }) }).eq("id", id));
  toast(accept ? "Accepted. It now counts toward compliance." : "Rejected and archived (kept on record)."); route();
}
// ---------- System health (server checks every 2 hours) + quiet in-app refresh ----------
const HEALTH_TONE = { ok: "ok", warn: "warning", fail: "critical" };
const HEALTH_LABEL = { ok: "All systems OK", warn: "Needs attention", fail: "Problem found" };
async function latestHealth() {
  const { data } = await sb.from("health_checks").select("*").order("checked_at", { ascending: false }).limit(12);
  return data ?? [];
}
// Health is "stale" if the 2-hour check itself hasn't run for 5 hours.
const healthState = (h) => !h ? "warn" : (Date.now() - new Date(h.checked_at)) > 5 * 3600e3 ? "warn" : h.status;
async function paintHealthDot() {
  if (!can("health")) return;
  const [h] = await latestHealth();
  const st = healthState(h);
  const a = document.querySelector('[data-nav="admin/system"]');
  if (!a) return;
  a.querySelector(".hdot")?.remove();
  if (st !== "ok") a.insertAdjacentHTML("beforeend", `<span class="hdot hdot-${st}" title="${esc(HEALTH_LABEL[st])}"></span>`);
  return { h, st };
}
async function healthBanner() {
  if (!can("health")) return "";
  const [h] = await latestHealth();
  const st = healthState(h);
  if (st === "ok") return "";
  const stale = h && (Date.now() - new Date(h.checked_at)) > 5 * 3600e3;
  const bad = (h?.checks ?? []).filter((c) => c.status !== "ok");
  return `<div class="banner ${st === "fail" ? "critical" : ""}"><div><strong>System health: ${esc(stale ? "the 2-hour check hasn't run since " + fmtDateTime(h.checked_at) : !h ? "no health check has run yet" : HEALTH_LABEL[st])}.</strong> ${esc(bad.slice(0, 3).map((c) => c.check + " — " + c.detail).join("; "))}</div>${linkBtn("#/admin/system", "View system health", "primary")}</div>`;
}
function healthCard(rows) {
  const h = rows[0], st = healthState(h);
  if (!h) return `<div class="card"><h2>System health</h2>${empty("No health check yet", "It runs automatically every 2 hours.")}</div>`;
  const order = { fail: 0, warn: 1, ok: 2 };
  const checks = [...(h.checks ?? [])].sort((a, b) => order[a.status] - order[b.status]);
  return `<div class="card" id="health"><div class="card-head"><h2>System health</h2><button id="run-health" class="primary">Run health check now</button></div>
    <div class="health-top">${badge(HEALTH_TONE[st], HEALTH_LABEL[st])} <span class="muted">Last checked ${fmtDateTime(h.checked_at)} · runs automatically every 2 hours</span></div>
    <ul class="checks">${checks.map((c) => `<li class="${c.status === "ok" ? "ok" : "bad"}"><span>${c.status === "ok" ? "✓" : c.status === "warn" ? "!" : "✕"}</span><div><strong>${esc(c.check)}</strong> <span class="muted">${esc(c.detail ?? "")}</span></div></li>`).join("")}</ul>
    <details><summary>History</summary><table><tbody>${rows.map((r) => `<tr><td>${fmtDateTime(r.checked_at)}</td><td>${badge(HEALTH_TONE[r.status], HEALTH_LABEL[r.status])}</td><td class="muted small">${esc((r.checks ?? []).filter((c) => c.status !== "ok").map((c) => c.check).join(", "))}</td></tr>`).join("")}</tbody></table></details></div>`;
}

// Quiet refresh: every 2 hours (and when the tab comes back after a while) re-check sign-in, re-load the
// current screen's data unless someone is typing, and offer a reload when a newer app version is published.
// Prototype label (Marcus, Dec 14): any copy of the app not at the live address says so at the top, because it uses the
// live data. The code is otherwise identical to the live app, so promoting a change is just merging this branch.
const LIVE_HOST = "fsvp-monitor.vercel.app";
if (location.hostname !== LIVE_HOST && location.hostname !== "localhost") {
  const bar = document.createElement("div");
  bar.className = "proto-bar";
  bar.innerHTML = `<strong>Prototype</strong> · uses the live data, so anything you save here is real · <a href="https://${LIVE_HOST}/">Open the live app</a>`;
  document.body.prepend(bar);
  document.title = "Prototype · " + document.title;
}
const APP_VERSION = "2026.12.24-2";
let lastRefresh = Date.now(), formDirty = false;
document.addEventListener("input", (e) => { if (e.target.closest("form") && !e.target.closest(".gsearch, .toolbar, #q-filter")) formDirty = true; });
window.addEventListener("hashchange", () => { formDirty = false; });
async function softRefresh(reason = "timer") {
  if (!me || !navigator.onLine) return;
  lastRefresh = Date.now();
  try { await sb.auth.getSession(); } catch {}
  try {
    const v = await fetch(new URL("version.json", location.href.split("#")[0]).href + "?ts=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    // New version: reload by itself when nothing is being typed (Dec 24), otherwise offer the button.
    if (v?.version && v.version !== APP_VERSION && !formDirty && !$(".modal") && !document.activeElement?.closest?.("form")) return location.reload();
    if (v?.version && v.version !== APP_VERSION && !$("#new-version")) {
      document.body.insertAdjacentHTML("beforeend", `<div id="new-version" class="update-bar" role="status">A new version of Vettly is available. <button class="primary" id="nv-reload">Reload now</button> <button class="link" id="nv-later">Later</button></div>`);
      $("#nv-reload").addEventListener("click", () => location.reload());
      $("#nv-later").addEventListener("click", () => $("#new-version").remove());
    }
  } catch {}
  searchIndex = [];
  if (!formDirty && !$(".modal") && !document.activeElement?.closest?.("form")) route();
  paintHealthDot();
  loadSupplierMenu();
}
setInterval(() => softRefresh("timer"), 2 * 3600e3);
// Phones keep the app open in the background for days: check for a new version every time it comes back to the screen.
let lastVersionCheck = Date.now();
async function versionCheck() {
  lastVersionCheck = Date.now();
  try {
    const v = await fetch(new URL("version.json", location.href.split("#")[0]).href + "?ts=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (v?.version && v.version !== APP_VERSION) softRefresh("version");
  } catch {}
}
setInterval(versionCheck, 10 * 60e3);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (Date.now() - lastRefresh > 30 * 60e3) softRefresh("focus"); else if (Date.now() - lastVersionCheck > 60e3) versionCheck();
});
// ---------- Companies (NetSuite subsidiaries) ----------
// Each company keeps its own FSVP records. Admins see every company; other staff see the companies assigned to them.
// The company picker in the top bar narrows every screen to one company, or "All my companies".
let COMPANIES = [];      // companies this user can see (active and inactive)
let CO = null;           // selected company id, or null = all
const CO_KEY = "fsvp.company";
const coName = (id) => COMPANIES.find((c) => c.id === id)?.name ?? "";
const coLabel = (id) => { const c = COMPANIES.find((x) => x.id === id); return c ? (c.short_name || c.name) : ""; };
const activeCompanies = () => COMPANIES.filter((c) => c.active);
const multiCo = () => activeCompanies().length > 1;
// The company new records go to: the selected one, or the only one.
const coForNew = () => CO ?? (activeCompanies().length === 1 ? activeCompanies()[0].id : null);
const coTag = (id) => (multiCo() && !CO ? ` <span class="co-tag" title="${esc(coName(id))}">${esc(coLabel(id))}</span>` : "");
const pickCompanyFirst = (what) => `<div class="card"><h2>Pick a company first</h2><p>${esc(what)} belongs to one company. Choose the company in the <strong>Company</strong> box at the top of the screen, then come back.</p></div>`;
function requireCompany(what = "This record") {
  const id = coForNew();
  if (!id) toast(`${what} belongs to one company. Pick the company at the top of the screen first.`, 7000);
  return id;
}

async function loadCompanies() {
  COMPANIES = (await sb.from("companies").select("*").order("name")).data ?? [];
  let saved = null; try { saved = localStorage.getItem(CO_KEY); } catch {}
  CO = activeCompanies().length === 1 ? activeCompanies()[0].id : (activeCompanies().some((c) => c.id === saved) ? saved : null);
  paintCompanyPicker();
}
function paintCompanyPicker() {
  const sel = $("#co-pick"), act = activeCompanies();
  $("#co-name").textContent = CO ? coName(CO) : act.length ? "All companies" : "";
  document.title = `${CO ? coName(CO) : "FSVP"} · Vettly`;
  if (!sel) return;
  sel.hidden = act.length < 2;
  $("#co-pick-wrap")?.classList.toggle("hidden", act.length < 2);
  sel.innerHTML = opts([["", "All my companies"], ...act.map((c) => [c.id, c.name])], CO ?? "");
}
$("#co-pick")?.addEventListener("change", (e) => {
  CO = e.target.value || null;
  try { CO ? localStorage.setItem(CO_KEY, CO) : localStorage.removeItem(CO_KEY); } catch {}
  searchIndex = [];
  paintCompanyPicker();
  paintSupplierMenu();
  route();
});
// Narrow everything loadAll() fetched to the selected company.
function filterToCompany(D) {
  if (!CO) return D;
  for (const k of ["suppliers", "items", "links", "hazards", "evals", "verifs", "cas", "assur", "docs", "events", "alerts", "due"]) D[k] = D[k].filter((r) => r.company_id === CO);
  return D;
}

// ---------- Admin → Companies ----------
async function adminCompanies() {
  if (adminOnly()) return;
  const [cos, counts, staff, sc] = await Promise.all([
    q(sb.from("companies").select("*").order("name")),
    q(sb.from("suppliers").select("company_id")),
    q(sb.from("staff").select("email,full_name,role,active").order("email")),
    q(sb.from("staff_companies").select("*")),
  ]);
  const nSup = (id) => counts.filter((r) => r.company_id === id).length;
  const people = (id) => sc.filter((r) => r.company_id === id && r.active).map((r) => staff.find((s) => s.email === r.email)?.full_name || r.email);
  view.innerHTML = `${head("Companies", "Each company (NetSuite subsidiary) keeps its own FSVP records. Admins see every company; other staff only see the companies you give them under Users & access.")}
    <div class="card"><table class="stack"><thead><tr><th>Company</th><th>NetSuite subsidiary</th><th>Importer FEI / DUNS</th><th>Suppliers</th><th>Staff assigned</th><th>Status</th><th></th></tr></thead><tbody>
    ${cos.map((c) => `<tr><td><strong>${esc(c.name)}</strong>${c.short_name ? `<div class="muted small">Short name: ${esc(c.short_name)}</div>` : ""}${c.address ? `<div class="muted small">${esc(c.address)}</div>` : ""}</td>
      <td>${c.netsuite_subsidiary_id ? esc(c.netsuite_subsidiary_id) : `<span class="muted">—</span>`}</td>
      <td>${esc([c.fda_importer_fei && "FEI " + c.fda_importer_fei, c.duns && "DUNS " + c.duns].filter(Boolean).join(" · ") || "—")}</td>
      <td>${nSup(c.id)}</td><td class="small">${esc(people(c.id).join(", ") || "Admins only")}</td>
      <td>${c.active ? badge("ok", "Active") : badge("muted", "Inactive")}</td>
      <td><button data-edit-co="${c.id}">Edit</button></td></tr>`).join("")}</tbody></table>
      <p class="muted small">Companies are never deleted — mark one inactive instead; its records stay on file.</p></div>
    <div class="card" id="co-form-card"><h2 id="co-form-title">Add a company</h2>
      <form id="co-form" class="form-grid">
        <input type="hidden" name="id">
        <label>Company name<input name="name" required></label>
        <label>Short name <span class="muted small">(shown on tags)</span><input name="short_name" maxlength="16"></label>
        <label>NetSuite subsidiary ID<input name="netsuite_subsidiary_id" inputmode="numeric"></label>
        <label>Importer FEI<input name="fda_importer_fei"></label>
        <label>Importer DUNS<input name="duns"></label>
        <label class="wide">Address<input name="address"></label>
        <label class="check"><input type="checkbox" name="active" value="1" checked> Active</label>
        <div class="wide"><button class="primary" type="submit">Save company</button> <button type="button" class="link hidden" id="co-cancel">Cancel editing</button></div>
      </form></div>`;
  const f = $("#co-form");
  $$("[data-edit-co]").forEach((b) => b.addEventListener("click", () => {
    const c = cos.find((x) => x.id === b.dataset.editCo);
    for (const k of ["id", "name", "short_name", "netsuite_subsidiary_id", "fda_importer_fei", "duns", "address"]) f.elements[k].value = c[k] ?? "";
    f.elements.active.checked = c.active;
    $("#co-form-title").textContent = `Edit ${c.name}`; $("#co-cancel").classList.remove("hidden");
    $("#co-form-card").scrollIntoView({ behavior: "smooth" });
  }));
  $("#co-cancel").addEventListener("click", () => route());
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(f), id = d.id;
    const row = { name: d.name.trim(), short_name: d.short_name || null, netsuite_subsidiary_id: d.netsuite_subsidiary_id || null,
      fda_importer_fei: d.fda_importer_fei || null, duns: d.duns || null, address: d.address || null, active: f.elements.active.checked };
    const old = cos.find((x) => x.id === id);
    if (old && old.active && !row.active && !(await askYes(`Mark ${old.name} inactive? Its records stay on file, but it disappears from the company picker.`))) return;
    await q(id ? sb.from("companies").update(row).eq("id", id) : sb.from("companies").insert(row));
    toast(id ? "Company saved." : "Company added.");
    await loadCompanies(); route();
  });
}

// Company checkboxes for one person (non-admins). Turning a company off keeps the row, just inactive.
function companyChecks(u, sc) {
  if (u.role === "admin") return `<span class="muted small">All companies (admin)</span>`;
  const act = activeCompanies();
  if (!act.length) return "";
  return `<div class="co-checks">${act.map((c) => {
    const on = sc.some((r) => r.email === u.email && r.company_id === c.id && r.active);
    return `<label class="check small"><input type="checkbox" data-sc-email="${esc(u.email)}" data-sc-co="${c.id}" ${on ? "checked" : ""}> ${esc(c.short_name || c.name)}</label>`;
  }).join("")}</div>${sc.some((r) => r.email === u.email && r.active) ? "" : `<div class="small" style="color:var(--bad)">No company yet — they'll see nothing</div>`}`;
}
async function setStaffCompany(email, companyId, on) {
  await q(sb.from("staff_companies").upsert({ email, company_id: companyId, active: on }, { onConflict: "email,company_id" }));
}

// ---------- Left menu: collapsible sections ----------
// Only the section holding the current page is open; click any other section's name to open it.
function openActiveGroup() {
  $$(".mgroup").forEach((g) => {
    const hasActive = !!g.querySelector("a.active");
    g.classList.toggle("has-active", hasActive);
    if (hasActive) g.open = true; // a section opens when you're on one of its pages; it stays as the person left it otherwise
  });
}

// ---------- Admin → Program setup (one checklist per importing company; 21 CFR 1.500-1.510) ----------
const SETUP_ITEMS = [
  ["owner_at_entry", "Confirmed in writing that this company owns or is the consignee of its foods at US entry (it is the FSVP importer)", "1.500"],
  ["duns", "DUNS number obtained and entered under Admin → Companies", "1.509"],
  ["broker", "Customs broker told in writing to file this company's name, email and DUNS on every food entry line; 3 recent entries spot-checked", "1.509"],
  ["qi", "At least one qualified individual designated, with training and languages on file", "1.503"],
  ["proc_approved", "Written procedure: import only from approved suppliers", "1.506(a)"],
  ["proc_verify", "Written procedure: choosing and performing supplier verification activities", "1.506(b)"],
  ["proc_capa", "Written procedure: corrective actions", "1.508"],
  ["proc_reeval", "Written procedure: reevaluation (on new information and at least every 3 years)", "1.505(c)"],
  ["proc_records", "Written procedure: records — signed and dated, English translations, produce within 24 hours, keep 2 years", "1.510"],
  ["size", "Checked whether this company is a very small importer (sales under the inflation-adjusted threshold) and recorded the answer", "1.512"],
  ["haccp_file", "Seafood or juice foods: HACCP importer file kept for those foods (or none imported)", "1.501(b)"],
  ["mock", "Mock FDA inspection done with the Inspection Export this year", "1.510(b)"],
];
async function adminSetup() {
  if (adminOnly()) return;
  const co = coForNew();
  if (!co) { view.innerHTML = head("Program setup", "One checklist per importing company.") + pickCompanyFirst("Each company's program setup"); return; }
  const rows = await q(sb.from("company_setup_items").select("*").eq("company_id", co));
  const st = Object.fromEntries(rows.map((r) => [r.item_key, r]));
  const done = SETUP_ITEMS.filter(([k]) => st[k]?.done).length;
  view.innerHTML = `${head(`Program setup — ${coName(co)}`, "The company-level pieces every FSVP importer needs. Tick each one when the record is on file; upload procedures and broker instructions to the Document vault.")}
    <div class="card"><div class="card-head"><h2>${done} of ${SETUP_ITEMS.length} done</h2>${linkBtn("#/vault", "Open Document vault")}</div>
      <div class="bar wide-bar"><span style="width:${Math.round((done / SETUP_ITEMS.length) * 100)}%"></span></div>
      <ul class="setup">${SETUP_ITEMS.map(([k, label, sec]) => { const r = st[k]; return `<li class="${r?.done ? "ok" : ""}">
        <label class="check"><input type="checkbox" data-setup="${k}" ${r?.done ? "checked" : ""}> <span><strong>${esc(label)}</strong> <span class="muted small">21 CFR ${esc(sec)}</span>
        ${r?.done ? `<span class="muted small"> · done by ${esc(r.done_by ?? "")} ${fmtDate(r.done_at)}</span>` : ""}</span></label>
        <input class="setup-note" data-note="${k}" placeholder="Note (where the record is, who, when)" value="${esc(r?.note ?? "")}" aria-label="Note for ${esc(label)}"></li>`; }).join("")}</ul>
      <p class="muted small">Unticking keeps the history in the audit trail; nothing is deleted.</p></div>`;
  const save = async (k, patch) => {
    await q(sb.from("company_setup_items").upsert({ company_id: co, item_key: k, ...patch }, { onConflict: "company_id,item_key" }));
  };
  $$("[data-setup]").forEach((cb) => cb.addEventListener("change", async () => {
    await save(cb.dataset.setup, cb.checked ? { done: true, done_by: me.email, done_at: new Date().toISOString() } : { done: false, done_by: null, done_at: null });
    toast(cb.checked ? "Marked done." : "Marked not done."); route();
  }));
  $$("[data-note]").forEach((inp) => inp.addEventListener("change", async () => { await save(inp.dataset.note, { note: inp.value || null }); toast("Note saved."); }));
}

// ---------- Left menu: the suppliers we monitor, each opening its own tabs ----------
let MENU_SUPS = [], MENU_EVENTS = [], MENU_LINKS = [], MENU_ARCH = [], MENU_HIDDEN = [];
// Facilities (FEI + FDA registration numbers) for the left panel: FDA link status and registration-number search.
let MENU_FACS = [];
// "Monitoring" only when the supplier is tied to FDA records: its own FEI, a facility FEI, or an FDA record that is a
// confirmed match. Otherwise FDA can only be searched by name, so the panel says "Partial monitoring" and greys the supplier out (Marcus, Dec 4 / Dec 8).
const fdaLinked = (s) => !!s.fei_number || MENU_FACS.some((f) => f.supplier_id === s.id && f.fei_number)
  || MENU_EVENTS.some((e) => e.supplier_id === s.id && !e.match_rejected && !e.needs_match_review);
async function loadSupplierMenu() {
  const [a, b, c, fa] = await Promise.all([
    sb.from("suppliers").select("*").neq("fsvp_status", "not_required").order("name"),
    sb.from("fda_events").select("supplier_id,source,event_date,classification,needs_match_review,match_rejected"),
    sb.from("supplier_foods").select("supplier_id,manufacturer_fei,active,link_status"),
    sb.from("supplier_facilities").select("supplier_id,fei_number,ffr_number").is("archived_at", null),
  ]);
  MENU_SUPS = (a.data ?? []).filter((s) => !s.archived_at); MENU_ARCH = (a.data ?? []).filter((s) => s.archived_at && !s.hidden_at); MENU_HIDDEN = (a.data ?? []).filter((s) => s.hidden_at); MENU_EVENTS = b.data ?? []; MENU_LINKS = c.data ?? []; MENU_FACS = fa.data ?? []; // archived still show in search. (Dec 8: these three were accidentally inside the comment, so the menu never saw facilities or FDA records.)
  paintSupplierMenu();
}
let SM_PAGE = 0, SM_LAST = null, SM_F = ""; const SM_PER = 10;
function paintSupplierMenu() {
  const box = $("#sup-menu"); if (!box) return;
  const [path] = (location.hash || "#/").split("?");
  const activeId = supplierContext();
  const onWorkspace = /^#\/suppliers\/[^/]+/.test(path);
  if (activeId && $("#submenu") && (!onWorkspace || $("#submenu").dataset.sid !== activeId)) renderSupplierTabs(activeId, null, 0);
  const f = ($("#sm-filter")?.value ?? "").toLowerCase();
  const keep = $("#submenu"); if (keep && box.contains(keep)) box.after(keep); // don't wipe the open supplier's tabs on redraw
  // Partial monitoring (Marcus, Dec 8): no FEI on the supplier or its facilities and no confirmed FDA record, so FDA can
  // only be searched by company name. Shown greyed out with "Partial monitoring" instead of "Not linked to FDA", and
  // kept on their own page(s) at the end of the list.
  const partial = (s) => !["watch", "hold"].includes(s.fsvp_status) && !fdaLinked(s);
  const match = MENU_SUPS.filter((s) => (!CO || s.company_id === CO) && (!f || s.name.toLowerCase().includes(f) || (s.country ?? "").toLowerCase() === f));
  const full = match.filter((s) => !partial(s)), part = match.filter(partial);
  // 10 suppliers per page; monitored suppliers first, then the partial ones starting on a fresh page.
  const chunk = (a) => Array.from({ length: Math.ceil(a.length / SM_PER) }, (_, i) => a.slice(i * SM_PER, i * SM_PER + SM_PER));
  const PAGES = [...chunk(full), ...chunk(part)];
  if (!PAGES.length) PAGES.push([]);
  const pages = PAGES.length, firstPartialPage = Math.ceil(full.length / SM_PER);
  const ai = PAGES.findIndex((pg) => pg.some((s) => s.id === activeId));
  if (ai >= 0 && activeId !== SM_LAST) { SM_PAGE = ai; SM_LAST = activeId; }
  if (f !== SM_F) { SM_F = f; SM_PAGE = 0; }
  SM_PAGE = Math.min(Math.max(0, SM_PAGE), pages - 1);
  const shown = PAGES[SM_PAGE];
  const items = (sid) => MENU_LINKS.filter((l) => l.supplier_id === sid && l.active !== false && l.link_status !== "archived").length;
  const partHead = part.length && SM_PAGE === firstPartialPage ? `<div class="sm-part-head" title="No FDA FEI on file yet, so only import refusals and recalls are checked, by company name. Add the FEI to monitor fully.">Partial monitoring · no FEI yet</div>` : "";
  box.innerHTML = partHead + shown.map((s) => { const sc = supplierScore(s, MENU_EVENTS, MENU_LINKS); const n = items(s.id);
    return `<div class="sm-row">${canEdit() ? `<span class="sm-arch" aria-hidden="true">${ARCHIVE_ICON}<span>Archive</span></span>` : ""}<a href="#/suppliers/${s.id}" class="sm-sup ${s.id === activeId ? "active" : ""} ${partial(s) ? "sm-partial" : ""}" data-sid="${s.id}" draggable="false" title="${esc(s.name)}${partial(s) ? " (partial monitoring: no FDA FEI on file, so only import refusals and recalls are checked, by company name)" : ""}">
      <span class="av-wrap">${avatar(s.name)}<span class="sm-dot sm-${sc.band}" title="FDA score ${sc.score}% (${SCORE_WORD[sc.band]})" aria-label="FDA score ${sc.score}%"></span></span>
      <span class="sm-text"><span class="sm-name">${esc(s.name)}</span><span class="sm-desc">${esc([s.country, ["watch", "hold"].includes(s.fsvp_status) ? STATUS_LABEL[s.fsvp_status] : fdaLinked(s) ? "Monitoring" : "Partial monitoring"].filter(Boolean).join(" · "))}</span></span></a></div>`; }).join("")
    || `<div class="muted small sm-empty">${MENU_SUPS.length ? "No supplier matches" : "No suppliers yet"}</div>`;
  let pager = $("#sm-pager");
  if (!pager) { pager = document.createElement("div"); pager.id = "sm-pager"; pager.className = "sm-pager"; }
  box.after(pager);
  pager.innerHTML = pages > 1 ? `<button type="button" data-pg="-1" ${SM_PAGE === 0 ? "disabled" : ""} aria-label="Previous page">‹</button><span>${SM_PAGE + 1} / ${pages}</span><button type="button" data-pg="1" ${SM_PAGE >= pages - 1 ? "disabled" : ""} aria-label="Next page">›</button>` : "";
  $$("[data-pg]", pager).forEach((b) => b.addEventListener("click", () => { SM_PAGE += +b.dataset.pg; paintSupplierMenu(); }));
  // The open supplier's tabs sit right under its name.
  const sub = $("#submenu"), act = activeId && box.querySelector(`[data-sid="${activeId}"]`);
  if (sub) { if (act) act.after(sub); else ($("#sm-pager") ?? box).after(sub); }
  if (false && act && !f) { act.scrollIntoView({ block: "nearest" }); sub?.lastElementChild?.scrollIntoView({ block: "nearest" }); act.scrollIntoView({ block: "nearest" }); }
}
$("#sm-filter")?.addEventListener("input", paintSupplierMenu);

// ---------- Top-bar "Pages" menu (company-wide pages) ----------
const tbBtn = $("#tb-menu-btn"), tbMenu = $("#tb-menu");
const closeTb = () => { tbMenu?.classList.add("hidden"); tbBtn?.setAttribute("aria-expanded", "false"); $("#due-list")?.classList.add("hidden"); $("#due-chip")?.setAttribute("aria-expanded", "false"); };
$("#due-chip")?.addEventListener("click", (e) => { e.stopPropagation(); tbMenu?.classList.add("hidden"); const open = $("#due-list").classList.toggle("hidden") === false; $("#due-chip").setAttribute("aria-expanded", String(open)); });
tbBtn?.addEventListener("click", (e) => { e.stopPropagation(); $("#due-list")?.classList.add("hidden"); const open = tbMenu.classList.toggle("hidden") === false; tbBtn.setAttribute("aria-expanded", String(open)); });
document.addEventListener("click", (e) => { if (!e.target.closest(".tb-menu")) closeTb(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTb(); });
window.addEventListener("hashchange", closeTb);

// Which supplier the current page is about (its workspace, or a supplier-specific Green-Light / packet / onboarding).
function supplierContext() {
  const [path, query = ""] = (location.hash || "#/").split("?");
  const m = /^#\/suppliers\/([^/]+)/.exec(path);
  if (m && m[1] !== "new") return m[1];
  if (/^#\/(greenlight|vault\/export|onboard)$/.test(path)) return new URLSearchParams(query).get("supplier");
  return null;
}
// A supplier's own pages, listed under its name in the left menu.
function renderSupplierTabs(id, tab, openCAs = 0) {
  const sub = $("#submenu"); if (!sub) return;
  const [path] = (location.hash || "#/").split("?");
  const here = (re) => re.test(path) ? "active" : "";
  sub.dataset.sid = id;
  sub.innerHTML = SUP_TABS.map(([k, l]) => `<a href="#/suppliers/${id}/${k}" class="sub ${k === tab ? "active" : ""}">${l}${k === "capas" && openCAs ? ` <span class="pill">${openCAs}</span>` : ""}</a>`).join("")
    + (canEdit() ? `<a href="#/onboard?supplier=${id}" class="sub ${here(/^#\/onboard$/)}">Link an item</a>` : "");
}
// ---------- FDA scorecard (one glance at everything FDA has on a supplier) ----------
const FDA_TILES = [
  { key: "inspection", label: "Inspections", srcs: ["inspection"], how: "fei" },
  { key: "citation", label: "Form 483 citations", srcs: ["citation"], how: "fei" },
  { key: "warning", label: "Warning letters & compliance actions", srcs: ["warning_letter", "compliance_action"], how: "fei" },
  { key: "refusal", label: "Import refusals", srcs: ["import_refusal"], how: "fei+name" },
  { key: "alert", label: "Import alerts", srcs: ["import_alert"], how: "manual" },
  { key: "recall", label: "Recalls", srcs: ["recall"], how: "name" },
];
const IA_COUNTRY_URL = (cc) => (cc ? `https://www.accessdata.fda.gov/cms_ia/country_${encodeURIComponent(cc)}.html` : "https://www.accessdata.fda.gov/cms_ia/countrylist.html");
const within3y = (d) => d && daysUntil(d) > -3 * 365;

function tileTone(t, evs) {
  const recent = evs.filter((e) => within3y(e.event_date) || !e.event_date);
  const review = evs.some((e) => e.needs_match_review);
  if (t.key === "inspection") { if (recent.some((e) => /OAI|Official/i.test(e.classification ?? ""))) return "bad"; if (recent.some((e) => /VAI|Voluntary/i.test(e.classification ?? ""))) return "warn"; return "ok"; }
  if (t.key === "citation") return recent.length ? "warn" : "ok";
  if (t.key === "warning") return recent.length ? "bad" : evs.length ? "warn" : "ok";
  if (t.key === "refusal") return recent.length ? "bad" : evs.length ? "warn" : "ok";
  if (t.key === "alert") return evs.length ? (review && evs.every((e) => e.needs_match_review) ? "warn" : "bad") : "ok";
  if (t.key === "recall") { if (recent.some((e) => e.classification === "Class I")) return "bad"; if (recent.length) return "warn"; return "ok"; }
  return "ok";
}

// Score: start at 100; each area with a serious finding -35, to review -15, not checked yet -5.
// Above 80 = green, 70-80 = yellow, below 70 = red.
const SCORE_COST = { bad: 35, warn: 15, none: 5, ok: 0 };
const scoreBand = (n) => (n > 80 ? "ok" : n >= 70 ? "warn" : "bad");
const SCORE_WORD = { ok: "Green", warn: "Yellow", bad: "Red" };
function fdaTiles(s, events, links) {
  // Facility FEIs count too (Dec 10: suppliers linked only through a facility showed "needs an FEI number").
  const facFeis = (typeof MENU_FACS !== "undefined" ? MENU_FACS : []).filter((f) => f.supplier_id === s.id && !f.archived_at).map((f) => f.fei_number);
  const feis = [...new Set([s.fei_number, ...links.map((l) => l.manufacturer_fei), ...facFeis].filter(Boolean).map(String))];
  const all = events.filter((e) => e.supplier_id === s.id && !e.match_rejected);
  const tiles = FDA_TILES.map((t) => {
    const evs = all.filter((e) => t.srcs.includes(e.source)).sort((a, b) => (b.event_date ?? "").localeCompare(a.event_date ?? ""));
    const notChecked = t.how === "fei" ? !feis.length : t.how === "fei+name" ? false : t.how === "manual" ? !s.import_alert_checked_at : false;
    const tone = notChecked && !evs.length ? "none" : tileTone(t, evs);
    const latest = evs[0];
    const recentN = evs.filter((e) => within3y(e.event_date)).length;
    const cover = t.how === "fei+name" ? `Checked daily by ${feis.length ? "FEI and " : ""}company name${s.last_checked_at ? " · last " + fmtDate(s.last_checked_at) : ""}`
      : t.how === "fei" ? (feis.length ? `Checked daily by FEI${s.last_checked_at ? " · last " + fmtDate(s.last_checked_at) : ""}` : "Not checked — needs an FEI number")
      : t.how === "name" ? `Checked daily by company name${s.last_checked_at ? " · last " + fmtDate(s.last_checked_at) : ""}`
      : s.import_alert_checked_at ? `Checked ${fmtDate(s.import_alert_checked_at)}${s.import_alert_checked_by ? " by " + s.import_alert_checked_by : ""}` : "Not checked yet";
    return { t, evs, tone, latest, recentN, cover, review: evs.some((e) => e.needs_match_review) };
  });
  const score = Math.max(0, 100 - tiles.reduce((n, x) => n + SCORE_COST[x.tone], 0));
  return { tiles, feis, score, band: scoreBand(score) };
}
// Score for any supplier from plain rows (used by the left menu too).
const supplierScore = (s, events, links) => fdaTiles(s, events, links.filter((l) => l.supplier_id === s.id && l.active !== false && l.link_status !== "archived"));

function fdaScorecard(D, s) {
  const { tiles, feis, score, band } = fdaTiles(s, D.events, D.activeLinks(s.id));
  {
  const bad = tiles.filter((x) => x.tone === "bad").length, warn = tiles.filter((x) => x.tone === "warn").length, none = tiles.filter((x) => x.tone === "none").length;
  const gap = none ? ` · ${none} not checked yet` : "";
  const overall = bad ? ["bad", "Serious FDA history", `${plural(bad, "area")} with serious findings${gap}`] : warn ? ["warn", "Watch", `${plural(warn, "area")} to review${gap}`] : none ? ["none", "Incomplete", `${plural(none, "area")} not checked yet${feis.length ? "" : " — add the FEI"}`] : ["ok", "Clear", "Nothing of concern on file"];
  const iaStale = !s.import_alert_checked_at || daysUntil(s.import_alert_checked_at) < -90;
  return `<div class="card scorecard" id="scorecard">
    <div class="card-head"><h2>FDA scorecard</h2><div class="sc-head-right"><div class="sc-score sc-${band}" title="Above 80% green · 70–80% yellow · below 70% red"><strong>${score}%</strong><span>${SCORE_WORD[band]}</span></div><div class="sc-overall sc-${overall[0]}"><strong>${esc(overall[1])}</strong><span>${esc(overall[2])}</span></div></div></div>
    <p class="help">Everything FDA publishes about this supplier, pulled into the app. ${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">Open FDA firm profile ↗</a> · ` : ""}<a href="${IA_COUNTRY_URL(s.country)}" target="_blank" rel="noopener">FDA import alerts for ${esc(s.country ?? "this country")} ↗</a></p>
    <div class="sc-grid">${tiles.map((x) => `<a class="sc-tile sc-${x.tone}" href="#/suppliers/${s.id}/overview?fda=${x.t.key}">
      <div class="sc-label">${esc(x.t.label)}</div>
      <div class="sc-num">${x.evs.length}</div>
      <div class="sc-sub">${x.tone === "none" ? "—" : x.evs.length ? `${x.recentN} in last 3 years · latest ${x.latest.event_date ? fmtDate(x.latest.event_date) : "—"}${x.latest.classification && x.t.key !== "alert" ? " · " + esc(x.latest.classification) : ""}` : "None on file"}${x.review ? `<div><span class="badge b-warning">Confirm match</span></div>` : ""}</div>
      <div class="sc-cover">${esc(x.cover)}</div></a>`).join("")}</div>
    ${canEdit() ? `<div class="sc-actions">
      <a class="btn" href="${IA_COUNTRY_URL(s.country)}" target="_blank" rel="noopener">Check import alerts at FDA ↗</a>
      <button id="ia-none" class="hidden">Checked — not on any import alert</button>
      <button id="ia-add" class="primary hidden">Record an import alert</button></div>
      <form id="ia-form" class="form-grid hidden">
        <label>Import alert number<input name="alert" placeholder="e.g. 99-08" required pattern="[0-9]{2}-[0-9]{2,3}"></label>
        <label>Date firm was listed<input type="date" name="listed"></label>
        <label class="wide">Products / reason (from the FDA page)<input name="summary" required></label>
        <label class="wide">Link to the FDA import alert page<input type="url" name="url" placeholder="https://www.accessdata.fda.gov/cms_ia/importalert_….html"></label>
        <div class="wide"><button class="primary" type="submit">Save import alert</button> <span class="muted small">Raises a critical alert and flags the supplier for re-evaluation.</span></div>
      </form>` : ""}
    ${s.import_alert_note ? `<p class="muted small">Last import-alert check: ${esc(s.import_alert_note)}</p>` : ""}
    <details class="sc-how"><summary>How the score works</summary><p class="small">Starts at 100%. Each of the six areas takes off points: <strong>serious finding −35</strong> (red tile), <strong>to review −15</strong> (amber tile), <strong>not checked yet −5</strong> (grey tile, usually a missing FEI). <strong>Above 80% = green, 70–80% = yellow, below 70% = red.</strong> The same color shows next to the supplier in the left menu.</p></details>
  </div>`;
  }
}

function wireScorecard(D, s, done) {
  $("#ia-none")?.addEventListener("click", async () => {
    await q(sb.from("suppliers").update({ import_alert_checked_at: new Date().toISOString(), import_alert_checked_by: me.email, import_alert_note: `Checked FDA import alerts for ${s.country ?? "the supplier's country"}; firm not listed.` }).eq("id", s.id));
    done("Import-alert check recorded.");
  });
  $("#ia-add")?.addEventListener("click", () => { $("#ia-form").classList.toggle("hidden"); $("#ia-form [name=alert]").focus(); });
  $("#ia-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    const [ev] = await q(sb.from("fda_events").insert({ supplier_id: s.id, source: "import_alert", external_id: d.alert, event_date: d.listed || null, classification: "DWPE (detention without physical examination)",
      summary: `Import Alert ${d.alert}: ${d.summary}`, details: { recorded_by: me.email, manual: true }, url: d.url || IA_COUNTRY_URL(s.country), needs_match_review: false }).select());
    await q(sb.from("alerts").insert({ supplier_id: s.id, event_id: ev.id, severity: "critical", title: `FDA Import Alert ${d.alert} recorded`, kind: "fda" }));
    await q(sb.from("suppliers").update({ import_alert_checked_at: new Date().toISOString(), import_alert_checked_by: me.email, import_alert_note: `Import Alert ${d.alert} found and recorded.` }).eq("id", s.id));
    done("Import alert recorded. The supplier is flagged for re-evaluation.");
  });
  $$("[data-use-fei]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await askYes(`Use FEI ${b.dataset.useFei} (${b.dataset.feiName}) for ${s.name}? The daily FDA check will then pull its inspections, 483s, warning letters and refusals.`))) return;
    await q(sb.from("suppliers").update({ fei_number: Number(b.dataset.useFei) }).eq("id", s.id));
    done("FEI saved.");
  }));
}

// FEI suggestions found by name in FDA's inspection data (confirm before using).
function feiSuggestions(s) {
  const c = (s.fei_candidates ?? []).filter((x) => x.fei);
  if (s.fei_number || !c.length) return "";
  return `<div class="card"><h2>Possible FDA FEI numbers</h2>
    <p class="help">FDA has inspected firms with a similar name in ${esc(s.country ?? "this country")}. If one is this supplier's plant, use its FEI so the app can pull its full FDA history.</p>
    <table class="stack"><thead><tr><th>Firm at FDA</th><th>Address</th><th>FEI</th><th>Inspections</th><th></th></tr></thead><tbody>${c.slice(0, 5).map((x) => `<tr><td><strong>${esc(String(x.name).replace(/&amp;/g, "&"))}</strong></td><td>${esc(x.address ?? "")}</td>
      <td><a href="${fdaProfile(x.fei)}" target="_blank" rel="noopener">${esc(x.fei)} ↗</a></td><td>${esc(x.inspections ?? "")}</td>
      <td>${can("confirm_fei") ? `<button data-use-fei="${esc(x.fei)}" data-fei-name="${esc(x.name)}">Use this FEI</button>` : `<span class="muted small">An admin needs to confirm this.</span>`}</td></tr>`).join("")}</tbody></table>
    <p class="muted small">Found ${s.fei_candidates_at ? fmtDate(s.fei_candidates_at) : ""} by searching FDA's inspection records by name. A match is a suggestion, not proof.</p></div>`;
}

// ---------- Add a supplier by hand (not in NetSuite) ----------
// Add a supplier opens as a pop-up window over the current page, with the page behind faded (Marcus, Dec 1).
// Every "#/suppliers/new" link (left-panel "+", Suppliers page, type-ahead "+ Add new supplier") opens it in place;
// visiting #/suppliers/new directly shows the Dashboard behind it.
async function supplierNew() {
  const prefill = Object.fromEntries(qsFrom(location.href)); // read before the address bar changes
  await homePage();
  history.replaceState(null, "", "#/home");
  openAddSupplier(prefill);
}
const qsFrom = (href) => new URLSearchParams(String(href).split("?")[1] ?? "");
document.addEventListener("click", (e) => {
  const a = e.target.closest?.('a[href^="#/suppliers/new"]'); if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault(); openAddSupplier(Object.fromEntries(qsFrom(a.getAttribute("href"))));
}, true);

function openAddSupplier(prefill = {}) {
  if (!can("add_suppliers")) { toast("You don't have permission to add suppliers. An admin can turn it on for you under Users & access.", 6000); return; }
  if (!canEdit()) { toast("Ask an admin for Employee access to add suppliers.", 5000); return; }
  $(".sn-modal")?.remove(); // a new request replaces any pop-up still open
  const act = activeCompanies();
  const back = document.activeElement;
  const m = document.createElement("div");
  m.className = "modal sn-modal";
  m.innerHTML = `<div class="card modal-card sn-card" role="dialog" aria-modal="true" aria-labelledby="sn-title">
    <div class="sn-top"><h2 id="sn-title">Search supplier</h2><button type="button" class="sn-x" aria-label="Close">✕</button></div>
    <p class="muted small sn-help">For a foreign supplier that isn't in Vettly yet. Search first so you don't add it twice.</p>
    <form id="sn-form" class="form-grid">
      ${act.length > 1 ? `<label>Company<select name="company_id" required>${opts([["", "— choose —"], ...act.map((c) => [c.id, c.name])], CO ?? "")}</select></label>` : ""}
      <label class="wide">Supplier name<input name="name" required placeholder="Start typing to search the app and FDA records"></label>
      <div class="wide sn-fda hidden" id="sn-fda" role="status"></div>
      <label class="wide">Facility name <span class="muted small">(the plant or site; filled in from FDA when you pick a record, or type it)</span><input name="facility_name" maxlength="200" placeholder="e.g. Main plant, Lima" autocomplete="off"></label>
      <label>Country <span class="muted small">(2-letter code, optional)</span><input name="country" maxlength="2" placeholder="e.g. PT" style="text-transform:uppercase"></label>
      <label>FDA FEI (if known)<input name="fei_number" inputmode="numeric"></label>
      <label>FDA food registration # <span class="muted small">(optional, 11 digits)</span><input name="ffr_number" inputmode="numeric" maxlength="14" autocomplete="off"></label>
      <label class="wide">Address<textarea name="address" rows="3" placeholder="Street&#10;City, region, postal code&#10;Country"></textarea></label>
      <div class="wide sn-actions"><button type="button" class="sn-cancel">Cancel</button><button class="primary" type="submit">Search supplier</button></div>
    </form>
    <div id="sn-step2" class="hidden"></div></div>`;
  document.body.appendChild(m);
  document.body.classList.add("sn-open");
  requestAnimationFrame(() => m.classList.add("in"));
  const form = $("#sn-form", m);
  const close = () => {
    if (!m.isConnected) return;
    m.classList.remove("in"); document.body.classList.remove("sn-open");
    document.removeEventListener("keydown", onKey, true);
    setTimeout(() => m.remove(), 180); back?.focus?.();
  };
  // Escape closes (unless a suggestion list or another dialog is open on top); Tab stays inside the window.
  const onKey = (e) => {
    if (!m.isConnected || $$(".modal").at(-1) !== m) return;
    if (e.key === "Escape" && !$(".ta-box:not(.hidden)", m)) { e.preventDefault(); close(); }
    if (e.key === "Tab") {
      const f = $$("input, select, button, a[href]", m).filter((x) => !x.disabled && x.offsetParent);
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("hashchange", close, { once: true }); // moving to another page closes the pop-up
  m.addEventListener("mousedown", (e) => { if (e.target === m) close(); }); // click the faded background to close
  $(".sn-x", m).onclick = close; $(".sn-cancel", m).onclick = close;
  wireSupplierNameTypeahead(form, prefill); // live suggestions from the app and FDA records (0j_typeahead.js)
  wireIdLookup(form); // FEI or DUNS typed without a name → fill the rest for the user (0j_typeahead.js)
  setTimeout(() => form.elements.name.focus(), 60);
  // Step 1 "Search supplier" → step 2: FDA facilities for this supplier, ticked when they're clearly the same company.
  // The user keeps the ones to monitor; the supplier and the ticked facilities are saved together (Marcus, Dec 2).
  const step2 = $("#sn-step2", m);
  let picked = null;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(form);
    const company_id = d.company_id || coForNew();
    if (!company_id) return toast("Pick a company.");
    if (!String(d.name ?? "").trim()) return form.elements.name.focus();
    const country = String(d.country ?? "").trim().toUpperCase();
    const fei = String(d.fei_number ?? "").replace(/\D/g, "");
    // FDA food facility registration number (Dec 8): kept on the supplier, never used to search FDA (it isn't public).
    // An 11-digit number in the FEI box is almost always the registration number, so it is caught here.
    const ffr = String(d.ffr_number ?? "").replace(/\D/g, "");
    if (fei.length === 11) return toast("That 11-digit number looks like the FDA food registration number, not the FEI. Put it in the \"FDA food registration #\" box.", 8000);
    if (ffr && ffr.length !== 11) return toast("An FDA food registration number has 11 digits. Check the number, or leave the box empty.", 7000);
    const facName = String(d.facility_name ?? "").trim().slice(0, 200); // saved as a facility, not on the supplier
    const row = { company_id, name: d.name.trim(), country: country || null, address: d.address || null, ffr_number: ffr || null, ffr_status: ffr ? "registered" : null, supplier_type: "unknown" /* removed from the form (Marcus, Dec 1) */,
      fei_number: fei ? Number(fei) : null, duns: d.duns || null, contact_name: d.contact_name || null,
      contact_email: d.contact_email || null, products: null /* removed (Marcus, Dec 1) */, fsvp_status: "pending", source: "manual", notes: form.dataset.fda ? `Added by hand (not in NetSuite). Name, FEI and address taken from FDA records (${form.dataset.fda}).` : "Added by hand (not in NetSuite)" };
    form.classList.add("hidden"); step2.classList.remove("hidden");
    $("#sn-title", m).textContent = "Pick facilities to monitor";
    step2.innerHTML = `<p class="muted"><span class="ta-spin" aria-hidden="true"></span> Searching FDA records for ${esc(row.name)}…</p>`;
    // FDA facilities: by name (+ country) and by the FEI if one was given. Only firms with an FEI can be monitored.
    const [byName, byFei] = await Promise.all([taFda(row.name.replace(/\(.*?\)/g, " ") + " ", country || null), fei ? taFda(fei, null) : Promise.resolve({ firms: [] })]);
    const seen = new Set();
    const firms = [...(byFei.firms ?? []), ...(byName.firms ?? [])].filter((x) => x.fei && !seen.has(String(x.fei)) && seen.add(String(x.fei)));
    // Pre-tick with the looser rule: the user reviews every tick before saving (Marcus, Dec 7).
    // The address helps too (Dec 7): a facility in the same city as the address entered is listed first and marked
    // "Same city"; it is ticked when it also shares a word of the supplier's name (a different firm in that city isn't).
    const sameCity = (x) => facSameCity(row.address, x);
    // No country typed (Dec 7): each FDA facility is compared as if the supplier were in that facility's country,
    // so the name rules still decide; the country is then taken from the facilities the user keeps.
    const asIn = (x) => (row.country ? row : { ...row, country: taCountryCode(x.country) || null });
    const strong = (x) => (fei && String(x.fei) === fei) || facSameFirm(asIn(x), x) || facLikelySameFirm(asIn(x), x) || (sameCity(x) && facSharesWord(row, x));
    firms.sort((a, b) => strong(b) - strong(a) || sameCity(b) - sameCity(a) || (b.inspections + b.recalls) - (a.inspections + a.recalls));
    const failed = byName.error || byFei.error;
    step2.innerHTML = `<p class="muted small">FDA facilities that match <strong>${esc(row.name)}</strong>${country ? ` in ${esc(COUNTRY_NAME[country] ?? country)}` : ""}. The ones that are clearly the same company are already ticked${row.address ? ", and facilities in the same city as the address you entered are marked" : ""}. Tick every facility you want to monitor.</p>
      ${failed ? `<div class="ta-note ta-warn">FDA records ${failed === "timeout" ? "took too long" : "aren't available right now"}. You can still save the supplier and add facilities later.</div>` : ""}
      ${firms.length ? `<div class="sn-facs" role="group" aria-label="Suggested facilities">${firms.map((x, i) => `<label class="sn-fac ${strong(x) ? "is-strong" : ""}"><input type="checkbox" name="fac" value="${i}" ${strong(x) ? "checked" : ""}>
          <span class="ta-main"><strong>${esc(x.name)}</strong><span class="ta-meta">${esc([x.city, x.country, `FEI ${x.fei}`].filter(Boolean).join(" · "))}</span></span>
          <span class="ta-badges">${strong(x) ? `<span class="rp-pill rp-ok">Best match</span>` : ""}${sameCity(x) ? `<span class="rp-pill rp-ok" title="This facility is in the city of the address you entered">Same city</span>` : ""}${taFdaBadges(x)}</span></label>`).join("")}</div>
        <div class="sn-fac-tools"><button type="button" class="link" data-all>Select all</button> · <button type="button" class="link" data-none>Clear</button> <span class="muted small" id="sn-count"></span></div>`
      : failed ? "" : `<div class="ta-note">FDA has no inspected facility that matches this name. You can still monitor the supplier: the daily FDA check watches its recalls, and facilities can be added later.${facName ? ` <strong>${esc(facName)}</strong> will be saved as its facility.` : ""}</div>`}
      <div class="sn-actions"><button type="button" data-back>Back</button><button type="button" class="primary" data-save></button></div>`;
    const boxes = $$("input[name=fac]", step2), save = $("[data-save]", step2);
    const count = () => { const n = boxes.filter((b) => b.checked).length; save.textContent = n ? `Monitor supplier + ${n} ${n === 1 ? "facility" : "facilities"}` : "Monitor supplier"; const c = $("#sn-count", step2); if (c) c.textContent = `${n} of ${boxes.length} selected`; };
    boxes.forEach((b) => b.addEventListener("change", count)); count();
    $("[data-all]", step2)?.addEventListener("click", () => { boxes.forEach((b) => (b.checked = true)); count(); });
    $("[data-none]", step2)?.addEventListener("click", () => { boxes.forEach((b) => (b.checked = false)); count(); });
    $("[data-back]", step2).onclick = () => { step2.classList.add("hidden"); form.classList.remove("hidden"); $("#sn-title", m).textContent = "Search supplier"; };
    save.onclick = async () => {
      save.disabled = true;
      const chosen = boxes.filter((b) => b.checked).map((b) => firms[+b.value]);
      // Clear matches left unticked are stored as archived, so the automatic FDA sync never adds them back.
      const declined = firms.filter((x, i) => strong(x) && !boxes[i].checked);
      if (!row.country) { const cs = [...new Set(chosen.map((x) => taCountryCode(x.country)).filter(Boolean))]; if (cs.length === 1) row.country = cs[0]; }
      let s;
      try { [s] = await q(sb.from("suppliers").insert(row).select()); } catch (err) { save.disabled = false; toast(`Couldn't add the supplier: ${err.message}`, 6000); return; }
      const facRow = (x, archived) => ({ supplier_id: s.id, name: x.name, city: x.city ?? null, country: taCountryCode(x.country) || country || null, address: x.full_address ?? x.address ?? null,
        fei_number: Number(x.fei), fda_locked: true, fda_source: `Picked from FDA records (FEI ${x.fei}, ${today()})`, ...(archived ? { archived_at: new Date().toISOString(), archived_by: me?.email ?? null, notes: "Not monitored (left unticked when the supplier was added)" } : {}) });
      const facRows = [...chosen.map((x) => facRow(x, false)), ...declined.map((x) => facRow(x, true))];
      // Facility name from the first screen (typed, or filled from the FDA pick). If it belongs to a ticked FDA facility
      // (same FEI) and differs from FDA's legal name, it becomes that facility's short name; otherwise it is saved as the
      // supplier's own facility, entered by hand (e.g. a supplier FDA has no record of).
      if (facName) {
        const own = facRows.find((r) => !r.archived_at && fei && String(r.fei_number) === fei);
        if (own) { if (facName !== own.name) own.short_name = facName; }
        else facRows.unshift({ supplier_id: s.id, name: facName, country: country || null, address: row.address ?? null,
          fei_number: fei && !facRows.some((r) => String(r.fei_number) === fei) ? Number(fei) : null, fda_locked: false, created_by: me?.email ?? null });
      }
      if (facRows.length) { try { await q(sb.from("supplier_facilities").insert(facRows)); } catch (err) { toast(`Supplier saved, but the facilities couldn't be: ${err.message}`, 7000); } }
      FAC_SYNCED.add(s.id); // the user just chose; no automatic additions this session
      close();
      toast(`Monitoring ${s.name}${chosen.length ? ` and ${chosen.length} ${chosen.length === 1 ? "facility" : "facilities"}` : ""}. Pulling its FDA data…`, 30000);
      const { error } = await sb.functions.invoke("fda-monitor", { body: { supplier_id: s.id } });
      toast(error ? "Supplier saved. The FDA check didn't run — use \"Check FDA now\" on its page." : "Supplier saved and checked against FDA.", 6000);
      await loadSupplierMenu();
      go(`#/suppliers/${s.id}/overview`);
    };
  });
}

// Same rule as fda-monitor's sameFirm (v12): the supplier's FEI, or same country + same first distinctive word,
// every supplier word in the FDA name, at most one extra word.
const FAC_NOISE = /^(LTD|LTDA|INC|LLC|SA|SAC|SARL|SRL|SPA|AG|GMBH|BV|NV|CV|PLC|PTE|PVT|PRIVATE|PUBLIC|CO|CORP|CORPORATION|COMPANY|LIMITED|LDA|GROUP|THE|AND|DE|DA|DO|DOS|DAS|DEL|LA|LAS|LOS|EL|LE|ET|E|Y|OF|FILHOS|KONINKLIJKE|COMERCIO|PRODUTOS|ALIMENTARES|INDUSTRIA|INDUSTRIAL)$/;
const facSig = (n) => String(n ?? "").replace(/\(.*?\)/g, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !FAC_NOISE.test(w));
// Looser rule, only for pre-ticking facilities when a supplier is added (the user confirms before saving; the automatic
// FDA sync keeps the strict rule). Same country and same first distinctive word, plus either every supplier word in the
// FDA name (any number of extra words, e.g. "Unit II", "Plant 2") or the first two distinctive words in common.
function facLikelySameFirm(s, x) {
  const cc = taCountryCode(x.country);
  if (!x.fei || !s.country || cc !== s.country) return false;
  const a = facSig(s.name), b = facSig(x.name);
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  return a.every((w) => b.includes(w)) || (a.length > 1 && b.length > 1 && a[1] === b[1]);
}
// Address help (Dec 7): is the FDA facility's city written in the address the user entered? Accents, case and
// punctuation are ignored, and the whole city name has to appear as words ("Lima" doesn't match "Limache").
const facNorm = (v) => " " + String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim() + " ";
function facSameCity(address, x) {
  const city = facNorm(x.city).trim();
  if (!address || !city || city.length < 3) return false;
  return facNorm(address).includes(" " + city + " ");
}
const facSharesWord = (s, x) => { const b = facSig(x.name); return facSig(s.name).some((w) => w.length > 2 && b.includes(w)); };
function facSameFirm(s, x) {
  if (x.fei && s.fei_number && String(x.fei) === String(s.fei_number)) return true;
  const cc = taCountryCode(x.country);
  if (!x.fei || !s.country || cc !== s.country) return false;
  const a = facSig(s.name), b = facSig(x.name);
  return !!(a.length && b.length && a[0] === b[0] && a.every((w) => b.includes(w)) && b.filter((w) => !a.includes(w)).length <= 1);
}
// ---------- FSVP Monitoring: every supplier + item pair is its own compliance unit (21 CFR 1.504–1.508) ----------
// Table of pairs → right-hand drawer with readiness, risk score, hazard analysis, verification + COAs,
// reevaluation, documents, label check, CAPAs and sourcing. Nothing here deletes records.

const METHOD = { onsite_audit: "Annual onsite audit", sampling_testing: "Periodic sampling & testing", records_review: "Review of supplier food safety records", other: "Other appropriate activity" };
const FREQ = { every_lot: "Every lot", monthly: "Monthly", quarterly: "Quarterly", semiannual: "Every 6 months", annual: "Annual", biennial: "Every 2 years", triennial: "Every 3 years" };
const FREQ_MONTHS = { every_lot: 0, monthly: 1, quarterly: 3, semiannual: 6, annual: 12, biennial: 24, triennial: 36 };
const HZ_CAT = { biological: "Biological", chemical: "Chemical", physical: "Physical", fraud: "Economic adulteration (fraud)" };
const HZ_SUB = { allergen: "Allergen", natural_toxin: "Mycotoxin / natural toxin", residue: "Pesticide / drug residue", heavy_metal: "Heavy metal", radiological: "Radiological", decomposition: "Decomposition", unapproved_additive: "Unapproved food / color additive" };
const HZ_WHO = { supplier: "Foreign supplier", supplier_raw_material_supplier: "Supplier's raw-material vendor", importer: "Us (importer)", customer: "Downstream U.S. customer" };
const MAJOR_ALLERGENS = ["milk", "egg", "fish", "shellfish", "tree nuts", "peanut", "wheat", "soy", "sesame"];
const CAPA_TRIGGER = { failed_verification: "Failed verification", oos_coa: "Out-of-spec COA", expired_audit: "Expired audit / certificate", missing_record: "Missing critical record", fda_alert: "FDA alert", manual: "Manual report" };
const TRIGGER_SOURCE = { failed_verification: "audit_gap", oos_coa: "lab_test", expired_audit: "certificate_expiry", missing_record: "discrepancy", fda_alert: "fda_finding", manual: "other" };
const SEVERITY = { minor: "Minor", major: "Major", critical: "Critical" };
const FFR = { registered: "Registered", renewal_due: "Renewal due", expired: "Expired / cancelled", not_registered: "Not registered", unknown: "Not confirmed" };
const SOURCING = { primary: "Primary", backup: "Backup", prospect: "Prospect" };
const GFSI = ["SQF", "BRCGS", "FSSC 22000", "IFS", "GLOBALG.A.P.", "PrimusGFS", "Other"];

// Starter hazard analyses. Each row is a normal hazard the QI reviews, edits and signs.
const HA_TEMPLATES = {
  dry: { label: "Dry ingredients (nuts, grains, cocoa, seeds)", rows: [
    ["biological", null, "Salmonella", 3, 5, true, true, "supplier", "Low-moisture foods like nuts, seeds and cocoa have caused Salmonella outbreaks; a validated kill step (roasting / pasteurization) at the supplier controls it."],
    ["chemical", "natural_toxin", "Aflatoxin and other mycotoxins", 3, 4, false, true, "supplier", "Mold toxins form in poorly dried or stored crops; controlled by supplier sorting, drying and lot testing."],
    ["chemical", "residue", "Pesticide residues above U.S. tolerances", 2, 3, false, true, "supplier_raw_material_supplier", "Grower practices control residues; verified by supplier raw-material approval and periodic testing."],
    ["chemical", "allergen", "Undeclared allergens (tree nuts, peanut, sesame) from cross-contact", 3, 4, false, true, "supplier", "Shared lines are common; controlled by allergen cleaning, segregation and correct labeling."],
    ["physical", null, "Stones, shells and metal fragments", 3, 2, false, true, "supplier", "Field debris and equipment wear; controlled by sorting, sieving and metal detection."],
    ["fraud", null, "Dilution or substitution with cheaper material", 2, 2, false, false, "supplier", "Price-driven fraud is possible; addressed through supplier approval and specification checks."],
  ] },
  spices: { label: "Spices, herbs & botanicals", rows: [
    ["biological", null, "Salmonella", 3, 5, true, true, "supplier", "Spices are a known Salmonella source; controlled by steam treatment or another validated kill step at the supplier."],
    ["chemical", "heavy_metal", "Lead and other heavy metals", 3, 4, false, true, "supplier", "Soil uptake and grinding equipment; controlled by raw-material approval and testing."],
    ["chemical", "unapproved_additive", "Illegal color additives (e.g. Sudan dyes, lead chromate)", 2, 5, false, true, "supplier", "Known adulteration of chili, paprika and turmeric; controlled by supplier testing and approval."],
    ["chemical", "natural_toxin", "Aflatoxin / ochratoxin", 2, 4, false, true, "supplier", "Mold growth during drying and storage; controlled by drying, storage and lot testing."],
    ["chemical", "residue", "Pesticide residues", 2, 3, false, true, "supplier_raw_material_supplier", "Grower practices; verified by testing."],
    ["physical", null, "Stones, insect fragments, foreign matter", 3, 2, false, true, "supplier", "Field debris; controlled by cleaning, sieving and magnets."],
  ] },
  baked: { label: "Baked goods", rows: [
    ["biological", null, "Pathogens from post-bake contamination (Salmonella, Listeria)", 2, 4, false, true, "supplier", "Baking kills pathogens; risk comes from handling after baking, controlled by supplier hygiene and environmental monitoring."],
    ["chemical", "allergen", "Undeclared wheat, milk, egg, soy, nuts or sesame", 3, 4, false, true, "supplier", "Many allergens share lines in bakeries; controlled by allergen management and label review."],
    ["chemical", "natural_toxin", "Mycotoxins in flour or grains", 2, 3, false, true, "supplier_raw_material_supplier", "Controlled by flour supplier approval and testing."],
    ["physical", null, "Metal fragments from mixers and slicers", 2, 3, false, true, "supplier", "Controlled by metal detection."],
  ] },
  produce: { label: "Fresh or minimally processed produce", rows: [
    ["biological", null, "Pathogenic E. coli, Salmonella, Listeria", 3, 5, true, true, "supplier", "Produce eaten raw has no kill step; controlled by the grower's Produce Safety Rule practices (water, soil amendments, hygiene)."],
    ["biological", null, "Cyclospora and other parasites", 2, 4, false, true, "supplier", "Linked to some imported produce; controlled by worker hygiene and water quality."],
    ["chemical", "residue", "Pesticide residues", 2, 3, false, true, "supplier", "Grower practices; verified by testing."],
    ["physical", null, "Stones, plastic and field debris", 2, 2, false, true, "supplier", "Controlled by washing, sorting and inspection."],
  ] },
  packaging: { label: "Food-contact packaging", rows: [
    ["chemical", "unapproved_additive", "Migration of substances not cleared for food contact (21 CFR 174–178)", 2, 3, false, true, "supplier", "Controlled by the supplier's food-contact compliance declaration citing the 21 CFR sections for each resin, ink and adhesive."],
    ["chemical", "heavy_metal", "Lead or cadmium in inks, coatings or ceramics", 2, 4, false, true, "supplier", "Controlled by supplier material specs and testing."],
    ["physical", null, "Fragments, splinters or loose material", 2, 2, false, true, "supplier", "Controlled by supplier manufacturing controls and inspection."],
  ] },
};
const guessTemplate = (it) => {
  const n = `${it?.name ?? ""} ${it?.description ?? ""}`.toLowerCase();
  if (it?.item_type === "packaging") return "packaging";
  if (/spice|pepper|cumin|paprika|chil|turmeric|herb|tea|botanic|cinnamon|clove|oregano/.test(n)) return "spices";
  if (/bread|bake|cookie|biscuit|cake|pastr|cracker|wafer|bun|roll/.test(n)) return "baked";
  if (/fresh|fruit|mango|vegetable|produce|berry|avocado|lime|lemon|leaf|lettuce|pepper/.test(n)) return "produce";
  return "dry";
};

// Written FSVP procedure templates (21 CFR 1.502–1.510). Starting points: the QI edits and approves them.
const PROC_TEMPLATES = [
  ["P-01", "Qualified Individuals (1.503)", "Who can perform FSVP activities, the education/training/experience required, language ability for the records reviewed, and how credentials are kept on file and re-checked each year."],
  ["P-02", "Hazard analysis (1.504)", "For each food from each supplier we identify known or reasonably foreseeable biological, chemical (including allergens, toxins, residues, metals, radiological, decomposition and unapproved additives) and physical hazards, including economically motivated adulteration. Each hazard is scored for likelihood and severity, marked SAHCODHA where applicable, and the party controlling it is named. We may rely on the supplier's or a third party's analysis only after our QI reviews it. The QI signs each analysis."],
  ["P-03", "Evaluation of the food and supplier (1.505)", "Before importing, the QI evaluates the hazard analysis, who controls the hazards, the supplier's procedures and food safety history (FDA inspections, warning letters, import alerts, refusals, recalls), and other factors, and documents approval. Approval is per supplier + item."],
  ["P-04", "Supplier verification (1.506)", "For each approved pair we set a verification method (onsite audit, sampling & testing, records review or other) and frequency. Where a SAHCODHA hazard is controlled by the supplier, an annual onsite audit is used unless a written adequacy justification is approved by the QI. Results are reviewed and documented by the QI."],
  ["P-05", "Corrective actions (1.508)", "Failed verifications, out-of-spec results, missing critical records and FDA findings open a CAPA: containment and hold, root cause, supplier corrective action plan, a check whether the FSVP must change, and QI sign-off on effectiveness. Holds stay in place until the QI signs off."],
  ["P-06", "Reevaluation (1.505(c))", "Each pair is reevaluated within 3 years of QI approval, and immediately when we learn of new information about hazards or supplier performance (critical CAPA, failed COA, facility or ownership change, specification change). The QI records whether risk factors and verification changed."],
  ["P-07", "Importer identification at entry (1.509)", "Our name, email and DUNS number are provided as the FSVP importer for each line entry, and brokers receive written instructions."],
  ["P-08", "Records (1.510)", "Records are kept in English (or with an English translation), signed and dated, available to FDA within 24 hours of request, and retained at least 2 years after use or discontinuation."],
];

// ---------- data ----------
let AM_QI = false;
async function loadFsvp() {
  const seq = ROUTE_SEQ;
  const D = await loadAll();
  const t = (name, order, asc = true) => q(sb.from(name).select("*").order(order, { ascending: asc }));
  const [docPairs, hzRows, specs, coas, lotHolds, changes, procs, qi] = await Promise.all([
    t("document_pairs", "added_at"), t("hazard_rows", "sort"), t("item_specs", "created_at"), t("coa_results", "created_at", false),
    t("lot_holds", "held_at", false), t("supplier_change_events", "created_at", false), t("fsvp_procedures", "code"), sb.rpc("am_i_qi"),
  ]);
  superseded(seq);
  AM_QI = !!qi?.data;
  const keep = (rows) => (CO ? rows.filter((r) => r.company_id === CO) : rows);
  const live = (rows) => keep(rows).filter((r) => !r.voided_at);
  Object.assign(D, { docPairs: keep(docPairs), hzRows: live(hzRows), specs: live(specs), coas: live(coas), lotHolds: live(lotHolds), changes: keep(changes), procs: keep(procs) });
  D.voided.coas = keep(coas).filter((r) => r.voided_at); D.voided.hzRows = keep(hzRows).filter((r) => r.voided_at); D.voided.specs = keep(specs).filter((r) => r.voided_at);
  D.pairs = D.links.filter((l) => l.active !== false && l.link_status !== "archived");
  paintDueChip(D); paintImporterBadge(); extendSearch(D);
  return D;
}
// Does this document count for this pair? Item docs: only their pair. Facility docs: every pair of that supplier,
// unless they were linked to chosen pairs.
function docCovers(D, d, link) {
  if (!link || d.supplier_id !== link.supplier_id) return false;
  if (d.food_id) return d.food_id === link.id;
  const linked = (D.docPairs ?? []).filter((p) => p.document_id === d.id);
  return !linked.length || linked.some((p) => p.supplier_food_id === link.id);
}
const pairDocs = (D, l) => D.docs.filter((d) => d.doc_status === "current" && d.review_status !== "rejected" && docCovers(D, d, l));
const pairHA = (D, l) => D.hazards.filter((h) => h.food_id === l.id || (!h.food_id && h.item_id && h.item_id === l.item_id && h.supplier_id === l.supplier_id))
  .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;
const haRows = (D, h) => (h ? D.hzRows.filter((r) => r.hazard_analysis_id === h.id && !r.archived_at) : []);
const pairVerifs = (D, l) => D.verifs.filter((v) => v.food_id === l.id).sort((a, b) => String(b.activity_date ?? b.due_date ?? "").localeCompare(String(a.activity_date ?? a.due_date ?? "")));
const lastVerif = (D, l) => pairVerifs(D, l).find((v) => v.status === "done");
function nextVerifDue(D, l) {
  const sched = pairVerifs(D, l).filter((v) => v.status === "scheduled" && v.due_date).map((v) => v.due_date).sort()[0];
  const last = lastVerif(D, l);
  if (last?.next_due) return sched && sched < last.next_due ? sched : last.next_due;
  if (sched) return sched;
  if (last && l.verification_frequency_months) return addMonths(last.activity_date, l.verification_frequency_months);
  return null;
}
const addMonths = (d, m) => { const x = new Date(String(d).slice(0, 10) + "T12:00:00"); x.setMonth(x.getMonth() + m); return x.toISOString().slice(0, 10); };
const pairCapas = (D, l) => D.cas.filter((c) => c.supplier_id === l.supplier_id && (c.food_id === l.id || !c.food_id));
const pairCoas = (D, l) => D.coas.filter((c) => c.food_id === l.id);
const itemSpecs = (D, itemId) => D.specs.filter((s) => s.item_id === itemId && s.active);
const sahSupplier = (l) => l.sahcodha && (l.controlled_by ?? "supplier") === "supplier";
const needsJustification = (l, method = l.verification_method, freq = l.verification_frequency) => sahSupplier(l) && method && (method !== "onsite_audit" || (FREQ_MONTHS[freq] ?? l.verification_frequency_months ?? 12) > 12);
async function wireImportHistory(sid) {
  const box = $("#ih-ships"); if (!box) return;
  try {
    const list = await q(sb.from("shipment_checks").select("arrival_date,po_number,result,checked_at,checked_by").eq("supplier_id", sid).order("arrival_date", { ascending: false }).limit(50));
    box.className = "";
    box.innerHTML = list.length ? `<table class="stack"><thead><tr><th>Arrival</th><th>PO</th><th>Pre-shipment check</th><th>Checked by</th></tr></thead><tbody>${list.map((x) => `<tr><td>${fmtDate(x.arrival_date)}</td><td>${esc(x.po_number ?? "")}</td><td>${badge(x.result === "green" ? "ok" : x.result === "red" ? "critical" : "warning", x.result === "green" ? "Clear" : x.result === "red" ? "Blocked" : "Check")}</td><td>${esc(x.checked_by ?? "")}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted small">None logged yet. Shipments you run through the pre-shipment check appear here.</p>`;
  } catch { box.textContent = "Couldn't load shipments."; }
}
// Import history tab (Dec 10). Source: FDA's monthly Shipment-Details files, loaded nightly by import-job/ingest.py
// into import_entry_lines. Lines are matched on the manufacturer FEI; every FEI on file for the supplier counts
// (supplier record, facilities, and supplier_feis). Possible extra FEIs found by name wait for a person to confirm.
const IE_PAGE = 50;
function ieDecision(d) {
  const t = d ?? "";
  if (/refus/i.test(t)) return badge("critical", "Refused");
  if (/detain|seiz|destr|recon/i.test(t)) return badge("warning", t);
  if (/cancel/i.test(t)) return badge("muted", "Cancelled");
  return badge("ok", "Released");
}
async function paintImportEntries(box, s, pick) {
  box.innerHTML = `<div class="card"><p class="muted">Loading import history…</p></div>`;
  try {
    const [feis, cands, files] = await Promise.all([
      q(sb.from("import_feis").select("fei_number,origin").eq("supplier_id", s.id)),
      q(sb.from("import_fei_candidates").select("*").eq("supplier_id", s.id).eq("status", "pending").order("line_count", { ascending: false })),
      q(sb.from("ingested_files").select("file_name,status").eq("status", "done")),
    ]);
    const nums = [...new Set(feis.map((f) => Number(f.fei_number)))];
    let lines = [];
    if (nums.length) {
      for (let from = 0; from < 20000; from += 1000) {
        const page = await q(sb.from("import_entry_lines").select("shipment_id,entry_number,arrival_date,arrival_raw,submission_date,port_district,product_code,product_description,manufacturer_fei,manufacturer_name,manufacturer_city,filer_name,final_disposition,final_disposition_at")
          .in("manufacturer_fei", nums).order("submission_date", { ascending: false }).order("shipment_id").range(from, from + 999));
        lines.push(...page); if (page.length < 1000) break;
      }
    }
    const months = files.map((f) => f.file_name.match(/(\d{4}-\d{2})/)?.[1]).filter(Boolean).sort();
    const coverage = months.length ? `FDA files loaded: ${months.length} month${months.length === 1 ? "" : "s"}, ${months[0]} to ${months[months.length - 1]}.` : "FDA files are still loading.";
    const byFei = new Map(nums.map((n) => [n, []]));
    lines.forEach((l) => byFei.get(Number(l.manufacturer_fei))?.push(l));
    const fac = Object.fromEntries((MENU_FACS ?? []).filter((f) => f.supplier_id === s.id && f.fei_number).map((f) => [Number(f.fei_number), f]));
    const label = (n) => { const l = byFei.get(n)?.[0]; return l ? `${l.manufacturer_name}${l.manufacturer_city ? ", " + l.manufacturer_city : ""}` : fac[n]?.name ?? (Number(s.fei_number) === n ? s.name : "No shipments yet"); };
    const cur = pick && byFei.has(Number(pick)) ? Number(pick) : null;
    const shown = cur ? byFei.get(cur) : lines;
    const entries = new Set(shown.map((l) => l.entry_number)).size;
    const refused = shown.filter((l) => /refus/i.test(l.final_disposition ?? "")).length;
    const last = shown.find((l) => l.arrival_date)?.arrival_date ?? shown[0]?.submission_date;
    const tabs = `<nav class="ie-tabs" aria-label="Facilities">
      <a href="#/suppliers/${s.id}/imports" class="${cur ? "" : "on"}">All facilities <span class="ie-n">${lines.length} lines</span></a>
      ${nums.sort((a, b) => byFei.get(b).length - byFei.get(a).length).map((n) => `<a href="#/suppliers/${s.id}/imports?fei=${n}" class="${cur === n ? "on" : ""}" title="${esc(label(n))}">FEI ${n} <span class="ie-n">${byFei.get(n).length} lines</span><span class="ie-tab-sub">${esc(label(n))}</span></a>`).join("")}
    </nav>`;
    const row = (l, i) => `<tr class="${i >= IE_PAGE ? "ie-more hidden" : ""}">
      <td data-l="Arrival" class="nowrap">${l.arrival_date ? fmtDate(l.arrival_date) : `<span class="muted">${esc((l.arrival_raw ?? "").slice(0, 10) || "—")}</span>`}</td>
      <td data-l="Entry / line" class="nowrap">${esc(l.shipment_id)}</td>
      <td data-l="Product">${esc(l.product_description ?? "")} <span class="muted small">(${esc(l.product_code ?? "")})</span></td>
      ${cur ? "" : `<td data-l="Facility" class="nowrap">FEI ${esc(l.manufacturer_fei)}</td>`}
      <td data-l="Port" class="nowrap">${esc(l.port_district ?? "")}</td>
      <td data-l="Broker">${esc(l.filer_name ?? "")}</td>
      <td data-l="FDA decision">${ieDecision(l.final_disposition)}${l.final_disposition_at ? `<div class="muted small">${fmtDate(String(l.final_disposition_at).slice(0, 10))}</div>` : ""}</td></tr>`;
    const candCard = cands.length ? `<div class="card" id="ie-cands"><h2>Possible FEIs for this supplier <span class="muted small">(${cands.length})</span></h2>
      <p class="help">FDA shipment records where the manufacturer name looks like this supplier but the FEI isn't on file. Nothing is added until you confirm. Confirmed FEIs show here in Import history (they aren't added to FDA monitoring).</p>
      <div class="table-wrap"><table class="stack"><thead><tr><th>Name at FDA</th><th>FEI</th><th>Address</th><th>Shipment lines</th><th></th></tr></thead><tbody>
      ${cands.map((c) => `<tr><td data-l="Name at FDA">${esc(c.fda_name ?? "")}</td><td data-l="FEI" class="nowrap"><a href="${fdaProfile(c.fei_number)}" target="_blank" rel="noopener">${esc(c.fei_number)} ↗</a></td>
        <td data-l="Address">${esc([c.fda_address, c.fda_city, c.country].filter(Boolean).join(", "))}</td>
        <td data-l="Shipment lines" class="nowrap">${c.line_count}${c.first_arrival ? `<div class="muted small">${fmtDate(c.first_arrival)} – ${fmtDate(c.last_arrival)}</div>` : ""}</td>
        <td class="nowrap">${can("confirm_fei") ? `<button data-iec="${esc(c.fei_number)}" data-ok="1" class="primary">Yes, it's them</button> <button data-iec="${esc(c.fei_number)}" data-ok="0">Not them</button>` : `<span class="muted small">An admin needs to confirm this.</span>`}</td></tr>`).join("")}
      </tbody></table></div></div>` : "";
    box.innerHTML = `${candCard}<div class="card" id="ie-card"><div class="card-head"><h2>Import history <span class="muted small">FDA entry records</span></h2></div>
      <p class="help">Every shipment line FDA reviewed for this supplier's FEIs since October 2021, from FDA's monthly shipment files. That includes all importers, not only VICS. ${esc(coverage)} New months appear a few days after each month ends.</p>
      ${nums.length ? tabs : `<p class="muted">No FEI on file for this supplier yet, so there's nothing to match. Confirm a possible FEI above, or add one on the Overview.</p>`}
      ${nums.length ? `<p class="small"><strong>${shown.length} line${shown.length === 1 ? "" : "s"}</strong> in ${entries} entr${entries === 1 ? "y" : "ies"}${last ? ` · last arrival ${fmtDate(last)}` : ""}${refused ? ` · ${badge("critical", refused + " refused")}` : ""}</p>
      ${shown.length ? `<div class="table-wrap"><table class="stack ih-table"><thead><tr><th>Arrival</th><th>Entry / line</th><th>Product</th>${cur ? "" : "<th>Facility</th>"}<th>Port</th><th>Broker</th><th>FDA decision</th></tr></thead><tbody>${shown.map(row).join("")}</tbody></table></div>
      ${shown.length > IE_PAGE ? `<button type="button" class="ie-all">Show all ${shown.length}</button>` : ""}` : `<p class="muted">No shipments found for ${cur ? "this FEI" : "these FEIs"} in the months loaded so far.</p>`}` : ""}
      <h3 class="ih-sub">Your shipments logged in Vettly</h3><div id="ih-ships" class="muted small">Loading…</div></div>`;
    wireImportHistory(s.id);
    box.querySelector(".ie-all")?.addEventListener("click", (e) => { box.querySelectorAll(".ie-more").forEach((r) => r.classList.remove("hidden")); e.target.remove(); });
    box.querySelectorAll("[data-iec]").forEach((b) => b.addEventListener("click", async () => {
      const ok = b.dataset.ok === "1";
      if (ok && !(await askChoice(`Add FEI ${b.dataset.iec} to ${s.name}'s import history?`, [["yes", "Yes, add it"], ["", "Cancel"]]))) return;
      try { await q(sb.rpc("review_import_fei_candidate", { p_fei: Number(b.dataset.iec), p_supplier: s.id, p_accept: ok })); toast(ok ? "FEI added." : "Marked as not this supplier."); paintImportEntries(box, s, pick); }
      catch (e) { toast("Couldn't save: " + (e.message ?? e), 6000); }
    }));
  } catch (e) { box.innerHTML = `<div class="card"><p class="muted">Couldn't load import history: ${esc(e.message ?? String(e))}</p></div>`; }
}
// FDA food facility registration card on the supplier Overview (Dec 8). The number is confidential at FDA, so it is a
// record-keeping field and an in-app search key only; it is never sent to FDA searches.
function ffrCard(s) {
  const st = ffrState(s), dis = canEdit() ? "" : "disabled";
  return `<div class="card" id="ffr-card"><div class="card-head"><h2>FDA food facility registration</h2>${badge(st.tone === "ok" ? "ok" : st.tone === "bad" ? "critical" : "warning", st.text)}</div>
    <form id="ffr-ov-form" class="form-grid compact-form">
      <label>Registration #<input name="ffr_number" inputmode="numeric" maxlength="14" value="${esc(s.ffr_number ?? "")}" placeholder="11 digits" ${dis}></label>
      <label>Status<select name="ffr_status" ${dis}>${opts([["", "— choose —"], ...Object.entries(FFR)], s.ffr_status ?? "")}</select></label>
      <label>Last renewed<input type="date" name="ffr_renewed_on" value="${esc(s.ffr_renewed_on ?? "")}" ${dis}></label>
      ${canEdit() ? `<div class="wide"><button class="primary" type="submit">Save registration</button></div>` : ""}
    </form>
    <p class="help">Registrations are renewed every two years, Oct 1 to Dec 31 of even years. FDA keeps this number confidential, so it can't be used to look a supplier up at FDA, but Vettly's supplier search finds it.</p></div>`;
}
function ffrState(s) {
  const now = new Date(today() + "T12:00:00"), y = now.getFullYear();
  const cycle = y % 2 === 0 ? y : y - 1; // the last even year
  const windowStart = `${cycle}-10-01`, windowEnd = `${cycle}-12-31`;
  if (s.ffr_status === "not_registered" || s.ffr_status === "expired") return { tone: "bad", text: FFR[s.ffr_status], due: null };
  if (!s.ffr_status || s.ffr_status === "unknown") return { tone: "warn", text: "FDA registration not confirmed", due: null };
  const renewed = s.ffr_renewed_on && s.ffr_renewed_on >= windowStart;
  if (renewed) return { tone: "ok", text: `Registered · renewed ${fmtDate(s.ffr_renewed_on)}`, due: null };
  // Even year before October: the last window was two years ago. Missing that one means the registration lapsed.
  if (today() < windowStart && s.ffr_renewed_on && s.ffr_renewed_on < `${cycle - 2}-10-01`) return { tone: "bad", text: `Not renewed in the ${cycle - 2} window — registration may be cancelled`, due: null };
  if (today() >= windowStart && today() <= windowEnd) return { tone: "warn", text: `Renewal due by ${fmtDate(windowEnd)}`, due: windowEnd };
  if (y % 2 === 1 && today() > windowEnd) return { tone: "bad", text: `Not renewed in the ${cycle} window — registration may be cancelled`, due: null };
  return { tone: "ok", text: "Registered", due: null };
}

// ---------- item score: starts at 100 (best); each risk takes points off, every point explained ----------
// Above 85 green, 76–85 yellow, 75 or under red (Marcus, Nov 30, 5:07 PM).
const RISK_BAND = (n) => (n > 85 ? ["ok", "Green"] : n > 75 ? ["warning", "Yellow"] : ["critical", "Red"]);
function pairRisk(D, l) {
  const s = D.sup[l.supplier_id] ?? {};
  const F = [];
  const add = (group, pts, why) => { if (pts) F.push({ group, pts, why }); };
  // 1. Hazard profile
  const h = pairHA(D, l), rows = haRows(D, h);
  if (l.sahcodha || rows.some((r) => r.sahcodha)) add("Hazard profile", 20, "SAHCODHA hazard (could cause serious illness or death)");
  const top = Math.max(0, ...rows.filter((r) => r.requires_control).map((r) => r.likelihood * r.severity));
  if (top >= 15) add("Hazard profile", 8, `Highest hazard scores ${top} of 25 (likelihood × severity)`);
  if (!h) add("Hazard profile", 12, "No hazard analysis yet");
  else if (!h.reviewed_at) add("Hazard profile", 6, "Hazard analysis not signed by a QI");
  // 2. Supplier controls
  if (!s.food_safety_controls) add("Supplier controls", 4, "Supplier's food safety controls not described");
  if (s.supplier_type === "trader" && !l.manufacturer_name) add("Supplier controls", 5, "Trader with no named manufacturer");
  // 3. Audits / certificates
  const docs = pairDocs(D, l);
  const certs = docs.filter((d) => /certificate|audit report/i.test(d.doc_type) && !["rejected", "pending_review"].includes(d.review_status));
  const curCert = certs.find((d) => !d.expires_on || daysUntil(d.expires_on) >= 0);
  if (!certs.length) add("Audit & certification", 12, "No GFSI certificate or audit report on file");
  else if (!curCert) add("Audit & certification", 15, "Certificate / audit expired");
  else if (curCert.expires_on && daysUntil(curCert.expires_on) <= 60) add("Audit & certification", 4, `Certificate expires ${fmtDate(curCert.expires_on)}`);
  // 4. COA / lab history
  const coas = pairCoas(D, l), oos = coas.filter((c) => c.status === "oos" && daysUntil(c.created_at) > -365);
  if (oos.length) add("COA & lab history", Math.min(20, 10 * oos.length), `${plural(oos.length, "out-of-spec COA")} in the last 12 months`);
  if (!coas.length && itemSpecs(D, l.item_id).length) add("COA & lab history", 3, "No COA results recorded against the spec");
  // 5. Documents
  if (docs.some((d) => !d.has_english_translation)) add("Documents", 4, "A document has no English translation");
  if (docs.some((d) => d.expires_on && daysUntil(d.expires_on) < 0)) add("Documents", 6, "An expired document");
  // 6. FDA history (from the FDA scorecard)
  const fda = supplierScore(s, D.events, D.links);
  if (fda.score < 100) add("FDA compliance history", Math.round((100 - fda.score) * 0.25), `FDA scorecard ${fda.score}% (${fda.tiles.filter((x) => x.tone === "bad").length} serious, ${fda.tiles.filter((x) => x.tone === "warn").length} to review, ${fda.tiles.filter((x) => x.tone === "none").length} not checked)`);
  const fr = ffrState(s);
  if (fr.tone === "bad") add("FDA compliance history", 12, fr.text);
  else if (fr.tone === "warn") add("FDA compliance history", 3, fr.text);
  // 7. Open problems
  const open = pairCapas(D, l).filter((c) => c.status !== "closed");
  if (open.length) add("Open CAPAs", open.some((c) => c.severity === "critical") ? 15 : 8, `${plural(open.length, "open CAPA")}${open.some((c) => c.severity === "critical") ? " (critical)" : ""}`);
  const score = Math.max(0, 100 - F.reduce((n, f) => n + f.pts, 0));
  const [tone, word] = RISK_BAND(score);
  return { score, tone, word, factors: F };
}
const riskChip = (r) => `<span class="risk risk-${r.tone}" title="Score ${r.score}% — ${r.word} (above 85 green, 76–85 yellow, 75 or under red)">${r.score}%</span>`;

// ---------- reminders (90 / 60 / 30 / 7 days) ----------
function reminders(D) {
  const out = [];
  const add = (due, what, who, hash) => { if (!due) return; const n = daysUntil(due); if (n <= 90) out.push({ due, n, what, who, hash }); };
  for (const l of D.pairs ?? []) {
    const who = `${D.sup[l.supplier_id]?.name ?? ""} · ${D.linkName(l)}`;
    add(l.next_evaluation_due, "3-year reevaluation", who, pairHash(l.id, "reeval"));
    add(nextVerifDue(D, l), "Verification due", who, pairHash(l.id, "verify"));
    for (const d of pairDocs(D, l).filter((d) => d.food_id === l.id)) add(d.expires_on, `${d.doc_type} expires`, who, pairHash(l.id, "docs"));
    if (l.reevaluation_required) out.push({ due: today(), n: 0, what: "Early reevaluation: " + (l.reevaluation_reason ?? ""), who, hash: pairHash(l.id, "reeval") });
  }
  for (const d of D.docs.filter((d) => d.doc_status === "current" && !d.food_id && d.supplier_id)) add(d.expires_on, `${d.doc_type} expires (facility)`, D.sup[d.supplier_id]?.name ?? "", `#/suppliers/${d.supplier_id}/documents`);
  for (const x of D.qis.filter((x) => x.active)) add(x.credential_expires, "QI credential expires", x.full_name, "#/program");
  for (const s of D.suppliers.filter((s) => (D.pairs ?? []).some((l) => l.supplier_id === s.id))) { const f = ffrState(s); if (f.due) add(f.due, "FDA registration renewal", s.name, `#/suppliers/${s.id}/overview`); }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}
const remTone = (n) => (n <= 7 ? "critical" : n <= 30 ? "overdue" : n <= 60 ? "warning" : "muted");
function paintDueChip(D) {
  const wrap = $("#due-chip-wrap"); if (!wrap) return;
  const list = reminders(D);
  const worst = list.length ? remTone(Math.min(...list.map((r) => r.n))) : "muted";
  wrap.classList.toggle("hidden", !list.length);
  $("#due-chip").innerHTML = `⏱ ${list.length} due soon`;
  $("#due-chip").className = `btn due-chip tone-${worst}`;
  $("#due-list").innerHTML = list.slice(0, 40).map((r) => `<a href="${esc(r.hash)}"><span class="badge b-${remTone(r.n)}">${r.n < 0 ? `${-r.n}d overdue` : r.n === 0 ? "today" : `${r.n}d`}</span> <strong>${esc(r.what)}</strong><span class="muted small">${esc(r.who)}</span></a>`).join("")
    + (list.length > 40 ? `<p class="muted small">…and ${list.length - 40} more</p>` : "");
}

// ---------- the table ----------
const pairHash = (id, sec = "") => `#/fsvp?pair=${id}${sec ? "&sec=" + sec : ""}`;
function pairFlags(D, l) {
  const f = [];
  if (openFdaAlerts(D, l).length) f.push(["critical", "New FDA activity"]);
  if (l.link_status === "on_hold") f.push(["hold", "On hold"]);
  if (D.lotHolds.some((x) => x.food_id === l.id && x.status === "on_hold")) f.push(["hold", "Lot on hold"]);
  if (l.reevaluation_required) f.push(["overdue", "Reevaluate now"]);
  const due = nextVerifDue(D, l); if (due && daysUntil(due) < 0) f.push(["overdue", "Verification overdue"]);
  if (labelCheck(D, l).issues.length) f.push(["warning", "Label / allergen check"]);
  return f;
}
// Triage cards above the table (live counts; click to filter).
const TRIAGE = [
  ["", "All", () => true],
  ["red", "Blocked", (x) => x.gate === "red"],
  ["verif", "Overdue", (x) => x.vdue && daysUntil(x.vdue) < 0],
  ["expiring", "Expiring", (x) => x.docs.some((d) => d.expires_on && daysUntil(d.expires_on) >= 0 && daysUntil(d.expires_on) < 30)],
  ["reeval", "Reevaluations", (x) => x.l.reevaluation_required || (x.l.next_evaluation_due && daysUntil(x.l.next_evaluation_due) <= 90)],
  ["capa", "Open CAPAs", (x) => x.capas.length > 0],
];
const MORE_FILTERS = [["hold", "On hold", (x) => x.l.link_status === "on_hold"], ["sah", "SAHCODHA", (x) => x.l.sahcodha], ["low", "Yellow or red score (85% or under)", (x) => x.r.score <= 85], ["backup", "Backup & prospect suppliers", (x) => x.l.sourcing_role !== "primary"], ["attention", "Anything flagged", (x) => x.flags.length]];
const MATRIX_COLS = [
  ["sup", "Supplier & Country", (x) => `${x.s?.name ?? ""}`],
  ["item", "Imported Item / SKU", (x) => `${x.it?.name ?? x.l.name}`],
  ["score", "Composite Risk Score", (x) => x.r.score],
  ["ha", "Hazard Analysis Status", (x) => (!x.h ? 0 : x.h.reviewed_at ? 2 : 1)],
  ["ver", "Next Verification & Due Date", (x) => x.vdue ?? "9999"],
  ["reeval", "3-Year Reevaluation Countdown", (x) => (x.l.reevaluation_required ? "0000" : x.l.next_evaluation_due ?? "9999")],
  ["docs", "Docs & English Translation Status", (x) => x.docs.filter((d) => !d.has_english_translation).length],
  ["gate", "Pre-Shipment Gate", (x) => (x.gate === "red" ? 0 : 1)],
];
let MSORT = { key: "gate", dir: 1 };
// Dec 1 (Marcus: "clean it up"): the table shows 5 plain columns; hazard, reevaluation and document details are in the item panel.
const SHOW_COLS = { sup: "Supplier", item: "Product", score: "Score", ver: "Next check", gate: "Status" };
const shownCols = () => MATRIX_COLS.filter(([k]) => SHOW_COLS[k]);
async function fsvpMatrix() {
  const D = await loadFsvp();
  const P = qs();
  const rows = D.pairs.map((l) => {
    const s = D.sup[l.supplier_id], it = D.item[l.item_id];
    const h = pairHA(D, l), r = pairRisk(D, l), flags = pairFlags(D, l);
    const vdue = nextVerifDue(D, l), docs = pairDocs(D, l);
    const capas = pairCapas(D, l).filter((c) => c.status !== "closed");
    const rd = it ? readiness(D, l.supplier_id, l.item_id, addDays(14)) : null;
    const xb = extraBlockers(D, l);
    if (rd) rd.checks.push(...xb);
    const gate = !rd || rd.light === "red" || xb.length || D.lotHolds.some((x) => x.food_id === l.id && x.status === "on_hold") ? "red" : "green";
    return { l, s, it, h, r, flags, vdue, docs, capas, rd, gate };
  });
  const noItems = D.suppliers.filter((s) => s.fsvp_status !== "not_required" && !D.pairs.some((l) => l.supplier_id === s.id)).length;
  let filter = P.get("f") ?? "";
  view.innerHTML = `<div class="ws-head"><div><h1>FSVP Records</h1></div>
</div>
    <div class="triage" role="tablist">${TRIAGE.filter(([k]) => k !== "capa").map(([k, label, fn]) => { const n = rows.filter(fn).length; return `<button class="tcard ${k === "red" && n ? "t-bad" : (k === "verif" || k === "capa") && n ? "t-bad" : (k === "expiring" || k === "reeval") && n ? "t-warn" : ""}" data-f="${k}" role="tab"><span class="tn">${n}</span><span class="tl">${esc(label)}</span></button>`; }).join("")}</div>
    <div class="toolbar">
      <input id="m-q" type="search" placeholder="Search" aria-label="Filter table" value="${esc(P.get("q") ?? "")}">
      <span class="muted small" id="m-n"></span>
    </div>
    <div class="card flush scroll-x"><table class="matrix clean"><thead><tr>${shownCols().map(([k]) => `<th><button class="sort" data-sort="${k}">${esc(SHOW_COLS[k])}<span class="sarrow"></span></button></th>`).join("")}</tr></thead><tbody id="m-body"></tbody></table></div>`;
  const all = [...TRIAGE, ...MORE_FILTERS];
  const draw = () => {
    const qq = $("#m-q").value.trim().toLowerCase();
    const fn = all.find(([k]) => k === filter)?.[2] ?? (() => true);
    const col = MATRIX_COLS.find(([k]) => k === MSORT.key);
    const list = rows.filter((x) => fn(x) && (!qq || `${x.s?.name} ${x.s?.country} ${x.it?.code} ${x.it?.name} ${x.it?.hs_code ?? ""}`.toLowerCase().includes(qq)))
      .sort((a, b) => { const p = col[2](a), q2 = col[2](b); return (p < q2 ? -1 : p > q2 ? 1 : 0) * MSORT.dir || a.r.score - b.r.score; });
    $$(".tcard").forEach((b) => b.classList.toggle("on", b.dataset.f === filter));
    if ($("#m-f")) $("#m-f").value = MORE_FILTERS.some(([k]) => k === filter) ? filter : "";
    $$("button.sort").forEach((b) => { b.classList.toggle("on", b.dataset.sort === MSORT.key); $(".sarrow", b).textContent = b.dataset.sort === MSORT.key ? (MSORT.dir > 0 ? " ▲" : " ▼") : ""; });
    $("#m-n").textContent = plural(list.length, "pairing");
    $("#m-body").innerHTML = list.length ? list.map((x) => {
      const ha = !x.h ? badge("critical", "Missing") : x.h.reviewed_at ? badge("ok", "QI signed") : badge("warning", "Draft");
      const n = x.l.next_evaluation_due ? daysUntil(x.l.next_evaluation_due) : null;
      const re = x.l.reevaluation_required ? badge("critical", "Due now") : n == null ? `<span class="muted small">Not approved yet</span>` : `<strong class="${n < 0 ? "t-red" : n <= 90 ? "t-amber" : ""}">${n < 0 ? `${-n} days over` : `${n} days`}</strong><div class="muted small">${fmtDate(x.l.next_evaluation_due)}</div>`;
      const noEng = x.docs.filter((d) => !d.has_english_translation).length, exp = x.docs.filter((d) => d.expires_on && daysUntil(d.expires_on) < 0).length;
      const tip = `<span class="tip" role="tooltip"><strong>Score ${x.r.score}% · ${esc(x.r.word)}</strong>${x.r.factors.length ? `<table><tbody>${x.r.factors.map((f) => `<tr><td>${esc(f.why)}</td><td class="num">−${f.pts}</td></tr>`).join("")}</tbody></table>` : "<div>No risks found</div>"}<em>Starts at 100%. Above 85 green · 76–85 yellow · 75 or under red.</em></span>`;
      const blockers = (x.rd?.checks ?? []).filter((c) => c.status === "fail").length;
      const gate = x.gate === "green" ? `<span class="gate g-green">● Green Light</span>` : `<span class="gate g-red">● Red Light</span><div class="muted small">${plural(blockers || 1, "blocker")}</div>`;
      const cells = {
        sup: `<td><div class="who">${avatar(x.s?.name)}<div><strong>${esc(x.s?.name ?? "")}</strong><div class="muted small">${esc(x.s?.country ?? "")}${facilityTag(D, x.s?.id)}${x.flags.some(([, w]) => w === "New FDA activity") ? ` · <span class="t-red">New FDA</span>` : ""}</div></div></div></td>`,
        item: `<td><strong>${esc(x.it ? x.it.name : x.l.name)}</strong><div class="muted small">${esc(x.it?.code ?? "")}</div></td>`,
        score: `<td><span class="has-tip" tabindex="0">${riskChip(x.r)}${tip}</span></td>`,
        ver: `<td>${x.vdue ? `${fmtDate(x.vdue)}<div class="muted small">${daysUntil(x.vdue) < 0 ? `<span class="t-red">${-daysUntil(x.vdue)} days late</span>` : `in ${daysUntil(x.vdue)} days`}</div>` : `<span class="muted">Not planned</span>`}</td>`,
        gate: `<td><div class="gate-cell">${x.gate === "green" ? `<span class="rp-pill rp-ok">Ready</span>` : `<span class="rp-pill rp-bad">${blockers || 1} to fix</span>`}${canEdit() ? `<button class="row-more" data-rowmenu="${esc(x.l.id)}" aria-label="More actions" title="More actions">⋯</button>` : ""}</div></td>`,
      };
      return `<tr class="click" data-pair="${esc(x.l.id)}" tabindex="0">${shownCols().map(([k]) => cells[k]).join("")}</tr>`;
    }).join("") : `<tr><td colspan="5">${empty("Nothing here", D.pairs.length ? "No pairings match this filter." : "Link a product to a supplier to start.")}</td></tr>`;
    $$("tr[data-pair]").forEach((tr) => { const open = (e) => { if (e?.target?.closest(".row-more, .row-menu")) return; openPair(tr.dataset.pair); }; tr.addEventListener("click", open); tr.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === tr) open(); }); });
    $$("[data-rowmenu]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); rowMenu(D, D.link[b.dataset.rowmenu], b); }));
  };
  $$(".tcard").forEach((b) => b.addEventListener("click", () => { filter = b.dataset.f; draw(); }));
  $("#m-f")?.addEventListener("change", (e) => { if (e.target.value === "voided") return go("#/voided"); filter = e.target.value; draw(); });
  $$("button.sort").forEach((b) => b.addEventListener("click", () => { MSORT = MSORT.key === b.dataset.sort ? { key: MSORT.key, dir: -MSORT.dir } : { key: b.dataset.sort, dir: 1 }; draw(); }));
  $("#m-q").addEventListener("input", draw); draw();
  $("#link-new")?.addEventListener("click", () => linkProductModal(D, {}));
  if (P.get("pair")) openPair(P.get("pair"), P.get("sec"));
}

// ---------- the item workspace (slide-over) ----------
const DTABS = [["overview", "Overview & Risk"], ["hazards", "Hazard Analysis"], ["verify", "Verifications & COAs"], ["vault", "Vault & Translations"], ["capa", "CAPAs & Reevaluations"]];
const SEC_TAB = { ready: "overview", risk: "overview", label: "overview", supplier: "overview", sourcing: "overview", hazards: "hazards", verify: "verify", docs: "vault", vault: "vault", capa: "capa", reeval: "capa" };
let DTAB = "overview";
function closeDrawer() { $("#pair-drawer")?.remove(); $("#drawer-shade")?.remove(); document.body.classList.remove("drawer-open"); }
window.addEventListener("hashchange", () => { if (!/^#\/fsvp(\?|$)/.test(location.hash) || !qs().get("pair")) closeDrawer(); });
function setPairUrl(id, sec) {
  const base = location.hash.split("?")[0] || "#/fsvp";
  const p = qs(); id ? p.set("pair", id) : p.delete("pair"); sec ? p.set("sec", sec) : p.delete("sec");
  history.replaceState(null, "", base + (p.toString() ? "?" + p : ""));
}
async function openPair(id, sec = null, D = null) {
  D ??= await loadFsvp();
  const l = D.link[id];
  if (!l) return toast("That supplier + item pair wasn't found.");
  let dr = $("#pair-drawer");
  if (!dr || dr.dataset.pair !== id) DTAB = "overview";
  if (sec) DTAB = SEC_TAB[sec] ?? DTAB;
  setPairUrl(id, sec);
  if (!dr) {
    const shade = document.createElement("div"); shade.id = "drawer-shade"; shade.className = "drawer-shade"; shade.addEventListener("click", () => { closeDrawer(); setPairUrl(null); });
    dr = document.createElement("aside"); dr.id = "pair-drawer"; dr.className = "drawer"; dr.setAttribute("role", "dialog"); dr.setAttribute("aria-modal", "true");
    document.body.append(shade, dr); document.body.classList.add("drawer-open");
    document.addEventListener("keydown", function esc(e) { if (e.key === "Escape" && !$(".modal")) { closeDrawer(); setPairUrl(null); document.removeEventListener("keydown", esc); } });
  }
  dr.dataset.pair = id;
  const keepScroll = $(".dpanels", dr)?.scrollTop ?? 0;
  dr.innerHTML = drawerHtml(D, l);
  wireDrawer(D, l, dr);
  wireWorkspace(D, l, dr);
  if (!sec) $(".dpanels", dr).scrollTop = keepScroll;
}
async function refreshPair(id, sec) {
  const D = await loadFsvp();
  if (location.hash.startsWith("#/fsvp")) { await fsvpMatrix(); await openPair(id, sec, D); }
  else openPair(id, sec, D);
}
const section = (key, title, summary, body) => `<section class="dcard" data-sec="${key}"><div class="dcard-head"><h3>${title}</h3><span class="dsum">${summary}</span></div><div class="dbody">${body}</div></section>`;
function fixTarget(c) {
  const t = `${c.label} ${c.need ?? ""}`.toLowerCase();
  if (/hazard/.test(t)) return ["hazards", "Fix in Hazard Analysis"];
  if (/hold|capa/.test(t)) return ["capa", "Go to CAPA"];
  if (/evaluat|approved|approve|sign/.test(t)) return ["capa", "Evaluate & sign"];
  if (/audit|verif|coa|test/.test(t)) return ["verify", "Log verification"];
  if (/document|certificate|translation|assurance|upload/.test(t)) return ["vault", "Open Vault"];
  if (/fei|registration|manufacturer|pathway|supplier|rejected/.test(t)) return ["overview", "Fix in Overview"];
  return ["overview", "Show me"];
}
function drawerHtml(D, l) {
  const s = D.sup[l.supplier_id], it = D.item[l.item_id] ?? { code: "", name: l.name };
  const r = pairRisk(D, l), h = pairHA(D, l), rows = haRows(D, h);
  const fdaA = openFdaAlerts(D, l);
  const arrival = $("#rd-date")?.value || addDays(14);
  const rd = readiness(D, l.supplier_id, l.item_id, arrival);
  const lc = labelCheck(D, l), capas = pairCapas(D, l), docs = pairDocs(D, l);
  const lots = D.lotHolds.filter((x) => x.food_id === l.id && x.status === "on_hold");
  const xb = extraBlockers(D, l);
  rd.checks.push(...xb.filter((b) => !rd.checks.some((c) => c.label === b.label)));
  const blockers = [...rd.checks.filter((c) => c.status === "fail"), ...lots.map((x) => ({ label: `Lot ${x.lot_number} on hold`, need: "Close the CAPA", status: "fail" }))];
  const warns = rd.checks.filter((c) => c.status === "warn");
  const green = !blockers.length;
  const first = blockers[0];
  const [fixTab, fixLabel] = first ? fixTarget(first) : [];
  const ro = !canEdit();
  const openCapas = capas.filter((c) => c.status !== "closed").length;
  const tabBadge = { overview: "", hazards: !h ? "!" : h.reviewed_at ? "" : "!", verify: nextVerifDue(D, l) && daysUntil(nextVerifDue(D, l)) < 0 ? "!" : "", vault: docs.some((d) => !d.has_english_translation || (d.expires_on && daysUntil(d.expires_on) < 0)) ? "!" : "", capa: openCapas || l.reevaluation_required ? "!" : "" };
  return `<div class="dhead">
      <div class="dtitle"><div><div class="muted small"><a href="#/suppliers/${s.id}/overview">${esc(s.name)}</a> · ${esc(s.country ?? "")}${s.fei_number ? " · FEI " + esc(s.fei_number) : ""}</div>
        <h2>${esc(it.name)} <span class="muted dcode">${esc(it.code ?? "")}</span></h2>
        <div class="badges">${linkBadge(l.link_status)} ${riskChip(r)} ${l.sahcodha ? badge("critical", "SAHCODHA") : ""} ${badge("muted", PATHWAY_SHORT[l.fsvp_pathway] ?? "Pathway not set")} ${l.sourcing_role !== "primary" ? badge("muted", SOURCING[l.sourcing_role]) : ""}</div></div>
        <button class="dclose" id="d-close" aria-label="Close">✕</button></div>
      <div class="gatebar ${green ? "gate-green" : "gate-red"}">
        <div><strong>${green ? "GREEN LIGHT: Ready to Import" : "RED LIGHT: Action Required"}</strong>
          <span class="small">${green ? `Cleared for arrival by ${fmtDate(arrival)}.${warns.length ? ` ${plural(warns.length, "item")} to double-check in Overview.` : ""}` : esc(first.label) + (blockers.length > 1 ? ` · ${blockers.length - 1} more blocker${blockers.length > 2 ? "s" : ""}` : "")}</span></div>
        <div class="actions"><label class="inline small">Arrival <input type="date" id="rd-date" value="${esc(arrival)}"></label>${!green ? `<button class="gate-fix" data-goto="${fixTab}">Fix: ${esc(fixLabel)} →</button>` : ""}</div>
      </div>
      <nav class="dtabs" role="tablist">${DTABS.map(([k, label]) => `<button role="tab" class="dtab ${DTAB === k ? "on" : ""}" data-tab="${k}" aria-selected="${DTAB === k}">${esc(label)}${tabBadge[k] ? `<span class="tdot"></span>` : ""}</button>`).join("")}</nav>
    </div>
    <div class="dpanels">
    <div class="dpanel" data-panel="overview" ${DTAB === "overview" ? "" : "hidden"}>
      ${fdaA.length ? `<div class="banner critical"><div><strong>New FDA activity:</strong> ${fdaA.map((a) => esc(a.title)).join("; ")}<div class="small">Review it, then decide: reevaluate, hold or CAPA.</div></div>
        ${ro ? "" : `<div class="actions"><button data-fda="reeval" class="primary">Reevaluate</button><button data-fda="hold">Hold</button><button data-fda="ok">Reviewed — no action</button></div>`}</div>` : ""}
      ${l.reevaluation_required ? `<div class="banner"><div><strong>Reevaluation required</strong> since ${fmtDate(l.reevaluation_since)}: ${esc(l.reevaluation_reason ?? "")}</div></div>` : ""}
      ${l.link_status === "on_hold" ? `<div class="banner critical"><div><strong>On hold${l.hold_scope === "facility" ? " (whole supplier)" : ""}:</strong> ${esc(l.hold_reason ?? "")}<div class="small">Locked until a CAPA has containment and a QI signs off that the fix worked.</div></div></div>` : ""}
      ${ro ? "" : `<details class="dacts-more"><summary>⋯ More actions</summary><div class="actions dacts">${l.link_status === "on_hold" ? `<button id="d-release">Release hold</button>` : `<button id="d-hold">Hold this item</button>`}${AM_QI && l.link_status !== "on_hold" ? `<button id="d-cascade">Hold whole supplier</button>` : ""}<button id="d-reeval">Reevaluate now</button><button id="d-clone">Clone setup</button></div></details>`}
      <div class="dgrid">
        ${section("ready", "Pre-shipment checks", `${blockers.length} blocking · ${warns.length} to check`, `<ul class="checks">${rd.checks.map((c) => `<li class="ck-${c.status}"><strong>${esc(c.label)}</strong>${c.detail ? `<div class="muted small">${esc(c.detail)}</div>` : ""}${c.need ? `<div class="small">Needed: ${esc(c.need)}</div>` : ""}</li>`).join("")}${lots.map((x) => `<li class="ck-fail"><strong>Lot ${esc(x.lot_number)} on hold</strong><div class="muted small">${esc(x.reason)}</div></li>`).join("")}</ul>`)}
        ${section("risk", "Composite risk score", riskChip(r), `<p class="help small">Starts at 100%. Each risk takes points off — this is the record a QI shows FDA.</p>
          ${r.factors.length ? `<table class="compact"><tbody>${r.factors.map((f) => `<tr><td class="muted small">${esc(f.group)}</td><td>${esc(f.why)}</td><td class="num">−${f.pts}</td></tr>`).join("")}<tr><td></td><td><strong>Score</strong></td><td class="num"><strong>${r.score}%</strong></td></tr></tbody></table>` : `<p>No risks found — 100%.</p>`}
          <p class="muted small">Above 85% green · 76–85% yellow · 75% or under red.</p>`)}
      </div>
      ${section("pathway", "FSVP pathway & exemptions (§1.501, 1.511–1.513)", pairPathKey(l) ? esc(PATHWAY_DETAIL[pairPathKey(l)][0]) : badge("critical", "Not chosen"), pathwaySection(D, l))}
      ${section("label", "Ingredients, allergens & label", lc.issues.length ? badge("warning", plural(lc.issues.length, "mismatch")) : badge("ok", "Aligned"), labelSection(D, l, lc))}
      ${section("supplier", "Supplier: FDA registration, U.S. agent, changes", badge(ffrState(s).tone === "ok" ? "ok" : ffrState(s).tone === "bad" ? "critical" : "warning", ffrState(s).text), supplierSection(D, s))}
      ${section("sourcing", "Sourcing & backup suppliers", `${D.pairs.filter((x) => x.item_id === l.item_id).length} supplier(s) for this item`, sourcingSection(D, l))}
      ${section("history", "Signatures & change history (§1.510)", "Every change, who and when", `<div id="hist-box"><p class="muted small">Loading…</p></div><p class="muted small">Records can't be deleted; every create and change is kept with the person and time.</p>`)}
    </div>
    <div class="dpanel" data-panel="hazards" ${DTAB === "hazards" ? "" : "hidden"}>${section("hazards", "Written hazard analysis (§1.504)", !h ? badge("critical", "Missing") : h.reviewed_at ? badge("ok", "QI signed " + fmtDate(h.reviewed_at)) : badge("warning", "Draft — needs QI signature"), hazardSection(D, l, h, rows))}</div>
    <div class="dpanel" data-panel="verify" ${DTAB === "verify" ? "" : "hidden"}>
      ${docViewer(D, l, docs.filter((d) => /coa|lab|audit|certificate/i.test(d.doc_type)), "verify")}
      ${section("verify", "Verification plan, history & COAs (§1.506)", l.verification_method ? esc(METHOD[l.verification_method]) : badge("warning", "Not planned"), verifySection(D, l))}</div>
    <div class="dpanel" data-panel="vault" ${DTAB === "vault" ? "" : "hidden"}>
      ${docViewer(D, l, docs, "vault")}
      ${section("docs", "All documents & translations", `${docs.length} on file`, docsSection(D, l, docs))}</div>
    <div class="dpanel" data-panel="capa" ${DTAB === "capa" ? "" : "hidden"}>
      ${section("capa", "CAPAs & holds (§1.508)", openCapas ? badge("critical", openCapas + " open") : "None open", capaSection(D, l, capas))}
      ${section("reeval", "Reevaluation (§1.505)", l.reevaluation_required ? badge("critical", "Required now") : l.next_evaluation_due ? `Due ${fmtDate(l.next_evaluation_due)}` : badge("muted", "Not approved yet"), reevalSection(D, l, h))}</div>
    </div>
    ${ro ? "" : `<div class="dfoot"><button id="f-void" class="link void-link" title="Void this supplier + item pairing (kept in Voided / Archived records)">Void pairing…</button><span class="dfoot-gap"></span><button id="f-request">Request Supplier Doc</button><button id="f-verify">Log Verification</button><button id="f-broker" class="primary">Generate Broker Sheet</button></div>`}`;
}

// Split-screen document viewer: file on the left, extracted facts + checks + QI sign-off on the right.
function docViewer(D, l, docs, where) {
  if (!docs.length) return `<section class="dcard"><div class="dcard-head"><h3>Document viewer</h3></div><div class="dbody"><p class="muted small">No ${where === "verify" ? "COAs, lab results or audit reports" : "documents"} on file for this item yet.</p></div></section>`;
  const fname = (d) => d.file_path?.split("/").pop()?.replace(/^\d+-/, "") ?? d.doc_type;
  return `<section class="dcard viewer" data-viewer="${where}"><div class="dcard-head"><h3>Document viewer</h3>
      <select class="v-pick" aria-label="Choose document">${opts(docs.map((d) => [d.id, `${d.doc_type} — ${fname(d)}`]))}</select></div>
    <div class="split"><div class="v-file"><div class="v-placeholder">Loading…</div></div><div class="v-facts"></div></div></section>`;
}
function docFacts(D, l, d) {
  const coa = D.coas.find((c) => c.document_id === d.id) ?? (d.doc_type === "COA / lab results" ? D.coas.find((c) => c.food_id === l.id && c.lot_number === d.reference_no) : null);
  const specs = itemSpecs(D, l.item_id);
  const expN = d.expires_on ? daysUntil(d.expires_on) : null;
  const tr = D.docs.find((x) => x.translation_of === d.id);
  const rows = [
    ["Type", esc(d.doc_type) + (d.audit_scheme ? ` · ${esc(d.audit_scheme)} ${esc(d.audit_score ?? "")}` : "")],
    ["Reference / lot", esc(d.reference_no ?? coa?.lot_number ?? "—")],
    ["Uploaded", `${fmtDate(d.uploaded_at)} by ${esc(d.uploaded_by ?? "")}`],
    ["Expires", d.expires_on ? `${fmtDate(d.expires_on)} ${expN < 0 ? badge("critical", "Expired") : expN <= 30 ? badge("warning", `in ${expN}d`) : badge("ok", "Current")}` : "No expiry"],
    ["Language", `${esc(d.language ?? "")} ${d.has_english_translation ? badge("ok", d.language === "English" ? "English" : "English translation on file") : badge("warning", "Needs English translation")}${tr ? `<div class="muted small">Translation: ${esc(fname(tr))}</div>` : ""}`],
    ["Keep until", fmtDate(d.retain_until ?? addYears(2, d.expires_on ?? d.uploaded_at))],
    ["QI review", d.review_status === "pending_review" ? badge("warning", "Awaiting QI review") : d.review_status === "rejected" ? badge("critical", "Rejected") + (d.review_note ? ` <span class="muted small">${esc(d.review_note)}</span>` : "") : d.reviewed_by ? badge("ok", `Reviewed by ${d.reviewed_by}`) : badge("muted", "Accepted on upload")],
  ];
  return `${qiLanguageWarning(D, l, d)}<table class="compact facts"><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</tbody></table>
    ${d.language && d.language !== "English" && canEdit() ? `<label class="small">English translation status<select data-tbasis="${esc(d.id)}">${opts([["", "— choose —"], ["attached", "Translation attached"], ["qi_fluent", "QI fluent in " + d.language + " (translate on FDA request)"], ["needed", "Translation needed"]], d.translation_basis ?? (d.has_english_translation ? "attached" : "needed"))}</select></label>` : ""}
    ${coa ? `<h4>Spec-limit checks · lot ${esc(coa.lot_number)}</h4><table class="compact"><tbody>${(coa.values ?? []).map((v) => { const sp = specs.find((x) => x.id === v.spec_id); return `<tr><td>${esc(v.parameter)}</td><td><strong class="${v.result === "oos" ? "oos" : ""}">${esc(v.value)}${v.unit ? " " + esc(v.unit) : ""}</strong></td><td class="muted small">${sp ? esc(specText(sp)) : ""}</td><td>${v.result === "oos" ? badge("critical", "Fail") : badge("ok", "Pass")}</td></tr>`; }).join("")}</tbody></table>`
      : d.doc_type === "COA / lab results" ? `<p class="small muted">No results recorded from this COA yet. ${canEdit() ? `<button class="link" data-goto="verify" data-coa="1">Record its results</button>` : ""}</p>` : ""}
    ${canEdit() ? `<div class="actions v-actions"><button class="link void-link" data-void="supplier_documents" data-id="${esc(d.id)}" data-what="${esc(d.doc_type)}">Void document</button>${d.has_english_translation ? "" : linkBtn(`#/suppliers/${d.supplier_id}/documents?translate=${d.id}`, "Add English translation")}
      ${AM_QI && d.review_status !== "rejected" ? `<button class="primary" data-qirev="${esc(d.id)}">${d.reviewed_by ? "Re-confirm QI review" : "QI: mark reviewed"}</button><button data-qirej="${esc(d.id)}">Reject</button>` : !AM_QI ? `<span class="muted small">A Qualified Individual signs off documents.</span>` : ""}</div>` : ""}`;
}
async function paintViewer(D, l, box) {
  const id = $(".v-pick", box).value, d = D.docs.find((x) => x.id === id); if (!d) return;
  $(".v-facts", box).innerHTML = docFacts(D, l, d);
  const file = $(".v-file", box);
  file.innerHTML = `<div class="v-placeholder">Loading preview…</div>`;
  const { data, error } = await sb.storage.from("fsvp-documents").createSignedUrl(d.file_path, 300);
  if (error || !data?.signedUrl) { file.innerHTML = `<div class="v-placeholder"><strong>${esc(d.doc_type)}</strong><span>Preview not available${error ? ` — ${esc(error.message)}` : ""}</span></div>`; return; }
  const url = data.signedUrl;
  file.innerHTML = /\.(png|jpe?g|gif|webp)$/i.test(d.file_path) ? `<img src="${esc(url)}" alt="${esc(d.doc_type)}">` : /\.pdf$/i.test(d.file_path) ? `<iframe src="${esc(url)}" title="${esc(d.doc_type)}"></iframe>` : `<div class="v-placeholder"><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open file ↗</a></div>`;
  wireFacts(D, l, box);
}
function wireFacts(D, l, box) {
  $$("[data-qirev]", box).forEach((b) => b.addEventListener("click", async () => {
    await q(sb.from("supplier_documents").update({ review_status: "accepted", reviewed_by: me.email, reviewed_at: new Date().toISOString() }).eq("id", b.dataset.qirev));
    toast("Marked reviewed by QI."); refreshPair(l.id, DTAB);
  }));
  $$("[data-qirej]", box).forEach((b) => b.addEventListener("click", async () => { await reviewUpload(b.dataset.qirej, false); refreshPair(l.id, DTAB); }));
  $$("[data-goto]", box).forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.goto, b.dataset.coa ? "#coa-box" : null)));
  $$("[data-tbasis]", box).forEach((s) => s.addEventListener("change", async () => { await q(sb.from("supplier_documents").update({ translation_basis: s.value || null }).eq("id", s.dataset.tbasis)); toast("Translation status saved."); }));
}
function switchTab(tab, focusSel = null) {
  const dr = $("#pair-drawer"); if (!dr) return;
  DTAB = tab;
  $$(".dtab", dr).forEach((b) => { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-selected", String(b.dataset.tab === tab)); });
  $$(".dpanel", dr).forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  $(".dpanels", dr).scrollTop = 0;
  setPairUrl(dr.dataset.pair, tab);
  if (focusSel) { const el = $(focusSel, dr); if (el) { if (el.tagName === "DETAILS") el.open = true; el.scrollIntoView({ block: "start" }); $("input, select, textarea", el)?.focus(); } }
}
function wireWorkspace(D, l, dr) {
  $$(".dtab", dr).forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $$("[data-goto]", dr).forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.goto)));
  const paint = (box) => { if (box && !box.dataset.painted) { box.dataset.painted = "1"; paintViewer(D, l, box); } };
  $$(".viewer", dr).forEach((box) => { $(".v-pick", box).addEventListener("change", () => paintViewer(D, l, box)); if (!box.closest(".dpanel").hidden) paint(box); });
  $$(".dtab", dr).forEach((b) => b.addEventListener("click", () => paint($(`.dpanel[data-panel="${b.dataset.tab}"] .viewer`, dr))));
  $("#f-request", dr)?.addEventListener("click", () => $("#dd-request", dr)?.click());
  $("#f-verify", dr)?.addEventListener("click", () => switchTab("verify", "#vf-log"));
  $("#f-capa", dr)?.addEventListener("click", () => capaFromPair(D, l, { trigger: "manual" }));
  $("#f-broker", dr)?.addEventListener("click", () => brokerSheet(D, [l]));
  wireCompliance(D, l, dr);
}

// ----- hazard analysis -----
function hazardSection(D, l, h, rows) {
  const it = D.item[l.item_id];
  const signed = !!h?.reviewed_at;
  const others = D.hazards.filter((x) => x.id !== h?.id && x.reviewed_at && haRows(D, x).length);
  const ctl = rows.filter((r) => r.requires_control && ["importer", "customer"].includes(r.controlled_by));
  const sup = D.sup[l.supplier_id];
  const fdaRecent = D.events.filter((e) => e.supplier_id === l.supplier_id && !e.match_rejected).slice(0, 4);
  const form = !canEdit() || signed ? "" : `<form id="hz-add" class="form-grid compact-form">
      <label>Category<select name="category">${opts(Object.entries(HZ_CAT))}</select></label>
      <label>Chemical type<select name="chemical_subtype">${opts([["", "—"], ...Object.entries(HZ_SUB)])}</select></label>
      <label class="wide">Hazard<input name="hazard" required placeholder="e.g. Salmonella"></label>
      <label>Likelihood (1–5)<input type="number" name="likelihood" min="1" max="5" value="2" required></label>
      <label>Severity (1–5)<input type="number" name="severity" min="1" max="5" value="3" required></label>
      <label>SAHCODHA?<select name="sahcodha">${opts([["false", "No"], ["true", "Yes"]])}</select></label>
      <label>Needs a control?<select name="requires_control">${opts([["true", "Yes"], ["false", "No"]])}</select></label>
      <label>Who controls it?<select name="controlled_by">${opts(Object.entries(HZ_WHO))}</select></label>
      <label class="wide">Written rationale (required)<textarea name="rationale" required placeholder="Why this hazard is or isn't likely, and how it's controlled"></textarea></label>
      <div class="wide"><button type="submit">Add hazard</button></div></form>`;
  return `${!h ? `<p>No hazard analysis yet. Start from a template — the QI then checks it and signs.</p>` : ""}
    ${canEdit() && !signed ? `<div class="actions">
      <select id="hz-tpl" aria-label="Template">${opts(Object.entries(HA_TEMPLATES).map(([k, v]) => [k, v.label]), guessTemplate(it))}</select><button id="hz-apply" class="primary">${rows.length ? "Add template hazards" : "Fill from template"}</button>
      ${others.length ? `<select id="hz-dup" aria-label="Copy from">${opts([["", "Copy from another signed item…"], ...others.map((x) => [x.id, `${x.product ?? ""} — ${D.sup[x.supplier_id]?.name ?? ""}`])])}</select>` : ""}</div>` : ""}
    ${h ? `<div class="form-grid compact-form">
      <label>Prepared by<select id="hz-source" ${signed || !canEdit() ? "disabled" : ""}>${opts([["in_house", "Our QI did this analysis"], ["relied_upon", "We rely on the supplier's / a third party's analysis"]], h.source)}</select></label>
      ${h.source === "relied_upon" ? `<label>Whose analysis?<input id="hz-party" value="${esc(h.relied_on_party ?? "")}" ${signed || !canEdit() ? "disabled" : ""} placeholder="e.g. supplier HACCP plan v4, 2026"></label>` : ""}</div>` : ""}
    ${rows.length ? `<table class="compact hz"><thead><tr><th>Hazard</th><th>L×S</th><th>SAHCODHA</th><th>Control by</th><th>Rationale</th>${!signed && canEdit() ? "<th></th>" : ""}</tr></thead><tbody>${rows.map((r) => `<tr>
      <td><strong>${esc(r.hazard)}</strong><div class="muted small">${esc(HZ_CAT[r.category])}${r.chemical_subtype ? " · " + esc(HZ_SUB[r.chemical_subtype]) : ""}</div></td>
      <td>${r.likelihood}×${r.severity} = <strong>${r.likelihood * r.severity}</strong></td><td>${r.sahcodha ? badge("critical", "Yes") : "No"}</td>
      <td>${r.requires_control ? esc(HZ_WHO[r.controlled_by] ?? "") : "No control needed"}</td><td class="small">${esc(r.rationale)}</td>
      ${!signed && canEdit() ? `<td><button class="link void-link" data-void="hazard_rows" data-id="${esc(r.id)}" data-what="hazard “${esc(r.hazard)}”">Void</button></td>` : ""}</tr>`).join("")}</tbody></table>` : ""}
    ${ctl.length ? `<div class="banner"><div><strong>§1.507 — hazard controlled by ${ctl.some((r) => r.controlled_by === "customer") ? "our customer" : "us"}:</strong> shipment documents must state the food is "not processed to adequately reduce the presence of ${esc(ctl.map((r) => r.hazard).join(", "))}"${ctl.some((r) => r.controlled_by === "customer") ? ", and attach the customer's annual written assurance" : ""}.
      ${ctl.some((r) => r.controlled_by === "customer") ? (D.assur.some((a) => a.supplier_id === l.supplier_id && (!a.food_id || a.food_id === l.id) && a.valid_until && daysUntil(a.valid_until) >= 0) ? `<div class="small">✓ Customer assurance on file.</div>` : `<div class="small">No current customer assurance — <a href="#/suppliers/${l.supplier_id}/items?assurance=new">add it</a>.</div>`) : ""}</div></div>` : ""}
    ${h ? `<h4>Factors considered (§1.504(c))</h4><div class="chips">${HA_FACTORS.map(([k, lab]) => `<label class="check"><input type="checkbox" data-hzf="${k}" ${h.factors_considered?.[k] ? "checked" : ""} ${signed || !canEdit() ? "disabled" : ""}> ${esc(lab)}</label>`).join("")}</div>` : ""}
    ${rows.some((r) => r.requires_control && r.controlled_by === "customer") ? `<h4>Customer written assurance (§1.507)</h4>${assuranceForm(D, l)}` : ""}
    ${form}
    ${fdaRecent.length ? `<details class="small"><summary>FDA history for ${esc(sup.name)} (for the QI's review)</summary><ul>${fdaRecent.map((e) => `<li>${fmtDate(e.event_date)} · ${esc(e.source.replace(/_/g, " "))} · ${esc(e.classification ?? "")} ${esc((e.summary ?? "").slice(0, 120))}</li>`).join("")}</ul></details>` : ""}
    ${h && !signed ? (AM_QI ? `<div class="actions"><button id="hz-sign" class="primary" ${rows.length && HA_FACTORS.every(([k]) => h.factors_considered?.[k]) ? "" : "disabled"}>Sign as Qualified Individual</button><span class="muted small">Tick every factor considered, then sign. Signing locks this version.</span></div>` : `<p class="muted small">A Qualified Individual must sign this analysis before the item can be approved. ${canEdit() ? "Ask your QI to open this item and click Sign." : ""}</p>`) : ""}
    ${signed ? `<p class="muted small">Signed by ${esc(D.qi[h.reviewed_by_qi]?.full_name ?? "QI")} on ${fmtDateTime(h.reviewed_at)}.${canEdit() ? ` <button class="link" id="hz-newver">Start a new version</button>` : ""}</p>` : ""}`;
}

// ----- verification + COA -----
function verifySection(D, l) {
  const specs = itemSpecs(D, l.item_id), vs = pairVerifs(D, l), coas = pairCoas(D, l);
  const ed = canEdit();
  const defMethod = l.verification_method ?? (sahSupplier(l) ? "onsite_audit" : "");
  return `<form id="vp-form" class="form-grid compact-form">
      <label>Method<select name="verification_method" ${ed ? "" : "disabled"}>${opts([["", "— choose —"], ...Object.entries(METHOD)], defMethod)}</select></label>
      <label>How often<select name="verification_frequency" ${ed ? "" : "disabled"}>${opts([["", "— choose —"], ...Object.entries(FREQ)], l.verification_frequency ?? (sahSupplier(l) && !l.verification_frequency_months ? "annual" : ""))}</select></label>
      <label>Owner<input name="verification_owner" value="${esc(l.verification_owner ?? "")}" ${ed ? "" : "disabled"} placeholder="who does it"></label>
      <label>QI reviewer<select name="verification_reviewer_qi" ${ed ? "" : "disabled"}>${opts([["", "—"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])], l.verification_reviewer_qi)}</select></label>
      ${sahSupplier(l) ? `<p class="wide small">${badge("critical", "SAHCODHA")} controlled by the supplier — FDA's default is an <strong>annual onsite audit</strong>. Anything else needs a written justification.</p>` : ""}
      <label class="wide" id="vp-just" ${needsJustification(l, defMethod) ? "" : "hidden"}>Written adequacy justification (required)<textarea name="audit_alternative" ${ed ? "" : "disabled"} placeholder="Why this method and frequency give adequate assurance the hazard is controlled">${esc(l.audit_alternative ?? "")}</textarea></label>
      ${ed ? `<div class="wide"><button type="submit">Save plan</button></div>` : ""}</form>
    <h4>History</h4>
    ${vs.length ? `<table class="compact"><tbody>${vs.slice(0, 8).map((v) => `<tr><td>${fmtDate(v.activity_date ?? v.due_date)}</td><td>${esc(ACTIVITY[v.activity_type] ?? v.activity_type)}</td><td>${v.status === "scheduled" ? badge("muted", "Scheduled") : badge(v.result === "pass" ? "ok" : v.result === "fail" ? "critical" : "warning", v.result ?? "")}</td><td class="small">${esc(v.notes ?? "")}${v.auditor_name ? `<div class="muted">Auditor: ${esc(v.auditor_name)}${v.auditor_independent && v.auditor_no_conflict ? " · independent, no conflict" : ""}${v.audit_findings_closed ? " · findings closed" : ""}</div>` : ""}</td>
      <td>${canEdit() ? `<button class="link void-link" data-void="verification_activities" data-id="${esc(v.id)}" data-what="this verification entry">Void</button> ` : ""}${v.status !== "done" ? "" : v.qi_reviewed_at ? badge("ok", `QI ${D.qi[v.qi_reviewed_by]?.full_name ?? ""} ${fmtDate(v.qi_reviewed_at)}`) : AM_QI ? `<button data-vqi="${esc(v.id)}">QI review</button>` : badge("warning", "Needs QI review")}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No verification yet.</p>`}
    ${ed ? `<form id="vf-log" class="form-grid compact-form"><label>Date<input type="date" name="activity_date" value="${today()}" required></label>
      <label>Activity<select name="activity_type">${opts(Object.entries(ACTIVITY), l.verification_method ?? "records_review")}</select></label>
      <label>Result<select name="result">${opts([["pass", "Pass"], ["conditional", "Conditional"], ["fail", "Fail"]])}</select></label>
      <label>Performed by<input name="performed_by" value="${esc(me.email)}"></label>
      <fieldset class="wide" id="vf-audit"><legend>Qualified auditor checklist (§1.506(e))</legend>
        <div class="form-grid compact-form"><label>Auditor name / firm<input name="auditor_name"></label><label>Qualifications<input name="auditor_qualifications" placeholder="e.g. GFSI-approved auditor, SQF"></label></div>
        <label class="check"><input type="checkbox" name="auditor_independent"> Independent — not the supplier auditing itself</label>
        <label class="check"><input type="checkbox" name="auditor_no_conflict"> No financial conflict of interest</label>
        <label class="check"><input type="checkbox" name="audit_scope_fda"> Scope covers FDA food safety requirements for this food</label>
        <label class="check"><input type="checkbox" name="audit_findings_closed"> Audit findings closed or tracked in a CAPA</label></fieldset>
      <label class="wide">Notes<input name="notes"></label><div class="wide actions"><button type="submit">Log result</button><button type="button" id="vf-request">Request COA / renewal from supplier</button></div></form>` : ""}
    <h4>Specification limits</h4>
    ${specs.length ? `<table class="compact"><tbody>${specs.map((sp) => `<tr><td><strong>${esc(sp.parameter)}</strong></td><td>${esc(specText(sp))}</td><td class="muted small">${esc([sp.method, sp.citation].filter(Boolean).join(" · "))}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No spec limits yet. Add them so COAs are checked automatically.</p>`}
    ${ed ? `<details class="small"><summary>+ Add a spec limit</summary><form id="sp-form" class="form-grid compact-form">
      <label>Parameter<input name="parameter" required placeholder="e.g. Moisture, Salmonella, Aflatoxin"></label>
      <label>Type<select name="kind">${opts([["max", "Maximum"], ["min", "Minimum"], ["range", "Range"], ["pass_fail", "Pass / fail (e.g. Negative)"], ["text", "Statement (e.g. 21 CFR citation)"]])}</select></label>
      <label>Min<input name="min_value" type="number" step="any"></label><label>Max<input name="max_value" type="number" step="any"></label>
      <label>Unit<input name="unit" placeholder="%, ppb, cfu/g"></label><label>Expected result<input name="expected" placeholder="e.g. Negative in 25 g"></label>
      <label>Test method<input name="method"></label><label>Regulation / citation<input name="citation" placeholder="e.g. 21 CFR 177.1520"></label>
      <div class="wide"><button type="submit">Add spec</button><span class="muted small"> Changing specs flags every supplier of this item for reevaluation.</span></div></form></details>` : ""}
    <h4>COA results</h4>
    ${coas.length ? `<table class="compact"><tbody>${coas.slice(0, 8).map((c) => `<tr><td>Lot <strong>${esc(c.lot_number)}</strong><div class="muted small">${fmtDate(c.test_date)} · ${esc(c.lab_name ?? "")}</div></td><td>${c.status === "oos" ? badge("critical", "Out of spec") : badge("ok", "Pass")}</td>
      <td class="small">${(c.values ?? []).map((v) => `<span class="${v.result === "oos" ? "oos" : ""}">${esc(v.parameter)}: ${esc(v.value)}${esc(v.unit ? " " + v.unit : "")}</span>`).join(" · ")}${c.test_type || c.sample_count ? `<div class="muted">${esc([c.test_type, c.sample_count ? `${c.sample_count} samples` : "", c.sample_date ? `sampled ${fmtDate(c.sample_date)}` : "", c.report_date ? `report ${fmtDate(c.report_date)}` : ""].filter(Boolean).join(" · "))}</div>` : ""}</td>
      <td>${canEdit() ? `<button class="link void-link" data-void="coa_results" data-id="${esc(c.id)}" data-what="COA lot ${esc(c.lot_number)}">Void</button> ` : ""}${c.qi_reviewed_at ? badge("ok", "QI reviewed") : AM_QI ? `<button data-cqi="${esc(c.id)}">QI review</button>` : badge("warning", "Needs QI review")}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No COAs recorded.</p>`}
    ${ed && specs.length ? `<details class="small" id="coa-box"><summary>+ Record a COA</summary><form id="coa-form" class="form-grid compact-form">
      <label class="wide">COA file (optional)<input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg"></label>
      <label class="wide">Or paste the COA text — the app fills the fields for you<textarea id="coa-text" rows="3" placeholder="Paste text copied from the COA PDF"></textarea></label>
      <label>Lot number<input name="lot_number" required></label><label>Test date<input type="date" name="test_date"></label><label>Lab<input name="lab_name"></label>
      <label>Test type<input name="test_type" placeholder="e.g. Microbiology, mycotoxin"></label><label>Number of samples<input type="number" min="1" name="sample_count"></label><label>Sample date<input type="date" name="sample_date"></label><label>Report date<input type="date" name="report_date"></label>
      ${specs.map((sp) => `<label>${esc(sp.parameter)} <span class="muted small">(${esc(specText(sp))})</span><input name="v_${esc(sp.id)}" data-spec="${esc(sp.id)}" ${sp.kind === "pass_fail" || sp.kind === "text" ? 'placeholder="e.g. Negative"' : 'type="number" step="any"'}><span class="coa-res small" data-res="${esc(sp.id)}"></span></label>`).join("")}
      <div class="wide"><button type="submit" class="primary">Save COA</button></div></form></details>` : ""}`;
}
const specText = (sp) => sp.kind === "max" ? `≤ ${sp.max_value} ${sp.unit ?? ""}` : sp.kind === "min" ? `≥ ${sp.min_value} ${sp.unit ?? ""}` : sp.kind === "range" ? `${sp.min_value}–${sp.max_value} ${sp.unit ?? ""}` : sp.expected ?? sp.citation ?? "";
function specResult(sp, raw) {
  if (raw == null || raw === "") return null;
  if (sp.kind === "pass_fail" || sp.kind === "text") {
    const v = String(raw).trim().toLowerCase(), exp = String(sp.expected ?? "negative").trim().toLowerCase();
    if (/^(pass|conform|compl|ok|absent|not detected|nd)/.test(v)) return "pass";
    return v === exp || v.startsWith(exp.split(" ")[0]) ? "pass" : "oos";
  }
  const n = Number(raw); if (Number.isNaN(n)) return "oos";
  if (sp.kind === "max") return n <= Number(sp.max_value) ? "pass" : "oos";
  if (sp.kind === "min") return n >= Number(sp.min_value) ? "pass" : "oos";
  return n >= Number(sp.min_value) && n <= Number(sp.max_value) ? "pass" : "oos";
}
// Pull lot, date, lab and results out of pasted COA text.
function parseCoa(text, specs) {
  const out = {}, t = text.replace(/\r/g, "");
  const grab = (re) => (re.exec(t) || [])[1]?.trim();
  out.lot_number = grab(/(?:lot|batch)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9][\w\-\/]{1,30})/i);
  const d = grab(/(?:test(?:ing)?|analysis|report|date)\s*(?:date)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i);
  if (d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d) || null; if (m) out.test_date = d; else { const [a, b, c] = d.split(/[\/.\-]/); const y = c.length === 2 ? "20" + c : c; out.test_date = `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`; } }
  out.lab_name = grab(/(?:laboratory|lab)\s*(?:name)?\s*[:\-]\s*([^\n]{3,60})/i);
  out.values = {};
  for (const sp of specs) {
    const name = sp.parameter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`${name}[^\\n\\d<>A-Za-z]*(?:[^\\n]*?)\\s(<\\s*\\d+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?|negative|positive|absent|present|not detected|nd|pass|fail|conforms?)`, "i").exec(t);
    if (m) out.values[sp.id] = m[1].replace(",", ".").replace(/^<\s*/, "");
  }
  return out;
}

// ----- reevaluation -----
function reevalSection(D, l, h) {
  const evs = D.evals.filter((e) => e.food_id === l.id).sort((a, b) => String(b.signed_at ?? b.created_at).localeCompare(String(a.signed_at ?? a.created_at)));
  const draft = evs.find((e) => !e.signed_at);
  const first = !evs.some((e) => e.signed_at);
  const n = l.next_evaluation_due ? daysUntil(l.next_evaluation_due) : null;
  return `${l.next_evaluation_due ? `<p class="big-count ${n < 0 ? "bad" : n <= 30 ? "warn" : ""}">${n < 0 ? `${-n} days overdue` : `${n} days left`}<span class="muted small"> · due ${fmtDate(l.next_evaluation_due)} (3 years from the last QI signature)</span></p>` : `<p class="muted">Not approved yet. The 3-year clock starts when a QI signs the first evaluation.</p>`}
    ${!h?.reviewed_at ? `<p class="small">${badge("warning", "First")} the hazard analysis must be signed by a QI.</p>` : ""}
    ${canEdit() && h?.reviewed_at ? `<form id="ev-form" class="form-grid compact-form">
      <input type="hidden" name="is_reevaluation" value="${first ? "false" : "true"}">
      ${first ? "" : `<label class="wide">Why now?<input name="trigger_reason" value="${esc(l.reevaluation_required ? l.reevaluation_reason ?? "" : n != null && n <= 90 ? "Scheduled 3-year reevaluation" : "")}"></label>
      <label>Did any risk factors change?<select name="risk_factors_changed" required>${opts([["", "— answer —"], ["false", "No"], ["true", "Yes"]])}</select></label>
      <label>Did the verification method or frequency change?<select name="verification_updated" required>${opts([["", "— answer —"], ["false", "No"], ["true", "Yes"]])}</select></label>
      <label class="wide">What changed in the risk factors?<textarea name="risk_factors_notes"></textarea></label>
      <label class="wide">Verification changes<textarea name="verification_update_notes"></textarea></label>`}
      <label class="wide">Supplier's food safety procedures & practices<textarea name="supplier_procedures_review" placeholder="HACCP / preventive controls, kill steps, sanitation">${esc(D.sup[l.supplier_id]?.food_safety_controls ?? "")}</textarea></label>
      <label class="wide">Audit & test track record<textarea name="track_record_review">${esc(`${pairVerifs(D, l).filter((v) => v.status === "done").length} verifications on file; ${pairCoas(D, l).length} COAs, ${pairCoas(D, l).filter((c) => c.status === "oos").length} out of spec`)}</textarea></label>
      <label class="wide">Storage & transport practices<textarea name="storage_transport_review"></textarea></label>
      <label class="wide">FDA status: registration, warning letters, import alerts, recalls, 801(q)<textarea name="fda_status_review">${esc(fdaStatusLine(D, l))}</textarea></label>
      <label class="wide">Supplier performance & FDA compliance history reviewed<textarea name="compliance_history_review" placeholder="e.g. FDA scorecard ${esc(String(supplierScore(D.sup[l.supplier_id], D.events, D.links).score))}%; no recalls or warning letters; 2 COAs in spec">${esc(draft?.compliance_history_review ?? "")}</textarea></label>
      <label>Decision<select name="conclusion">${opts([["approved", "Approve"], ["conditional", "Approve with conditions"], ["rejected", "Do not approve"]])}</select></label>
      <label class="wide">Notes / conditions<textarea name="notes"></textarea></label>
      <div class="wide actions">${AM_QI ? `<button type="submit" name="sign" value="1" class="primary">Sign as Qualified Individual</button>` : ""}<button type="submit" name="sign" value="0">Save draft for QI</button></div>
      ${AM_QI ? "" : `<p class="wide muted small">Only a Qualified Individual can sign. Signing sets the 3-year clock and the item's status.</p>`}</form>` : ""}
    <h4>History (signed evaluations can't be changed)</h4>
    ${evs.length ? `<table class="compact"><tbody>${evs.map((e) => `<tr><td>${e.signed_at ? fmtDate(e.signed_at) : fmtDate(e.evaluation_date)}</td><td>${e.is_reevaluation ? "Reevaluation" : "Initial evaluation"}${e.trigger_reason ? `<div class="muted small">${esc(e.trigger_reason)}</div>` : ""}</td>
      <td>${badge(e.conclusion === "approved" ? "ok" : e.conclusion === "rejected" ? "critical" : "warning", e.conclusion)}</td>
      <td class="small">${e.is_reevaluation ? `Risk changed: ${e.risk_factors_changed ? "Yes" : "No"} · Verification changed: ${e.verification_updated ? "Yes" : "No"}` : ""}</td>
      <td>${e.signed_at ? `🔒 ${esc(D.qi[e.signed_by_qi]?.full_name ?? e.signature_name ?? "QI")}` : AM_QI ? `<button data-evsign="${esc(e.id)}">Sign</button>` : badge("warning", "Unsigned")}${canEdit() ? ` <button class="link void-link" data-void="fsvp_evaluations" data-id="${esc(e.id)}" data-what="this ${e.signed_at ? "signed " : "draft "}evaluation">Void</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No evaluations yet.</p>`}`;
}

// ----- documents -----
function docsSection(D, l, docs) {
  const facility = D.docs.filter((d) => d.supplier_id === l.supplier_id && !d.food_id && d.doc_status === "current" && !docCovers(D, d, l));
  const fname = (d) => d.file_path?.split("/").pop()?.replace(/^\d+-/, "") ?? d.doc_type;
  const ed = canEdit();
  return `${docs.length ? `<table class="compact"><tbody>${docs.map((d) => `<tr><td><strong>${esc(d.doc_type)}</strong><div class="muted small">${esc(fname(d))}${d.food_id ? "" : " · facility-wide"}${d.audit_scheme ? ` · ${esc(d.audit_scheme)}${d.audit_score ? " " + esc(d.audit_score) : ""}` : ""}</div></td>
      <td>${esc(d.language ?? "")} ${d.has_english_translation ? "" : badge("warning", "Needs English")}</td><td>${dueBadge(d.expires_on)}</td>
      <td class="muted small">Keep until ${fmtDate(d.retain_until ?? addYears(2, d.expires_on ?? d.uploaded_at))}</td>
      <td class="actions"><button data-dopen="${esc(d.file_path)}">Open</button>${ed ? `<button class="link void-link" data-void="supplier_documents" data-id="${esc(d.id)}" data-what="${esc(d.doc_type)}">Void</button>` : ""}${ed && !d.has_english_translation ? linkBtn(`#/suppliers/${d.supplier_id}/documents?translate=${d.id}`, "Add English") : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No documents yet.</p>`}
    ${ed ? `<details class="small"><summary>+ Upload a document for this item</summary><form id="dd-form" class="form-grid compact-form">
      <label>Type<select name="doc_type">${opts(DOC_TYPES.map((t) => [t, t]), "COA / lab results")}</select></label>
      <label>Applies to<select name="scope">${opts([["pair", "Only this item"], ["facility", "Whole facility (all items from this supplier)"]])}</select></label>
      <label>Language<select name="language">${opts(LANGS.map((x) => [x, x]), "English")}</select></label>
      <label>Expires<input type="date" name="expires_on"></label>
      <label>Audit scheme<select name="audit_scheme">${opts([["", "—"], ...GFSI.map((x) => [x, x])])}</select></label><label>Audit grade / score<input name="audit_score" placeholder="e.g. AA, 96%"></label>
      <label class="wide">File<input type="file" name="file" required></label>
      <div class="wide"><button type="submit">Upload</button></div></form></details>
    ${facility.length ? `<details class="small"><summary>Link a facility document to this item</summary><form id="dp-form" class="actions"><select name="document_id">${opts(facility.map((d) => [d.id, `${d.doc_type} — ${fname(d)}`]))}</select><button type="submit">Link</button></form></details>` : ""}
    <div class="actions"><button id="dd-request">Request a document from the supplier</button></div>` : ""}
    <p class="muted small">FDA records rule (§1.510): English or an English translation, available within 24 hours, kept at least 2 years after use. Nothing here can be deleted.</p>`;
}

// ----- ingredients / allergens / label -----
const normAllergens = (a) => (a ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
function labelCheck(D, l) {
  const it = D.item[l.item_id]; const issues = [];
  if (!it) return { issues, it };
  const ours = normAllergens(it.allergens), theirs = normAllergens(l.supplier_allergens);
  const text = `${it.ingredient_statement ?? ""} ${it.allergen_statement ?? ""}`.toLowerCase();
  if (l.supplier_allergens) {
    for (const a of theirs) if (!ours.includes(a)) issues.push(`Supplier declares ${a}, but our item record doesn't list it`);
    for (const a of ours) if (!theirs.includes(a)) issues.push(`Our item lists ${a}, but the supplier's declaration doesn't`);
  }
  for (const a of ours) if (it.allergen_statement && !text.includes(a.replace(/s$/, ""))) issues.push(`${a} isn't in our label's "Contains" statement`);
  if (l.supplier_ingredient_statement && it.ingredient_statement && norm(l.supplier_ingredient_statement) !== norm(it.ingredient_statement)) issues.push("Supplier's ingredient statement differs from ours");
  return { issues, it, ours, theirs };
}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function labelSection(D, l, lc) {
  const it = lc.it; if (!it) return `<p class="muted">No item record.</p>`;
  const ed = canEdit();
  return `${lc.issues.length ? `<div class="banner"><div><strong>Check before release:</strong><ul>${lc.issues.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>` : ""}
    <div class="two-col small"><div><h4>Our item / label</h4><p><strong>Ingredients:</strong> ${esc(it.ingredient_statement ?? "—")}</p><p><strong>Allergens:</strong> ${esc(normAllergens(it.allergens).join(", ") || "none listed")}</p><p><strong>Contains statement:</strong> ${esc(it.allergen_statement ?? "—")}</p><a href="#/items/${it.id}">Edit item</a></div>
    <div><h4>Supplier's declaration</h4>${ed ? `<form id="lb-form" class="form-grid compact-form one-col">
      <label>Ingredient statement<textarea name="supplier_ingredient_statement">${esc(l.supplier_ingredient_statement ?? "")}</textarea></label>
      <fieldset class="chips">${MAJOR_ALLERGENS.map((a) => `<label class="check"><input type="checkbox" name="al" value="${a}" ${normAllergens(l.supplier_allergens).includes(a) ? "checked" : ""}> ${a}</label>`).join("")}</fieldset>
      <label>Declared on<input type="date" name="supplier_declared_at" value="${esc(l.supplier_declared_at ?? today())}"></label>
      <button type="submit">Save declaration</button><p class="muted small">A change here flags this item for reevaluation.</p></form>`
      : `<p>${esc(l.supplier_ingredient_statement ?? "—")}</p><p>${esc(normAllergens(l.supplier_allergens).join(", ") || "—")}</p>`}</div></div>`;
}

// ----- CAPA -----
function capaSection(D, l, capas) {
  const lots = D.lotHolds.filter((x) => x.food_id === l.id);
  return `${capas.length ? `<table class="compact"><tbody>${capas.map((c) => `<tr class="click" data-href="#/capas/${c.id}"><td><a href="#/capas/${c.id}">${esc(c.issue)}</a><div class="muted small">${esc(CAPA_TRIGGER[c.trigger_ref] ?? SOURCE[c.source_type] ?? "")} · opened ${fmtDate(c.opened_on)}${c.food_id ? "" : " · whole supplier"}</div></td><td>${badge(c.severity === "critical" ? "critical" : c.severity === "minor" ? "muted" : "warning", SEVERITY[c.severity] ?? "")}</td><td>${badge(capaTone(c), CAPA_STATUS[c.status])}</td><td>${canEdit() ? `<button class="link void-link" data-void="corrective_actions" data-id="${esc(c.id)}" data-what="this CAPA">Void</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No CAPAs.</p>`}
    ${lots.length ? `<h4>Lot holds</h4><table class="compact"><tbody>${lots.map((x) => `<tr><td>Lot <strong>${esc(x.lot_number)}</strong><div class="muted small">${esc(x.reason)}</div></td><td>${x.status === "on_hold" ? badge("hold", "On hold") : badge("ok", "Released " + fmtDate(x.released_at))}</td>
      <td>${x.status === "on_hold" && AM_QI ? `<button data-lotrel="${esc(x.id)}">Release</button>` : ""}</td></tr>`).join("")}</tbody></table>` : ""}
    ${canEdit() ? `<div class="actions"><button id="d-lothold">Hold a lot</button></div>` : ""}`;
}

// ----- supplier registration / agent / change log -----
function supplierSection(D, s) {
  const ch = D.changes.filter((c) => c.supplier_id === s.id);
  const ed = canEdit();
  const dis = ed ? "" : "disabled";
  return `<form id="ffr-form" class="form-grid compact-form">
      <label>FDA food facility registration<select name="ffr_status" ${dis}>${opts([["", "— choose —"], ...Object.entries(FFR)], s.ffr_status)}</select></label>
      <label>Registration number<input name="ffr_number" value="${esc(s.ffr_number ?? "")}" ${dis}></label>
      <label>Last renewed<input type="date" name="ffr_renewed_on" value="${esc(s.ffr_renewed_on ?? "")}" ${dis}></label>
      <label>FEI<input value="${esc(s.fei_number ?? "")}" disabled></label>
      <label>U.S. agent<input name="us_agent_name" value="${esc(s.us_agent_name ?? "")}" ${dis}></label>
      <label>U.S. agent email<input type="email" name="us_agent_email" value="${esc(s.us_agent_email ?? "")}" ${dis}></label>
      <label>U.S. agent phone<input name="us_agent_phone" value="${esc(s.us_agent_phone ?? "")}" ${dis}></label>
      <label>FSVP importer of record<input name="fsvp_importer_name" value="${esc(s.fsvp_importer_name ?? "")}" ${dis} placeholder="usually us"></label>
      <label>Importer DUNS<input name="fsvp_importer_duns" value="${esc(s.fsvp_importer_duns ?? "")}" ${dis}></label>
      <label class="wide">Supplier's food safety controls (HACCP / preventive controls, kill steps, testing)<textarea name="food_safety_controls" ${dis}>${esc(s.food_safety_controls ?? "")}</textarea></label>
      ${ed ? `<div class="wide"><button type="submit">Save</button></div>` : ""}</form>
    <p class="muted small">Registrations are renewed Oct 1 – Dec 31 of every even-numbered year. FDA doesn't publish registration status, so confirm it with the supplier or their U.S. agent. <a href="${s.fei_number ? fdaProfile(s.fei_number) : "https://datadashboard.fda.gov/oii/index.htm"}" target="_blank" rel="noopener">FDA firm profile ↗</a></p>
    <h4>Supplier changes</h4>
    ${ch.length ? `<ul class="small">${ch.map((c) => `<li>${fmtDate(c.effective_date ?? c.created_at)} · <strong>${esc(c.change_type)}</strong> — ${esc(c.description)}</li>`).join("")}</ul>` : `<p class="muted small">None logged.</p>`}
    ${ed ? `<form id="chg-form" class="form-grid compact-form"><label>Change<select name="change_type">${opts([["facility", "Facility / plant"], ["ownership", "Ownership"], ["process", "Process"], ["formulation", "Formulation / ingredients"], ["other", "Other"]])}</select></label>
      <label>Effective<input type="date" name="effective_date"></label><label class="wide">What changed?<input name="description" required></label>
      <div class="wide"><button type="submit">Log change</button><span class="muted small"> Logging a change flags every item from this supplier for reevaluation.</span></div></form>` : ""}`;
}

// ----- sourcing -----
function sourcingSection(D, l) {
  const ed = canEdit();
  return `<form id="src-form" class="form-grid compact-form">
      <label>This supplier is<select name="sourcing_role" ${ed ? "" : "disabled"}>${opts(Object.entries(SOURCING), l.sourcing_role)}</select></label>
      <label>Lead time (days)<input type="number" min="0" name="lead_time_days" value="${esc(l.lead_time_days ?? "")}" ${ed ? "" : "disabled"}></label>
      <label class="wide">Capacity / volume notes<input name="capacity_notes" value="${esc(l.capacity_notes ?? "")}" ${ed ? "" : "disabled"}></label>
      ${ed ? `<div class="wide"><button type="submit">Save</button></div>` : ""}</form>
    <div class="actions">${linkBtn(`#/fsvp/compare?item=${l.item_id}`, "Compare suppliers for this item", "primary")}${ed ? `<button id="src-add">+ Add a backup supplier</button>` : ""}</div>`;
}

// ---------- wiring ----------
function wireDrawer(D, l, dr) {
  const s = D.sup[l.supplier_id], it = D.item[l.item_id];
  const done = (msg, sec) => { toast(msg); refreshPair(l.id, sec); };
  const run = async (fn) => { try { await fn(); } catch (e) { console.error(e); } };
  $("#d-close", dr).addEventListener("click", () => { closeDrawer(); setPairUrl(null); });
  $$("tr[data-href]", dr).forEach((tr) => tr.addEventListener("click", (e) => { if (e.target.tagName !== "A") go(tr.dataset.href); }));
  $("#rd-date", dr)?.addEventListener("change", () => openPair(l.id, null, D));
  const hold = async () => {
    const why = await askText(`Why put ${it?.code ?? "this item"} from ${s.name} on hold?`); if (why === null) return;
    await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: why || "Hold placed", hold_scope: "pair" }).eq("id", l.id));
    done("Item on hold.", "capa");
  };
  $("#d-hold", dr)?.addEventListener("click", () => run(hold));
  $("#d-release", dr)?.addEventListener("click", () => run(async () => {
    if (!AM_QI) return toast("Only a Qualified Individual can release a hold, after the CAPA is signed off.", 6000);
    const closing = D.cas.some((c) => c.supplier_id === l.supplier_id && (!c.food_id || c.food_id === l.id) && c.approved_at && c.effectiveness_verified && (c.containment ?? "").trim() && (!l.held_at || c.approved_at >= l.held_at));
    if (!closing) { const open = pairCapas(D, l).find((c) => c.status !== "closed"); toast(open ? "This hold is locked until its CAPA is signed off by a QI. Opening the CAPA…" : "This hold is locked until a CAPA is opened, contained and signed off by a QI.", 6000); if (open) { closeDrawer(); go(`#/capas/${open.id}`); } return; }
    if (l.hold_scope === "facility") { const n = await q(sb.rpc("release_facility_hold", { p_supplier: l.supplier_id })); return done(`Released ${plural(n, "item")} from the supplier-wide hold.`); }
    const to = await askChoice("Release the hold and set this item to:", [[l.status_before_hold && l.status_before_hold !== "pending" ? l.status_before_hold : "approved", LINK_STATUS[l.status_before_hold && l.status_before_hold !== "pending" ? l.status_before_hold : "approved"]], ["conditional", "Conditional"], ["pending", "Pending"], ["", "Cancel"]]);
    if (!to) return;
    await q(sb.from("supplier_foods").update({ link_status: to, hold_reason: null, hold_scope: null, status_before_hold: null }).eq("id", l.id));
    done("Hold released.");
  }));
  $("#d-cascade", dr)?.addEventListener("click", () => run(async () => {
    const why = await askText(`Hold EVERY item from ${s.name}? Give the reason (e.g. failed plant audit).`); if (!why) return;
    const n = await q(sb.rpc("cascade_hold", { p_link: l.id, p_reason: why }));
    done(`${plural(n, "item")} from ${s.name} put on hold.`);
  }));
  const reeval = async (why) => {
    why ??= await askText("Why is an immediate reevaluation needed?"); if (!why) return;
    await q(sb.from("supplier_foods").update({ reevaluation_required: true, reevaluation_reason: why, reevaluation_since: l.reevaluation_required ? l.reevaluation_since : new Date().toISOString() }).eq("id", l.id));
    done("Reevaluation flagged.", "reeval");
  };
  $("#d-reeval", dr)?.addEventListener("click", () => run(() => reeval()));
  $("#d-capa", dr)?.addEventListener("click", () => capaFromPair(D, l, { trigger: "manual" }));
  $("#d-capa2", dr)?.addEventListener("click", () => capaFromPair(D, l, { trigger: "manual" }));
  $("#d-clone", dr)?.addEventListener("click", () => linkProductModal(D, { clone: l }));
  $$("[data-fda]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    const A = openFdaAlerts(D, l), title = A.map((a) => a.title).join("; ");
    const ack = async (note) => { for (const a of A) await q(sb.from("alerts").update({ status: "acknowledged", acknowledged_by: me.email, acknowledged_at: new Date().toISOString(), resolution_notes: note }).eq("id", a.id)); };
    if (b.dataset.fda === "reeval") { await ack(`Reevaluation triggered for ${D.linkName(l)}`); return reeval("New FDA activity: " + title); }
    if (b.dataset.fda === "hold") { await ack(`Hold placed on ${D.linkName(l)}`); return hold(); }
    if (b.dataset.fda === "capa") { await ack(`CAPA opened for ${D.linkName(l)}`); return capaFromPair(D, l, { trigger: "fda_alert", issue: title, alert: A[0]?.id }); }
    const note = await askText("Reviewed — why is no action needed? (kept with the record)"); if (note === null) return;
    await ack(note || "Reviewed, no action needed"); done("Marked reviewed.");
  })));

  // hazards
  const ensureHA = async (extra = {}) => {
    const h = pairHA(D, l);
    if (h && !h.reviewed_at) return h;
    const [nh] = await q(sb.from("hazard_analyses").insert({ supplier_id: l.supplier_id, food_id: l.id, item_id: l.item_id, product: D.linkName(l), analysis_date: today(), prepared_by: me.email, source: h?.source ?? "in_house", relied_on_party: h?.relied_on_party ?? null, ...extra }).select());
    D.hazards.unshift(nh);
    return nh;
  };
  const addRows = async (h, list) => {
    const base = haRows(D, h).length;
    for (const [i, r] of list.entries()) await q(sb.from("hazard_rows").insert({ hazard_analysis_id: h.id, category: r.category, chemical_subtype: r.chemical_subtype || null, hazard: r.hazard, likelihood: +r.likelihood, severity: +r.severity, sahcodha: !!r.sahcodha, requires_control: !!r.requires_control, controlled_by: r.requires_control ? r.controlled_by : null, rationale: r.rationale, sort: base + i }));
    await syncPairFromHazards(D, l, h);
  };
  $("#hz-apply", dr)?.addEventListener("click", () => run(async () => {
    const key = $("#hz-tpl", dr).value, h = await ensureHA({ template: key });
    const have = new Set(haRows(D, h).map((r) => r.hazard.toLowerCase()));
    await addRows(h, HA_TEMPLATES[key].rows.filter((r) => !have.has(r[2].toLowerCase())).map(([category, chemical_subtype, hazard, likelihood, severity, sahcodha, requires_control, controlled_by, rationale]) => ({ category, chemical_subtype, hazard, likelihood, severity, sahcodha, requires_control, controlled_by, rationale })));
    done("Template hazards added. Review them, then the QI signs.", "hazards");
  }));
  $("#hz-dup", dr)?.addEventListener("change", (e) => run(async () => {
    const src = D.hazards.find((x) => x.id === e.target.value); if (!src) return;
    const h = await ensureHA({ source: src.source, relied_on_party: src.relied_on_party });
    await addRows(h, haRows(D, src).map((r) => ({ ...r })));
    done("Hazards copied. Review them for this supplier, then the QI signs.", "hazards");
  }));
  $("#hz-add", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const d = formData(e.target);
    if (d.category !== "chemical") d.chemical_subtype = null;
    const h = await ensureHA();
    await addRows(h, [{ ...d, sahcodha: d.sahcodha === "true", requires_control: d.requires_control === "true" }]);
    done("Hazard added.", "hazards");
  }));
  $$("[data-hzarch]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    await q(sb.from("hazard_rows").update({ archived_at: new Date().toISOString() }).eq("id", b.dataset.hzarch));
    await syncPairFromHazards(D, l, pairHA(D, l));
    done("Removed from this analysis (kept in the audit trail).", "hazards");
  })));
  $("#hz-source", dr)?.addEventListener("change", (e) => run(async () => { await q(sb.from("hazard_analyses").update({ source: e.target.value }).eq("id", pairHA(D, l).id)); done("Saved.", "hazards"); }));
  $("#hz-party", dr)?.addEventListener("change", (e) => run(async () => { await q(sb.from("hazard_analyses").update({ relied_on_party: e.target.value }).eq("id", pairHA(D, l).id)); toast("Saved."); }));
  $("#hz-sign", dr)?.addEventListener("click", () => run(async () => {
    const h = pairHA(D, l);
    if (h.source === "relied_upon" && !h.relied_on_party) return toast("Say whose hazard analysis you're relying on first.");
    if (!(await askYes(`Sign this hazard analysis (${haRows(D, h).length} hazards) as Qualified Individual? It will be locked.`))) return;
    await q(sb.from("hazard_analyses").update({ reviewed_at: new Date().toISOString() }).eq("id", h.id));
    done("Hazard analysis signed. Next: evaluate and approve the item.", "reeval");
  }));
  $("#hz-newver", dr)?.addEventListener("click", () => run(async () => {
    const old = pairHA(D, l);
    const [nh] = await q(sb.from("hazard_analyses").insert({ supplier_id: l.supplier_id, food_id: l.id, item_id: l.item_id, product: D.linkName(l), analysis_date: today(), prepared_by: me.email, source: old.source, relied_on_party: old.relied_on_party, notes: "New version of the hazard analysis signed " + fmtDate(old.reviewed_at) }).select());
    D.hazards.unshift(nh);
    await addRows(nh, haRows(D, old).map((r) => ({ ...r })));
    done("New draft version started from the signed one.", "hazards");
  }));

  // verification plan
  const vp = $("#vp-form", dr);
  if (vp) {
    const toggle = () => { $("#vp-just", dr).hidden = !needsJustification(l, vp.verification_method.value, vp.verification_frequency.value); };
    vp.verification_method.addEventListener("change", toggle); vp.verification_frequency.addEventListener("change", toggle);
    vp.addEventListener("submit", (e) => run(async () => {
      e.preventDefault(); const d = formData(vp);
      // Back on an annual onsite audit: drop the old justification, or it keeps switching the audit requirement off.
      if (!needsJustification(l, d.verification_method, d.verification_frequency)) d.audit_alternative = null;
      if (needsJustification(l, d.verification_method, d.verification_frequency) && (d.audit_alternative ?? "").length < 20) return toast("Write the adequacy justification (at least a sentence) — required for a SAHCODHA hazard without an annual onsite audit.", 7000);
      await q(sb.from("supplier_foods").update(d).eq("id", l.id)); done("Verification plan saved.", "verify");
    }));
  }
  $("#vf-log", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const d = formData(e.target);
    for (const k of ["auditor_independent", "auditor_no_conflict", "audit_scope_fda", "audit_findings_closed"]) d[k] = !!e.target[k].checked;
    if (d.activity_type !== "onsite_audit") for (const k of ["auditor_name", "auditor_qualifications", "auditor_independent", "auditor_no_conflict", "audit_scope_fda", "audit_findings_closed"]) delete d[k];
    else if (!d.auditor_name || !d.auditor_independent || !d.auditor_no_conflict) return toast("Onsite audit: name the auditor and confirm they're independent with no conflict of interest.", 6000);
    const [v] = await q(sb.from("verification_activities").insert({ ...d, supplier_id: l.supplier_id, food_id: l.id, status: "done", qi_id: l.verification_reviewer_qi }).select());
    if (d.result === "fail") {
      const c = await askChoice("Verification failed. What now?", [["item", "Hold this item"], ["none", "Nothing yet"]]);
      if (c === "item") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: "Failed verification " + fmtDate(d.activity_date), hold_scope: "pair" }).eq("id", l.id));
      if (false) return capaFromPair(D, l, { trigger: "failed_verification", issue: `Verification failed (${ACTIVITY[d.activity_type]}, ${fmtDate(d.activity_date)})${d.notes ? ": " + d.notes : ""}`, hold: c === "item" ? "item" : "none", verification: v.id, severity: "major" });
    }
    done("Verification logged.", "verify");
  }));
  const request = (doc_type, what) => run(() => requestFromSupplier(D, s, it ?? { id: l.item_id, code: "", name: l.name }, l, { doc_type, what }));
  $("#vf-request", dr)?.addEventListener("click", () => request("COA / lab results", "the certificate of analysis (COA) for the next lot"));
  $("#dd-request", dr)?.addEventListener("click", async () => {
    const t = await askChoice("Which document?", [["Certificate (GFSI/other)", "GFSI certificate"], ["Audit report", "Audit report"], ["COA / lab results", "COA"], ["Specification", "Specification"], ["Supplier questionnaire", "Questionnaire"], ["", "Cancel"]]);
    if (t) request(t, `the current ${t.toLowerCase()}`);
  });
  $("#sp-form", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const d = formData(e.target);
    await q(sb.from("item_specs").insert({ ...d, item_id: l.item_id, min_value: d.min_value ?? null, max_value: d.max_value ?? null }));
    done("Spec added. Every supplier of this item is flagged for reevaluation.", "verify");
  }));
  const cf = $("#coa-form", dr);
  if (cf) {
    const specs = itemSpecs(D, l.item_id);
    const mark = () => specs.forEach((sp) => { const r = specResult(sp, cf[`v_${sp.id}`].value); const el = $(`[data-res="${sp.id}"]`, cf); el.textContent = r === "oos" ? "OUT OF SPEC" : r === "pass" ? "✓ in spec" : ""; el.className = `coa-res small ${r ?? ""}`; cf[`v_${sp.id}`].classList.toggle("oos-input", r === "oos"); });
    $$("input[data-spec]", cf).forEach((i) => i.addEventListener("input", mark));
    $("#coa-text", cf).addEventListener("input", (e) => {
      const p = parseCoa(e.target.value, specs);
      if (p.lot_number) cf.lot_number.value = p.lot_number; if (p.test_date) cf.test_date.value = p.test_date; if (p.lab_name) cf.lab_name.value = p.lab_name;
      for (const [k, v] of Object.entries(p.values)) cf[`v_${k}`].value = v;
      mark(); toast(`Read ${Object.keys(p.values).length} of ${specs.length} results — check them before saving.`);
    });
    cf.addEventListener("submit", (e) => run(async () => {
      e.preventDefault();
      const fd = new FormData(cf), file = fd.get("file");
      const values = specs.map((sp) => { const v = cf[`v_${sp.id}`].value.trim(); return v === "" ? null : { spec_id: sp.id, parameter: sp.parameter, value: v, unit: sp.unit ?? null, result: specResult(sp, v) }; }).filter(Boolean);
      if (!values.length) return toast("Enter at least one result.");
      let document_id = null;
      if (file?.name) {
        const path = `${l.supplier_id}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
        await q(sb.storage.from("fsvp-documents").upload(path, file, { upsert: false }));
        const [doc] = await q(sb.from("supplier_documents").insert({ supplier_id: l.supplier_id, food_id: l.id, item_id: l.item_id, doc_type: "COA / lab results", file_path: path, language: "English", reference_no: cf.lot_number.value, uploaded_by: me.email }).select());
        document_id = doc.id;
      }
      const oos = values.some((v) => v.result === "oos");
      const [coa] = await q(sb.from("coa_results").insert({ supplier_id: l.supplier_id, food_id: l.id, document_id, lot_number: cf.lot_number.value.trim(), test_date: cf.test_date.value || null, lab_name: cf.lab_name.value || null, values, test_type: cf.test_type.value || null, sample_count: cf.sample_count.value ? +cf.sample_count.value : null, sample_date: cf.sample_date.value || null, report_date: cf.report_date.value || null, status: oos ? "oos" : "pass" }).select());
      if (!oos) return done("COA saved — all results in spec.", "verify");
      const bad = values.filter((v) => v.result === "oos").map((v) => `${v.parameter} ${v.value}${v.unit ? " " + v.unit : ""}`).join(", ");
      const c = await askChoice(`OUT OF SPEC: ${bad}. This item is flagged for reevaluation. Hold and open a CAPA?`, [["lot", `Hold lot ${coa.lot_number} + CAPA`], ["item", "Hold the whole item + CAPA"], ["capa", "CAPA only"], ["none", "Not now"]]);
      if (c === "item") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: `COA out of spec (lot ${coa.lot_number})`, hold_scope: "pair" }).eq("id", l.id));
      if (c === "none") return done("COA saved as out of spec.", "verify");
      return capaFromPair(D, l, { trigger: "oos_coa", issue: `COA out of spec, lot ${coa.lot_number}: ${bad}`, severity: "critical", hold: c === "item" ? "item" : c === "lot" ? "lots" : "none", lots: c === "lot" ? coa.lot_number : "", coa: coa.id });
    }));
  }
  // reevaluation
  const ev = $("#ev-form", dr);
  ev?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault();
    const sign = e.submitter?.value === "1";
    // Pressing Enter in a text box submits with the first button (Sign). Signing is permanent, so confirm it.
    if (sign && !(await askYes("Sign this evaluation as Qualified Individual? A signed evaluation can't be changed."))) return;
    const d = formData(ev);
    const row = { supplier_id: l.supplier_id, food_id: l.id, evaluation_date: today(), evaluated_by: me.email, conclusion: d.conclusion, notes: d.notes, compliance_history_review: d.compliance_history_review,
      hazards_identified: haRows(D, pairHA(D, l)).map((r) => r.hazard).join("; "), verification_activity: l.verification_method ? `${METHOD[l.verification_method]} · ${FREQ[l.verification_frequency] ?? ""}` : null,
      is_reevaluation: d.is_reevaluation === "true", trigger_reason: d.trigger_reason ?? null,
      risk_factors_changed: d.risk_factors_changed == null ? null : d.risk_factors_changed === "true", risk_factors_notes: d.risk_factors_notes ?? null,
      verification_updated: d.verification_updated == null ? null : d.verification_updated === "true", verification_update_notes: d.verification_update_notes ?? null,
      supplier_procedures_review: d.supplier_procedures_review ?? null, track_record_review: d.track_record_review ?? null, storage_transport_review: d.storage_transport_review ?? null, fda_status_review: d.fda_status_review ?? null };
    if (sign) { row.signed_at = new Date().toISOString(); row.signature_name = D.qis.find((x) => x.email?.toLowerCase() === me.email.toLowerCase())?.full_name ?? me.email; }
    await q(sb.from("fsvp_evaluations").insert(row));
    if (sign) await applyConclusion(l, d.conclusion);
    done(sign ? "Signed. The 3-year clock restarted." : "Draft saved for the QI to sign.", "reeval");
  }));
  $$("[data-evsign]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    const e = D.evals.find((x) => x.id === b.dataset.evsign);
    if (e.is_reevaluation && (e.risk_factors_changed == null || e.verification_updated == null)) return toast("This draft is missing the risk / verification answers — fill in a new evaluation instead.", 6000);
    if (!(await askYes("Sign this evaluation as Qualified Individual? It becomes a permanent record."))) return;
    await q(sb.from("fsvp_evaluations").update({ signed_at: new Date().toISOString() }).eq("id", e.id));
    await applyConclusion(l, e.conclusion);
    done("Signed.", "reeval");
  })));
  // documents
  $$("[data-dopen]", dr).forEach((b) => b.addEventListener("click", async () => { const { signedUrl } = await q(sb.storage.from("fsvp-documents").createSignedUrl(b.dataset.dopen, 120)); window.open(signedUrl, "_blank", "noopener"); }));
  $("#dd-form", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const fd = new FormData(e.target), file = fd.get("file"); if (!file?.name) return;
    const type = fd.get("doc_type"), facility = fd.get("scope") === "facility";
    if (facility && ["COA / lab results", "Specification"].includes(type)) return toast("COAs and specifications belong to one item — choose “Only this item”.", 6000);
    const path = `${l.supplier_id}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
    toast("Uploading…", 20000);
    await q(sb.storage.from("fsvp-documents").upload(path, file, { upsert: false }));
    await q(sb.from("supplier_documents").insert({ supplier_id: l.supplier_id, food_id: facility ? null : l.id, item_id: facility ? null : l.item_id, doc_type: type, file_path: path, language: fd.get("language"), expires_on: defaultExpiry(type, fd.get("expires_on") || null), audit_scheme: fd.get("audit_scheme") || null, audit_score: fd.get("audit_score") || null, uploaded_by: me.email }));
    done("Uploaded.", "docs");
  }));
  $("#dp-form", dr)?.addEventListener("submit", (e) => run(async () => { e.preventDefault(); await q(sb.from("document_pairs").insert({ document_id: e.target.document_id.value, supplier_food_id: l.id })); done("Linked to this item.", "docs"); }));
  // label
  $("#lb-form", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const f = e.target;
    await q(sb.from("supplier_foods").update({ supplier_ingredient_statement: f.supplier_ingredient_statement.value.trim() || null, supplier_allergens: $$("input[name=al]:checked", f).map((x) => x.value), supplier_declared_at: f.supplier_declared_at.value || null }).eq("id", l.id));
    done("Declaration saved.", "label");
  }));
  // capa / lots
  $("#d-lothold", dr)?.addEventListener("click", () => run(async () => {
    const lot = await askText("Which lot number?"); if (!lot) return;
    await q(sb.from("lot_holds").insert({ supplier_id: l.supplier_id, food_id: l.id, lot_number: lot.trim(), reason: "Held from the FSVP drawer" }));
    done(`Lot ${lot} on hold.`, "capa");
  }));
  $$("[data-lotrel]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    if (!(await askYes("Release this lot? (Requires the linked CAPA to be signed off.)"))) return;
    await q(sb.from("lot_holds").update({ status: "released" }).eq("id", b.dataset.lotrel)); done("Lot released.", "capa");
  })));
  // supplier
  $("#ffr-form", dr)?.addEventListener("submit", (e) => run(async () => { e.preventDefault(); await q(sb.from("suppliers").update(formData(e.target)).eq("id", s.id)); done("Saved.", "supplier"); }));
  $("#chg-form", dr)?.addEventListener("submit", (e) => run(async () => { e.preventDefault(); await q(sb.from("supplier_change_events").insert({ ...formData(e.target), supplier_id: s.id })); done("Change logged — every item from this supplier needs reevaluation.", "supplier"); }));
  // sourcing
  $("#src-form", dr)?.addEventListener("submit", (e) => run(async () => { e.preventDefault(); const d = formData(e.target); d.lead_time_days = d.lead_time_days == null ? null : +d.lead_time_days; await q(sb.from("supplier_foods").update(d).eq("id", l.id)); done("Saved.", "sourcing"); }));
  $("#src-add", dr)?.addEventListener("click", () => linkProductModal(D, { item: l.item_id, role: "backup" }));
}

// Keep the pair's SAHCODHA flag and controller in step with its hazard rows.
async function syncPairFromHazards(D, l, h) {
  const { data } = await sb.from("hazard_rows").select("*").eq("hazard_analysis_id", h.id);
  const rows = (data ?? []).filter((r) => !r.archived_at && !r.voided_at); // voided = entered in error
  D.hzRows = D.hzRows.filter((r) => r.hazard_analysis_id !== h.id).concat(rows);
  const sah = rows.filter((r) => r.sahcodha && r.requires_control);
  const ctl = rows.filter((r) => r.requires_control).map((r) => r.controlled_by);
  const controlled_by = sah[0]?.controlled_by ?? ctl[0] ?? "not_applicable";
  const patch = { sahcodha: sah.length > 0, sahcodha_hazards: sah.map((r) => r.hazard).join("; ") || null, controlled_by };
  if (patch.sahcodha && (patch.controlled_by === "supplier") && !l.verification_method) patch.verification_method = "onsite_audit", patch.verification_frequency = "annual";
  await q(sb.from("hazard_analyses").update({ hazards_requiring_control: ctl.length > 0, controlled_by, biological_hazards: rows.filter((r) => r.category === "biological").map((r) => r.hazard).join("; ") || null,
    chemical_hazards: rows.filter((r) => r.category === "chemical").map((r) => r.hazard).join("; ") || null, physical_hazards: rows.filter((r) => r.category === "physical").map((r) => r.hazard).join("; ") || null }).eq("id", h.id));
  try { await q(sb.from("supplier_foods").update(patch).eq("id", l.id)); }
  catch { /* the database asks for an adequacy justification; the verification plan form collects it */ }
}
async function applyConclusion(l, conclusion) {
  if (conclusion === "rejected") { await q(sb.from("supplier_foods").update({ rejected_at: new Date().toISOString(), rejected_reason: "Evaluation concluded: do not approve" }).eq("id", l.id)); if (l.link_status !== "on_hold") await q(sb.from("supplier_foods").update({ link_status: "pending" }).eq("id", l.id)); return; }
  if (l.rejected_at) await q(sb.from("supplier_foods").update({ rejected_at: null, rejected_reason: null }).eq("id", l.id));
  if (l.link_status === "on_hold") return; // a hold is only lifted through its CAPA
  const status = conclusion === "approved" ? "approved" : conclusion === "conditional" ? "conditional" : "pending";
  await q(sb.from("supplier_foods").update({ link_status: status }).eq("id", l.id));
}

// One-click CAPA from the drawer, pre-filled.
async function capaFromPair(D, l, o) {
  const p = new URLSearchParams({ supplier: l.supplier_id, link: l.id, trigger: o.trigger ?? "manual", issue: o.issue ?? "", severity: o.severity ?? "major", hold: o.hold ?? "none", lots: o.lots ?? "", back: l.id });
  if (o.alert) p.set("alert", o.alert); if (o.verification) p.set("verification", o.verification); if (o.coa) p.set("coa", o.coa);
  closeDrawer(); go(`#/capas/new?${p}`);
}

// ---------- link a product to a supplier (with exemption screening and clone) ----------
function linkProductModal(D, { clone = null, item = null, role = "primary" }) {
  const d = document.createElement("div"); d.className = "modal";
  const sups = D.suppliers.filter((s) => s.fsvp_status !== "not_required").sort((a, b) => a.name.localeCompare(b.name));
  const items = D.items.filter((i) => !i.archived_at);
  d.innerHTML = `<div class="card modal-card wide-modal" role="dialog" aria-modal="true"><h2>${clone ? "Clone setup to another item" : "Link a product to a supplier"}</h2>
    ${clone ? `<p class="help">Copies the hazard analysis (as a new draft for the QI to sign), the verification plan and the sourcing details from <strong>${esc(D.linkName(clone))}</strong> at ${esc(D.sup[clone.supplier_id]?.name ?? "")}.</p>` : ""}
    <form id="lk-form" class="form-grid">
      <label>Supplier<select name="supplier_id" required>${opts([["", "— choose —"], ...sups.map((s) => [s.id, `${s.name} (${s.country ?? ""})`])], clone?.supplier_id)}</select></label>
      <label>Item<select name="item_id">${opts([["", "— choose an item —"], ["__new", "+ New item…"], ...items.map((i) => [i.id, `${i.code} · ${i.name}`])], item)}</select></label>
      <div class="wide hidden" id="lk-new"><div class="form-grid"><label>Item code<input name="code"></label><label>Item name<input name="name"></label><label>Type<select name="item_type">${opts(Object.entries(ITEM_TYPE), "ingredient")}</select></label></div></div>
      <label>This supplier is<select name="sourcing_role">${opts(Object.entries(SOURCING), role)}</select></label>
      ${clone ? "" : `<label>Copy setup from<select name="clone_from">${opts([["", "Start fresh (fill from a hazard template)"], ...D.pairs.map((l) => [l.id, `${D.linkName(l)} — ${D.sup[l.supplier_id]?.name ?? ""}`])])}</select></label>`}
      <fieldset class="wide"><legend>Does full FSVP apply? (exemption screening)</legend>
        ${[["alcohol", "Alcoholic beverage from a facility registered with FDA (§1.501(e))", "exempt", "1.501(e)"], ["haccp", "Juice or seafood covered by our HACCP importer rules (§1.501(b))", "haccp", "1.501(b)"], ["research", "Only for research, personal use, or passing through the U.S. (§1.501(c)–(d), (g))", "exempt", "1.501(c)-(g)"], ["export", "Imported only to be processed and exported (§1.501(f))", "exempt", "1.501(f)"], ["pc", "We (or our customer) control the hazard with preventive controls (§1.507 / §1.502(c))", "customer_control", "1.507"], ["vsi", "We qualify as a very small importer, or the supplier is a small supplier (§1.512)", "small_supplier", "1.512"], ["recog", "Supplier is in a country with a recognized food safety system — Canada, New Zealand, Australia (§1.513)", "recognized_system", "1.513"], ["lacf", "Low-acid canned food from a registered facility — microbial hazards are covered by Part 113 (§1.502(b))", "full", "1.502(b)"]]
          .map(([k, l, p, sec]) => `<label class="check"><input type="radio" name="screen" value="${k}" data-path="${p}" data-sec="${sec}"> ${esc(l)}</label>`).join("")}
        <label class="check"><input type="radio" name="screen" value="none" data-path="full" checked> None of these — full FSVP</label>
        <p class="hint small" id="lk-path"></p></fieldset>
      <div class="wide actions"><button class="primary" type="submit">${clone ? "Clone" : "Link"}</button><button type="button" id="lk-cancel">Cancel</button></div></form></div>`;
  document.body.appendChild(d);
  const f = $("#lk-form", d);
  f.item_id.addEventListener("change", () => $("#lk-new", d).classList.toggle("hidden", f.item_id.value !== "__new"));
  const showPath = () => { const r = $("input[name=screen]:checked", f); $("#lk-path", d).textContent = `Pathway: ${PATHWAYS[r.dataset.path]}${r.value === "lacf" ? " — still do a hazard analysis for non-microbial hazards" : ""}`; };
  $$("input[name=screen]", f).forEach((r) => r.addEventListener("change", showPath)); showPath();
  $("#lk-cancel", d).addEventListener("click", () => d.remove());
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = formData(f), scr = $("input[name=screen]:checked", f);
    try {
      let itemId = v.item_id;
      if (!itemId) return toast("Choose the item.");
      if (itemId === "__new") {
        if (!v.code || !v.name) return toast("Give the new item a code and name.");
        const [ni] = await q(sb.from("items").insert({ code: v.code, name: v.name, item_type: v.item_type, company_id: D.sup[v.supplier_id]?.company_id ?? CO }).select()); itemId = ni.id;
      }
      if (D.links.some((l) => l.supplier_id === v.supplier_id && l.item_id === itemId && l.link_status !== "archived")) return toast("That item is already linked to this supplier.");
      const src = clone ?? D.link[v.clone_from];
      const it = D.item[itemId] ?? { code: v.code, name: v.name };
      const row = { supplier_id: v.supplier_id, item_id: itemId, name: it.name, sku: it.code, link_status: "pending", sourcing_role: v.sourcing_role, fsvp_pathway: scr.dataset.path, pathway_section: scr.dataset.sec ?? null, pathway_reason: scr.value === "none" ? null : scr.parentElement.textContent.trim() };
      if (src) Object.assign(row, { cloned_from: src.id, verification_method: src.verification_method, verification_frequency: src.verification_frequency, verification_owner: src.verification_owner, verification_reviewer_qi: src.verification_reviewer_qi, audit_alternative: src.audit_alternative, sahcodha: src.sahcodha, sahcodha_hazards: src.sahcodha_hazards, controlled_by: src.controlled_by, lead_time_days: src.lead_time_days });
      const [nl] = await q(sb.from("supplier_foods").insert(row).select());
      if (src) {
        const sh = pairHA(D, src);
        if (sh) {
          const [nh] = await q(sb.from("hazard_analyses").insert({ supplier_id: v.supplier_id, food_id: nl.id, item_id: itemId, product: `${it.code} · ${it.name}`, analysis_date: today(), prepared_by: me.email, source: sh.source, relied_on_party: sh.relied_on_party, notes: `Cloned from ${D.linkName(src)} — review for this supplier/item` }).select());
          for (const [i, r] of haRows(D, sh).entries()) await q(sb.from("hazard_rows").insert({ hazard_analysis_id: nh.id, category: r.category, chemical_subtype: r.chemical_subtype, hazard: r.hazard, likelihood: r.likelihood, severity: r.severity, sahcodha: r.sahcodha, requires_control: r.requires_control, controlled_by: r.controlled_by, rationale: r.rationale, sort: i }));
        }
      }
      d.remove(); toast(src ? "Cloned. Review the hazard analysis, then the QI signs." : "Linked. Next: hazard analysis.");
      if (!location.hash.startsWith("#/fsvp") || location.hash.startsWith("#/fsvp/")) go(pairHash(nl.id, "hazards")); else { await fsvpMatrix(); openPair(nl.id, "hazards"); }
    } catch (err) { console.error(err); }
  });
}

// ---------- compare suppliers for one item ----------
async function compareSuppliers() {
  const D = await loadFsvp();
  const itemId = qs().get("item");
  const items = D.items.filter((i) => D.pairs.some((l) => l.item_id === i.id));
  const it = D.item[itemId];
  const pairs = D.pairs.filter((l) => l.item_id === itemId).sort((a, b) => ["primary", "backup", "prospect"].indexOf(a.sourcing_role) - ["primary", "backup", "prospect"].indexOf(b.sourcing_role));
  const col = (l) => {
    const s = D.sup[l.supplier_id], r = pairRisk(D, l), docs = pairDocs(D, l);
    const cert = docs.filter((d) => /certificate|audit/i.test(d.doc_type)).map((d) => `${d.audit_scheme ?? d.doc_type}${d.audit_score ? " " + d.audit_score : ""}${d.expires_on ? ` (to ${fmtDate(d.expires_on)})` : ""}`);
    const capas = pairCapas(D, l), fda = supplierScore(s, D.events, D.links);
    return { l, s, cells: [
      ["Role", esc(SOURCING[l.sourcing_role])], ["Status", linkBadge(l.link_status)], ["Score", riskChip(r)], ["FDA scorecard", `${fda.score}%`],
      ["Country", esc(s.country ?? "")], ["FDA registration", esc(ffrState(s).text)], ["Certifications / audits", cert.length ? cert.map(esc).join("<br>") : badge("warning", "None on file")],
      ["SAHCODHA", l.sahcodha ? "Yes" : "No"], ["Verification", l.verification_method ? esc(`${METHOD[l.verification_method]} · ${FREQ[l.verification_frequency] ?? ""}`) : "—"],
      ["COAs (last 12 mo)", `${pairCoas(D, l).filter((c) => daysUntil(c.created_at) > -365).length} · ${pairCoas(D, l).filter((c) => c.status === "oos").length} out of spec`],
      ["Lead time", l.lead_time_days != null ? `${l.lead_time_days} days` : "—"], ["Capacity / volume", esc(l.capacity_notes ?? "—")],
      ["CAPAs", `${capas.filter((c) => c.status !== "closed").length} open · ${capas.length} total`], ["Open FDA alerts", String(openFdaAlerts(D, l).length)],
    ] };
  };
  const cols = pairs.map(col);
  view.innerHTML = `<a href="#/fsvp" class="back">← Summary</a>${head("Compare suppliers", "Side-by-side for one item — use it when an item goes on hold or needs a second source.", canEdit() && it ? `<button id="cmp-add" class="primary">+ Add a backup / prospect supplier</button>` : "")}
    <div class="toolbar"><select id="cmp-item" aria-label="Item">${opts([["", "— choose an item —"], ...items.map((i) => [i.id, `${i.code} · ${i.name}`])], itemId)}</select></div>
    ${!it ? empty("Choose an item", "Pick an item to compare every supplier linked to it.") : !cols.length ? empty("No suppliers yet", "Link a supplier to this item first.") : `<div class="card flush scroll-x"><table class="compare"><thead><tr><th></th>${cols.map((c) => `<th><a href="${pairHash(c.l.id)}">${esc(c.s.name)}</a></th>`).join("")}</tr></thead>
      <tbody>${cols[0].cells.map(([label], i) => `<tr><th>${esc(label)}</th>${cols.map((c) => `<td>${c.cells[i][1]}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`}`;
  $("#cmp-item").addEventListener("change", (e) => go(`#/fsvp/compare?item=${e.target.value}`));
  $("#cmp-add")?.addEventListener("click", () => linkProductModal(D, { item: itemId, role: "backup" }));
}

// ---------- FSVP program: written procedures + qualified individuals ----------
async function programPage() {
  const D = await loadFsvp();
  const latest = (code) => D.procs.filter((p) => p.code === code).sort((a, b) => b.version - a.version)[0];
  const ed = canEdit();
  view.innerHTML = `${head("FSVP program", "Your written FSVP procedures and the Qualified Individuals who run them.")}
    ${importerCard()}
    <div class="card"><h2>Written procedures</h2><p class="help">Start from the template, edit it to match how you work, and have a QI approve it. Each approval creates a new version; old versions are kept.</p>
    <table class="compact"><tbody>${PROC_TEMPLATES.map(([code, title, body]) => { const p = latest(code); return `<tr><td><strong>${esc(code)} · ${esc(title)}</strong></td>
      <td>${!p ? badge("warning", "Not started") : p.status === "approved" ? badge("ok", `v${p.version} approved ${fmtDate(p.approved_at)}`) : badge("warning", `v${p.version} draft`)}</td>
      <td class="actions">${ed ? `<button data-proc="${esc(code)}">${p ? "Open" : "Start from template"}</button>` : p ? `<button data-proc="${esc(code)}">View</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
    <div class="card"><h2>Qualified Individuals (§1.503)</h2>
    <table class="compact"><thead><tr><th>Name</th><th>Training</th><th>Languages</th><th>Credential expires</th><th></th></tr></thead><tbody>${D.qis.filter((x) => x.active).map((x) => `<tr><td><strong>${esc(x.full_name)}</strong><div class="muted small">${esc(x.email ?? "no sign-in email — can't sign in the app")}</div></td>
      <td class="small">${esc(x.training ?? "—")}${x.training_date ? ` (${fmtDate(x.training_date)})` : ""}</td><td class="small">${esc(x.languages ?? "—")} ${x.language_verified ? badge("ok", "Verified") : badge("warning", "Not verified")}</td>
      <td>${x.credential_expires ? dueBadge(x.credential_expires) : "—"}</td><td>${ed ? `<button data-qi="${esc(x.id)}">Update</button>` : ""}</td></tr>`).join("")}</tbody></table>
    <p class="muted small">The app lets a person sign as QI when their sign-in email matches their QI record. Add or change QIs on the ${linkBtn("#/team", "Qualified individuals")} page.</p></div>`;
  $$("[data-proc]").forEach((b) => b.addEventListener("click", () => procEditor(D, b.dataset.proc, latest(b.dataset.proc))));
  wireImporterCard();
  $$("[data-qi]").forEach((b) => b.addEventListener("click", () => qiCredEditor(D, D.qi[b.dataset.qi])));
}
function procEditor(D, code, p) {
  const tpl = PROC_TEMPLATES.find((x) => x[0] === code);
  const d = document.createElement("div"); d.className = "modal";
  const locked = p?.status === "approved";
  d.innerHTML = `<div class="card modal-card wide-modal"><h2>${esc(code)} · ${esc(tpl[1])}</h2>
    <textarea id="pr-body" rows="12" ${locked || !canEdit() ? "readonly" : ""}>${esc(p?.body ?? tpl[2])}</textarea>
    <div class="actions">${canEdit() ? (locked ? `<button id="pr-new" class="primary">Start a new version</button>` : `<button id="pr-save">Save draft</button>${AM_QI ? `<button id="pr-approve" class="primary">Approve as QI</button>` : ""}`) : ""}<button id="pr-close">Close</button></div>
    ${locked ? `<p class="muted small">Approved ${fmtDateTime(p.approved_at)} by ${esc(D.qi[p.approved_by_qi]?.full_name ?? "QI")}.</p>` : ""}</div>`;
  document.body.appendChild(d);
  const save = async (approve) => {
    const body = $("#pr-body", d).value.trim();
    const qiId = D.qis.find((x) => x.email?.toLowerCase() === me.email.toLowerCase())?.id ?? null;
    const extra = approve ? { status: "approved", approved_by_qi: qiId, approved_at: new Date().toISOString() } : {};
    if (p && p.status === "draft") await q(sb.from("fsvp_procedures").update({ body, ...extra }).eq("id", p.id));
    else await q(sb.from("fsvp_procedures").insert({ code, title: tpl[1], body, version: (p?.version ?? 0) + 1, supersedes: p?.id ?? null, ...extra }));
    if (approve) for (const old of D.procs.filter((x) => x.code === code && x.status === "approved" && x.id !== p?.id)) await q(sb.from("fsvp_procedures").update({ status: "superseded" }).eq("id", old.id));
    d.remove(); toast(approve ? "Approved." : "Saved."); route();
  };
  $("#pr-save", d)?.addEventListener("click", () => save(false));
  $("#pr-approve", d)?.addEventListener("click", () => save(true));
  $("#pr-new", d)?.addEventListener("click", async () => { await q(sb.from("fsvp_procedures").insert({ code, title: tpl[1], body: p.body, version: p.version + 1, supersedes: p.id })); d.remove(); toast("New draft version started."); route(); });
  $("#pr-close", d).addEventListener("click", () => d.remove());
}
function qiCredEditor(D, x) {
  const d = document.createElement("div"); d.className = "modal";
  d.innerHTML = `<div class="card modal-card"><h2>${esc(x.full_name)}</h2><form id="qc-form" class="form-grid one-col">
    <label>Training / credential<input name="training" value="${esc(x.training ?? "")}" placeholder="e.g. FSPCA FSVP course"></label>
    <label>Training date<input type="date" name="training_date" value="${esc(x.training_date ?? "")}"></label>
    <label>Credential expires / re-check by<input type="date" name="credential_expires" value="${esc(x.credential_expires ?? "")}"></label>
    <label>Languages (for records they review)<input name="languages" value="${esc(x.languages ?? "")}"></label>
    <label class="check"><input type="checkbox" name="language_verified" ${x.language_verified ? "checked" : ""}> Language ability verified</label>
    <div class="actions"><button class="primary" type="submit">Save</button><button type="button" id="qc-close">Cancel</button></div></form></div>`;
  document.body.appendChild(d);
  $("#qc-close", d).addEventListener("click", () => d.remove());
  $("#qc-form", d).addEventListener("submit", async (e) => {
    e.preventDefault(); const v = formData(e.target); const lv = e.target.language_verified.checked;
    await q(sb.from("qualified_individuals").update({ training: v.training, training_date: v.training_date, credential_expires: v.credential_expires, languages: v.languages, language_verified: lv, ...(lv && !x.language_verified ? { credential_verified_by: me.email, credential_verified_at: new Date().toISOString() } : {}) }).eq("id", x.id));
    d.remove(); toast("Saved."); route();
  });
}

function fdaStatusLine(D, l) {
  const s = D.sup[l.supplier_id] ?? {}, t = supplierScore(s, D.events, D.links).tiles;
  const n = (k) => t.find((x) => x.t.key === k)?.evs.length ?? 0;
  return `FDA registration: ${ffrState(s).text}. Warning letters / compliance actions: ${n("warning")}. Import alerts: ${n("alert")}. Import refusals: ${n("refusal")}. Recalls: ${n("recall")}. Inspections: ${n("inspection")}. Section 801(q) certification: not required for this food unless FDA has said so.`;
}

// ---------- 1.509 importer identity (per company) ----------
function importerCard() {
  const list = activeCompanies().filter((c) => !CO || c.id === CO);
  const ed = myRole === "admin";
  return `<div class="card"><h2>FSVP importer identity (§1.509)</h2><p class="help">What your broker files on every food entry line. Admins can edit.</p>
    ${list.map((c) => `<form class="form-grid compact-form imp-form" data-co="${esc(c.id)}">
      <label>Legal name<input name="name" value="${esc(c.name)}" ${ed ? "" : "disabled"} required></label>
      <label>FSVP email<input type="email" name="fsvp_email" value="${esc(c.fsvp_email ?? "")}" ${ed ? "" : "disabled"}></label>
      <label>DUNS (FDA unique facility identifier)<input name="duns" value="${esc(c.duns ?? "")}" ${ed ? "" : "disabled"}></label>
      <label>Is there a U.S. owner or consignee at entry?<select name="us_owner_at_entry" ${ed ? "" : "disabled"}>${opts([["true", "Yes — we are the FSVP importer"], ["false", "No — the foreign owner's U.S. agent is"]], String(c.us_owner_at_entry !== false))}</select></label>
      <label class="wide">U.S. agent written consent (who, date, where the signed copy is filed)<input name="us_agent_consent_note" value="${esc(c.us_agent_consent_note ?? "")}" ${ed ? "" : "disabled"}></label>
      ${ed ? `<div class="wide"><button type="submit">Save</button></div>` : ""}</form>`).join("<hr>")}</div>`;
}
function wireImporterCard() {
  $$(".imp-form").forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault(); const d = formData(f); d.us_owner_at_entry = d.us_owner_at_entry !== "false";
    await q(sb.from("companies").update(d).eq("id", f.dataset.co)); await loadCompanies(); toast("Importer identity saved."); route();
  }));
}
// ---------- Unified workspace chrome: collapsible rail, importer badge, wider search, mock audit, broker sheet ----------

// Left menu collapses to an icon rail (remembered per browser).
(function () {
  let on = false; try { on = localStorage.getItem("fsvp.rail") === "1"; } catch {}
  document.body.classList.toggle("rail", on);
  $("#rail-toggle")?.addEventListener("click", () => {
    const v = document.body.classList.toggle("rail");
    $("#rail-toggle").textContent = v ? "⟩" : "⟨";
    try { localStorage.setItem("fsvp.rail", v ? "1" : "0"); } catch {}
  });
  if (on && $("#rail-toggle")) $("#rail-toggle").textContent = "⟩";
  // In the icon rail, the FSVP Monitoring icon goes straight to the table.
  $('.mgroup[data-group="fsvp"] > summary')?.addEventListener("click", (e) => { if (document.body.classList.contains("rail")) { e.preventDefault(); go("#/suppliers"); } });
})();

// Importer of record (legal name + DUNS) for the company being viewed.
function paintImporterBadge() {
  const el = $("#importer-badge"); if (!el) return;
  const c = COMPANIES.find((x) => x.id === (CO ?? (activeCompanies().length === 1 ? activeCompanies()[0].id : null)));
  if (!c) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.innerHTML = `<span class="ib-label">Importer</span><strong>${esc(c.name)}</strong><span class="ib-id">${c.duns ? "DUNS " + esc(c.duns) : `<span class="t-amber">DUNS missing</span>`}${c.fsvp_email ? " · " + esc(c.fsvp_email) : ""}</span>`;
  el.title = `FSVP importer of record (21 CFR 1.509)${c.fda_importer_fei ? " · FEI " + c.fda_importer_fei : ""}`;
}

// Search also finds lot numbers and COA numbers.
function extendSearch(D) {
  const extra = [
    ...D.coas.map((c) => ({ group: "Lots & COAs", label: `Lot ${c.lot_number}`, sub: [c.status === "oos" ? "OUT OF SPEC" : "In spec", D.linkById(c.food_id), D.sup[c.supplier_id]?.name, c.lab_name].filter(Boolean).join(" · "), hay: [c.lot_number, c.lab_name, D.sup[c.supplier_id]?.name].join(" "), hash: pairHash(c.food_id, "verify") })),
    ...D.lotHolds.map((x) => ({ group: "Lots & COAs", label: `Lot ${x.lot_number} (${x.status === "on_hold" ? "on hold" : "released"})`, sub: [x.reason, D.sup[x.supplier_id]?.name].filter(Boolean).join(" · "), hay: [x.lot_number, x.reason].join(" "), hash: x.food_id ? pairHash(x.food_id, "capa") : `#/suppliers/${x.supplier_id}/capas` })),
    ...D.docs.filter((d) => d.doc_status === "current" && d.food_id && d.reference_no).map((d) => ({ group: "Lots & COAs", label: `${d.doc_type} ${d.reference_no}`, sub: [D.linkById(d.food_id), D.sup[d.supplier_id]?.name].filter(Boolean).join(" · "), hay: [d.reference_no, d.doc_type].join(" "), hash: pairHash(d.food_id, "vault") })),
    ...COMPANIES.filter((c) => c.duns).map((c) => ({ group: "Importer", label: c.name, sub: "DUNS " + c.duns, hay: [c.name, c.duns].join(" "), hash: "#/program" })),
  ].map((r) => ({ ...r, hay: r.hay.toLowerCase() }));
  searchIndex = searchIndex.filter((r) => !["Lots & COAs", "Importer"].includes(r.group)).concat(extra);
  // Supplier + item pairs open straight into their workspace.
  for (const r of searchIndex) if (r.group === "Items & SKUs") { const it = D.items.find((i) => r.label.startsWith(i.code + " ·")); const l = it && D.pairs.find((x) => x.item_id === it.id); if (l) r.hash = pairHash(l.id); }
}

// ---------- 60-second broker sheet (21 CFR 1.509: importer identification at entry) ----------
function brokerSheet(D, pairs) {
  const c = COMPANIES.find((x) => x.id === (D.sup[pairs[0]?.supplier_id]?.company_id ?? CO));
  const lines = pairs.map((l) => { const s = D.sup[l.supplier_id], it = D.item[l.item_id] ?? {}; return { s, it, l }; });
  const text = `FSVP IMPORTER IDENTIFICATION — INSTRUCTIONS FOR CUSTOMS BROKER (21 CFR 1.509)
Date: ${fmtDate(today())}

For every FDA-regulated food entry line below, file the FSVP importer as:
  Name:  ${c?.name ?? "[company legal name]"}
  Email: ${c?.fsvp_email ?? me.email}
  DUNS (UFI): ${c?.duns ?? "[DUNS — missing in Admin → Companies]"}
${c?.address ? "  Address: " + c.address + "\n" : ""}
Products covered:
${lines.map(({ s, it, l }) => `  • ${it.code ?? ""} ${it.name ?? l.name}${it.hs_code ? " (HS " + it.hs_code + ")" : ""}
      Foreign supplier: ${s.name}, ${s.country ?? ""}${s.fei_number ? " — FEI " + s.fei_number : ""}${l.manufacturer_name ? `\n      Manufacturer: ${l.manufacturer_name}${l.manufacturer_fei ? " — FEI " + l.manufacturer_fei : ""}` : ""}
      FSVP pathway: ${PATHWAY_DETAIL[pairPathKey(l)]?.[0] ?? "not set"}${l.pathway_section ? " (" + l.pathway_section + ")" : ""}
      CBP / ACE FSVP code: ${l.cbp_fsvp_code ?? "[confirm with broker]"}
      FSVP status: ${l.rejected_at ? "REJECTED" : LINK_STATUS[l.link_status]}${l.link_status === "on_hold" || l.rejected_at ? "  *** DO NOT FILE — NOT CLEARED ***" : ""}`).join("\n")}
${c && c.us_owner_at_entry === false ? `\nNo U.S. owner or consignee at entry: the foreign owner's designated U.S. agent is the FSVP importer, with written consent on file${c.us_agent_consent_note ? " (" + c.us_agent_consent_note + ")" : ""}.\n` : ""}

Questions: ${me.email}`;
  const d = document.createElement("div"); d.className = "modal";
  d.innerHTML = `<div class="card modal-card wide-modal"><h2>Broker sheet</h2><p class="help">Send this to your customs broker so every entry line names you as the FSVP importer.</p>
    ${c?.duns ? "" : `<div class="banner"><div>Your DUNS number is missing — add it in Admin → Companies.</div></div>`}
    <textarea id="bk-text" rows="16" readonly>${esc(text)}</textarea>
    <div class="actions"><button class="primary" id="bk-copy">Copy</button><a class="btn" id="bk-mail" href="mailto:?subject=${encodeURIComponent("FSVP importer identification for entries")}&body=${encodeURIComponent(text)}">Open in my email</a><button id="bk-close">Close</button></div></div>`;
  document.body.appendChild(d);
  $("#bk-copy", d).addEventListener("click", async () => { try { await navigator.clipboard.writeText(text); toast("Copied."); } catch { $("#bk-text", d).select(); } });
  $("#bk-close", d).addEventListener("click", () => d.remove());
}

// ---------- Full Subpart L coverage: pathways, gate blockers, QI review, auditor checks, assurances, history ----------
const PATHWAY_DETAIL = {
  standard: ["Standard FSVP", "full", "1.504–1.506", []],
  very_small_importer: ["Very small importer (§1.512)", "small_supplier", "1.512", ["Written assurance from the supplier every 2 years", "Annual proof you qualify as a very small importer"]],
  dietary_supplement: ["Dietary supplement / component (§1.511)", "full", "1.511", ["Your specs for the component and proof you (or customer) verify them under Part 111"]],
  food_contact_packaging: ["Food-contact packaging (21 CFR 174–178)", "full", "Parts 174–178", ["Supplier food-contact compliance declaration citing the 21 CFR sections"]],
  pc_overlap: ["Preventive controls / supply-chain program (Part 117)", "exempt", "1.502(c)", ["Your Part 117 supply-chain program records for this supplier"]],
  lacf: ["Low-acid canned food — microbial hazards (Part 113)", "full", "1.502(b)", ["Proof the facility follows Part 113 (FCE / SID filing)", "Hazard analysis still covers non-microbial hazards"]],
  equivalent_system: ["Equivalent system country — Canada / NZ / Australia (§1.513)", "recognized_system", "1.513", ["Proof the supplier is in good standing with its regulator"]],
  seafood_juice_haccp: ["Seafood / juice HACCP (Parts 120 / 123)", "haccp", "1.501(b)", ["Your HACCP importer file for this food"]],
  temporary_unapproved: ["Temporary unapproved supplier (§1.506(a)(2))", "full", "1.506(a)(2)", ["Verify every shipment before use — each lot stays on hold until checked"]],
  other_exemption: ["Other exemption (§1.501)", "exempt", "1.501", ["Written basis for the exemption"]],
};
const HA_FACTORS = [["formulation", "Formulation / ingredients"], ["facility", "Facility & equipment"], ["processing", "Processing steps"], ["packaging", "Packaging & labeling"], ["storage", "Storage & transport"], ["sanitation", "Sanitation"], ["intended_use", "Intended use"]];
const pairPathKey = (l) => l.pathway_detail ?? ({ full: "standard", small_supplier: "very_small_importer", recognized_system: "equivalent_system", haccp: "seafood_juice_haccp", exempt: "other_exemption", customer_control: "standard" }[l.fsvp_pathway] ?? null);

// Everything that must be true before a pairing gets a GREEN LIGHT (on top of the shipment checks).
function extraBlockers(D, l) {
  const B = [];
  const add = (label, need) => B.push({ status: "fail", label, need });
  const key = pairPathKey(l);
  const exempt = ["exempt", "haccp"].includes(l.fsvp_pathway) || ["pc_overlap", "other_exemption", "seafood_juice_haccp"].includes(key);
  if (l.rejected_at) add("Supplier + item rejected", l.rejected_reason ? `Rejected: ${l.rejected_reason}` : "A new evaluation is needed before buying");
  if (!key) add("FSVP pathway not chosen", "Pick the pathway in Overview");
  if (exempt) return B;
  const h = pairHA(D, l);
  if (!h?.reviewed_at) add("Hazard analysis not signed by a QI", "QI sign-off on the hazard analysis");
  if (!l.verification_method) add("No verification activity planned", "Choose the verification method and frequency");
  else if (!lastVerif(D, l)) add("No verification performed yet", "Log a completed verification");
  else { const due = nextVerifDue(D, l); if (due && daysUntil(due) < 0) add(`Verification overdue since ${fmtDate(due)}`, "Log the overdue verification"); }
  if (pairCapas(D, l).some((c) => c.status !== "closed" && c.severity === "critical")) add("Critical CAPA still open", "Close the CAPA with QI sign-off");
  if (key === "temporary_unapproved" && !pairVerifs(D, l).some((v) => v.status === "done" && v.activity_date && daysUntil(v.activity_date) >= -7)) add("Temporary unapproved supplier: this shipment isn't verified", "Verify this shipment (COA / sampling) before release");
  const custHz = haRows(D, h).filter((r) => r.requires_control && r.controlled_by === "customer");
  if (custHz.length && !D.assur.some((a) => a.supplier_id === l.supplier_id && (!a.food_id || a.food_id === l.id) && a.signed && a.valid_until && daysUntil(a.valid_until) >= 0)) add("Customer controls a hazard but no signed written assurance (§1.507)", "Signed customer assurance");
  return B;
}

// ---------- Overview: pathway card ----------
function pathwaySection(D, l) {
  const key = pairPathKey(l), ed = canEdit();
  const proofs = key ? PATHWAY_DETAIL[key][3] : [];
  return `<form id="pw-form" class="form-grid compact-form">
      <label class="wide">FSVP pathway<select name="pathway_detail" ${ed ? "" : "disabled"}>${opts([["", "— choose —"], ...Object.entries(PATHWAY_DETAIL).map(([k, v]) => [k, v[0]])], key)}</select></label>
      <label>Regulation section<input name="pathway_section" value="${esc(l.pathway_section ?? (key ? PATHWAY_DETAIL[key][2] : ""))}" ${ed ? "" : "disabled"}></label>
      <label>CBP / ACE FSVP code<input name="cbp_fsvp_code" value="${esc(l.cbp_fsvp_code ?? "")}" ${ed ? "" : "disabled"} placeholder="as your broker files it"></label>
      <label class="wide">Why this pathway applies<textarea name="pathway_reason" ${ed ? "" : "disabled"}>${esc(l.pathway_reason ?? "")}</textarea></label>
      ${ed ? `<div class="wide"><button type="submit">Save pathway</button></div>` : ""}</form>
    ${proofs.length ? `<h4>Proof needed for this pathway</h4><ul class="small">${proofs.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
    <p class="muted small">The ACE code is whatever your broker files for this line (FSVP importer identification or an exemption/affirmation code). Confirm it against FDA's ACE Supplemental Guide; it prints on the broker sheet.</p>`;
}

// ---------- Overview: signatures & history (every insert/update is kept, with who and when) ----------
async function paintHistory(D, l, box) {
  const ids = [l.id, ...D.hazards.filter((h) => h.food_id === l.id || (h.item_id === l.item_id && h.supplier_id === l.supplier_id)).map((h) => h.id), ...D.evals.filter((e) => e.food_id === l.id).map((e) => e.id),
    ...pairVerifs(D, l).map((v) => v.id), ...pairCoas(D, l).map((c) => c.id), ...pairCapas(D, l).map((c) => c.id), ...pairDocs(D, l).map((d) => d.id)];
  const { data } = await sb.from("audit_trail_events").select("*").in("record_id", ids.map(String)).order("at", { ascending: false }).limit(60);
  const rows = data ?? [];
  const label = { supplier_foods: "Pairing", hazard_analyses: "Hazard analysis", hazard_rows: "Hazard", fsvp_evaluations: "Evaluation", verification_activities: "Verification", coa_results: "COA", corrective_actions: "CAPA", supplier_documents: "Document" };
  box.innerHTML = rows.length ? `<table class="compact"><tbody>${rows.map((e) => `<tr><td class="small">${fmtDateTime(e.at)}</td><td>${esc(label[e.table_name] ?? e.table_name)} ${e.action === "insert" ? "created" : "changed"}${e.action === "update" && e.before && e.after ? `<div class="muted small">${esc(Object.keys(e.after).filter((k) => !["updated_at"].includes(k) && JSON.stringify(e.after[k]) !== JSON.stringify(e.before[k])).slice(0, 5).join(", "))}</div>` : ""}</td><td class="small">${esc(e.actor ?? "")}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted small">No history yet.</p>`;
}

// ---------- 1.507 written assurance ----------
function assuranceForm(D, l) {
  const list = D.assur.filter((a) => a.supplier_id === l.supplier_id && (!a.food_id || a.food_id === l.id));
  return `${list.length ? `<table class="compact"><tbody>${list.map((a) => `<tr><td><strong>${esc(a.customer_name)}</strong><div class="muted small">Effective ${fmtDate(a.effective_date ?? a.assurance_received_on)} · signed by ${esc(a.customer_signer_name ?? "—")} / ${esc(a.importer_signer_name ?? "—")}</div></td><td>${a.signed ? badge("ok", "Signed") : badge("warning", "Not signed")}</td><td>${dueBadge(a.valid_until)}</td></tr>`).join("")}</tbody></table>` : `<p class="small">No written assurance yet.</p>`}
    ${canEdit() ? `<details class="small"><summary>+ Record a written assurance</summary><form id="as-form" class="form-grid compact-form">
      <label>Customer<input name="customer_name" required></label><label>Effective date<input type="date" name="effective_date" value="${today()}" required></label>
      <label>Valid until<input type="date" name="valid_until" value="${addYears(1)}" required></label>
      <label>Customer signer (printed name)<input name="customer_signer_name" required></label><label>Our signer (printed name)<input name="importer_signer_name" value="${esc(me.email)}" required></label>
      <label class="wide">Assurance terms<textarea name="assurance_terms" required>The customer will process the food to significantly minimize or prevent the identified hazard(s) and will provide this assurance annually, under 21 CFR 1.507.</textarea></label>
      <label class="check wide"><input type="checkbox" name="signed" required> Both parties signed the written assurance (file attached under Vault)</label>
      <div class="wide"><button type="submit">Save assurance</button></div></form></details>` : ""}`;
}

// ---------- extra wiring ----------
function wireCompliance(D, l, dr) {
  const done = (msg, sec) => { toast(msg); refreshPair(l.id, sec); };
  const run = async (fn) => { try { await fn(); } catch (e) { console.error(e); } };
  $("#pw-form", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const d = formData(e.target);
    if (!d.pathway_detail) return toast("Choose the pathway.");
    const [, base, sec] = PATHWAY_DETAIL[d.pathway_detail];
    if (["exempt"].includes(base) && !d.pathway_reason) return toast("Write why the exemption applies — FDA expects the basis in writing.", 6000);
    await q(sb.from("supplier_foods").update({ ...d, fsvp_pathway: base, pathway_section: d.pathway_section || sec }).eq("id", l.id));
    done("Pathway saved.", "overview");
  }));
  const hist = $("#hist-box", dr); if (hist) paintHistory(D, l, hist);
  $("#as-form", dr)?.addEventListener("submit", (e) => run(async () => {
    e.preventDefault(); const d = formData(e.target);
    await q(sb.from("customer_assurances").insert({ ...d, signed: true, supplier_id: l.supplier_id, food_id: l.id, assurance_received_on: d.effective_date, hazards: haRows(D, pairHA(D, l)).filter((r) => r.controlled_by === "customer").map((r) => r.hazard).join("; "), disclosure_statement: `Not processed to adequately reduce the presence of ${haRows(D, pairHA(D, l)).filter((r) => r.controlled_by === "customer").map((r) => r.hazard).join(", ")}` }));
    done("Written assurance saved.", "hazards");
  }));
  $$("[data-hzf]", dr).forEach((c) => c.addEventListener("change", () => run(async () => {
    const h = pairHA(D, l); const f = { ...(h.factors_considered ?? {}) }; f[c.dataset.hzf] = c.checked;
    await q(sb.from("hazard_analyses").update({ factors_considered: f }).eq("id", h.id)); h.factors_considered = f;
    const sign = $("#hz-sign", dr); if (sign) sign.disabled = HA_FACTORS.some(([k]) => !f[k]) || !haRows(D, h).length;
  })));
  $$("[data-vqi]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    if (!(await askYes("Sign this verification result as Qualified Individual?"))) return;
    await q(sb.from("verification_activities").update({ qi_reviewed_at: new Date().toISOString() }).eq("id", b.dataset.vqi)); done("Verification review signed.", "verify");
  })));
  $$("[data-cqi]", dr).forEach((b) => b.addEventListener("click", () => run(async () => {
    if (!(await askYes("Sign this COA review as Qualified Individual?"))) return;
    await q(sb.from("coa_results").update({ qi_reviewed_at: new Date().toISOString() }).eq("id", b.dataset.cqi)); done("COA review signed.", "verify");
  })));
  const vf = $("#vf-log", dr);
  if (vf) { const t = () => $("#vf-audit", dr).hidden = vf.activity_type.value !== "onsite_audit"; vf.activity_type.addEventListener("change", t); t(); }
}
// Language check: does the QI reviewing this pair read the document's language?
function qiLanguageWarning(D, l, d) {
  if (!d.language || d.language === "English") return "";
  const qi = D.qi[l.verification_reviewer_qi] ?? D.qis.find((x) => (x.email ?? "").toLowerCase() === me.email.toLowerCase());
  if (!qi) return `<div class="banner small"><div>No QI assigned to review this ${esc(d.language)} document. Assign a QI who reads ${esc(d.language)}, or attach an English translation.</div></div>`;
  return (qi.languages ?? "").toLowerCase().includes(d.language.toLowerCase()) ? "" : `<div class="banner critical small"><div>${esc(qi.full_name)} doesn't list ${esc(d.language)} — attach an English translation or assign a QI who reads it (§1.503).</div></div>`;
}
// ---------- Void / archive with reason (nothing is ever erased — 21 CFR 1.510; Marcus chose "Void only") ----------
const VOID_REASONS = ["Entered in error", "Duplicate entry", "Wrong supplier or item", "Supplier discontinued", "Uploaded the wrong file"];
const VOID_LABEL = { supplier_foods: "Supplier + item pairing", hazard_rows: "Hazard", fsvp_evaluations: "Evaluation", verification_activities: "Verification", corrective_actions: "CAPA", supplier_documents: "Document", coa_results: "COA result", customer_assurances: "Customer assurance", item_specs: "Spec limit", lot_holds: "Lot hold", hazard_analyses: "Hazard analysis" };

function askVoidReason(what) {
  return new Promise((resolve) => {
    const d = document.createElement("div"); d.className = "modal";
    d.innerHTML = `<div class="card modal-card" role="dialog" aria-modal="true"><h2>Void ${esc(what)}?</h2>
      <p class="small">It disappears from the working screens but is <strong>kept permanently</strong> under <em>Voided / Archived records</em>, with your name, the time and the reason (FDA requires records be kept).</p>
      <div class="void-reasons">${VOID_REASONS.map((r, i) => `<label class="check"><input type="radio" name="vr" value="${esc(r)}" ${i === 0 ? "checked" : ""}> ${esc(r)}</label>`).join("")}
      <label class="check"><input type="radio" name="vr" value="__other"> Other:</label><input id="vr-other" placeholder="Reason"></div>
      <div class="actions"><button class="primary" id="vr-ok">Void</button><button id="vr-cancel">Cancel</button></div></div>`;
    document.body.appendChild(d);
    $("#vr-other", d).addEventListener("focus", () => { $("input[value=__other]", d).checked = true; });
    $("#vr-cancel", d).addEventListener("click", () => { d.remove(); resolve(null); });
    $("#vr-ok", d).addEventListener("click", () => {
      const v = $("input[name=vr]:checked", d).value, reason = v === "__other" ? $("#vr-other", d).value.trim() : v;
      if (reason.length < 3) return toast("Give a short reason.");
      d.remove(); resolve(reason);
    });
  });
}
// A toast with an Undo button (10 seconds).
function undoToast(msg, undo) {
  const t = $("#toast"); clearTimeout(t._h);
  t.innerHTML = `<span>${esc(msg)}</span> <button class="undo-btn">Undo</button>`;
  t.classList.remove("hidden");
  $(".undo-btn", t).addEventListener("click", async () => { t.classList.add("hidden"); try { await undo(); } catch (e) { toast("Undo failed: " + (e.message ?? e), 6000); } });
  t._h = setTimeout(() => { t.classList.add("hidden"); t.textContent = ""; }, 10000);
}
async function voidRecord(table, id, what, { after, extra = {}, undoExtra = {} } = {}) {
  const reason = await askVoidReason(what); if (!reason) return;
  await q(sb.from(table).update({ voided_at: new Date().toISOString(), void_reason: reason, ...extra }).eq("id", id));
  after?.();
  undoToast(`${VOID_LABEL[table] ?? "Record"} voided.`, async () => {
    await q(sb.from(table).update({ voided_at: null, ...undoExtra }).eq("id", id));
    toast("Restored."); after?.();
  });
}
const refreshAfterVoid = () => { const id = $("#pair-drawer")?.dataset.pair; if (id) refreshPair(id); else route(); };
// Every [data-void] button in the app.
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-void]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const table = b.dataset.void;
  const opts2 = table === "supplier_documents" ? { extra: { doc_status: "archived" }, undoExtra: { doc_status: "current" } } : {};
  // A voided (or restored) hazard changes the pairing's SAHCODHA flag and hazard list, so re-sync those first.
  const after = table !== "hazard_rows" ? refreshAfterVoid : async () => {
    const id = $("#pair-drawer")?.dataset.pair;
    if (id) { try { const D = await loadFsvp(), l = D.link[id], h = l && pairHA(D, l); if (h) await syncPairFromHazards(D, l, h); } catch (err) { console.warn(err); } }
    refreshAfterVoid();
  };
  voidRecord(table, b.dataset.id, b.dataset.what || "this record", { after, ...opts2 });
});
// Pairing: void from the table row menu or the item panel footer.
async function voidPair(D, l) {
  if (l.link_status === "on_hold") return toast("This pairing is on hold — close its CAPA first, then void it.", 6000);
  const signed = D.evals.some((e) => e.food_id === l.id && e.signed_at) || D.hazards.some((h) => h.food_id === l.id && h.reviewed_at);
  await voidRecord("supplier_foods", l.id, `${D.sup[l.supplier_id]?.name ?? ""} · ${D.linkName(l)}${signed ? " (it has QI-signed records — they stay on file)" : ""}`,
    { extra: { active: false }, undoExtra: { active: true }, after: () => { closeDrawer(); if (location.hash.startsWith("#/fsvp")) { setPairUrl(null); fsvpMatrix(); } else route(); } });
}
function rowMenu(D, l, btn) {
  $(".row-menu")?.remove();
  const m = document.createElement("div"); m.className = "row-menu"; m.setAttribute("role", "menu");
  m.innerHTML = `<button data-act="open">Open</button><button data-act="clone">Clone setup…</button><button data-act="broker">Broker sheet</button><hr><button data-act="void" class="void-item">Void pairing…</button>`;
  btn.parentElement.appendChild(m);
  const close = () => { m.remove(); document.removeEventListener("click", close); };
  setTimeout(() => document.addEventListener("click", close), 0);
  m.addEventListener("click", (e) => {
    e.stopPropagation(); const a = e.target.dataset.act; close();
    if (a === "open") openPair(l.id); if (a === "clone") linkProductModal(D, { clone: l }); if (a === "broker") brokerSheet(D, [l]); if (a === "void") voidPair(D, l);
  });
}
document.addEventListener("click", (e) => { if (e.target.id === "f-void") { const id = $("#pair-drawer")?.dataset.pair; if (id) loadFsvp().then((D) => voidPair(D, D.link[id])); } });

// ---------- Voided / Archived records (immutable list) ----------
async function voidedPage() {
  const D = await loadFsvp();
  const sets = [["links", "supplier_foods", (r) => `${D.sup[r.supplier_id]?.name ?? ""} · ${D.item[r.item_id] ? D.item[r.item_id].code + " " + D.item[r.item_id].name : r.name}`],
    ["evals", "fsvp_evaluations", (r) => `${r.signed_at ? "Signed" : "Draft"} evaluation ${fmtDate(r.evaluation_date)} — ${D.sup[r.supplier_id]?.name ?? ""}`],
    ["verifs", "verification_activities", (r) => `${ACTIVITY[r.activity_type] ?? r.activity_type} ${fmtDate(r.activity_date ?? r.due_date)} — ${D.sup[r.supplier_id]?.name ?? ""}`],
    ["cas", "corrective_actions", (r) => `CAPA: ${r.issue}`], ["docs", "supplier_documents", (r) => `${r.doc_type} — ${r.file_path?.split("/").pop()?.replace(/^\d+-/, "") ?? ""}`],
    ["coas", "coa_results", (r) => `COA lot ${r.lot_number}`], ["hzRows", "hazard_rows", (r) => `Hazard: ${r.hazard}`], ["assur", "customer_assurances", (r) => `Customer assurance: ${r.customer_name}`], ["specs", "item_specs", (r) => `Spec: ${r.parameter}`]];
  const rows = sets.flatMap(([k, table, name]) => (D.voided[k] ?? []).map((r) => ({ table, r, name: name(r) }))).sort((a, b) => String(b.r.voided_at).localeCompare(String(a.r.voided_at)));
  view.innerHTML = `<a href="#/fsvp" class="back">← Summary</a><div class="ws-head"><div><h1>Voided / Archived records</h1><p class="help">Records voided by mistake or no longer in use. They're hidden from the working screens and can never be erased (21 CFR 1.510). Admins can restore one.</p></div></div>
    <div class="card flush">${rows.length ? `<table class="compact"><thead><tr><th>Record</th><th>Type</th><th>Reason</th><th>Voided by</th><th>When</th><th></th></tr></thead><tbody>${rows.map(({ table, r, name }) => `<tr><td>${esc(name)}</td><td>${esc(VOID_LABEL[table])}</td><td>${esc(r.void_reason ?? "")}</td><td>${esc(r.voided_by ?? "")}</td><td>${fmtDateTime(r.voided_at)}</td>
      <td>${myRole === "admin" ? `<button data-restore="${esc(table)}" data-id="${esc(r.id)}">Restore</button>` : ""}</td></tr>`).join("")}</tbody></table>` : empty("Nothing voided", "Voided records will appear here.")}</div>`;
  $$("[data-restore]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await askYes("Restore this record to the working screens?"))) return;
    const t = b.dataset.restore;
    await q(sb.from(t).update({ voided_at: null, ...(t === "supplier_foods" ? { active: true } : t === "supplier_documents" ? { doc_status: "current" } : {}) }).eq("id", b.dataset.id));
    toast("Restored."); route();
  }));
}
// ---------- Dec 1: focused supplier view, Home launchpad, Reporting (admins), email settings ----------

// Selected supplier = full-width workspace: the left panel hides, a Back control returns to the list.
function supplierFocusHeader(D, s, tab, openCAs) {
  const tabs = [...SUP_TABS, ["__link", "Link an item"]];
  const href = (k) => (k === "__link" ? `#/onboard?supplier=${s.id}` : `#/suppliers/${s.id}/${k}`);
  const sc = supplierScore(s, D.events, D.links);
  return `<div class="focus-bar">
      ${avatar(s.name)}<div class="focus-title"><h1>${esc(s.name)}</h1><span class="muted">${esc([s.country, STATUS_LABEL[s.fsvp_status], `FDA ${sc.score}%`].filter(Boolean).join(" · "))}</span></div>${tab === "overview" ? `<button type="button" class="btn no-print sup-print" onclick="window.print()" title="Print this supplier's overview">Print</button>` : ""}</div>
    <section class="card sup-desc" id="sup-desc">
      ${s.description ? `<p class="desc-text">${esc(s.description)}</p>${canEdit() ? `<button class="link" id="desc-edit">Edit</button>` : ""}`
        : `<div class="desc-empty"><span class="muted">No supplier description provided.</span>${canEdit() ? `<button id="desc-edit">Add</button>` : ""}</div>`}
    </section>
    <nav class="focus-tabs hidden" aria-label="Supplier sections">${tabs.map(([k, l]) => `<a href="${href(k)}" class="${k === tab ? "on" : ""}">${esc(l)}${k === "capas" && openCAs ? ` <span class="pill">${openCAs}</span>` : ""}</a>`).join("")}</nav>`;
}
document.addEventListener("click", async (e) => {
  if (e.target.id !== "desc-edit") return;
  const id = (location.hash.match(/^#\/suppliers\/([^/?]+)/) || [])[1]; if (!id) return;
  const cur = $("#sup-desc .desc-text")?.textContent ?? "";
  const box = $("#sup-desc");
  box.innerHTML = `<label>Supplier description<textarea id="desc-in" rows="4" placeholder="What this supplier makes for us, where, and anything QA should know">${esc(cur)}</textarea></label><div class="actions"><button class="primary" id="desc-save">Save</button><button id="desc-cancel">Cancel</button></div>`;
  $("#desc-in").focus();
  $("#desc-cancel").onclick = () => route();
  $("#desc-save").onclick = async () => { await q(sb.from("suppliers").update({ description: $("#desc-in").value.trim() || null }).eq("id", id)); toast("Description saved."); route(); };
});
// Supplier page, or one supplier picked in Reports (Marcus, Dec 1) → left panel closes.
// Dec 1, 5:45 PM: the supplier page's "← Back" (to the All suppliers page) was removed, so the supplier page keeps the left
// panel for getting around; only the one-supplier Reports view (which has its own ← Back to Reports) still hides it.
const isFocusHash = () => /^#\/reporting\?(.*&)?supplier=[^&]+/.test(location.hash);
// Body flag drives the layout: the sidebar hides while a supplier is open.
window.addEventListener("hashchange", () => document.body.classList.toggle("supplier-focus", isFocusHash()));
document.body.classList.toggle("supplier-focus", isFocusHash());

// ---------- Home: the landing page after sign-in ----------
const HOME_CARDS = () => [
  // Grouped the way Registrar Corp's FSVP software groups its records (Dec 1).
  ["Foreign Suppliers & Products", [
    ["#/suppliers", "Foreign suppliers", "All foreign suppliers and their FDA scorecards"],
    ["#/items", "Products", "Finished products, ingredients and packaging"],
    ["#/onboard", "Add supplier & product", "Link a product, hazard analysis, approval", "edit"],
    ["#/fsvp/compare", "Compare suppliers", "Side-by-side for one product, backup sourcing"],
  ]],
  ["FSVP Records", [
    ["#/monitoring", "Verification activities", "Audits, sampling and testing, record reviews"],
    ["#/calendar", "Verification calendar", "Audits, COAs and reviews coming due"],
    ["#/command", "Action queue", "Everything due, ranked by urgency"],
    ["#/capas", "CAPAs", "Corrective actions and holds"],
  ]],
  ["Documents", [
    ["#/vault", "Documents", "Certificates, audit reports, COAs, translations"],
  ]],
  ["FSVP Program", [
    ["#/program", "FSVP program", "Written procedures, importer identity, QI credentials"],
    ["#/team", "Qualified individuals", "Who can sign, training and languages"],
    ["#/voided", "Voided / archived records", "Mistakes kept on file, never erased"],
  ]],
  ["Admin", [
    ["#/reporting", "Reporting", "KPIs, FDA findings and alerts by supplier and date", "admin"],
    ["#/admin/users", "Users & access", "Invite people, roles, companies", "admin"],
    ["#/admin/email", "Email notifications", "Alert and summary recipients, test email", "admin"],
    ["#/admin/companies", "Companies", "Subsidiaries and importer details", "admin"],
    ["#/admin/system", "System", "Jobs, connections and health checks", "admin"],
  ]],
];
const canSee = (need) => !need || (need === "admin" ? myRole === "admin" : canEdit());
async function homePage() {
  const D = await loadFsvp();
  const red = D.pairs.filter((l) => extraBlockers(D, l).length || (D.item[l.item_id] && readiness(D, l.supplier_id, l.item_id, addDays(14)).light === "red")).length;
  // Open alerts for active suppliers only (archived/hidden duplicates don't count), Dec 8.
  const openAlerts = D.alerts.filter((a) => a.status === "open" && (a.kind ?? "fda") === "fda" && (!a.supplier_id || (D.sup[a.supplier_id] && !D.sup[a.supplier_id].archived_at && !D.sup[a.supplier_id].hidden_at)));
  const openA = openAlerts.length;
  // Only what the left panel doesn't already have (Summary, Home, Reports, Suppliers, Admin live there).
  const inPanel = (h) => ["#/fsvp", "#/home", "#/reporting", "#/suppliers"].includes(h) || h.startsWith("#/admin/");
  const ICON = { "#/items": "📦", "#/fsvp/compare": "⚖️", "#/monitoring": "🔎", "#/onboard": "➕", "#/calendar": "📅", "#/capas": "🛠", "#/command": "✅", "#/vault": "📄", "#/program": "📘", "#/team": "👤", "#/voided": "🗄" };
  const HIDE = ["#/capas"]; // Marcus, Dec 1: not needed on Home
  const tiles = HOME_CARDS().flatMap(([, cards]) => cards).filter((c) => canSee(c[3]) && !inPanel(c[0]) && !HIDE.includes(c[0]));
  view.innerHTML = `<div class="home-hello"><div class="avatar big">${esc((me?.email ?? "?")[0].toUpperCase())}</div><h1>Hi ${esc((me?.email ?? "").split("@")[0])}</h1></div>
    <div class="home-stats">
      <div class="tcard ${red ? "t-bad" : ""}"><span class="tn">${red}</span><span class="tl">Blocked</span></div>
      <button type="button" class="tcard ${openA ? "t-warn" : ""}" id="fda-alerts-tile" title="See the list of open FDA alerts"><span class="tn">${openA}</span><span class="tl">FDA alerts ›</span></button>
    </div>
    ${can("health") ? `<section class="card fda-health" id="fda-health" aria-live="polite">${fdaHealthHtml({ state: "checking" })}</section>` : ""}
    <div class="home-tiles hidden">${tiles.map(([h, t]) => `<a class="home-tile" href="${h}"><span class="ht-ic">${ICON[h] ?? "•"}</span><span>${esc(t)}</span></a>`).join("")}</div>`;
  if (can("health")) startFdaHealth(D); // system status is for admins only (Marcus, Dec 12)
  $("#fda-alerts-tile")?.addEventListener("click", () => showFdaAlertsPopup(D, openAlerts));
}

// ---------- FDA alerts pop-up (Dashboard, Dec 8) ----------
// Clicking the "FDA alerts" number opens a window listing every open alert, grouped by supplier (most critical first),
// with the FDA record behind each one. Close with ✕, Esc or a click outside; click the number again to reopen.
function showFdaAlertsPopup(D, alerts) {
  document.querySelector(".fa-modal")?.remove();
  const SEV = { critical: 0, warning: 1, info: 2 };
  const ev = Object.fromEntries(D.events.map((e) => [e.id, e]));
  const groups = new Map();
  for (const a of alerts) { const k = a.supplier_id ?? "none"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
  const list = [...groups.entries()].map(([sid, as]) => ({ sid, name: D.sup[sid]?.name ?? "No supplier", country: D.sup[sid]?.country ?? "",
    as: as.sort((x, y) => (SEV[x.severity] ?? 3) - (SEV[y.severity] ?? 3) || String(y.created_at).localeCompare(String(x.created_at))),
    crit: as.filter((a) => a.severity === "critical").length }))
    .sort((x, y) => y.crit - x.crit || y.as.length - x.as.length || x.name.localeCompare(y.name));
  const nCrit = alerts.filter((a) => a.severity === "critical").length;
  const sevBadge = (s) => badge(s === "critical" ? "critical" : s === "warning" ? "warning" : "muted", s === "critical" ? "Critical" : s === "warning" ? "Warning" : "Info");
  const row = (a) => { const e = a.event_id ? ev[a.event_id] : null; return `<li class="fa-item" data-sev="${esc(a.severity ?? "")}">
      <div class="fa-line">${sevBadge(a.severity)} <strong>${esc(a.title ?? "FDA alert")}</strong></div>
      ${e ? `<div class="fa-ev">${esc(EV_LABEL[e.source] ?? e.source)}${e.event_date ? ` · ${fmtDate(e.event_date)}` : ""}${e.summary ? ` · ${esc(String(e.summary).slice(0, 180))}` : ""}</div>` : ""}
      <div class="fa-meta">Alert opened ${fmtDate(a.created_at)}${e?.needs_match_review ? " · <strong>matched by name, confirm it's this supplier</strong>" : ""}${httpUrl(e?.url) ? ` · <a href="${esc(e.url)}" target="_blank" rel="noopener">View at FDA ↗</a>` : ""}${a.supplier_id && e ? ` · <a href="#/suppliers/${esc(a.supplier_id)}/overview?event=${esc(e.id)}" data-close>Open record</a>` : ""}</div></li>`; };
  const m = document.createElement("div");
  m.className = "modal fa-modal";
  m.innerHTML = `<div class="card modal-card fa-card" role="dialog" aria-modal="true" aria-labelledby="fa-title">
    <div class="sn-top"><h2 id="fa-title">Open FDA alerts <span class="muted small">(${alerts.length}${nCrit ? `, ${nCrit} critical` : ""})</span></h2><button type="button" class="sn-x fa-x" aria-label="Close">✕</button></div>
    ${alerts.length ? `<div class="fa-filter" role="group" aria-label="Show"><button type="button" class="fa-f on" data-f="all">All (${alerts.length})</button><button type="button" class="fa-f" data-f="critical">Critical only (${nCrit})</button></div>
    <div class="fa-body">${list.map((g) => `<section class="fa-sup"><div class="fa-sup-head"><a href="#/suppliers/${esc(g.sid)}/overview" data-close><strong>${esc(g.name)}</strong></a> <span class="muted small">${esc([g.country, plural(g.as.length, "alert"), g.crit ? `${g.crit} critical` : ""].filter(Boolean).join(" · "))}</span></div><ul class="fa-list">${g.as.map(row).join("")}</ul></section>`).join("")}</div>`
    : `<p class="muted">No open FDA alerts. 🎉</p>`}</div>`;
  document.body.appendChild(m);
  const close = () => { m.remove(); document.removeEventListener("keydown", onKey); $("#fda-alerts-tile")?.focus(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest(".fa-x") || e.target.closest("[data-close]")) close(); });
  m.querySelectorAll(".fa-f").forEach((b) => b.addEventListener("click", () => {
    m.querySelectorAll(".fa-f").forEach((x) => x.classList.toggle("on", x === b));
    const only = b.dataset.f === "critical";
    m.querySelectorAll(".fa-item").forEach((li) => li.classList.toggle("hidden", only && li.dataset.sev !== "critical"));
    m.querySelectorAll(".fa-sup").forEach((sec) => sec.classList.toggle("hidden", !sec.querySelector(".fa-item:not(.hidden)")));
  }));
  m.querySelector(".fa-x")?.focus();
}

// ---------- FDA data health (Dashboard, Dec 2) ----------
// Two signals, both real: (1) a live round trip to FDA through the FDA cowboy (an FEI lookup, timed), repeated every
// 5 minutes while the Dashboard is open; (2) the last full (all-suppliers) daily FDA check from monitor_runs; one-supplier "Check now" runs don't count. Green = FDA answered and the
// daily check ran in the last 2 days without errors; amber = FDA slow/partial or the daily check is late/partial;
// red = FDA didn't answer.
let FDA_HEALTH_TIMER = 0;
const FDA_HEALTH_EVERY = 5 * 60 * 1000;
function fdaHealthHtml(h) {
  const dot = { checking: "hl-wait", ok: "hl-ok", warn: "hl-warn", bad: "hl-bad" }[h.state];
  const title = { checking: "Checking FDA connection…", ok: "FDA data is live", warn: "FDA data: needs a look", bad: "FDA isn't answering" }[h.state];
  const run = h.run;
  const runLine = !run ? "FDA data hasn't been refreshed yet."
    : `Last FDA data refresh ${fmtDateTime(run.finished_at ?? run.started_at)} · ${run.suppliers_checked ?? 0} ${run.suppliers_checked === 1 ? "supplier" : "suppliers"} · ${run.new_events ?? 0} new FDA records${run.status === "partial" ? " · some sources had errors" : ""}${!run.finished_at ? " · still running" : ""}`;
  return `<div class="hl-row"><span class="hl-dot ${dot}" aria-hidden="true"></span><div class="hl-main"><strong>${title}</strong>
      <div class="muted small">${h.state === "checking" ? "Asking FDA for a test record…" : esc(h.ping ?? "")}</div>
      ${h.state === "checking" && !run ? "" : `<div class="muted small">${esc(runLine)}</div>`}
      <div class="muted small">Next full refresh (all suppliers): ${esc(nextFdaRun())} · connection rechecked every 5 minutes${h.at ? ` · last ${new Date(h.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</div></div>
    <button type="button" class="link" id="fda-health-now">Check now</button></div>`;
}
// The full FDA check runs every day at 6:17 AM Eastern (pg_cron "17 11 * * *" UTC).
function nextFdaRun() {
  const d = new Date(); const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 11, 17));
  while (t <= d) t.setUTCDate(t.getUTCDate() + 1);
  return t.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
async function checkFdaHealth(D) {
  const box = $("#fda-health"); if (!box) return;
  box.innerHTML = fdaHealthHtml({ state: "checking", run: box._run });
  // A different real FEI each time (the app's facilities/suppliers), so FDA itself is asked rather than a cache.
  const feis = [...new Set([...(D.facilities ?? []).map((f) => f.fei_number), ...[...MENU_SUPS, ...MENU_ARCH].map((s) => s.fei_number)].filter(Boolean).map(String))];
  const fei = feis.length ? feis[Math.floor(Date.now() / FDA_HEALTH_EVERY) % feis.length] : "3004306116";
  TA_FDA_CACHE.delete(`${fei}|`);
  const t0 = performance.now();
  const [r, runs] = await Promise.all([taFda(fei, null), sb.from("monitor_runs").select("*").gt("suppliers_checked", 1).order("started_at", { ascending: false }).limit(1).then((x) => x.data ?? [], () => [])]);
  const ms = Math.round(performance.now() - t0), run = runs[0] ?? null;
  box._run = run;
  if (!box.isConnected) return;
  const answered = !r.error, found = (r.firms ?? []).some((f) => String(f.fei) === fei);
  const slow = (r.notes ?? []).some((n) => /timeout|rate_limited|unavailable/.test(n));
  const ageDays = run ? (Date.now() - new Date(run.finished_at ?? run.started_at)) / 864e5 : 99;
  const runOk = run && run.finished_at && run.status === "ok" && ageDays <= 2;
  const state = !answered ? "bad" : slow || !runOk ? "warn" : "ok";
  const ping = !answered ? `No answer from FDA (${r.error === "timeout" ? "timed out" : r.error}). The app keeps working; FDA data will refresh when it's back.`
    : `FDA answered in ${(ms / 1000).toFixed(1)} s${found ? ` (test record FEI ${fei} found)` : ""}${slow ? " · one FDA source was slow or busy" : ""}.`;
  box.innerHTML = fdaHealthHtml({ state, ping, run, at: Date.now() });
}
function startFdaHealth(D) {
  clearInterval(FDA_HEALTH_TIMER);
  checkFdaHealth(D);
  FDA_HEALTH_TIMER = setInterval(() => { if ($("#fda-health")) checkFdaHealth(D); else clearInterval(FDA_HEALTH_TIMER); }, FDA_HEALTH_EVERY);
}
document.addEventListener("click", (e) => { if (e.target.id === "fda-health-now") loadAll().then(checkFdaHealth); });

// ---------- Admin → Email notifications ----------
async function adminEmail() {
  if (needFeature("email", "Email notifications")) return;
  const [{ data: cfg }, { data: log }] = await Promise.all([sb.from("email_settings").select("*").eq("id", 1).maybeSingle(), sb.from("email_log").select("*").order("created_at", { ascending: false }).limit(25)]);
  const c = cfg ?? {};
  const roleBoxes = (name, sel) => Object.keys(ROLES).map((r) => `<label class="check"><input type="checkbox" name="${name}" value="${r}" ${(sel ?? []).includes(r) ? "checked" : ""}> ${esc(ROLE_NAME[r] ?? r)}s</label>`).join("");
  view.innerHTML = `<div class="ws-head"><div><h1>Email notifications</h1><p class="help">Event alerts go out when the FDA monitor records a new finding. Summaries go out on a schedule. Sent through Resend; the API key is a Supabase secret, never stored in the app.</p></div></div>
    <form id="em-form" class="card form-grid">
      <fieldset class="wide"><legend>Event alerts (new FDA findings, recalls, warning letters, import alerts)</legend>
        <label class="check"><input type="checkbox" name="events_enabled" ${c.events_enabled ? "checked" : ""}> Send event alerts</label>
        <label>Minimum severity<select name="event_min_severity">${opts([["info", "Everything"], ["warning", "Warning and critical"], ["critical", "Critical only"]], c.event_min_severity)}</select></label>
        <label>Extra recipients (comma separated)<input name="event_recipients" value="${esc((c.event_recipients ?? []).join(", "))}"></label>
        <div class="chips">Also send to every active: ${roleBoxes("event_roles", c.event_roles)}</div></fieldset>
      <fieldset class="wide"><legend>Periodic summary</legend>
        <label class="check"><input type="checkbox" name="digest_enabled" ${c.digest_enabled ? "checked" : ""}> Send summaries</label>
        <label>How often<select name="digest_frequency">${opts([["monthly", "Monthly (1st of the month, 7:27 AM ET)"], ["weekly", "Weekly (Monday 7:27 AM ET)"], ["daily", "Daily (7:27 AM ET)"]], c.digest_frequency ?? "monthly")}</select></label>
        <label>Extra recipients (comma separated)<input name="digest_recipients" value="${esc((c.digest_recipients ?? []).join(", "))}"></label>
        <div class="chips">Also send to every active: ${roleBoxes("digest_roles", c.digest_roles)}</div></fieldset>
      <div class="wide actions"><button class="primary" type="submit">Save settings</button><button type="button" id="em-prev-d">Preview summary</button><button type="button" id="em-prev-e">Preview event alert</button><button type="button" id="em-test">Send test email to me</button></div>
    </form>
    <section class="card" id="em-preview" hidden></section>
    <section class="card"><h2>Recent sends</h2>${(log ?? []).length ? `<table class="compact"><tbody>${log.map((r) => `<tr><td class="small">${fmtDateTime(r.created_at)}</td><td>${esc(r.kind)}</td><td>${badge(r.status === "sent" ? "ok" : r.status === "failed" ? "critical" : "warning", r.status.replace("_", " "))}</td><td class="small">${esc(r.subject ?? "")}<div class="muted">${esc((r.recipients ?? []).join(", "))}${r.error ? " · " + esc(r.error) : ""}</div></td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing sent yet.</p>`}</section>`;
  const f = $("#em-form");
  const list = (v) => (v ?? "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = [...list(f.event_recipients.value), ...list(f.digest_recipients.value)].filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (bad.length) return toast("Not a valid email: " + bad.join(", "), 6000);
    await q(sb.from("email_settings").update({ events_enabled: f.events_enabled.checked, digest_enabled: f.digest_enabled.checked, event_min_severity: f.event_min_severity.value, digest_frequency: f.digest_frequency.value,
      event_recipients: list(f.event_recipients.value), digest_recipients: list(f.digest_recipients.value),
      event_roles: $$("input[name=event_roles]:checked", f).map((x) => x.value), digest_roles: $$("input[name=digest_roles]:checked", f).map((x) => x.value), updated_by: me.email, updated_at: new Date().toISOString() }).eq("id", 1));
    toast("Email settings saved."); route();
  });
  const call = async (body) => { const { data, error } = await sb.functions.invoke("fsvp-notify", { body }); if (error) { toast("Couldn't reach the email service: " + error.message, 7000); return null; } return data; };
  const preview = async (which) => {
    const r = await call({ type: "preview", which }); if (!r?.ok) return toast(r?.error ?? "Preview failed", 6000);
    const box = $("#em-preview"); box.hidden = false;
    box.innerHTML = `<h2>Preview</h2><p class="small"><strong>Subject:</strong> ${esc(r.subject)}<br><strong>Would go to:</strong> ${esc(((which === "event" ? r.event_to : r.digest_to) ?? []).join(", ") || "nobody yet")}</p><iframe class="em-frame" sandbox="" title="Email preview"></iframe>`;
    $(".em-frame", box).srcdoc = r.html;
  };
  $("#em-prev-d").onclick = () => preview("digest");
  $("#em-prev-e").onclick = () => preview("event");
  $("#em-test").onclick = async () => { const r = await call({ type: "test" }); if (!r) return; toast(r.ok ? "Test email sent to " + me.email : r.status === "not_configured" ? "Email isn't set up yet: add the RESEND_API_KEY and EMAIL_FROM secrets in Supabase." : "Not sent: " + (r.error ?? r.status), 8000); route(); };
}
// ---------- Reports (admins only): a report library in the style of Registrar Corp's FSVP reporting ----------
// URL: #/reporting?report=<key>&supplier=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD&status=<value>&window=<days>
// Every report is built from data already loaded by loadFsvp(); nothing here writes to the database.
// Picking a supplier opens the same full-width supplier view as the left panel (see isFocusHash in 0g).

// One definition per report. build(D, F) returns { kpis: [[value, label, tone]], cols, rows }.
// Each column: { h: header, v: (row) => plain value for sorting and CSV, html?: (row) => cell markup }.
const REPORTS = [
  { key: "fda", group: "Compliance Monitor", label: "FDA actions", desc: "Inspections, 483 citations, import refusals, recalls and warning letters the FDA monitor found.", range: true,
    status: [["", "All types"], ["inspection", "Inspections"], ["citation", "483 citations"], ["compliance_action", "Compliance actions"], ["import_refusal", "Import refusals"], ["import_alert", "Import alerts"], ["recall", "Recalls"], ["warning_letter", "Warning letters"]],
    build(D, F) {
      const rows = D.events.filter((e) => rpSup(F, e.supplier_id) && !e.match_rejected && rpIn(F, e.event_date ?? e.first_seen_at) && (!F.status || e.source === F.status))
        .sort((a, b) => String(b.event_date ?? "").localeCompare(String(a.event_date ?? "")));
      return { kpis: [[rows.length, "FDA actions", rows.length ? "t-warn" : ""], [rows.filter((e) => e.source === "import_refusal").length, "Import refusals"], [rows.filter((e) => e.source === "warning_letter").length, "Warning letters", rows.some((e) => e.source === "warning_letter") ? "t-bad" : ""], [rows.filter((e) => e.source === "recall").length, "Recalls"]],
        rows, cols: [
          { h: "Date", v: (e) => e.event_date ?? "", html: (e) => fmtDate(e.event_date) },
          rpSupCol(D, (e) => e.supplier_id),
          { h: "Type", v: (e) => rpWords(e.source) },
          { h: "Classification", v: (e) => e.classification ?? "" },
          { h: "FDA ID", v: (e) => e.external_id ?? "" },
          { h: "Details", v: (e) => (e.summary ?? "").slice(0, 200), html: (e) => `<span class="small">${esc((e.summary ?? "").slice(0, 160))}</span>` },
        ] };
    } },
  { key: "alerts", group: "Compliance Monitor", label: "Compliance alerts", desc: "Alerts raised from FDA actions, by severity and whether someone has dealt with them.", range: true,
    status: [["", "Any status"], ["open", "Open"], ["acknowledged", "Acknowledged"], ["resolved", "Resolved"]],
    build(D, F) {
      const rows = D.alerts.filter((a) => rpSup(F, a.supplier_id) && rpIn(F, a.created_at) && (!F.status || a.status === F.status))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { kpis: [[rows.length, "Alerts"], [rows.filter((a) => a.severity === "critical").length, "Critical", rows.some((a) => a.severity === "critical") ? "t-bad" : ""], [rows.filter((a) => a.status === "open").length, "Still open", rows.some((a) => a.status === "open") ? "t-warn" : ""]],
        rows, cols: [
          { h: "Raised", v: (a) => String(a.created_at ?? "").slice(0, 10), html: (a) => fmtDate(a.created_at) },
          rpSupCol(D, (a) => a.supplier_id),
          { h: "Severity", v: (a) => a.severity ?? "", html: (a) => `<span class="rp-pill rp-${a.severity === "critical" ? "bad" : a.severity === "warning" ? "warn" : "ok"}">${esc(a.severity ?? "")}</span>` },
          { h: "Alert", v: (a) => a.title ?? "" },
          { h: "Status", v: (a) => rpWords(a.status) },
        ] };
    } },
  { key: "suppliers", group: "Foreign Suppliers", label: "Supplier compliance status", desc: "Every foreign supplier with its FSVP status, FEI, FDA score, open alerts and next reevaluation.",
    status: [["", "Any FSVP status"], ...STATUSES.filter((k) => k !== "not_required").map((k) => [k, STATUS_LABEL[k]])],
    build(D, F) {
      const rows = D.suppliers.filter((s) => s.fsvp_status !== "not_required" && rpSup(F, s.id) && (!F.status || s.fsvp_status === F.status))
        .map((s) => ({ s, sc: supplierScore(s, D.events, D.links).score, open: D.alerts.filter((a) => a.supplier_id === s.id && a.status === "open").length, products: D.pairs.filter((l) => l.supplier_id === s.id).length }))
        .sort((a, b) => a.sc - b.sc);
      return { kpis: [[rows.length, "Foreign suppliers"], [rows.filter((r) => r.s.fsvp_status === "approved").length, "Approved"], [rows.filter((r) => ["watch", "hold"].includes(r.s.fsvp_status)).length, "Watch or hold", rows.some((r) => r.s.fsvp_status === "hold") ? "t-bad" : ""], [rows.filter((r) => !r.s.fei_number).length, "Missing FEI", rows.some((r) => !r.s.fei_number) ? "t-warn" : ""]],
        rows, cols: [
          rpSupCol(D, (r) => r.s.id),
          { h: "Country", v: (r) => r.s.country ?? "" },
          { h: "FEI", v: (r) => r.s.fei_number ?? "" },
          { h: "FSVP status", v: (r) => STATUS_LABEL[r.s.fsvp_status] ?? "", html: (r) => statusBadge(r.s.fsvp_status) },
          { h: "FDA score", v: (r) => r.sc, html: (r) => `<span class="rp-score sc-${scoreBand(r.sc)}">${r.sc}%</span>` },
          { h: "Open alerts", v: (r) => r.open },
          { h: "Products", v: (r) => r.products },
          { h: "Next reevaluation", v: (r) => r.s.next_evaluation_due ?? "", html: (r) => rpDue(r.s.next_evaluation_due) },
        ] };
    } },
  { key: "reevaluations", group: "FSVP Records", label: "Reevaluations due", desc: "Suppliers due for their 3-year FSVP reevaluation (21 CFR 1.505(c)) within the window, or already overdue.", window: true,
    build(D, F) {
      const lim = addDays(F.window);
      const rows = D.suppliers.filter((s) => s.fsvp_status !== "not_required" && rpSup(F, s.id) && (!s.next_evaluation_due || s.next_evaluation_due <= lim))
        .sort((a, b) => String(a.next_evaluation_due ?? "0").localeCompare(String(b.next_evaluation_due ?? "0")));
      return { kpis: [[rows.filter((s) => s.next_evaluation_due && daysUntil(s.next_evaluation_due) < 0).length, "Overdue", "t-bad"], [rows.filter((s) => s.next_evaluation_due && daysUntil(s.next_evaluation_due) >= 0).length, `Due in ${F.window} days`, "t-warn"], [rows.filter((s) => !s.next_evaluation_due).length, "Never evaluated"]],
        rows, cols: [
          rpSupCol(D, (s) => s.id),
          { h: "Last evaluation", v: (s) => s.last_evaluation_date ?? "", html: (s) => fmtDate(s.last_evaluation_date) || `<span class="muted">None</span>` },
          { h: "Reevaluation due", v: (s) => s.next_evaluation_due ?? "", html: (s) => rpDue(s.next_evaluation_due) },
          { h: "FSVP status", v: (s) => STATUS_LABEL[s.fsvp_status] ?? "", html: (s) => statusBadge(s.fsvp_status) },
        ] };
    } },
  { key: "verifications", group: "FSVP Records", label: "Supplier verification activities", desc: "Onsite audits, sampling and testing, and record reviews: done, scheduled and overdue (21 CFR 1.506).", range: true,
    status: [["", "Any status"], ["done", "Done"], ["scheduled", "Scheduled"], ["overdue", "Overdue"]],
    build(D, F) {
      const late = (v) => v.status === "scheduled" && v.due_date && daysUntil(v.due_date) < 0;
      const rows = D.verifs.filter((v) => !v.voided_at && rpSup(F, v.supplier_id) && rpIn(F, v.activity_date ?? v.due_date) && (!F.status || (F.status === "overdue" ? late(v) : v.status === F.status)))
        .sort((a, b) => String(b.activity_date ?? b.due_date ?? "").localeCompare(String(a.activity_date ?? a.due_date ?? "")));
      return { kpis: [[rows.filter((v) => v.status === "done").length, "Done"], [rows.filter((v) => v.result === "fail").length, "Failed", rows.some((v) => v.result === "fail") ? "t-bad" : ""], [rows.filter(late).length, "Overdue", rows.some(late) ? "t-warn" : ""]],
        rows, cols: [
          { h: "Date", v: (v) => v.activity_date ?? v.due_date ?? "", html: (v) => fmtDate(v.activity_date ?? v.due_date) },
          rpSupCol(D, (v) => v.supplier_id),
          { h: "Product", v: (v) => D.linkName(D.link?.[v.food_id]) },
          { h: "Activity", v: (v) => rpWords(v.activity_type) },
          { h: "Status", v: (v) => (late(v) ? "Overdue" : rpWords(v.status)), html: (v) => (late(v) ? `<span class="rp-pill rp-bad">Overdue</span>` : esc(rpWords(v.status))) },
          { h: "Result", v: (v) => rpWords(v.result) },
        ] };
    } },
  { key: "documents", group: "Documents", label: "Expiring documents", desc: "Certificates, audit reports and other supplier documents that expire within the window, or already have.", window: true,
    build(D, F) {
      const lim = addDays(F.window), fname = (d) => String(d.file_path ?? "").split("/").pop().replace(/^\d+-/, "");
      const rows = D.docs.filter((d) => d.doc_status === "current" && d.expires_on && d.expires_on <= lim && rpSup(F, d.supplier_id))
        .sort((a, b) => a.expires_on.localeCompare(b.expires_on));
      return { kpis: [[rows.filter((d) => daysUntil(d.expires_on) < 0).length, "Expired", "t-bad"], [rows.filter((d) => daysUntil(d.expires_on) >= 0 && daysUntil(d.expires_on) <= 30).length, "Expire in 30 days", "t-warn"], [rows.length, `Expire in ${F.window} days`]],
        rows, cols: [
          { h: "Expires", v: (d) => d.expires_on, html: (d) => rpDue(d.expires_on) },
          rpSupCol(D, (d) => d.supplier_id),
          { h: "Document type", v: (d) => d.doc_type ?? "" },
          { h: "File", v: (d) => fname(d), html: (d) => `<a href="#/vault?doc=${esc(d.id)}">${esc(fname(d))}</a>` },
          { h: "Reference no.", v: (d) => d.reference_no ?? "" },
        ] };
    } },
];

// ----- small helpers (prefixed rp so they don't clash with other sections) -----
const rpWords = (s) => String(s ?? "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const rpSup = (F, id) => !F.supplier || id === F.supplier;
const rpIn = (F, d) => !!d && String(d).slice(0, 10) >= F.from && String(d).slice(0, 10) <= F.to;
const rpDue = (d) => { if (!d) return `<span class="muted">Not set</span>`; const n = daysUntil(d); return `<span class="${n < 0 ? "rp-pill rp-bad" : n <= 30 ? "rp-pill rp-warn" : ""}">${fmtDate(d)}</span>`; };
const rpSupCol = (D, idOf) => ({ h: "Supplier", v: (r) => D.sup[idOf(r)]?.name ?? "",
  html: (r) => { const s = D.sup[idOf(r)]; return s ? `<a class="rp-supl" href="${rpHref({ supplier: s.id })}">${avatar(s.name)}<span>${esc(s.name)}</span></a>` : `<span class="muted">Internal</span>`; } });
function rpParams() {
  const P = qs(), key = REPORTS.some((r) => r.key === P.get("report")) ? P.get("report") : "fda";
  const win = Number(P.get("window"));
  return { report: key, supplier: P.get("supplier") ?? "", from: P.get("from") ?? addDays(-365), to: P.get("to") ?? today(), status: P.get("status") ?? "", window: [7, 30, 60, 90, 180, 365].includes(win) ? win : 90, sort: P.get("sort") ?? "", dir: P.get("dir") === "asc" ? "asc" : "desc" };
}
// Build a Reports URL from the current filters plus overrides. Switching report clears the report-specific status and sort.
function rpHref(over = {}) {
  const F = { ...rpParams(), ...over };
  if (over.report && over.report !== rpParams().report) { F.status = ""; F.sort = ""; }
  const keep = Object.entries(F).filter(([k, v]) => v !== "" && v != null && !(k === "dir" && !F.sort));
  return `#/reporting?${new URLSearchParams(keep)}`;
}
function rpSorted(out, F) {
  const i = out.cols.findIndex((c) => c.h === F.sort);
  if (i < 0) return out.rows;
  const v = out.cols[i].v, m = F.dir === "asc" ? 1 : -1;
  return [...out.rows].sort((a, b) => { const x = v(a), y = v(b); return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * m; });
}
const rpCsv = (cols, rows) => [cols.map((c) => c.h), ...rows.map((r) => cols.map((c) => c.v(r)))].map((line) => line.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");

// Save a file. Inside the Claude prototype viewer, downloads go through its "downloads" capability; elsewhere, a normal link.
async function rpSave(filename, text, type = "text/csv") {
  const dl = window.claude?.use ? await Promise.race([window.claude.use("downloads"), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null) : null;
  if (dl) { await dl.save({ filename, data: text }); return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + text], { type })); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function reportingPage() {
  if (needFeature("reports", "Reports")) return;
  const F = rpParams(), R = REPORTS.find((r) => r.key === F.report);
  let D;
  try { D = await loadFsvp(); } catch (e) {
    if (e?.superseded) throw e;
    console.error(e);
    view.innerHTML = `<div class="card rp-error"><h2>Reports couldn't load</h2><p class="muted">${esc(e.message ?? "Check your connection and try again.")}</p><button class="primary" id="rp-retry">Try again</button></div>`;
    $("#rp-retry").onclick = () => route(); return;
  }
  let out;
  try { out = R.build(D, F); } catch (e) { console.error(e); out = null; }
  const one = F.supplier ? D.sup[F.supplier] : null;
  const rows = out ? rpSorted(out, F) : [];
  const groups = [...new Set(REPORTS.map((r) => r.group))];
  const kpi = ([n, l, tone = ""]) => `<div class="tcard ${n ? tone : ""}"><span class="tn">${n}</span><span class="tl">${esc(l)}</span></div>`;
  const head = one
    ? `<div class="focus-bar"><a href="${rpHref({ supplier: "" })}" class="btn focus-back">← Back</a>
        ${avatar(one.name)}<div class="focus-title"><h1>${esc(one.name)}</h1><span class="muted">${esc([one.country, STATUS_LABEL[one.fsvp_status], one.fei_number ? `FEI ${one.fei_number}` : ""].filter(Boolean).join(" · "))}</span></div>
        <a class="btn rp-open" href="#/suppliers/${one.id}">Open supplier</a></div>
       <section class="card sup-desc">${one.description ? `<p class="desc-text">${esc(one.description)}</p>` : `<div class="desc-empty"><span class="muted">No supplier description provided.</span></div>`}</section>`
    : `<div class="ws-head"><div><h1>Reports</h1></div></div>`;
  view.innerHTML = `${head}
    <nav class="rp-tabs" aria-label="Reports">${groups.map((g) => `<div class="rp-tgroup"><span class="rp-glabel">${esc(g)}</span>${REPORTS.filter((r) => r.group === g).map((r) => `<a href="${rpHref({ report: r.key })}" class="${r.key === R.key ? "on" : ""}" ${r.key === R.key ? 'aria-current="page"' : ""}>${esc(r.label)}</a>`).join("")}</div>`).join("")}</nav>
    <section class="card rp-body">
      <div class="rp-title"><div><h2>${esc(R.label)}</h2><p class="muted small">${esc(R.desc)}</p></div>
        <div class="rp-actions"><button id="rp-csv" ${rows.length ? "" : "disabled"}>⬇ Export CSV</button><button id="rp-print" ${rows.length ? "" : "disabled"}>Print / PDF</button></div></div>
      <form id="rp-f" class="rp-filters">
        ${one ? "" : `<select name="supplier" aria-label="Supplier">${opts([["", "All foreign suppliers"], ...D.suppliers.filter((s) => s.fsvp_status !== "not_required").map((s) => [s.id, s.name])], F.supplier)}</select>`}
        ${R.range ? `<input type="date" name="from" value="${esc(F.from)}" aria-label="From"><span class="muted">to</span><input type="date" name="to" value="${esc(F.to)}" aria-label="To">` : ""}
        ${R.window ? `<select name="window" aria-label="Window">${opts([7, 30, 60, 90, 180, 365].map((n) => [String(n), `Next ${n} days`]), String(F.window))}</select>` : ""}
        ${R.status ? `<select name="status" aria-label="Filter">${opts(R.status, F.status)}</select>` : ""}
      </form>
      ${out ? `<div class="home-stats rp-kpis">${out.kpis.map(kpi).join("")}</div>
      ${rows.length ? `<div class="rp-scroll"><table class="compact rp-table"><thead><tr>${out.cols.filter((c) => !(one && c.h === "Supplier")).map((c) => `<th><a href="${rpHref({ sort: c.h, dir: F.sort === c.h && F.dir === "desc" ? "asc" : "desc" })}" class="rp-sort">${esc(c.h)}${F.sort === c.h ? (F.dir === "asc" ? " ▲" : " ▼") : ""}</a></th>`).join("")}</tr></thead>
        <tbody>${rows.slice(0, 500).map((r) => `<tr>${out.cols.filter((c) => !(one && c.h === "Supplier")).map((c) => `<td>${c.html ? c.html(r) : esc(c.v(r))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
        <p class="muted small rp-count">${rows.length > 500 ? `Showing 500 of ${rows.length}. Export CSV for all rows.` : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`} · Generated ${fmtDate(today())}</p>`
        : `<div class="rp-empty">${empty("Nothing to report", one ? `No ${R.label.toLowerCase()} for ${one.name} with these filters.` : "No records match these filters. Try a wider date range or a different filter.")}</div>`}`
      : `<div class="rp-error">${empty("This report couldn't be built", "Something in the data didn't look right. Try another report or reload the page.")}</div>`}
    </section>`;
  const f = $("#rp-f");
  f.addEventListener("change", () => { const d = formData(f); go(rpHref({ supplier: one ? F.supplier : d.supplier ?? "", from: d.from ?? F.from, to: d.to ?? F.to, status: d.status ?? "", window: d.window ?? F.window })); });
  $("#rp-csv").onclick = async () => {
    const btn = $("#rp-csv"); btn.disabled = true;
    try {
      const name = `vettly-${R.key}${one ? "-" + one.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() : ""}-${today()}.csv`;
      await rpSave(name, rpCsv(out.cols, rows));
      toast(`Exported ${rows.length} ${rows.length === 1 ? "row" : "rows"}.`);
    } catch (e) { console.error(e); toast(`Export failed: ${e?.message ?? "the download was blocked"}. Try again, or use Print / PDF.`, 8000); }
    finally { btn.disabled = false; }
  };
  $("#rp-print").onclick = () => { try { window.print(); } catch (e) { toast("Printing isn't available here. Use Export CSV instead.", 6000); } };
}
// ---------- Supplier archive (Dec 1): swipe a supplier LEFT in the left panel to archive it (Marcus flipped it from right) ----------
// Archive = suppliers.archived_at is set. Nothing is deleted: every record stays and Restore brings it all back.
const ARCHIVE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/></svg>`;
const SWIPE_AT = 90; // px to the left before letting go archives

async function setArchived(sid, on) {
  await q(sb.from("suppliers").update(on ? { archived_at: new Date().toISOString(), archived_by: me?.email ?? null } : { archived_at: null, archived_by: null }).eq("id", sid));
  await loadSupplierMenu();
}
async function archiveSupplier(sid) {
  const s = MENU_SUPS.find((x) => x.id === sid); if (!s) return;
  try { await setArchived(sid, true); } catch (e) { toast(`Couldn't archive: ${e.message}`, 6000); paintSupplierMenu(); return; }
  const viewing = new RegExp(`supplier(s/|=)${sid}`).test(location.hash);
  if (viewing) go("#/archived"); else route();
  undoToast(`${s.name} archived.`, async () => { await setArchived(sid, false); route(); toast(`${s.name} restored.`); }); // undo within seconds: data is unchanged
}

// Swipe left to archive. Works with a finger, a mouse drag, or a Mac trackpad two-finger swipe (sent as sideways scroll).
// Feels like iOS Mail: the row follows the finger 1:1, the archive symbol fades and grows in, past the threshold the
// panel turns amber with a small pop, pulling further meets gentle resistance, a quick flick counts, and letting go
// glides the row back (or to a resting spot while the confirm dialog is open).
(() => {
  const box = $("#sup-menu"); if (!box) return;
  const HOLD = SWIPE_AT + 24;                 // where the row rests while "Archive …?" is asked
  const rowOf = (a) => a.closest(".sm-row");
  // Rubber band: 1:1 up to the threshold, then each extra pixel moves the row about a third as far.
  const band = (d) => (d <= SWIPE_AT ? d : SWIPE_AT + (d - SWIPE_AT) * 0.35);
  let raf = 0;
  const paint = (a, d) => {                   // d = raw distance to the left (px)
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const r = rowOf(a), x = band(Math.max(0, d));
      a.style.transform = `translateX(${-x}px)`;
      r.style.setProperty("--p", Math.min(1, x / SWIPE_AT).toFixed(3));
      const armed = x >= SWIPE_AT;
      if (armed !== r.classList.contains("arm")) { r.classList.toggle("arm", armed); if (armed) navigator.vibrate?.(8); }
    });
  };
  const start = (a) => { const r = rowOf(a); r.classList.add("swiping", "open"); r.classList.remove("settling"); };
  // Glide to x (0 = closed) with a soft ease-out; when closed, hide the panel once the row is home.
  const settle = (a, x) => {
    cancelAnimationFrame(raf);
    const r = rowOf(a); r.classList.remove("swiping"); r.classList.add("settling");
    a.style.transform = x ? `translateX(${-x}px)` : "";
    r.style.setProperty("--p", Math.min(1, x / SWIPE_AT).toFixed(3));
    r.classList.toggle("arm", x >= SWIPE_AT);
    if (!x) { const done = () => { r.classList.remove("open", "settling", "arm"); a.removeEventListener("transitionend", done); }; a.addEventListener("transitionend", done); setTimeout(done, 450); }
  };
  // Confirm first (Marcus, Dec 1): the row rests open, showing the archive symbol, until the user answers.
  const confirmArchive = (a) => {
    settle(a, HOLD);
    const name = MENU_SUPS.find((x) => x.id === a.dataset.sid)?.name ?? "this supplier";
    askYes(`Archive ${name}? It moves to Archived in the left panel. Nothing is deleted, and you can restore it any time.`).then((yes) => {
      if (!yes) return settle(a, 0);
      rowOf(a).classList.add("leaving"); a.style.transform = "translateX(-110%)";
      setTimeout(() => archiveSupplier(a.dataset.sid), 220);
    });
  };
  // Let go: past the threshold, or a quick flick (> 0.5 px/ms over at least 30 px), archives; otherwise it glides back.
  const release = (a, d, v) => (band(d) >= SWIPE_AT || (v > 0.5 && d > 30) ? confirmArchive(a) : settle(a, 0));
  let cool = 0;                                // ignore leftover trackpad momentum right after a swipe

  // ---- finger / mouse drag ----
  let S = null;
  box.addEventListener("pointerdown", (e) => {
    const a = e.target.closest(".sm-sup"); if (!a || !can("archive") || e.button !== 0 || rowOf(a)?.classList.contains("open")) return;
    S = { a, x: e.clientX, y: e.clientY, d: 0, on: false, id: e.pointerId, t: e.timeStamp, v: 0 };
  });
  box.addEventListener("pointermove", (e) => {
    if (!S || e.pointerId !== S.id) return;
    const dx = e.clientX - S.x, dy = e.clientY - S.y;
    if (!S.on) {
      if (dx < -6 && Math.abs(dx) > Math.abs(dy) * 1.2) { S.on = true; S.x = e.clientX + 6; S.a.setPointerCapture?.(S.id); start(S.a); }
      else if (Math.abs(dy) > 8 || dx > 8) { S = null; return; } else return;
    }
    e.preventDefault();
    const d = Math.max(0, S.x - e.clientX), dt = Math.max(1, e.timeStamp - S.t);
    S.v = 0.7 * ((d - S.d) / dt) + 0.3 * S.v;  // smoothed speed to the left, px/ms
    S.d = d; S.t = e.timeStamp;
    paint(S.a, d);
  });
  const end = (e) => {
    if (!S || e.pointerId !== S.id) return;
    const { a, on, d, v } = S; S = null;
    if (!on) return;
    a.dataset.noclick = "1"; setTimeout(() => delete a.dataset.noclick, 400);
    cool = Date.now() + 500;
    release(a, d, v);
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", end);
  box.addEventListener("dragstart", (e) => { if (e.target.closest?.(".sm-sup")) e.preventDefault(); }); // a dragged link would cancel the swipe
  box.addEventListener("click", (e) => { const a = e.target.closest(".sm-sup"); if (a?.dataset.noclick) { e.preventDefault(); e.stopPropagation(); } }, true);

  // ---- Mac trackpad two-finger swipe (sideways wheel events) ----
  let W = null;
  box.addEventListener("wheel", (e) => {
    const a = e.target.closest(".sm-sup");
    if (!a || !can("archive") || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (Date.now() < cool || (!W && rowOf(a).classList.contains("open"))) return;
    if (W && W.a !== a) return;
    if (!W) { W = { a, d: 0, t: e.timeStamp, v: 0, h: 0 }; start(a); }
    const step = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;   // lines → px on some mice
    const dt = Math.max(1, e.timeStamp - W.t);
    W.d = Math.max(0, W.d + step); W.v = 0.7 * (step / dt) + 0.3 * W.v; W.t = e.timeStamp;
    paint(a, W.d);
    clearTimeout(W.h);
    W.h = setTimeout(() => { const { a: row, d, v } = W; W = null; cool = Date.now() + 600; release(row, d, v); }, 120);
  }, { passive: false });
})();

// ---------- #/archived: the archived bucket ----------
async function archivedPage() {
  let D;
  try { D = await loadAll(); } catch (e) { if (e?.superseded) throw e; view.innerHTML = `<div class="card">${empty("Archived suppliers couldn't load", esc(e.message ?? ""))}<button class="primary" id="ar-retry">Try again</button></div>`; $("#ar-retry").onclick = () => route(); return; }
  const list = [...D.archived.suppliers].sort((a, b) => String(b.archived_at).localeCompare(String(a.archived_at)));
  view.innerHTML = `<div class="ws-head"><div><h1>Archived</h1></div></div>
    <section class="card">${list.length ? `<ul class="rp-sups ar-list">${list.map((s) => `<li><div class="ar-row">${avatar(s.name)}<span class="rp-name"><strong>${esc(s.name)}</strong><span class="muted small">${esc([s.country, `Archived ${fmtDate(s.archived_at)}`, s.archived_by ? `by ${s.archived_by.split("@")[0]}` : ""].filter(Boolean).join(" · "))}</span></span>
        <a class="btn" href="#/suppliers/${s.id}">Open</a>${can("archive") ? `<button class="primary" data-restore="${esc(s.id)}">Restore</button><button class="btn ar-del" data-hide="${esc(s.id)}">Delete</button>` : ""}</div></li>`).join("")}</ul>`
      : empty("Nothing archived", can("archive") ? "Swipe a supplier to the left in the left panel to archive it." : "Archived suppliers will appear here. Only admins can archive.")}</section>
    ${list.length > 1 && can("archive") ? `<p class="ar-foot"><button class="btn ar-del" id="ar-hide-all">Delete all ${list.length} archived</button></p>` : ""}
    ${D.hidden.length ? `<details class="card ar-hidden"><summary>Deleted (${D.hidden.length}) · nothing is erased${can("archive") ? ", bring any back" : ", an admin can bring any back"}</summary><ul class="rp-sups ar-list">${D.hidden.map((s) => `<li><div class="ar-row">${avatar(s.name)}<span class="rp-name"><strong>${esc(s.name)}</strong><span class="muted small">${esc([s.country, `Deleted ${fmtDate(s.hidden_at)}`, s.hidden_by ? `by ${s.hidden_by.split("@")[0]}` : ""].filter(Boolean).join(" · "))}</span></span>
        ${can("archive") ? `<button class="btn" data-unhide="${esc(s.id)}">Bring back</button>` : ""}</div></li>`).join("")}</ul></details>` : ""}`;
  $$("[data-hide]").forEach((b) => b.addEventListener("click", async () => {
    const s = D.sup[b.dataset.hide];
    if (!(await askYes(`Delete ${s.name}? It disappears from the app. Nothing is erased: its documents, FSVP records and FDA history are kept, and you can bring it back any time.`))) return;
    b.disabled = true;
    try { await setHidden([s.id], true); } catch (e) { b.disabled = false; toast(`Couldn't delete: ${e.message}`, 6000); return; }
    route(); undoToast(`${s.name} deleted.`, async () => { await setHidden([s.id], false); route(); });
  }));
  $("#ar-hide-all")?.addEventListener("click", async (e) => {
    if (!(await askYes(`Delete all ${list.length} archived suppliers? They disappear from the app. Nothing is erased, and you can bring any of them back any time.`))) return;
    e.target.disabled = true;
    const ids = list.map((s) => s.id);
    try { await setHidden(ids, true); } catch (err) { e.target.disabled = false; toast(`Couldn't delete: ${err.message}`, 6000); return; }
    route(); undoToast(`${ids.length} archived suppliers deleted.`, async () => { await setHidden(ids, false); route(); });
  });
  $$("[data-unhide]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true; const s = D.sup[b.dataset.unhide];
    try { await setHidden([s.id], false); toast(`${s.name} is back in Archived.`); route(); } catch (e) { b.disabled = false; toast(`Couldn't bring it back: ${e.message}`, 6000); }
  }));
  $$("[data-restore]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    const s = D.sup[b.dataset.restore];
    try { await setArchived(s.id, false); toast(`${s.name} restored. Refreshing its FDA data…`, 20000); route(); } catch (e) { b.disabled = false; toast(`Couldn't restore: ${e.message}`, 6000); return; }
    await refreshAfterRestore(s);
  }));
}

// After a restore, bring the supplier fully up to date: everything it had is back (nothing was deleted), and the FDA
// cowboy re-checks it right away (inspections, 483s, refusals, recalls, FEI suggestions) and picks up any new facilities.
async function refreshAfterRestore(s) {
  const [{ error }] = await Promise.all([
    sb.functions.invoke("fda-monitor", { body: { supplier_id: s.id } }).catch((e) => ({ error: e })),
    syncFacilitiesFromFda(s.id, { force: true }),
  ]);
  await loadSupplierMenu();
  toast(error ? `${s.name} restored. The FDA check didn't run — use "Check FDA now" on its page.` : `${s.name} restored with its latest FDA data.`, 6000);
  if (/^#\/(archived|home)/.test(location.hash) || new RegExp(`^#/suppliers/${s.id}`).test(location.hash)) route();
}

// "Delete" = delete from view. Only archived suppliers can be deleted; they stay archived with every record kept,
// and Bring back returns them to Archived (Restore from there to monitor again).
async function setHidden(ids, on) {
  await q(sb.from("suppliers").update(on ? { hidden_at: new Date().toISOString(), hidden_by: me?.email ?? null } : { hidden_at: null, hidden_by: null }).in("id", ids));
  await loadSupplierMenu();
}
function hiddenBanner(s) {
  setTimeout(() => $("#hid-back")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { await setHidden([s.id], false); await setArchived(s.id, false); toast(`${s.name} is back. Refreshing its FDA data…`, 20000); route(); await refreshAfterRestore(s); }
    catch (err) { e.target.disabled = false; toast(`Couldn't bring it back: ${err.message}`, 6000); }
  }));
  return `<div class="card ar-banner"><strong>${esc(s.name)} was deleted ${fmtDate(s.hidden_at)}.</strong> Nothing was erased. ${can("archive") ? `<button class="primary" id="hid-back">Bring back and monitor</button>` : ""}</div>`;
}
// ---------- Supplier type-ahead (Dec 1) ----------
// Live suggestions for (1) the left-panel "Search suppliers" box and (2) the "Supplier name" field on Add a supplier.
// Two groups: "Existing suppliers in app" (instant, from data already in the browser plus a light items lookup) and
// "Matching FDA records" (filled in when ready, from the FDA cowboy = edge function fda-monitor's read-only search mode,
// which queries the FDA Data Dashboard and openFDA recalls and caches answers server-side).
// A firm that is both in the app and in FDA records is shown once (merged on FEI, else on name + country) with an
// "In FDA records" badge. Stale responses are ignored; FDA problems only show an inline notice, never an error.

const TA_DEBOUNCE = 250, TA_MIN = 2, TA_FDA_TIMEOUT = 15000, TA_FDA_TTL = 5 * 60 * 1000, TA_LOCAL_MAX = 6;
// Country codes used by suppliers -> the names FDA records use (same list as fda-monitor's COUNTRIES, plus a few).
const COUNTRY_NAME = { BR: "Brazil", CA: "Canada", CN: "China", CR: "Costa Rica", DO: "Dominican Republic", EG: "Egypt", HK: "Hong Kong",
  IN: "India", LK: "Sri Lanka", MA: "Morocco", NL: "Netherlands", PE: "Peru", PK: "Pakistan", PT: "Portugal",
  SG: "Singapore", TH: "Thailand", AE: "United Arab Emirates", MX: "Mexico", ES: "Spain", IT: "Italy", KR: "South Korea", VN: "Vietnam", PH: "Philippines", TR: "Turkey" };
const TA_FDA_CACHE = new Map(); // "query|country" -> { at, data } (the server caches too; this saves the round trip)
let TA_ITEMS = null, TA_ITEMS_AT = 0;   // supplier_id -> "code name code name…" for product/SKU matching

const taNorm = (x) => String(x ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// City from a free-text address: first ";" section, notes in brackets dropped, last comma part without digits.
const taCity = (s) => { const parts = String(s.address ?? "").split(";")[0].replace(/\(.*?\)/g, "").split(",").map((x) => x.trim()).filter((x) => x && !/\d/.test(x)); return parts[parts.length - 1] ?? ""; };

// Edit distance <= 1 (one typo) for words of 4+ letters: "cargil" still finds "cargill".
function taNear(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// Score one supplier for a query. Higher is better; 0 = no match.
// exact name 100 · FEI/DUNS/vendor id exact 95 · name prefix 90 · every word starts a name word 80 · name contains 60 ·
// city/country 50 · product/SKU 45 · one-typo word match 30.
function taScore(s, q, products = "") {
  const n = taNorm(s.name), words = q.split(" ");
  const ids = [s.fei_number, s.duns, s.netsuite_vendor_id, s.ffr_number, ...MENU_FACS.filter((f) => f.supplier_id === s.id).map((f) => f.ffr_number)].filter(Boolean).map((x) => String(x).replace(/\D/g, "") || taNorm(x));
  const qd = q.replace(/\D/g, "");
  if (n === q) return 100;
  if (qd.length >= 4 && ids.some((id) => id === qd || id.startsWith(qd))) return 95;
  if (n.startsWith(q)) return 90;
  const nw = n.split(" ");
  if (words.every((w) => nw.some((x) => x.startsWith(w)))) return 80;
  if (n.includes(q)) return 60;
  const place = taNorm([s.address, s.country, COUNTRY_NAME[s.country]].filter(Boolean).join(" "));
  if (words.every((w) => place.split(" ").some((x) => x.startsWith(w)))) return 50;
  if (products && words.every((w) => products.includes(w))) return 45;
  if (words.every((w) => w.length >= 4 ? nw.some((x) => taNear(w, x.slice(0, Math.max(w.length, x.length)))) || nw.some((x) => taNear(w, x)) : nw.some((x) => x.startsWith(w)))) return 30;
  return 0;
}

async function taLoadItems() {
  if (TA_ITEMS && Date.now() - TA_ITEMS_AT < 60000) return TA_ITEMS;
  try {
    const [l, i] = await Promise.all([sb.from("supplier_foods").select("supplier_id,item_id,name"), sb.from("items").select("id,code,name")]);
    const item = Object.fromEntries((i.data ?? []).map((x) => [x.id, x]));
    TA_ITEMS = {};
    for (const r of l.data ?? []) { const it = item[r.item_id]; TA_ITEMS[r.supplier_id] = `${TA_ITEMS[r.supplier_id] ?? ""} ${taNorm([it?.code, it?.name, r.name].filter(Boolean).join(" "))}`; }
    TA_ITEMS_AT = Date.now();
  } catch { TA_ITEMS ??= {}; } // product matching is a bonus; never block suggestions on it
  return TA_ITEMS;
}

function taLocal(q) {
  const prods = TA_ITEMS ?? {};
  // Archived suppliers are still found (marked "Archived"), so nothing seems to vanish from search.
  return [...MENU_SUPS, ...MENU_ARCH, ...MENU_HIDDEN].filter((s) => !CO || s.company_id === CO)
    .map((s) => ({ s, score: taScore(s, q, prods[s.id] ?? taNorm(s.products)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name))
    .slice(0, TA_LOCAL_MAX);
}

// FDA lookup through the FDA cowboy. Resolves { firms, notes } or { error: "timeout" | "rate_limited" | "unavailable" }.
async function taFda(q, country) {
  const key = `${q}|${country ?? ""}`, hit = TA_FDA_CACHE.get(key);
  if (hit && Date.now() - hit.at < TA_FDA_TTL) return hit.data;
  // Dec 10: also FDA's shipment records (fda_firms, every food manufacturer FEI in FDA's import entry files since Oct 2021),
  // so a company that ships to the US but was never inspected or refused still turns up, with its FEI.
  const dir = q.trim().length >= 3 ? sb.rpc("search_fda_firms", { p_q: q.trim(), p_country: country || null }).then((r) => r.data ?? [], () => []) : Promise.resolve([]);
  let data;
  try {
    const call = sb.functions.invoke("fda-monitor", { body: { search: q, country: country || undefined } });
    const res = await Promise.race([call, new Promise((r) => setTimeout(() => r({ timeout: true }), TA_FDA_TIMEOUT))]);
    data = res.timeout ? { error: "timeout" } : res.error ? { error: /429|rate/i.test(res.error.message ?? "") ? "rate_limited" : "unavailable" }
      : { firms: res.data?.firms ?? [], notes: res.data?.notes ?? [] };
  } catch { data = { error: "unavailable" }; }
  const ships = await dir;
  if (ships.length) {
    const firms = data.firms ?? [];
    for (const r of ships) {
      const twin = firms.find((f) => String(f.fei) === String(r.fei_number));
      const extra = { shipments: r.lines_total, last_shipment: r.last_seen, first_shipment: r.first_seen, last_product: r.last_product };
      if (twin) Object.assign(twin, extra);
      else firms.push({ name: r.name, fei: String(r.fei_number), city: r.city, country: r.country, address: [r.line1, r.city].filter(Boolean).join(", "),
        full_address: [r.line1, r.line2, r.city, r.country].filter(Boolean).join("\n"), inspections: 0, recalls: 0, refusals: 0, last_inspection: null, from_shipments: true, ...extra });
    }
    data = { firms, notes: data.notes ?? [], ...(data.error && !firms.length ? { error: data.error } : {}) };
  }
  if (!data.error && !(data.notes ?? []).some((n) => /timeout|rate_limited|unavailable/.test(n))) TA_FDA_CACHE.set(key, { at: Date.now(), data });
  return data;
}

const taAlerts = (sid) => MENU_EVENTS.filter((e) => e.supplier_id === sid && !e.match_rejected);
// Add a supplier: say up front that a suggestion is already one of our suppliers, before it is clicked (clicking still
// offers to open it instead of adding a duplicate). "Already monitoring" only when it is linked to FDA (Marcus, Dec 4).
const taAlready = (s) => s.hidden_at || s.archived_at ? `<span class="rp-pill rp-warn">Already added</span>`
  : `<span class="rp-pill rp-ok">${fdaLinked(s) ? "Already monitoring" : "Already in the app"}</span>`;
function taBadges(s, fdaTwin) {
  const st = { approved: "rp-ok", conditional: "rp-warn", watch: "rp-warn", pending: "rp-warn", hold: "rp-bad" }[s.fsvp_status] ?? "";
  const ev = taAlerts(s.id), rec = ev.filter((e) => e.source === "recall").length, serious = ev.some((e) => ["warning_letter", "import_refusal", "compliance_action", "import_alert"].includes(e.source));
  if (s.hidden_at) return `<span class="rp-pill">Deleted · can bring back</span>`;
  if (s.archived_at) return `<span class="rp-pill">Archived</span>`;
  return `<span class="rp-pill ${st}">${esc(STATUS_LABEL[s.fsvp_status] ?? s.fsvp_status)}</span>`
    + (serious ? `<span class="rp-pill rp-bad">FDA action</span>` : rec ? `<span class="rp-pill rp-warn">Recall history</span>` : "")
    + (fdaTwin ? `<span class="rp-pill ta-fda-b" title="Also found in FDA records">In FDA records</span>` : "");
}
// FDA writes classifications as "No Action Indicated (NAI)" etc.; show the 3-letter code.
const taCls = (f) => String(f.last_classification ?? "").match(/\b(OAI|VAI|NAI)\b/)?.[1] ?? "";
function taFdaBadges(f) {
  const out = [];
  if (f.recalls) out.push(`<span class="rp-pill ${f.worst_recall === "Class I" ? "rp-bad" : "rp-warn"}">${f.recalls} recall${f.recalls === 1 ? "" : "s"}${f.worst_recall ? ` · ${esc(f.worst_recall)}` : ""}</span>`);
  if (f.inspections) out.push(`<span class="rp-pill ${/OAI|Official/i.test(f.last_classification ?? "") ? "rp-bad" : /VAI|Voluntary/i.test(f.last_classification ?? "") ? "rp-warn" : "rp-ok"}">${f.inspections} inspection${f.inspections === 1 ? "" : "s"}${taCls(f) ? ` · ${taCls(f)}` : ""}</span>`);
  if (f.refusals) out.push(`<span class="rp-pill rp-bad">${f.refusals} import refusal${f.refusals === 1 ? "" : "s"}</span>`);
  if (f.shipments) out.push(`<span class="rp-pill" title="FDA import entry records since Oct 2021${f.last_product ? " · latest product: " + esc(f.last_product) : ""}">${f.shipments} shipment line${f.shipments === 1 ? "" : "s"}${f.last_shipment ? ` · last ${esc(fmtDate(f.last_shipment))}` : ""}</span>`);
  return out.join("") || `<span class="rp-pill">FDA record</span>`;
}

// Attach to an <input>. opts.onLocal(supplier), opts.onFda(firm), opts.country() -> "PT" | "", opts.addHref(text),
// opts.local = false to show FDA records only (used by + Add Facility).
function supplierTypeahead(input, opts) {
  if (!input || input.dataset.ta) return;
  input.dataset.ta = "1";
  const id = `ta-${Math.random().toString(36).slice(2, 8)}`;
  const box = document.createElement("div");
  box.className = "ta-box hidden"; box.id = id; box.setAttribute("role", "listbox"); box.setAttribute("aria-label", "Supplier suggestions");
  input.parentElement.classList.add("ta-wrap"); input.after(box);
  Object.assign(input, { autocomplete: "off" });
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false"); input.setAttribute("aria-controls", id);
  let timer = 0, seq = 0, rows = [], active = -1, state = { q: "", local: [], fda: null };

  const close = () => { box.classList.add("hidden"); input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
  const setActive = (i) => {
    const opts$ = $$('[role="option"]', box); if (!opts$.length) return;
    active = (i + opts$.length) % opts$.length;
    opts$.forEach((o, k) => { o.classList.toggle("on", k === active); o.setAttribute("aria-selected", String(k === active)); });
    input.setAttribute("aria-activedescendant", opts$[active].id); opts$[active].scrollIntoView({ block: "nearest" });
  };
  const choose = (i) => { const r = rows[i]; if (!r) return; close(); r.kind === "local" ? opts.onLocal(r.s) : opts.onFda(r.f); };

  const draw = () => {
    const { q, local, fda } = state;
    // Merge: an FDA firm whose FEI (or name + country) matches an app supplier is shown on that supplier's row instead.
    const firms = fda?.firms ?? [];
    const twinOf = (f) => [...MENU_SUPS, ...MENU_ARCH, ...MENU_HIDDEN].find((s) => (f.fei && String(s.fei_number ?? "") === String(f.fei)) ||
      (f.fei && (MENU_FACS ?? []).some((x) => x.supplier_id === s.id && String(x.fei_number ?? "") === String(f.fei))) || (taNorm(s.name) === taNorm(f.name) && (!f.country || !s.country || [s.country, COUNTRY_NAME[s.country]].map(taNorm).includes(taNorm(f.country)))));
    const twins = new Set(), fdaOnly = [];
    // Add Facility (local: false) has no "in the app" list, so a merged FDA record would vanish there; keep it pickable.
    for (const f of firms) { const t = opts.local === false ? null : twinOf(f); if (t) { twins.add(t.id); if (!local.some((x) => x.s.id === t.id)) local.push({ s: t }); } else fdaOnly.push(f); }
    // most FDA activity first (inspections, recalls, refusals, then shipments in FDA's import records)
    fdaOnly.sort((a, b) => (b.inspections + b.recalls + (b.refusals ?? 0)) - (a.inspections + a.recalls + (a.refusals ?? 0)) || (b.shipments ?? 0) - (a.shipments ?? 0));
    rows = [...local.map((x) => ({ kind: "local", s: x.s })), ...fdaOnly.map((f) => ({ kind: "fda", f }))];
    let k = 0;
    const opt = (inner, cls = "") => `<div role="option" id="${id}-o${k}" data-i="${k++}" class="ta-opt ${cls}" aria-selected="false">${inner}</div>`;
    const localHtml = local.map(({ s }) => opt(`${avatar(s.name)}<div class="ta-main"><div class="ta-name">${taMark(s.name, q)}</div>
        <div class="ta-meta">${esc([taCity(s) || null, COUNTRY_NAME[s.country] ?? s.country, s.fei_number ? `FEI ${s.fei_number}` : s.duns ? `DUNS ${s.duns}` : "No FEI yet"].filter(Boolean).join(" · "))}</div></div>
        <div class="ta-badges">${opts.addMode ? taAlready(s) : ""}${taBadges(s, twins.has(s.id))}</div>`)).join("");
    // An FDA firm that was already suggested as the FEI for an app supplier (Possible FDA FEI numbers) is linked to it.
    const suggestedFor = (f) => f.fei && MENU_SUPS.find((s) => (s.fei_candidates ?? []).some((c) => String(c.fei) === String(f.fei)));
    const fdaHtml = fdaOnly.map((f) => opt(`<span class="ta-fda-ic" aria-hidden="true">FDA</span><div class="ta-main"><div class="ta-name">${taMark(f.name, q)}</div>
        <div class="ta-meta">${esc([f.city, f.country, f.fei ? `FEI ${f.fei}` : "No FEI on file"].filter(Boolean).join(" · "))}</div>
        ${suggestedFor(f) ? `<div class="ta-link">Suggested FEI for ${esc(suggestedFor(f).name)} in the app</div>` : ""}</div>
        <div class="ta-badges">${taFdaBadges(f)}</div>`, "ta-fda")).join("");
    const fdaState = fda === null ? `<div class="ta-note" role="status"><span class="ta-spin" aria-hidden="true"></span>Checking FDA records…</div>`
      : fda.error ? `<div class="ta-note ta-warn" role="status">FDA records ${fda.error === "timeout" ? "are taking too long" : fda.error === "rate_limited" ? "are busy right now" : "aren't available right now"}. Showing app suppliers only.</div>`
      : !fdaOnly.length ? `<div class="ta-note" role="status">${firms.length ? "FDA matches are already in the app (marked “In FDA records”)." : "No FDA records match."}</div>` : "";
    const nothing = !local.length && fda && !fdaOnly.length;
    box.innerHTML = nothing
      ? `<div class="ta-empty" role="status"><strong>No matching suppliers found</strong><span class="muted small">Check the spelling, or try the FEI, city or a product.</span>
          <div class="ta-actions">${canEdit() && opts.addHref ? `<a class="btn primary" href="${esc(opts.addHref(input.value.trim()))}" data-ta-add>Search supplier</a>` : ""}<button type="button" class="btn" data-ta-clear>Clear search</button></div></div>`
      : `${opts.local === false ? "" : `<div role="group" aria-label="Existing suppliers in app"><div class="ta-head">Existing suppliers in app</div>${localHtml || `<div class="ta-note">No app suppliers match.</div>`}</div>`}
         <div role="group" aria-label="Matching FDA records"><div class="ta-head">Matching FDA records</div>${fdaHtml}${fdaState}</div>`;
    box.classList.remove("hidden"); input.setAttribute("aria-expanded", "true");
    if (active >= rows.length) active = -1;
    if (active >= 0) setActive(active);
  };

  const run = async () => {
    const raw = input.value.trim(), q = taNorm(raw);
    if (q.length < TA_MIN) { state = { q, local: [], fda: null }; close(); return; }
    if (document.activeElement !== input) return; // the user already moved on to another field
    const my = ++seq; active = -1;
    if (!TA_ITEMS && opts.local !== false) taLoadItems().then(() => { if (my === seq) { state.local = taLocal(q); draw(); } });
    state = { q, local: opts.local === false ? [] : taLocal(q), fda: null };
    draw();                                     // local results right away
    const fda = await taFda(raw, opts.country?.() || null);
    if (my !== seq || input.value.trim() !== raw) return; // a newer keystroke won: drop this late answer
    state.fda = fda;
    if (document.activeElement === input) draw();
  };

  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, TA_DEBOUNCE); });
  input.addEventListener("focus", () => { if (taNorm(input.value).length >= TA_MIN && state.q) draw(); });
  input.addEventListener("keydown", (e) => {
    const open = !box.classList.contains("hidden");
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) run(); else setActive(active + 1); }
    else if (e.key === "ArrowUp") { if (open) { e.preventDefault(); setActive(active - 1); } }
    else if (e.key === "Enter") { if (open && active >= 0) { e.preventDefault(); choose(active); } }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); close(); } }
  });
  box.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the input while clicking
  box.addEventListener("click", (e) => {
    if (e.target.closest("[data-ta-clear]")) { input.value = ""; input.dispatchEvent(new Event("input")); close(); input.focus(); return; }
    if (e.target.closest("[data-ta-add]")) { close(); return; }
    const o = e.target.closest('[role="option"]'); if (o) choose(+o.dataset.i);
  });
  box.addEventListener("mousemove", (e) => { const o = e.target.closest('[role="option"]'); if (o && +o.dataset.i !== active) setActive(+o.dataset.i); });
  input.addEventListener("blur", () => { clearTimeout(timer); setTimeout(close, 120); });
}
// Bold the typed words inside a suggestion name (text is escaped first).
function taMark(name, q) {
  let html = esc(name);
  for (const w of q.split(" ").filter((x) => x.length >= 2)) html = html.replace(new RegExp(`(^|[^a-z0-9])(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"), "$1<mark>$2</mark>");
  return html;
}

// ---------- wiring ----------
// 1) Left panel search: an app supplier opens it; an FDA firm starts "Add a supplier" with its details filled in.
supplierTypeahead($("#sm-filter"), {
  onLocal: (s) => { $("#sm-filter").value = ""; paintSupplierMenu(); go(`#/suppliers/${s.id}`); },
  onFda: (f) => (can("add_suppliers") ? openAddSupplier({ fdaFirm: f }) : toast("Ask an admin for Employee access to add suppliers.", 5000)),
  addHref: (t) => `#/suppliers/new?name=${encodeURIComponent(t)}`,
});
// FDA data is the source of truth for a firm's identity: picking an FDA record fills name, FEI, country and address
// from FDA and LOCKS them (read-only, "From FDA" badge). "Not this firm" clears them so another firm can be chosen;
// it never lets the FDA values be edited (Marcus, Dec 1).
const FDA_LOCKED = ["name", "fei_number", "country", "address"];
function lockFromFda(form, x) {
  const f = form.elements, cc = taCountryCode(x.country);
  f.name.value = x.name; f.fei_number.value = x.fei ?? ""; f.country.value = cc || f.country.value; f.address.value = x.full_address || x.address || ""; if (f.facility_name) f.facility_name.value = x.name ?? "";
  for (const k of FDA_LOCKED) { const el = f[k]; if (!el) continue; el.readOnly = true; el.classList.add("fda-locked"); el.setAttribute("aria-readonly", "true"); el.closest("label")?.classList.add("fda-lock"); }
  form.dataset.fda = [x.fei ? `FEI ${x.fei}` : null, x.city, x.country].filter(Boolean).join(", ");
  const box = $("#sn-fda", form);
  if (box) {
    box.innerHTML = `<div class="sn-fda-row"><span class="ta-fda-ic" aria-hidden="true">FDA</span><div class="ta-main"><strong>Filled in from FDA records — these fields are locked.</strong>
      <div class="ta-meta">${esc([x.fei ? `FEI ${x.fei}` : "No FEI on file", x.city, x.country].filter(Boolean).join(" · "))}</div></div><div class="ta-badges">${taFdaBadges(x)}</div>
      <button type="button" class="link" id="sn-unlock">Not this firm</button></div>`;
    box.classList.remove("hidden");
    $("#sn-unlock", box).onclick = () => unlockFda(form);
  }
}
function unlockFda(form) {
  const f = form.elements;
  for (const k of FDA_LOCKED) { const el = f[k]; if (!el) continue; el.readOnly = false; el.value = k === "country" ? el.value : ""; el.classList.remove("fda-locked"); el.removeAttribute("aria-readonly"); el.closest("label")?.classList.remove("fda-lock"); }
  delete form.dataset.fda; $("#sn-fda", form)?.classList.add("hidden"); if (f.facility_name) f.facility_name.value = "";
  f.name.focus();
}

// 2) Add a supplier (pop-up) → Supplier name: an FDA firm fills name, FEI, country and address; an app supplier means it
//    already exists, so the user is offered to open it instead of creating a duplicate.
function wireSupplierNameTypeahead(form, prefill = {}) {
  const f = form.elements;
  supplierTypeahead(f.name, {
    addMode: true,
    country: () => (f.country?.value ?? "").trim().toUpperCase(),
    onLocal: async (s) => { if (await askYes(`${s.name} is already in the app${s.country ? ` (${s.country})` : ""}. Open it instead of adding a duplicate?`)) go(`#/suppliers/${s.id}`); },
    onFda: (x) => lockFromFda(form, x),
  });
  // Pre-fill from a left-panel FDA pick or "+ Add new supplier" (passed in by openAddSupplier).
  if (prefill.fdaFirm) return lockFromFda(form, prefill.fdaFirm); // picked from FDA records in the left panel
  for (const [k, field] of [["name", "name"], ["fei", "fei_number"], ["country", "country"], ["address", "address"]]) if (prefill[k] && f[field] && !f[field].value) f[field].value = prefill[k];
}
const taCountryCode = (c) => { if (!c) return ""; if (/^[A-Z]{2}$/i.test(c)) return c.toUpperCase(); const hit = Object.entries(COUNTRY_NAME).find(([, n]) => taNorm(n) === taNorm(c)); return hit?.[0] ?? ""; };

// ---------- Fill the form from an FEI or DUNS (Marcus, Dec 2) ----------
// When the user types an FDA FEI or a DUNS number before a name, the app works out which supplier they mean:
//   · FEI  → a supplier already in the app with that FEI (offer to open it), else FDA's record for that FEI, which
//            fills name, country and address and locks them (same as picking it from the suggestions).
//   · DUNS → a supplier already in the app with that DUNS. FDA's public data can't be searched by DUNS, so if no app
//            supplier has it, the user is told to type the name instead. Nothing is guessed.
function wireIdLookup(form) {
  const f = form.elements, box = $("#sn-fda", form);
  const note = (html, warn = false) => { if (!box) return; box.innerHTML = `<div class="sn-fda-row"><span class="ta-fda-ic" aria-hidden="true">${warn ? "!" : "ID"}</span><div class="ta-main">${html}</div></div>`; box.classList.remove("hidden"); };
  const all = () => [...MENU_SUPS, ...MENU_ARCH, ...MENU_HIDDEN];
  const nameFree = () => !f.name.value.trim() || !f.name.readOnly && !form.dataset.fda && !f.name.dataset.touched;
  f.name.addEventListener("input", () => { f.name.dataset.touched = f.name.value.trim() ? "1" : ""; });
  let tFei = 0, tDuns = 0, seq = 0;
  const offerOpen = (s, how) => note(`<strong>${esc(s.name)}</strong> is already in the app (same ${how}${s.hidden_at ? ", deleted from view — open it to bring it back" : s.archived_at ? ", archived" : ""}).
      <div class="ta-actions"><button type="button" class="btn primary" data-open-sup="${esc(s.id)}">Open it</button></div>`);
  form.addEventListener("click", (e) => { const b = e.target.closest("[data-open-sup]"); if (b) go(`#/suppliers/${b.dataset.openSup}`); });
  f.fei_number?.addEventListener("input", () => {
    clearTimeout(tFei);
    tFei = setTimeout(async () => {
      const fei = f.fei_number.value.replace(/\D/g, "");
      if (fei.length < 6 || fei.length > 10 || !nameFree()) return;
      const mine = all().find((s) => String(s.fei_number ?? "") === fei);
      if (mine) return offerOpen(mine, "FEI");
      const my = ++seq;
      note(`<span class="ta-spin" aria-hidden="true"></span> Looking up FEI ${esc(fei)} at FDA…`);
      const r = await taFda(fei, null);
      if (my !== seq || f.fei_number.value.replace(/\D/g, "") !== fei) return;
      if (r.error) return note(`FDA records ${r.error === "timeout" ? "took too long" : "aren't available right now"}. Type the supplier name instead.`, true);
      const x = (r.firms ?? []).find((y) => String(y.fei) === fei);
      if (!x) return note(`FDA has no firm with FEI ${esc(fei)}. Check the number, or type the supplier name.`, true);
      lockFromFda(form, x);
      toast(`Filled in from FDA using FEI ${fei}.`);
    }, 400);
  });
  f.duns?.addEventListener("input", () => {
    clearTimeout(tDuns);
    tDuns = setTimeout(() => {
      const duns = f.duns.value.replace(/\D/g, "");
      if (duns.length !== 9 || !nameFree()) return;
      const mine = all().find((s) => String(s.duns ?? "").replace(/\D/g, "") === duns);
      if (mine) return offerOpen(mine, "DUNS");
      note(`No supplier in the app has DUNS ${esc(duns)}. FDA's public data can't be searched by DUNS, so type the supplier name or its FDA FEI to fill the rest.`, true);
    }, 400);
  });
}
// ---------- Facilities (plants) per supplier (Dec 1) ----------
// Table supplier_facilities (migration 20261201c). One supplier can have several plants, each with its own FDA FEI and
// FFR registration. Kept out of the way until needed:
//   · FSVP Records: a compact tag in the supplier cell ("Plant · City" for one facility, "N Facilities" for several).
//   · Supplier page: one pill bar under the supplier header — "All Facilities" + one pill per facility — and
//     "+ Add Facility". Picking a pill shows that facility's details card; "All Facilities" shows them all.
// FDA data comes only from the FDA cowboy (fda-monitor search, by FEI or name). Name, address, country and FEI taken
// from FDA are locked (the database refuses edits too). FDA does not publish food facility registrations (FFR), so the
// FFR fields are entered by the user and labelled that way; nothing is invented when FDA has no answer.

const FFR_LABEL = { registered: "Registered", renewal_due: "Renewal due", expired: "Expired", not_registered: "Not registered", unknown: "Unknown" };
const facLabel = (f) => f.short_name || f.city || f.name;

/** Compact tag for a supplier's facilities, for table cells. Empty string when the supplier has none. */
function facilityTag(D, sid) {
  const fs = sid ? D.facOf?.(sid) ?? [] : [];
  if (!fs.length) return "";
  const text = fs.length === 1 ? [fs[0].short_name || fs[0].name, fs[0].city].filter(Boolean).join(" · ") : `${fs.length} Facilities`;
  return ` · <span class="fac-tag" title="${esc(fs.map((f) => [f.name, f.city].filter(Boolean).join(", ")).join("\n"))}">${esc(text)}</span>`;
}

/** Pill bar + facility panel for the supplier page. With no facilities it is just a small "+ Add Facility" button. */
function facilityBar(D, s, tab = "overview") {
  const fs = D.facOf(s.id), sel = qs().get("fac") ?? "", onImports = tab === "imports";
  const add = can("add_suppliers") ? `<button type="button" class="fac-add" data-fac-add="${esc(s.id)}">+ Add Facility</button>` : "";
  // Import history (Dec 10, Marcus): a tab in this bar, next to the facilities, instead of a section on the Overview.
  const ih = !can("import_history") ? "" : `<a href="#/suppliers/${esc(s.id)}/imports" role="tab" class="fac-pill ih-pill ${onImports ? "on" : ""}" aria-selected="${onImports}">Import history</a>`;
  if (!fs.length) return `<div class="fac-bar fac-none"><div class="fac-pills" role="tablist">${ih}</div>${add}</div><div id="fac-form-slot"></div>`;
  // Dec 10 (Marcus): all facilities grouped in one dropdown; Import history stays its own tab beside it.
  const opt = (id, label) => `<option value="${esc(id)}" ${sel === id ? "selected" : ""}>${esc(label)}</option>`;
  const dd = `<label class="fac-dd ${onImports ? "" : "on"}"><span class="sr-only">Facility</span><select data-fac-select aria-label="Facility">
      ${opt("", `All Facilities (${fs.length})`)}${fs.map((f) => opt(f.id, [facLabel(f), f.fei_number ? `FEI ${f.fei_number}` : ""].filter(Boolean).join(" · "))).join("")}</select></label>`;
  return `<div class="fac-bar" data-sid="${esc(s.id)}">
      <div class="fac-pills" role="tablist" aria-label="Facilities">${dd}${ih}</div>${add}
    </div><div id="fac-form-slot"></div>
    <div id="fac-panel">${facilityPanel(D, s, sel)}</div>`;
}

function facilityPanel(D, s, sel) {
  const all = D.facOf(s.id), fs = all.filter((f) => !sel || f.id === sel);
  if (!fs.length) return `<div class="card">${empty("Facility not found", "It may have been archived. Pick another facility above.")}</div>`;
  // Dec 10 (Marcus): one organized table for all facilities; one clean detail card for a single facility.
  return sel || fs.length === 1 ? facilityCard(fs[0], D) : facilityTable(fs, D);
}

// FDA records stored for one facility FEI (inspections and refusals), newest first.
function facEvents(D, f, source) {
  if (!f.fei_number) return [];
  return (D?.events ?? []).filter((e) => e.supplier_id === f.supplier_id && e.source === source && !e.match_rejected &&
      (e.details?.FEINumber ? String(e.details.FEINumber) === String(f.fei_number) : String(D.sup?.[f.supplier_id]?.fei_number ?? "") === String(f.fei_number)))
    .sort((a, b) => String(b.event_date ?? "").localeCompare(String(a.event_date ?? "")));
}
const facTone = (c) => (/OAI/.test(c ?? "") ? "rp-bad" : /VAI/.test(c ?? "") ? "rp-warn" : "rp-ok");
const facPlace = (f) => [f.city, COUNTRY_NAME[f.country] ?? f.country].filter(Boolean).join(", ");
const facFeiLink = (f) => f.fei_number ? `<a href="https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${esc(f.fei_number)}" target="_blank" rel="noopener">${esc(f.fei_number)} ↗</a>` : `<span class="muted">No FEI</span>`;
const facShip = (f) => f.fei_number ? `<span data-fac-ship="${esc(f.fei_number)}" class="muted">…</span>` : `<span class="muted">—</span>`;

// Facilities linked through a company-name match in FDA's shipment records (Dec 12, Marcus): flagged until someone confirms.
const NAME_MATCH = " · matched by company name";
const facNameMatch = (f) => String(f.fda_source ?? "").includes(NAME_MATCH);
const facMatchNote = (f, full = false) => !facNameMatch(f) ? "" : full
  ? `<div class="fac-match-note" role="note"><strong>Check this match.</strong> This FEI was linked by company name in FDA's shipment records, so it's possible this facility isn't this supplier. Confirm with the supplier (or their FDA registration) before relying on it.
      ${can("confirm_fei") ? `<button type="button" class="link" data-fac-okmatch="${esc(f.id)}">Yes, it's this supplier</button>` : ` <span class="muted small">An admin needs to confirm this.</span>`}</div>`
  : `<span class="rp-pill rp-warn" title="Linked by company name in FDA's shipment records. It's possible this isn't this supplier; open the facility to confirm.">Check match</span>`;

function facilityTable(fs, D) {
  const rows = fs.map((f) => ({ f, insp: facEvents(D, f, "inspection"), ref: facEvents(D, f, "import_refusal") }))
    .sort((a, b) => String(b.insp[0]?.event_date ?? "").localeCompare(String(a.insp[0]?.event_date ?? "")) || b.ref.length - a.ref.length || facPlace(a.f).localeCompare(facPlace(b.f)));
  return `<section class="card fac-table-card">
    <div class="table-wrap"><table class="fac-table stack">
      <thead><tr><th>Facility</th><th>FEI</th><th>FDA inspections</th><th>Import refusals</th><th>Shipments (FDA)</th><th></th></tr></thead>
      <tbody>${rows.map(({ f, insp, ref }) => `<tr class="click" data-fac-row="${esc(f.id)}" title="Open this facility">
        <td><strong>${esc(facPlace(f) || "Location not entered")}</strong> ${facMatchNote(f)}<div class="muted small">${esc(f.short_name || f.name)}${f.fda_locked ? ` · <span title="${esc(f.fda_source ?? "From FDA records")}">From FDA</span>` : ""}</div></td>
        <td data-l="FEI" class="nowrap">${facFeiLink(f)}</td>
        <td data-l="FDA inspections" class="nowrap">${insp.length ? `${insp.length} · <span class="rp-pill ${facTone(insp[0].classification)}">${esc(String(insp[0].classification ?? "").match(/\b(OAI|VAI|NAI)\b/)?.[1] ?? "—")}</span> <span class="muted small">${fmtDate(insp[0].event_date)}</span>` : `<span class="muted">None</span>`}</td>
        <td data-l="Import refusals" class="nowrap">${ref.length ? `<span class="rp-pill rp-bad">${ref.length}</span> <span class="muted small">last ${fmtDate(ref[0].event_date)}</span>` : `<span class="muted">None</span>`}</td>
        <td data-l="Shipments" class="nowrap">${facShip(f)}</td>
        <td class="nowrap">${canEdit() ? `<button type="button" class="link" data-fac-edit="${esc(f.id)}">Edit</button>` : ""}</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="help small">Inspections and refusals are FDA's records for each facility's FEI. Shipments are FDA import entry lines since Oct 2021. Click a facility for details.${rows.some(({ f }) => facNameMatch(f)) ? " <strong>Check match</strong> = linked by company name, so it may not be this supplier; open it to confirm." : ""}</p>
  </section>`;
}

function facilityCard(f, D) {
  const addr = String(f.address ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean).join(", ");
  const insp = facEvents(D, f, "inspection"), ref = facEvents(D, f, "import_refusal");
  const stat = (label, val) => `<div class="fac-stat"><div class="fac-stat-l">${label}</div><div class="fac-stat-v">${val}</div></div>`;
  return `<section class="card fac-card fac-detail" data-fac-card="${esc(f.id)}">
    <div class="fac-card-head"><div><h3>${esc(facPlace(f) || f.name)}</h3>
      <div class="muted small">${esc(f.name)}${f.fda_locked ? ` · <span class="fac-lock" title="${esc(f.fda_source ?? "From FDA records")}">From FDA</span>` : ""}</div></div>
      ${canEdit() ? `<button type="button" class="link" data-fac-edit="${esc(f.id)}">Edit</button>` : ""}</div>
    ${facMatchNote(f, true)}
    <div class="fac-stats">
      ${stat("FEI", facFeiLink(f))}
      ${stat("FDA inspections", insp.length ? `${insp.length} <span class="rp-pill ${facTone(insp[0].classification)}">${esc(String(insp[0].classification ?? "").match(/\b(OAI|VAI|NAI)\b/)?.[1] ?? "—")}</span>` : "None")}
      ${stat("Import refusals", ref.length ? `<span class="rp-pill rp-bad">${ref.length}</span>` : "None")}
      ${stat("Shipments (FDA)", facShip(f))}
    </div>
    ${addr ? `<div class="fac-addr"><span class="fac-stat-l">Address</span> ${esc(addr)}</div>` : ""}
    ${f.notes ? `<div class="fac-notes">${esc(f.notes)}</div>` : ""}
    ${insp.length ? `<div class="fac-insp"><div class="fac-insp-h">Inspection history</div>
      <table class="fac-insp-t"><tbody>${insp.map((e) => `<tr><td class="nowrap">${e.event_date ? fmtDate(e.event_date) : "—"}</td>
        <td class="nowrap"><span class="rp-pill ${facTone(e.classification)}">${esc(clsLabel(e.classification))}</span></td>
        <td>${esc(String(e.summary ?? "").replace(/^Facility \/ manufacturer FEI \d+:\s*/, ""))}</td>
        <td class="nowrap">${httpUrl(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">FDA ↗</a>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : f.fei_number ? `<p class="muted small">FDA has no inspection on record for this FEI.</p>` : `<p class="muted small">No FEI, so there's no FDA record to show.</p>`}
  </section>`;
}

// Shipment counts for the facility table/card (one query for all FEIs on the page). Counted from the loaded
// import entry lines (one per FDA Shipment ID), so they match the Import history tab exactly. FDA's firm directory
// counts raw file lines (FDA repeats some), so it's only used to say a facility's history is still loading.
async function paintFacilityFda() {
  const cells = $$("[data-fac-ship]").filter((c) => !c.dataset.done); if (!cells.length) return;
  cells.forEach((c) => (c.dataset.done = "1"));
  const feis = [...new Set(cells.map((c) => Number(c.dataset.facShip)))];
  let rows = [], dir = [], ok = true;
  try {
    [rows, dir] = await Promise.all([
      sb.rpc("import_line_counts", { p_feis: feis }).then((r) => { if (r.error) throw r.error; return r.data ?? []; }),
      q(sb.from("fda_firms").select("fei_number").in("fei_number", feis)),
    ]);
  } catch { ok = false; }
  const by = new Map(rows.map((r) => [String(r.fei_number), r]));
  const inDir = new Set(dir.map((r) => String(r.fei_number)));
  for (const c of cells) {
    if (!c.isConnected) continue;
    const r = by.get(c.dataset.facShip);
    c.classList.remove("muted");
    c.innerHTML = !ok ? `<span class="muted">Unavailable</span>`
      : r ? `${r.lines} line${Number(r.lines) === 1 ? "" : "s"} <span class="muted small">last ${fmtDate(r.last_submission)}</span>`
      : inDir.has(c.dataset.facShip) ? `<span class="muted">Loading from FDA files</span>` : `<span class="muted">None since Oct 2021</span>`;
  }
}
// "Yes, it's this supplier" clears the company-name-match note (the facility's FDA data itself stays locked).
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-fac-okmatch]"); if (!b) return;
  const D = await loadAll(), f = (D.facilities ?? []).find((x) => x.id === b.dataset.facOkmatch);
  if (!f) return;
  b.disabled = true;
  try {
    await q(sb.from("supplier_facilities").update({ fda_source: String(f.fda_source).replace(NAME_MATCH, ` · match confirmed by ${me?.email ?? "staff"} ${new Date().toISOString().slice(0, 10)}`) }).eq("id", f.id));
    toast("Thanks, the match is confirmed.");
    route();
  } catch (err) { b.disabled = false; toast("Couldn't save: " + (err.message ?? err), 6000); }
});
// Clicking a row in the facilities table opens that facility (same as picking it in the dropdown).
document.addEventListener("click", (e) => {
  if (e.target.closest("a, button")) return;
  const row = e.target.closest?.("[data-fac-row]"); if (!row) return;
  const dd = $("[data-fac-select]"); if (!dd) return;
  dd.value = row.dataset.facRow; dd.dispatchEvent(new Event("change", { bubbles: true }));
  dd.closest(".fac-bar")?.scrollIntoView({ behavior: "smooth", block: "start" });
});

// ----- Add / edit form -----
/** Opens the inline "+ Add Facility" form (or the edit form for facility `f`) under the pill bar. */
function openFacilityForm(D, s, f = null, prefill = null) {
  const slot = $("#fac-form-slot"); if (!slot) return;
  const locked = !!f?.fda_locked;
  const ro = (k) => (locked && ["name", "city", "country", "address", "fei_number"].includes(k) ? `readonly class="fda-locked" aria-readonly="true"` : k === "fei_number" && f && !can("confirm_fei") ? `readonly aria-readonly="true" title="Only an admin can change a facility's FEI"` : "");
  slot.innerHTML = `<form class="card fac-form" id="fac-form" novalidate>
    <div class="fac-card-head"><h3>${f ? `Edit ${esc(f.name)}` : "Add a facility"}</h3><button type="button" class="sn-x" data-fac-cancel aria-label="Close">✕</button></div>
    ${f ? "" : `<p class="muted small">Type the plant's name or FEI to pull it from FDA records. Fields from FDA are locked.</p>`}
    <div class="form-grid">
      <label class="wide">Facility name<input name="name" required value="${esc(f?.name ?? "")}" ${ro("name")} placeholder="Start typing to search FDA records"></label>
      <div class="wide sn-fda hidden" id="fac-fda" role="status"></div>
      <label>Short name (for the pill)<input name="short_name" maxlength="24" value="${esc(f?.short_name ?? "")}" placeholder="e.g. Plant A"></label>
      <label>FDA FEI<span class="fac-fei"><input name="fei_number" inputmode="numeric" value="${esc(f?.fei_number ?? "")}" ${ro("fei_number")}>${locked ? "" : `<button type="button" data-fac-lookup>Find at FDA</button>`}</span></label>
      <label>City<input name="city" value="${esc(f?.city ?? "")}" ${ro("city")}></label>
      <label>Country (2-letter code)<input name="country" maxlength="2" style="text-transform:uppercase" value="${esc(f?.country ?? s.country ?? "")}" ${ro("country")}></label>
      <label class="wide">Address<textarea name="address" rows="3" ${ro("address")}>${esc(f?.address ?? "")}</textarea></label>
      <label class="hidden">FFR status<select name="ffr_status">${opts([["", "— not entered —"], ...Object.entries(FFR_LABEL)], f?.ffr_status ?? "")}</select></label>
      <label class="hidden">FFR renewed on<input type="date" name="ffr_renewed_on" value="${esc(f?.ffr_renewed_on ?? "")}"></label>
      <label class="hidden">FFR registration no.<input name="ffr_number" value="${esc(f?.ffr_number ?? "")}"></label>
      <p class="hidden wide muted small fac-ffr-note">FDA doesn't publish food facility registrations, so enter FFR details the supplier or its U.S. agent confirms.</p>
      <label class="wide">Notes<textarea name="notes" rows="2">${esc(f?.notes ?? "")}</textarea></label>
      <div class="wide fac-err" role="alert" hidden></div>
      <div class="wide sn-actions"><button type="button" data-fac-cancel>Cancel</button><button class="primary" type="submit">${f ? "Save" : "Add facility"}</button></div>
    </div></form>`;
  const form = $("#fac-form", slot), el = form.elements, err = $(".fac-err", form);
  const close = () => { slot.innerHTML = ""; };
  $$("[data-fac-cancel]", form).forEach((b) => (b.onclick = close));
  form.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$(".ta-box:not(.hidden)", form)) close(); });
  let fdaFirm = null;
  const lockFrom = (x) => {
    fdaFirm = x;
    el.name.value = x.name; el.fei_number.value = x.fei ?? ""; el.city.value = x.city ?? ""; el.country.value = taCountryCode(x.country) || el.country.value; el.address.value = x.full_address || x.address || "";
    for (const k of ["name", "fei_number", "city", "country", "address"]) { el[k].readOnly = true; el[k].classList.add("fda-locked"); el[k].setAttribute("aria-readonly", "true"); }
    const box = $("#fac-fda", form);
    box.innerHTML = `<div class="sn-fda-row"><span class="ta-fda-ic" aria-hidden="true">FDA</span><div class="ta-main"><strong>Filled in from FDA records — these fields are locked.</strong>
      <div class="ta-meta">${esc([x.fei ? `FEI ${x.fei}` : "No FEI on file", x.city, x.country].filter(Boolean).join(" · "))}</div></div><div class="ta-badges">${taFdaBadges(x)}</div>
      <button type="button" class="link" data-fac-unlock>Not this facility</button></div>`;
    box.classList.remove("hidden");
    $("[data-fac-unlock]", box).onclick = () => { fdaFirm = null; for (const k of ["name", "fei_number", "city", "address"]) { el[k].readOnly = false; el[k].value = ""; el[k].classList.remove("fda-locked"); el[k].removeAttribute("aria-readonly"); } el.country.readOnly = false; el.country.classList.remove("fda-locked"); box.classList.add("hidden"); el.name.focus(); };
  };
  if (!locked) {
    supplierTypeahead(el.name, { local: false, country: () => el.country.value.trim().toUpperCase(), onLocal: () => {}, onFda: lockFrom });
    const lookBtn = $("[data-fac-lookup]", form);
    lookBtn.onclick = async () => {
      const fei = el.fei_number.value.replace(/\D/g, ""), btn = lookBtn;
      if (fei.length < 6 || fei.length > 10) { showErr("Enter the FEI number first (6 to 10 digits)."); return; }
      btn.disabled = true; btn.textContent = "Checking…";
      const r = await taFda(fei, null);
      let x = (r.firms ?? []).find((y) => String(y.fei) === fei);
      // Dec 10: plants with no FDA inspection or refusal are still in FDA's import entry records (loaded nightly).
      if (!x) {
        const [l] = await q(sb.from("import_entry_lines").select("manufacturer_name,manufacturer_line1,manufacturer_line2,manufacturer_city,manufacturer_country,submission_date")
          .eq("manufacturer_fei", Number(fei)).order("submission_date", { ascending: false }).limit(1)).catch(() => []);
        if (l) x = { name: l.manufacturer_name, fei, city: l.manufacturer_city, country: l.manufacturer_country,
          full_address: [l.manufacturer_line1, l.manufacturer_line2, l.manufacturer_city, l.manufacturer_country].filter(Boolean).join("\n"), inspections: 0, recalls: 0, refusals: 0 };
      }
      btn.disabled = false; btn.textContent = "Find at FDA";
      if (!x && r.error) return showErr(`FDA records ${r.error === "timeout" ? "took too long" : "aren't available right now"}. You can still add the facility by hand.`);
      if (!x) return showErr(`FDA has no firm with FEI ${fei} in its inspection, refusal or shipment records. Check the number, or add the facility by hand.`);
      showErr(""); lockFrom(x);
    };
    el.fei_number.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lookBtn.click(); } });
  }
  function showErr(m) { err.textContent = m; err.hidden = !m; }
  if (prefill && !f) { lockFrom(prefill); slot.scrollIntoView({ behavior: "smooth", block: "center" }); }
  setTimeout(() => (locked || prefill ? el.short_name : el.name).focus(), 30);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(form);
    const fei = String(d.fei_number ?? "").replace(/\D/g, "");
    const country = String(d.country ?? "").trim().toUpperCase();
    // Validation, in the same plain style as the rest of the app.
    if (!String(d.name ?? "").trim()) return showErr("Enter the facility name."), el.name.focus();
    if (country && !/^[A-Z]{2}$/.test(country)) return showErr("Country must be a 2-letter code, like PT or BR."), el.country.focus();
    if (d.fei_number && (fei.length < 6 || fei.length > 10)) return showErr("An FDA FEI is 6 to 10 digits."), el.fei_number.focus();
    if (fei && D.facOf(s.id).some((x) => String(x.fei_number) === fei && x.id !== f?.id)) return showErr(`This supplier already has a facility with FEI ${fei}.`), el.fei_number.focus();
    if (d.ffr_renewed_on && d.ffr_renewed_on > today()) return showErr("The FFR renewal date can't be in the future."), el.ffr_renewed_on.focus();
    showErr("");
    const row = { short_name: d.short_name?.trim() || null, ffr_status: d.ffr_status || null, ffr_renewed_on: d.ffr_renewed_on || null, ffr_number: d.ffr_number?.trim() || null, notes: d.notes?.trim() || null };
    if (!locked) Object.assign(row, { name: d.name.trim(), city: d.city?.trim() || null, country: country || null, address: d.address?.trim() || null, fei_number: fei ? Number(fei) : null,
      fda_locked: !!fdaFirm, fda_source: fdaFirm ? `FDA records${fdaFirm.fei ? `, FEI ${fdaFirm.fei}` : ""} (${today()})` : null });
    // Changing an existing facility's FEI is admins only (the database refuses it too); keep the rest of the edit.
    if (f && !can("confirm_fei")) { delete row.fei_number; delete row.fda_locked; delete row.fda_source; }
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      if (f) await q(sb.from("supplier_facilities").update(row).eq("id", f.id));
      else await q(sb.from("supplier_facilities").insert({ ...row, supplier_id: s.id }));
    } catch (x) { btn.disabled = false; return showErr(`Couldn't save: ${x.message}`); }
    toast(f ? "Facility saved." : "Facility added.");
    route();
  });
}

// Facility dropdown (Dec 10): picking a facility shows its card on the Overview (from Import history it goes there).
document.addEventListener("change", async (e) => {
  const selEl = e.target.closest?.("[data-fac-select]"); if (!selEl) return;
  const sid = (location.hash.match(/^#\/suppliers\/([^/?]+)/) || [])[1]; if (!sid) return;
  const id = selEl.value;
  if (!/^#\/suppliers\/[^/]+\/overview/.test(location.hash) && !/^#\/suppliers\/[^/?]+$/.test(location.hash.split("?")[0])) { location.hash = `#/suppliers/${sid}/overview${id ? "?fac=" + encodeURIComponent(id) : ""}`; return; }
  const D = await loadAll(), s = D.sup[sid]; if (!s) return;
  const p = qs(); id ? p.set("fac", id) : p.delete("fac");
  history.replaceState(history.state, "", location.hash.split("?")[0] + (p.toString() ? "?" + p : ""));
  $("#fac-panel").innerHTML = facilityPanel(D, s, id);
  paintFacilityFda();
});
// One delegated listener for the pill bar, "+ Add Facility" and "Edit" (the supplier page re-renders often).
document.addEventListener("click", async (e) => {
  const pill = e.target.closest?.("[data-fac]"), add = e.target.closest?.("[data-fac-add]"), ed = e.target.closest?.("[data-fac-edit]");
  if (!pill && !add && !ed) return;
  const sid = (location.hash.match(/^#\/suppliers\/([^/?]+)/) || [])[1]; if (!sid) return;
  const D = await loadAll(), s = D.sup[sid]; if (!s) return;
  if (pill) {
    const id = pill.dataset.fac, p = qs(); id ? p.set("fac", id) : p.delete("fac");
    if (/^#\/suppliers\/[^/]+\/imports/.test(location.hash)) { location.hash = `#/suppliers/${sid}/overview${id ? "?fac=" + encodeURIComponent(id) : ""}`; return; }
    history.replaceState(null, "", location.hash.split("?")[0] + (p.toString() ? "?" + p : ""));
    $$(".fac-pill").forEach((b) => { const on = b.dataset.fac === id; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
    $("#fac-panel").innerHTML = facilityPanel(D, s, id);
    paintFacilityFda();
  } else if (add) openFacilityForm(D, s);
  else openFacilityForm(D, s, D.facilities.find((x) => x.id === ed.dataset.facEdit));
});

// ----- Facilities pulled from FDA automatically (fda-monitor v12, { sync_facilities }) -----
// When a supplier page opens (at most once per supplier per session) the FDA cowboy adds any facility FDA lists for
// that company: same FEI, or same country and clearly the same name. Nothing to click. New ones appear right away.
const FAC_SYNCED = new Set();
async function syncFacilitiesFromFda(sid, { force = false } = {}) {
  if (!sid || (!force && FAC_SYNCED.has(sid))) return 0;
  FAC_SYNCED.add(sid);
  try {
    const { data, error } = await sb.functions.invoke("fda-monitor", { body: { sync_facilities: true, supplier_id: sid } });
    if (error || !data) { FAC_SYNCED.delete(sid); return 0; }
    const n = data.facilities_added ?? 0;
    if (n && new RegExp(`^#/suppliers/${sid}`).test(location.hash)) { toast(`Found ${n} ${n === 1 ? "facility" : "facilities"} at FDA and added ${n === 1 ? "it" : "them"}.`, 5000); route(); }
    return n;
  } catch { return 0; } // FDA down: nothing changes, the page keeps working
}
window.addEventListener("hashchange", () => { const m = location.hash.match(/^#\/suppliers\/([^/?]+)/); if (m && m[1] !== "new") syncFacilitiesFromFda(m[1]); });

// Re-evaluation reason in plain words: the monitor's internal tags "(history)" / "matched by name - confirm" are not shown as facts.
function reevalText(r) {
  const t = String(r ?? "FDA event");
  const byName = /matched by name|confirm firm match|confirm\)/i.test(t);
  const clean = t.replace(/\s*\(matched by name - confirm\)/ig, "").replace(/\s*-\s*confirm firm match/ig, "").replace(/\s*\(history\)/ig, "").trim();
  return byName ? `${clean} — found by company name; not yet confirmed it's this supplier` : clean;
}
// Printing the supplier Overview: open the collapsed sections first so everything on the page prints.
window.addEventListener("beforeprint", () => { $$("#view details").forEach((d) => { if (!d.open) { d.open = true; d.dataset.printOpened = "1"; } }); });
window.addEventListener("afterprint", () => { $$("#view details[data-print-opened]").forEach((d) => { d.open = false; delete d.dataset.printOpened; }); });
// ---------- back button ----------
// "← Back" in the top bar returns to the previous screen inside the app. Each in-app screen
// gets a position number in history.state; when there is no earlier in-app screen (opened from
// a bookmark or an emailed link) the button goes to the Dashboard instead of leaving the app.
(() => {
  const btn = document.getElementById("back-btn");
  if (!btn) return;
  const KEY = "__vettlyIdx";
  const idx = () => (history.state && typeof history.state[KEY] === "number" ? history.state[KEY] : null);
  const stamp = (n) => { try { history.replaceState({ ...(history.state || {}), [KEY]: n }, ""); } catch {} };
  const isHome = () => /^#?\/?(home)?$/.test(location.hash.split("?")[0]);
  let cur = idx() ?? 0;
  if (idx() === null) stamp(cur);
  // Dec 10 (Marcus): show Back only when it's actually needed: there is an earlier screen in the app, and this page
  // isn't one the left menu opens directly (Home, Reports, Archived, Admin, a supplier's own pages).
  const MENU_PAGE = /^#?\/?(home|reporting|archived|admin\/[a-z-]+|suppliers\/new|suppliers\/[^/?]+(\/[a-z-]+)?)?$/;
  const sync = () => btn.classList.toggle("hidden", cur === 0 || MENU_PAGE.test(location.hash.split("?")[0]) || isHome());
  window.addEventListener("hashchange", () => {
    const i = idx();
    if (i === null) { cur += 1; stamp(cur); } else cur = i;
    sync();
  });
  btn.addEventListener("click", () => {
    let i = idx();
    if (i === null) { stamp(cur); i = cur; } // a screen replaced its own URL; position is unchanged
    if (i > 0) history.back();
    else location.hash = "#/";
  });
  sync();
})();
// ---------- collapsed-menu hover labels ----------
// When the left menu is collapsed to icons, hovering (or keyboard-focusing) an icon shows its name.
(() => {
  const sb = document.getElementById("sidebar");
  if (!sb) return;
  const tip = document.createElement("div");
  tip.className = "rail-tip"; tip.id = "rail-tip"; tip.setAttribute("role", "tooltip"); tip.hidden = true;
  document.body.appendChild(tip);
  const label = (el) => {
    const s = el.querySelector("svg.nav-ic + span");
    return (s ? s.textContent : el.textContent).trim().replace(/\s+/g, " ");
  };
  const target = (e) => e.target.closest && e.target.closest("#sidebar a, #sidebar button, #sidebar summary");
  const hide = () => { tip.hidden = true; };
  const show = (el) => {
    if (!document.body.classList.contains("rail") || !el.querySelector("svg.nav-ic")) return hide();
    const text = label(el);
    if (!text) return hide();
    tip.textContent = text;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    tip.style.top = Math.round(r.top + r.height / 2) + "px";
    tip.style.left = Math.round(r.right + 10) + "px";
    el.setAttribute("aria-describedby", "rail-tip");
  };
  sb.addEventListener("mouseover", (e) => { const el = target(e); el ? show(el) : hide(); });
  sb.addEventListener("mouseleave", hide);
  sb.addEventListener("focusin", (e) => { const el = target(e); if (el) show(el); });
  sb.addEventListener("focusout", hide);
  sb.addEventListener("click", hide);
  window.addEventListener("scroll", hide, true);
  const t = document.getElementById("rail-toggle");
  if (t) t.addEventListener("click", hide);
})();
boot();
