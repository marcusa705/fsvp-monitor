// FSVP Monitor (VICS Foods) — V1.
// Static single-page app. Supabase Auth for sign-in; row-level security limits data to active staff,
// editors/admins can change records, viewers read only. Nothing in this app deletes records.
import { createClient } from "./supabase.js"; // official @supabase/supabase-js, bundled locally
import { JSZip } from "./jszip.js";           // JSZip 3.10.1, bundled locally (inspection packets)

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
const CONTROLLED_BY = { supplier: "The foreign supplier", supplier_raw_material_supplier: "The supplier's raw-material supplier", importer: "VICS Foods (us)", customer: "Our customer", not_applicable: "No hazard needs control" };
const ACTIVITY = { onsite_audit: "Onsite audit", sampling_testing: "Sampling & testing", records_review: "COA / records review", other: "Other" };
const SOURCE = { lab_test: "Failed lab test", certificate_expiry: "Expired certificate", audit_gap: "Audit finding / gap", fda_finding: "FDA finding", discrepancy: "Discrepancy", other: "Other" };
const DOC_TYPES = ["Certificate (GFSI/other)", "Audit report", "COA / lab results", "Hazard analysis", "Supplier questionnaire", "Specification", "Customer assurance", "Corrective action evidence", "Other"];
const LANGS = ["English", "Portuguese", "Spanish", "French", "Dutch", "Arabic", "Hindi", "Thai", "Chinese", "Sinhala", "Urdu", "Other"];
const ROLES = { admin: "Admin — everything, including users", editor: "Editor — add and change records", viewer: "Viewer — read only" };
const SUP_TABS = [["overview", "Overview & Risk"], ["items", "Linked SKUs & Items"], ["verification", "Verification Schedule & History"], ["reevaluations", "3-Year Reevaluations"], ["documents", "Documents & Translations"], ["capas", "CAPAs"]];
let me = null, myRole = "viewer";

// ---------- helpers ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => new Date().toISOString().slice(0, 10);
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
function toast(msg, ms = 3500) { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), ms); }
async function q(promise) { const { data, error } = await promise; if (error) { toast("Error: " + error.message, 7000); throw error; } return data; }
const formData = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? (v.trim() || null) : v]));
const opts = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("");
const empty = (title, text, btn = "") => `<div class="empty-box"><strong>${esc(title)}</strong><p>${esc(text)}</p>${btn}</div>`;
const head = (title, help, right = "") => `<div class="page-head"><div><h1>${esc(title)}</h1>${help ? `<p class="help">${esc(help)}</p>` : ""}</div><div class="actions">${right}</div></div>`;
const linkBtn = (hash, label, cls = "") => `<a class="btn ${cls}" href="${esc(hash)}">${esc(label)}</a>`;
const canEdit = () => myRole === "admin" || myRole === "editor";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---------- data: small dataset, load what a page needs in one go ----------
async function loadAll() {
  const t = (name, order, asc = true) => q(sb.from(name).select("*").order(order, { ascending: asc }));
  const [suppliers, items, links, hazards, evals, verifs, cas, assur, docs, events, alerts, qis, due] = await Promise.all([
    t("suppliers", "name"), t("items", "code"), t("supplier_foods", "name"), t("hazard_analyses", "analysis_date", false),
    t("fsvp_evaluations", "evaluation_date", false), t("verification_activities", "created_at", false), t("corrective_actions", "opened_on", false),
    t("customer_assurances", "assurance_received_on", false), t("supplier_documents", "uploaded_at", false), t("fda_events", "event_date", false),
    t("alerts", "created_at", false), t("qualified_individuals", "full_name"), t("due_items", "due_on"),
  ]);
  const D = { suppliers, items, links, hazards, evals, verifs, cas, assur, docs, events, alerts, qis, due };
  D.sup = Object.fromEntries(suppliers.map((s) => [s.id, s]));
  D.item = Object.fromEntries(items.map((i) => [i.id, i]));
  D.link = Object.fromEntries(links.map((l) => [l.id, l]));
  D.qi = Object.fromEntries(qis.map((x) => [x.id, x]));
  D.linkName = (l) => { if (!l) return "All items"; const it = D.item[l.item_id]; return it ? `${it.code} · ${it.name}` : l.name; };
  D.linkById = (id) => (id ? D.linkName(D.link[id]) : "All items");
  D.activeLinks = (sid) => links.filter((l) => l.supplier_id === sid && l.active && l.link_status !== "archived");
  D.itemHAs = (itemId) => hazards.filter((h) => h.item_id === itemId);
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
  ${canEdit() ? linkBtn(`#/capas/new?supplier=${s.id}`, "Open CAPA", "primary") : ""}</div>` : "";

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
      actions: [[`#/suppliers/${a.supplier_id}/overview?event=${a.event_id ?? ""}`, "Review"], [`#/capas/new?supplier=${a.supplier_id}&source=fda_finding&alert=${a.id}&issue=${encodeURIComponent(a.title)}`, "Open CAPA"]], alert: a });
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
    if (["document_expiring", "audit_due", "verification_due"].includes(d.kind) && n < 0 && d.supplier_id) actions.push([`#/capas/new?supplier=${d.supplier_id}&source=${d.kind === "document_expiring" ? "certificate_expiry" : "audit_gap"}&link=${link ? d.ref_id : ""}&issue=${encodeURIComponent(d.item + " overdue")}`, "Open CAPA"]);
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
      <td>${r.dueText}</td><td class="actions">${r.actions.filter(([h]) => canEdit() || !/capas\/new|sign=|ha=new/.test(h)).map(([h, l], i) => linkBtn(h, l, i === 0 ? "primary" : "")).join("")}${r.alert && canEdit() ? `<button data-res="${esc(r.alert.id)}">Done</button>` : ""}</td></tr>`;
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
async function setSession(session) {
  me = session?.user ?? null;
  $("#login").classList.toggle("hidden", !!me);
  $("#app").classList.toggle("hidden", !me);
  if (!me) return;
  $("#user-email").textContent = me.email;
  const staff = (await sb.from("staff").select("*").eq("email", me.email.toLowerCase()).maybeSingle()).data;
  if (!staff || staff.active === false) { view.innerHTML = `<div class="card"><h2>No access</h2><p>${esc(me.email)} doesn't have access to the FSVP app. Ask an admin to add you under Admin → Users & access.</p></div>`; return; }
  if (AUTH_TYPE) return setPasswordScreen();
  myRole = staff.role ?? "editor";
  document.body.classList.toggle("viewer", !canEdit());
  $("#admin-menu").classList.toggle("hidden", myRole !== "admin");
  $("#role-label").textContent = { admin: "Admin", editor: "Editor", viewer: "Viewer (read only)" }[myRole];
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
  d.innerHTML = `<form class="card login-card"><div class="login-logo">F</div><h1>${AUTH_TYPE === "invite" ? "Welcome to FSVP Monitor" : "Choose a new password"}</h1>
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
window.addEventListener("hashchange", route);
function route() {
  if (!me) return;
  const [path] = (location.hash || "#/").split("?");
  const parts = path.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [page = "", id, sub] = parts;
  const navKey = page === "vault" ? (id === "export" ? "vault/export" : "vault") : page === "admin" ? "admin/" + (id ?? "") : page;
  $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === navKey));
  if (!(page === "suppliers" && id)) $("#submenu").innerHTML = "";
  document.body.classList.remove("menu-open"); $("#menu-toggle").setAttribute("aria-expanded", "false");
  view.innerHTML = `<p class="muted">Loading…</p>`;
  window.scrollTo(0, 0);
  const pages = {
    "": commandCenter,
    suppliers: () => (id ? supplierWorkspace(id, sub ?? "overview") : suppliersList()),
    items: () => (id ? itemScreen(id) : itemsList()),
    onboard: onboardWizard,
    capas: () => (id === "new" ? capaNew() : id ? capaDetail(id) : capasList()),
    vault: () => (id === "export" ? exportBuilder() : documentVault()),
    calendar: calendarPage,
    greenlight: readinessPage,
    monitoring: monitoringPage,
    team: team,
    admin: () => ({ users: adminUsers, audit: adminAudit, import: adminImport, system: adminSystem }[id] ?? adminUsers)(),
  };
  (pages[page] ?? commandCenter)().then(() => { wireAlertDone(); refreshCount(); }).catch((e) => { console.error(e); view.innerHTML = `<div class="card"><h2>Something went wrong</h2><p>${esc(e.message)}</p><p><a href="#/">Back to Command Center</a></p></div>`; });
}
let lastQueue = 0;
function refreshCount() { const el = $("#queue-count"); el.textContent = lastQueue; el.classList.toggle("hidden", !lastQueue); }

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
    ${head("Command Center", "What needs doing, ranked by risk and urgency. Each button takes you straight to the right form.", canEdit() ? linkBtn("#/onboard", "+ Onboard supplier", "primary") : "")}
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
    <p class="muted small">FDA data is checked every Tuesday at 6:17 AM ET; reminders are generated every Monday.</p>`;
  const groups = { verif: ["Onsite audit", "Verification"], expiring: ["Certificate / document", "Customer assurance", "Supplier upload"], capa: ["CAPA", "CAPA approval"], fda: ["FDA finding"], eval: ["Re-evaluate", "3-year re-evaluation", "Unsigned evaluation"], ha: ["Hazard analysis"] };
  const draw = () => { const f = $("#q-filter").value; $("#queue").innerHTML = queueTable(f ? rows.filter((r) => groups[f].includes(r.kind)) : rows); wireAlertDone($("#queue")); };
  $("#q-filter").addEventListener("change", draw);
  draw();
}

// ---------- suppliers list ----------
async function suppliersList() {
  const D = await loadAll();
  view.innerHTML = `
    ${head("Suppliers", "Foreign suppliers from NetSuite. Click one to open its workspace.", canEdit() ? linkBtn("#/onboard", "+ Onboard supplier / link item", "primary") : "")}
    <div class="toolbar">
      <input id="f-search" type="search" placeholder="Search name, country, FEI or DUNS…" aria-label="Search suppliers">
      <select id="f-filter" aria-label="Show">${opts([["food", "Food suppliers"], ["", "All suppliers"], ["blocked", "Blocked (On Hold / expired verification)"], ["reeval", "Need re-evaluation"], ["nofei", "Missing FEI"], ["incomplete", "Setup not finished"], ...STATUSES.map((s) => [s, "Status: " + STATUS_LABEL[s]])], qs().get("filter") ?? "food")}</select>
      <span id="f-count" class="muted"></span>
    </div>
    <div id="sup-list" class="sup-list"></div>`;
  D.suppliers.forEach((s) => { s._st = steps(D, s); s._g = guardrail(D, s); });
  const draw = () => {
    const t = $("#f-search").value.toLowerCase(), f = $("#f-filter").value;
    const keep = (r) => ({ "": true, food: r.fsvp_status !== "not_required", blocked: !!r._g, reeval: r.reevaluation_required, nofei: !r.fei_number && r.fsvp_status !== "not_required", incomplete: r.fsvp_status !== "not_required" && r._st.done < 5 }[f] ?? r.fsvp_status === f);
    const list = D.suppliers.filter((r) => keep(r) && (!t || [r.name, r.country, r.fei_number, r.duns, r.netsuite_vendor_id].some((x) => String(x ?? "").toLowerCase().includes(t))));
    $("#f-count").textContent = `${list.length} shown`;
    $("#sup-list").innerHTML = list.map((r) => `<a class="sup" href="#/suppliers/${esc(r.id)}">
      <div class="sup-name"><strong>${esc(r.name)}</strong><span class="muted">${esc(r.country ?? "")}${r.fei_number ? " · FEI " + esc(r.fei_number) : ""} · ${plural(D.activeLinks(r.id).length, "item")}</span></div>
      <div class="sup-status">${statusBadge(r.fsvp_status)}${r._g ? badge("critical", "Blocked") : ""}${r.reevaluation_required ? badge("critical", "Re-evaluate") : ""}${!r.fei_number && r.fsvp_status !== "not_required" ? badge("warning", "No FEI") : ""}</div>
      <div class="sup-progress">${r.fsvp_status === "not_required" ? `<span class="muted">FSVP not required</span>` : `<div class="bar"><span style="width:${r._st.done * 20}%"></span></div><span class="muted small">${r._st.done} of 5 steps</span>`}</div></a>`).join("")
      || `<div class="card">${empty("No suppliers match", "Try a different search or filter.")}</div>`;
  };
  $("#f-search").addEventListener("input", draw);
  $("#f-filter").addEventListener("change", draw);
  draw();
}
// ---------- Supplier workspace ----------
async function supplierWorkspace(id, tab) {
  const D = await loadAll();
  const s = D.sup[id];
  if (!s) { view.innerHTML = `<div class="card">${empty("Supplier not found", "It may have been archived.", linkBtn("#/suppliers", "All suppliers"))}</div>`; return; }
  const links = D.activeLinks(id);
  const g = guardrail(D, s);
  const st = steps(D, s);
  const P = qs();
  const myCAs = D.cas.filter((c) => c.supplier_id === id);
  const openCAs = myCAs.filter((c) => c.status !== "closed").length;
  const qiOpts = (sel) => opts([["", D.qis.filter((x) => x.active).length ? "— choose —" : "Add people on the Qualified individuals page"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name])], sel);
  const linkOpts = (sel, allowAll = false) => opts([...(allowAll ? [["", "All items from this supplier"]] : []), ...links.map((l) => [l.id, D.linkName(l)])], sel);
  const noLinks = `<div class="note">This supplier has no items linked yet. ${canEdit() ? `<a href="#/onboard?supplier=${id}">Link an item →</a>` : ""}</div>`;

  $("#submenu").innerHTML = `<div class="sub-title" title="${esc(s.name)}">${esc(s.name)}</div>` +
    SUP_TABS.map(([k, l]) => `<a href="#/suppliers/${id}/${k}" class="sub ${k === tab ? "active" : ""}">${l}${k === "capas" && openCAs ? ` <span class="pill">${openCAs}</span>` : ""}</a>`).join("");

  view.innerHTML = `
    <a href="#/suppliers" class="back">← All suppliers</a>
    <div class="card sup-head">
      <div class="sup-title">
        <h1>${esc(s.name)}</h1>
        <dl class="facts">
          <div><dt>Country</dt><dd>${esc(s.country ?? "—")}</dd></div>
          <div><dt>FDA FEI</dt><dd>${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">${esc(s.fei_number)} ↗</a>` : badge("warning", "Missing")}</dd></div>
          <div><dt>DUNS</dt><dd>${esc(s.duns ?? "—")}</dd></div>
          <div><dt>Status</dt><dd>${statusBadge(s.fsvp_status)}</dd></div>
          <div><dt>Risk tier</dt><dd>${s.risk_level ? badge(s.risk_level === "high" ? "critical" : s.risk_level === "medium" ? "warning" : "ok", s.risk_level[0].toUpperCase() + s.risk_level.slice(1)) : "Not set"}</dd></div>
          <div><dt>Next 3-year reevaluation</dt><dd>${dueBadge(s.next_evaluation_due)}</dd></div>
        </dl>
      </div>
      <div class="actions">
        ${linkBtn(`#/greenlight?supplier=${id}`, "Shipment Green-Light", "primary")}
        ${canEdit() ? linkBtn(`#/onboard?supplier=${id}`, "+ Link item") : ""}
        ${linkBtn(`#/vault/export?supplier=${id}`, "Inspection packet", "secondary")}
        <button id="run-one">Check FDA now</button>
      </div>
    </div>
    ${guardrailBanner(D, s, g)}
    ${s.reevaluation_required ? `<div class="banner critical"><div><strong>Re-evaluation required.</strong> ${esc(s.reevaluation_reason ?? "FDA event")} (since ${fmtDate(s.reevaluation_since)}). FDA expects a prompt re-evaluation.</div>${linkBtn(`#/suppliers/${id}/reevaluations`, "Re-evaluate", "primary")}</div>` : ""}
    ${s.fsvp_status === "not_required" ? `<div class="banner"><div><strong>FSVP not required</strong> for this supplier. ${esc(s.notes ?? "")}</div></div>` : `
    <div class="card steps-card">
      <div class="steps">${st.list.map((x, i) => `<a class="step ${x.done ? "done" : ""}" href="${x.go ?? `#/suppliers/${id}/${x.key}`}"><span class="dot">${x.done ? "✓" : i + 1}</span>${esc(x.label)}</a>`).join("")}</div>
      ${st.next ? `<div class="next"><span><strong>Next step:</strong> ${esc(st.next.todo)}</span>${linkBtn(st.next.go ?? `#/suppliers/${id}/${st.next.key}`, "Do this next →", "primary")}</div>` : `<div class="next done"><strong>✓ Setup complete.</strong> Renewals will show up in the Command Center.</div>`}
    </div>`}
    <nav class="tabs" aria-label="Supplier sections">${SUP_TABS.map(([k, l]) => `<a href="#/suppliers/${id}/${k}" class="${k === tab ? "active" : ""}">${l}</a>`).join("")}</nav>
    <div id="tab-body"></div>`;
  $("#run-one").addEventListener("click", () => runCheck(id));
  const body = $("#tab-body");
  const done = (msg) => { toast(msg); route(); };

  const T = {
    // ----- Overview & Risk -----
    overview() {
      const ev = D.events.filter((e) => e.supplier_id === id && !e.match_rejected);
      const recent = ev.filter((e) => e.event_date && daysUntil(e.event_date) > -3 * 365);
      const crit = recent.filter((e) => ["compliance_action", "warning_letter", "import_refusal"].includes(e.source) || /OAI|^Class I$/.test(e.classification ?? ""));
      const high = links.filter((l) => l.sahcodha).length;
      body.innerHTML = `
      <div class="grid3">
        <div class="mini"><div class="n">${crit.length}</div><div class="l">Serious FDA findings (3 yrs)</div></div>
        <div class="mini"><div class="n">${recent.length}</div><div class="l">FDA records (3 yrs)</div></div>
        <div class="mini"><div class="n">${high}</div><div class="l">High-risk (SAHCODHA) items</div></div>
        <div class="mini"><div class="n">${openCAs}</div><div class="l">Open CAPAs</div></div>
      </div>
      <div class="card"><h2>Supplier details</h2>
        <form id="sup-form" class="form-grid">
          <label>FSVP status<select name="fsvp_status">${opts(STATUSES.map((x) => [x, `${STATUS_LABEL[x]} — ${STATUS_HELP[x]}`]), s.fsvp_status)}</select><span class="hint">Sent to NetSuite nightly so purchasing sees it.</span></label>
          <label>Risk tier<select name="risk_level">${opts([["", "Not set"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]], s.risk_level)}</select></label>
          <label>FDA FEI<input name="fei_number" inputmode="numeric" value="${esc(s.fei_number ?? "")}"><span class="hint">Best entered in NetSuite; syncs nightly.</span></label>
          <label>DUNS<input name="duns" value="${esc(s.duns ?? "")}"></label>
          <label>Supplier contact name<input name="contact_name" value="${esc(s.contact_name ?? "")}"></label>
          <label>Supplier contact email<input type="email" name="contact_email" value="${esc(s.contact_email ?? "")}"><span class="hint">Used for one-click document requests.</span></label>
          <label>Next 3-year reevaluation<input type="date" name="next_evaluation_due" value="${esc(s.next_evaluation_due ?? "")}"></label>
          <label class="wide">Notes<textarea name="notes">${esc(s.notes ?? "")}</textarea></label>
          <div class="wide edit-only"><button class="primary" type="submit">Save details</button></div>
        </form></div>
      <div class="card" id="fda"><h2>FDA history</h2>
        <p class="help">Pulled automatically every Tuesday. ${s.fei_number ? "" : "<strong>No FEI yet, so only recalls are checked (by company name).</strong>"} ${s.fei_number ? `<a href="${fdaProfile(s.fei_number)}" target="_blank" rel="noopener">FDA firm profile, incl. import alerts ↗</a>` : ""}</p>
        ${ev.length ? ev.map((e) => `<div class="event ${["compliance_action", "warning_letter", "import_refusal"].includes(e.source) || /OAI|^Class I$/.test(e.classification ?? "") ? "critical" : /VAI|Class II/.test(e.classification ?? "") || e.source === "citation" ? "warning" : ""} ${P.get("event") === e.id ? "focus" : ""}" id="ev-${esc(e.id)}">
          <strong>${esc(e.source.replace(/_/g, " "))}</strong> ${e.classification ? badge("muted", e.classification) : ""} <span class="muted">${fmtDate(e.event_date)} · FDA ID ${esc(e.external_id)}</span>
          <div>${esc(e.summary)}</div>
          <div class="actions">${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">View at FDA ↗</a>` : ""}${canEdit() ? linkBtn(`#/capas/new?supplier=${id}&source=fda_finding&event=${e.id}&issue=${encodeURIComponent(e.source.replace(/_/g, " ") + " " + (e.classification ?? "") + " " + (e.event_date ?? ""))}`, "Open CAPA") : ""}</div>
          ${e.needs_match_review && canEdit() ? `<div class="match"><span>Matched by company name. <strong>Is this really this supplier?</strong></span><button data-match="${esc(e.id)}" data-ok="1">Yes, it's them</button><button data-match="${esc(e.id)}" data-ok="0">No, different company</button></div>` : ""}
        </div>`).join("") : empty("No FDA records found", "Nothing on file at FDA for this supplier so far.")}
      </div>`;
      $("#sup-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        d.fei_number = d.fei_number ? Number(String(d.fei_number).replace(/\D/g, "")) : null;
        await q(sb.from("suppliers").update(d).eq("id", id));
        done("Saved.");
      });
      $$("[data-match]", body).forEach((b) => b.addEventListener("click", async () => {
        const ok = b.dataset.ok === "1";
        await q(sb.from("fda_events").update({ needs_match_review: false, match_rejected: !ok, reviewed_by: me.email, reviewed_at: new Date().toISOString() }).eq("id", b.dataset.match));
        if (!ok) await q(sb.from("alerts").update({ status: "resolved", resolution_notes: "FDA record was for a different company", acknowledged_by: me.email, acknowledged_at: new Date().toISOString() }).eq("event_id", b.dataset.match).neq("status", "resolved"));
        done(ok ? "Confirmed as this supplier." : "Marked as a different company and hidden.");
      }));
      if (P.get("event")) $("#ev-" + P.get("event"))?.scrollIntoView({ block: "center" });
    },

    // ----- Linked SKUs & Items -----
    items() {
      const aFocus = P.get("assurance");
      const assur = D.assur.filter((a) => a.supplier_id === id);
      const showAssur = assur.length || links.some((l) => l.controlled_by === "customer");
      body.innerHTML = `
      <div class="card"><div class="card-head"><h2>Linked SKUs & items</h2>${canEdit() ? linkBtn(`#/onboard?supplier=${id}`, "+ Link an item", "primary") : ""}</div>
        <p class="help">Each item you buy from this supplier. FSVP covers each item from each supplier separately.</p>
        ${links.length ? `<table class="stack"><thead><tr><th>Item</th><th>Type</th><th>Status</th><th>High-risk</th><th>Hazards controlled by</th><th>Hazard analysis</th><th>Next reevaluation</th><th></th></tr></thead><tbody>${links.map((l) => {
          const it = D.item[l.item_id] ?? {};
          const has = D.hazards.filter((h) => h.item_id === l.item_id || h.food_id === l.id);
          return `<tr><td><a href="#/items/${esc(l.item_id)}"><strong>${esc(D.linkName(l))}</strong></a>${(it.allergens ?? []).length ? `<div>${it.allergens.map((a) => badge("muted", a)).join(" ")}</div>` : ""}</td>
            <td>${esc(ITEM_TYPE[it.item_type] ?? "—")}</td><td>${linkBadge(l.link_status)}${l.hold_reason ? `<div class="muted small">${esc(l.hold_reason)}</div>` : ""}</td>
            <td>${l.sahcodha ? badge("critical", "SAHCODHA") + (l.audit_alternative ? `<div class="muted small">Audit alternative on file</div>` : "") : "No"}</td>
            <td>${esc(CONTROLLED_BY[l.controlled_by] ?? "—")}</td>
            <td>${has.length ? (has.some((h) => h.reviewed_at) ? badge("ok", "Reviewed") : badge("warning", "Not reviewed")) : badge("overdue", "Missing")}</td>
            <td>${l.next_evaluation_due ? dueBadge(l.next_evaluation_due) : badge("warning", "Not evaluated")}</td><td>${linkBtn(`#/greenlight?supplier=${id}&item=${l.item_id}`, "Check shipment")}</td></tr>`;
        }).join("")}</tbody></table>` : noLinks}
      </div>
      ${links.length && canEdit() ? `<div class="card"><h2>Change an item's sourcing status</h2>
        <form id="link-form" class="form-grid">
          <label>Item<select name="link_id">${linkOpts()}</select></label>
          <label>Status<select name="link_status">${opts(Object.entries(LINK_STATUS).filter(([k]) => k !== "archived"))}</select></label>
          <label>High-risk (SAHCODHA)?<select name="sahcodha">${opts([["false", "No"], ["true", "Yes"]])}</select></label>
          <label>Hazards controlled by<select name="controlled_by">${opts([["", "—"], ...Object.entries(CONTROLLED_BY)])}</select></label>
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
          <label class="wide">Disclosure statement we give them<textarea name="disclosure_statement">${esc(assur.find((a) => a.id === aFocus)?.disclosure_statement ?? "")}</textarea></label>
          <div class="wide"><button class="primary" type="submit">${aFocus ? "Save renewal" : "Add assurance"}</button> <span class="muted small">Upload the signed letter under Documents & Translations.</span></div>
        </form></div>` : ""}`;
      const lf = $("#link-form");
      if (lf) {
        const fill = () => { const l = D.link[lf.link_id.value]; lf.link_status.value = l.link_status; lf.sahcodha.value = String(!!l.sahcodha); lf.controlled_by.value = l.controlled_by ?? ""; lf.hold_reason.value = l.hold_reason ?? ""; lf.audit_alternative.value = l.audit_alternative ?? ""; };
        lf.link_id.addEventListener("change", fill); fill();
        lf.addEventListener("submit", async (e) => {
          e.preventDefault();
          const d = formData(lf); const lid = d.link_id; delete d.link_id; d.sahcodha = d.sahcodha === "true";
          if (d.link_status === "on_hold" && !d.hold_reason) return toast("Give a reason for the hold.");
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
        await q(sb.from("customer_assurances").insert({ ...formData(e.target), supplier_id: id }));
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
      <div class="card"><h2>History</h2>${hist.length ? `<table class="stack"><thead><tr><th>Date</th><th>Activity</th><th>Item</th><th>By</th><th>Result</th><th>Next due</th><th></th></tr></thead><tbody>${hist.map((v) => `<tr><td>${fmtDate(v.activity_date)}</td><td>${esc(ACTIVITY[v.activity_type] ?? v.activity_type)}</td><td>${esc(D.linkById(v.food_id))}</td><td>${esc(D.qi[v.qi_id]?.full_name ?? v.performed_by ?? "")}</td><td>${v.result ? badge(v.result, v.result) : "—"}</td><td>${dueBadge(v.next_due)}</td><td class="edit-only">${v.result && v.result !== "pass" ? linkBtn(`#/capas/new?supplier=${id}&link=${v.food_id ?? ""}&verification=${v.id}&source=${v.activity_type === "sampling_testing" ? "lab_test" : "audit_gap"}&issue=${encodeURIComponent(ACTIVITY[v.activity_type] + " " + v.result)}`, "Open CAPA") : ""}</td></tr>`).join("")}</tbody></table>` : empty("No completed activities yet", "Log the first one above.")}</div>`;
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
              if (next !== s.fsvp_status) await q(sb.from("suppliers").update({ fsvp_status: next }).eq("id", id));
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
          <label>Expires on<input type="date" name="expires_on"><span class="hint">Reminder 60 days before.</span></label>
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
          language: fd.get("language"), expires_on: fd.get("expires_on") || null, reference_no: fd.get("reference_no") || null, translation_of: fd.get("translation_of") || null, supersedes: fd.get("supersedes") || null, uploaded_by: me.email }));
        toast("Uploaded."); go(`#/suppliers/${id}/documents`);
      });
      $$("[data-open]", body).forEach((b) => b.addEventListener("click", async () => {
        const { signedUrl } = await q(sb.storage.from("fsvp-documents").createSignedUrl(b.dataset.open, 120));
        window.open(signedUrl, "_blank", "noopener");
      }));
      if (renew || translate) $("#upload")?.scrollIntoView();
    },

    // ----- CAPAs -----
    capas() {
      body.innerHTML = `<div class="card"><div class="card-head"><h2>CAPAs for this supplier</h2>${canEdit() ? linkBtn(`#/capas/new?supplier=${id}`, "+ Open CAPA", "primary") : ""}</div>${capaTable(D, myCAs)}</div>`;
    },
  };
  (T[tab] ?? T.overview)();
}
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
  view.innerHTML = `${head("Items", "Finished SKUs, ingredients and packaging, and the suppliers each one comes from.", canEdit() ? linkBtn("#/admin/import", "Bulk import") + linkBtn("#/items?new=1", "+ New item", "primary") : "")}
    ${qs().get("new") && canEdit() ? `<div class="card"><h2>New item</h2><form id="item-new" class="form-grid">${itemFields()}<div class="wide"><button class="primary" type="submit">Create item</button></div></form></div>` : ""}
    <div class="toolbar"><input id="i-search" type="search" placeholder="Search code, name, HS code or allergen…" aria-label="Search items">
      <select id="i-filter" aria-label="Show">${opts([["", "All items"], ["unreviewed", "Hazard analysis missing or unreviewed"], ["finished_sku", "Finished SKUs"], ["ingredient", "Ingredients"], ["packaging", "Packaging"], ["unmapped", "Not linked to a supplier"]], f)}</select><span id="i-count" class="muted"></span></div>
    <div class="card" style="padding:0"><table class="stack"><thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Allergens</th><th>Suppliers</th><th>Hazard analysis</th></tr></thead><tbody id="i-body"></tbody></table></div>`;
  const draw = () => {
    const t = $("#i-search").value.toLowerCase(), fl = $("#i-filter").value;
    const list = rows.filter((r) => (!fl || (fl === "unreviewed" ? r.ha !== "reviewed" && r.links.length : fl === "unmapped" ? !r.links.length : r.i.item_type === fl)) &&
      (!t || [r.i.code, r.i.name, r.i.hs_code, ...(r.i.allergens ?? [])].some((x) => String(x ?? "").toLowerCase().includes(t))));
    $("#i-count").textContent = `${list.length} shown`;
    $("#i-body").innerHTML = list.map((r) => `<tr class="click" data-href="#/items/${r.i.id}"><td><a href="#/items/${r.i.id}"><strong>${esc(r.i.code)}</strong></a></td><td>${esc(r.i.name)}</td><td>${esc(ITEM_TYPE[r.i.item_type])}</td>
      <td>${(r.i.allergens ?? []).map((a) => badge("muted", a)).join(" ") || "—"}</td><td>${r.links.length ? r.links.map((l) => esc(D.sup[l.supplier_id]?.name ?? "")).join(", ") : badge("muted", "None")}</td>
      <td>${{ missing: badge("overdue", "Missing"), unreviewed: badge("warning", "Not reviewed"), reviewed: badge("ok", "Reviewed") }[r.ha]}</td></tr>`).join("") || `<tr><td colspan="6">${empty(D.items.length ? "No items match" : "No items yet", D.items.length ? "Try another search." : "Create items one at a time, bulk import them, or add them while onboarding a supplier.")}</td></tr>`;
    $$("tr.click", $("#i-body")).forEach((tr) => tr.addEventListener("click", (e) => { if (e.target.tagName !== "A") go(tr.dataset.href); }));
  };
  $("#i-search").addEventListener("input", draw); $("#i-filter").addEventListener("change", draw); draw();
  $("#item-new")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const [row] = await q(sb.from("items").insert(itemFromForm(formData(e.target))).select());
    toast("Item created."); go(`#/items/${row.id}`);
  });
}

async function itemScreen(id) {
  const D = await loadAll();
  const it = D.item[id];
  if (!it) { view.innerHTML = `<div class="card">${empty("Item not found", "", linkBtn("#/items", "All items"))}</div>`; return; }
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
      return `<tr><td><a href="#/suppliers/${l.supplier_id}/items"><strong>${esc(s?.name ?? "")}</strong></a><div class="muted small">${esc(s?.country ?? "")}</div></td><td>${linkBadge(l.link_status)}</td><td>${l.sahcodha ? badge("critical", "SAHCODHA") : "No"}</td><td>${esc(CONTROLLED_BY[l.controlled_by] ?? "—")}</td><td>${l.next_evaluation_due ? dueBadge(l.next_evaluation_due) : badge("warning", "Not evaluated")}</td><td>${hit ? badge("critical", "Do not purchase") : badge("ok", "OK")}</td><td>${linkBtn(`#/greenlight?supplier=${l.supplier_id}&item=${id}`, "Check shipment")}</td></tr>`;
    }).join("")}</tbody></table>` : empty("Not mapped to any supplier", "Map it to the supplier(s) you buy it from.", canEdit() ? linkBtn(`#/onboard?item=${id}`, "Map to a supplier", "primary") : "")}</div>
    <div class="card"><div class="card-head"><h2>Supporting evidence</h2>${canEdit() ? linkBtn(`#/vault?upload=1&item=${id}`, "+ Upload", "primary") : ""}</div>
      ${(() => { const ev = D.docs.filter((d) => d.doc_status === "current" && (d.item_id === id || links.some((l) => l.id === d.food_id))); const fn = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
        return ev.length ? `<table class="stack"><thead><tr><th>Document</th><th>Type</th><th>From</th><th>Language</th><th>Expires</th><th></th></tr></thead><tbody>${ev.map((d) => `<tr><td>${esc(fn(d))}${d.reference_no ? `<div class="muted small">Ref ${esc(d.reference_no)}</div>` : ""}</td><td>${esc(d.doc_type)}</td><td>${esc(D.sup[d.supplier_id]?.name ?? "VICS internal")}</td><td>${esc(d.language ?? "")} ${d.has_english_translation || d.translation_of ? "" : badge("overdue", "Needs English")}</td><td>${dueBadge(d.expires_on)}</td><td><a class="btn" href="#/vault?doc=${d.id}">View</a></td></tr>`).join("")}</tbody></table>`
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
  if (!canEdit()) { view.innerHTML = `<div class="card">${empty("Read-only access", "Ask an admin for Editor access to onboard suppliers.")}</div>`; return; }
  const D = await loadAll();
  const P = qs();
  const W = { sid: P.get("supplier") ?? "", itemId: P.get("item") ?? "", newItem: null, ha: null, haNew: null, tasks: [], step: 1 };
  const render = () => {
    const s = D.sup[W.sid], it = W.itemId ? D.item[W.itemId] : W.newItem;
    const existingHA = it?.id ? D.itemHAs(it.id) : [];
    const ha = W.haNew ?? existingHA.find((h) => h.id === W.ha) ?? existingHA[0];
    const stepsBar = ["Supplier", "Item", "Hazard analysis", "Verification tasks", "Qualified individual review"].map((l, i) => `<span class="wstep ${i + 1 === W.step ? "current" : i + 1 < W.step ? "done" : ""}"><b>${i + 1 < W.step ? "✓" : i + 1}</b>${l}</span>`).join("");
    let bodyHtml = "";
    if (W.step === 1) bodyHtml = `<h2>1. Which supplier?</h2><p class="help">Suppliers come from NetSuite. Pick the one you're onboarding.</p>
      <label>Supplier<select id="w-sup" required>${opts([["", "— choose —"], ...D.suppliers.filter((x) => x.fsvp_status !== "not_required").map((x) => [x.id, `${x.name} (${x.country ?? ""})`])], W.sid)}</select></label>
      <p class="muted small">Not in the list? Add the vendor in NetSuite; it appears here after the nightly sync.</p>`;
    if (W.step === 2) bodyHtml = `<h2>2. Which item do you buy from ${esc(s.name)}?</h2>
      <label>Existing item<select id="w-item">${opts([["", "— choose, or create a new one below —"], ...D.items.filter((i) => !i.archived_at).map((i) => [i.id, `${i.code} · ${i.name} (${ITEM_TYPE[i.item_type]})`])], W.itemId)}</select></label>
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
        W.newItem = itemFromForm(d);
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
      if (["pending", "approved", "conditional"].includes(s.fsvp_status)) await q(sb.from("suppliers").update({ fsvp_status: r.decision === "approved" && s.fsvp_status !== "conditional" ? "approved" : "conditional" }).eq("id", W.sid));
    }
    toast(r.decision === "pending" ? "Saved. Finish the review from the supplier's 3-Year Reevaluations tab." : "Onboarded and signed.", 5000);
    go(`#/suppliers/${W.sid}/items`);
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
  view.innerHTML = `${head("CAPAs", "Corrective and preventive actions: what went wrong, containment, root cause, the fix, and sign-off that it worked.", canEdit() ? linkBtn("#/capas/new", "+ Open CAPA", "primary") : "")}
    <div class="toolbar"><select id="c-filter" aria-label="Show">${opts([["active", "Not closed"], ["open", "Open"], ["in_progress", "In progress"], ["pending_approval", "Waiting for approval"], ["closed", "Closed"], ["all", "All"]], f)}</select></div>
    <div class="card" style="padding:0">${capaTable(D, list)}</div>`;
  $("#c-filter").addEventListener("change", (e) => go(`#/capas?status=${e.target.value}`));
  wireRows();
}

async function capaNew() {
  if (!canEdit()) { view.innerHTML = `<div class="card">${empty("Read-only access", "Ask an admin for Editor access.")}</div>`; return; }
  const D = await loadAll();
  const P = qs();
  const sid = P.get("supplier") ?? "";
  view.innerHTML = `<a href="#/capas" class="back">← All CAPAs</a>${head("Open a CAPA", "Record the problem now; add containment, root cause and the fix as you go.")}
    <form id="capa-form" class="card">
      <div class="form-grid">
        <label>What triggered it?<select name="source_type" required>${opts(Object.entries(SOURCE), P.get("source") ?? "other")}</select></label>
        <label>Supplier<select name="supplier_id" required>${opts([["", "— choose —"], ...D.suppliers.map((s) => [s.id, s.name])], sid)}</select></label>
        <label>Item (optional)<select name="food_id" id="c-link"></select></label>
        <label>Owner<input name="owner" value="${esc(me.email)}"></label>
        <label>Due date<input type="date" name="due_date" value="${addDays(30)}"></label>
        <label class="wide">What's the problem?<textarea name="issue" required>${esc(P.get("issue") ?? "")}</textarea></label>
        <label class="wide">Containment (what you did right away)<textarea name="containment" placeholder="e.g. Quarantined lot 2231; stopped new POs"></textarea></label>
      </div>
      <fieldset class="hold"><legend>Place on hold now?</legend>
        <label class="check"><input type="radio" name="hold" value="none" checked> No hold</label>
        <label class="check"><input type="radio" name="hold" value="item"> Hold only this item from this supplier</label>
        <label class="check"><input type="radio" name="hold" value="supplier"> Hold the whole supplier (all items)</label>
        <p class="hint">A hold shows a red "Do not purchase" banner and is sent to NetSuite on the nightly sync.</p>
      </fieldset>
      <input type="hidden" name="alert_id" value="${esc(P.get("alert") ?? "")}"><input type="hidden" name="verification_id" value="${esc(P.get("verification") ?? "")}">
      <button class="primary" type="submit">Open CAPA</button>
    </form>`;
  const f = $("#capa-form");
  const fillLinks = () => { $("#c-link").innerHTML = opts([["", "All items / not item-specific"], ...D.activeLinks(f.supplier_id.value).map((l) => [l.id, D.linkName(l)])], P.get("link")); };
  f.supplier_id.addEventListener("change", fillLinks); fillLinks();
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(f); const hold = d.hold; delete d.hold;
    if (hold === "item" && !d.food_id) return toast("Choose the item to hold, or hold the whole supplier.");
    const [ca] = await q(sb.from("corrective_actions").insert({ ...d, hold_placed: hold, status: "open" }).select());
    if (hold === "supplier") await q(sb.from("suppliers").update({ fsvp_status: "hold" }).eq("id", d.supplier_id));
    if (hold === "item") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: "CAPA: " + d.issue.slice(0, 80) }).eq("id", d.food_id));
    if (d.alert_id) await q(sb.from("alerts").update({ status: "acknowledged", acknowledged_by: me.email, acknowledged_at: new Date().toISOString() }).eq("id", d.alert_id).eq("status", "open"));
    toast(hold === "none" ? "CAPA opened." : "CAPA opened and hold placed."); go(`#/capas/${ca.id}`);
  });
}

async function capaDetail(id) {
  const D = await loadAll();
  const c = D.cas.find((x) => x.id === id);
  if (!c) { view.innerHTML = `<div class="card">${empty("CAPA not found", "", linkBtn("#/capas", "All CAPAs"))}</div>`; return; }
  const s = D.sup[c.supplier_id];
  const approver = D.qi[c.approver_qi];
  const iAmApprover = approver && approver.email?.toLowerCase() === me.email.toLowerCase();
  const canApprove = c.status === "pending_approval" && (iAmApprover || myRole === "admin");
  const fresh = qs().get("fresh");
  view.innerHTML = `<a href="#/capas" class="back">← All CAPAs</a>
    ${fresh ? `<div class="banner"><div><strong>A failed verification opened this CAPA.</strong> Should purchasing stop while you fix it?</div><div class="actions"><button data-hold="item" ${c.food_id ? "" : "disabled"}>Hold this item</button><button data-hold="supplier">Hold whole supplier</button><button data-hold="none">No hold</button></div></div>` : ""}
    <div class="card sup-head"><div><h1>${esc(c.issue)}</h1>
      <div class="badges">${badge(capaTone(c), CAPA_STATUS[c.status])} ${esc(SOURCE[c.source_type] ?? "")} · <a href="#/suppliers/${c.supplier_id}/capas">${esc(s?.name ?? "")}</a>${c.food_id ? " · " + esc(D.linkById(c.food_id)) : ""} · opened ${fmtDate(c.opened_on)}${c.hold_placed !== "none" ? " · " + badge("hold", c.hold_placed === "supplier" ? "Supplier on hold" : "Item on hold") : ""}</div></div></div>
    <div class="capa-steps">${["Open", "Containment", "Root cause", "Corrective action", "Approval", "Closed"].map((l, i) => {
      const done = [true, !!c.containment, !!c.root_cause, !!c.action_taken, ["pending_approval", "closed"].includes(c.status), c.status === "closed"][i];
      return `<span class="wstep ${done ? "done" : ""}"><b>${done ? "✓" : i + 1}</b>${l}</span>`; }).join("")}</div>
    <form id="capa-edit" class="card"><div class="form-grid">
      <label>Status<select name="status" ${c.status === "closed" ? "disabled" : ""}>${opts(Object.entries(CAPA_STATUS).filter(([k]) => k !== "closed" && k !== "pending_approval" || k === c.status), c.status)}</select></label>
      <label>Owner<input name="owner" value="${esc(c.owner ?? "")}"></label>
      <label>Due date<input type="date" name="due_date" value="${esc(c.due_date ?? "")}"></label>
      <label class="wide">Containment (what was done right away)<textarea name="containment">${esc(c.containment ?? "")}</textarea></label>
      <label class="wide">Root cause<textarea name="root_cause">${esc(c.root_cause ?? "")}</textarea></label>
      <label class="wide">Corrective action taken<textarea name="action_taken">${esc(c.action_taken ?? "")}</textarea></label>
      <label class="wide">Notes<textarea name="notes">${esc(c.notes ?? "")}</textarea></label>
    </div>${c.status !== "closed" ? `<div class="edit-only"><button class="primary" type="submit">Save</button></div>` : ""}</form>
    ${c.status !== "closed" && c.status !== "pending_approval" ? `<div class="card edit-only"><h2>Send for approval</h2><p class="help">A QA approver / qualified individual checks the fix worked and closes the CAPA.</p>
      <form id="capa-route" class="actions"><select name="approver_qi" required aria-label="Approver">${opts([["", "— choose approver —"], ...D.qis.filter((x) => x.active).map((x) => [x.id, x.full_name + (x.email ? "" : " (no email)")])])}</select><button class="primary" type="submit">Send for approval</button></form></div>` : ""}
    ${c.status === "pending_approval" ? `<div class="card"><h2>Approval</h2><p>Waiting for <strong>${esc(approver?.full_name ?? "")}</strong>.</p>
      ${canApprove ? `<form id="capa-approve" class="form-grid">
        <label>Did the fix work?<select name="effectiveness_verified" required>${opts([["true", "Yes — effective"], ["false", "No — reopen"]])}</select></label>
        ${c.hold_placed === "supplier" ? `<label>Lift the hold and set supplier to<select name="lift">${opts([["", "Keep On Hold"], ["approved", "Approved"], ["conditional", "Conditional"], ["watch", "Watch"]])}</select></label>` : ""}
        ${c.hold_placed === "item" ? `<label>Lift the item hold and set it to<select name="lift">${opts([["", "Keep On Hold"], ["approved", "Approved"], ["conditional", "Conditional"]])}</select></label>` : ""}
        <label class="wide">Approval notes<textarea name="notes"></textarea></label>
        <div class="wide"><button class="primary" type="submit">Record decision</button></div></form>` : `<p class="muted">Only ${esc(approver?.full_name ?? "the approver")} (signed in as ${esc(approver?.email ?? "their email")}) or an admin can approve.</p>`}</div>` : ""}
    ${c.status === "closed" ? `<div class="card"><h2>Closed</h2><p>Closed ${fmtDate(c.closed_on)} by ${esc(c.approved_by ?? c.closed_by ?? "")}. Fix effective: <strong>${c.effectiveness_verified ? "Yes" : "No"}</strong>.</p></div>` : ""}`;
  $$("[data-hold]").forEach((b) => b.addEventListener("click", async () => {
    const h = b.dataset.hold;
    if (h === "supplier") await q(sb.from("suppliers").update({ fsvp_status: "hold" }).eq("id", c.supplier_id));
    if (h === "item") await q(sb.from("supplier_foods").update({ link_status: "on_hold", hold_reason: "CAPA: " + c.issue.slice(0, 80) }).eq("id", c.food_id));
    if (h !== "none") await q(sb.from("corrective_actions").update({ hold_placed: h }).eq("id", id));
    toast(h === "none" ? "No hold placed." : "Hold placed."); go(`#/capas/${id}`);
  }));
  $("#capa-edit").addEventListener("submit", async (e) => { e.preventDefault(); await q(sb.from("corrective_actions").update(formData(e.target)).eq("id", id)); toast("Saved."); route(); });
  $("#capa-route")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData($("#capa-edit"));
    if (!d.root_cause || !d.action_taken) return toast("Fill in the root cause and corrective action first.");
    await q(sb.from("corrective_actions").update({ ...d, status: "pending_approval", approver_qi: e.target.approver_qi.value }).eq("id", id));
    toast("Sent for approval."); route();
  });
  $("#capa-approve")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(e.target); const ok = d.effectiveness_verified === "true";
    const patch = ok ? { status: "closed", effectiveness_verified: true, closed_on: today(), closed_by: me.email, approved_by: me.email, approved_at: new Date().toISOString() }
                     : { status: "in_progress", effectiveness_verified: false };
    if (d.notes) patch.notes = [c.notes, `Approval (${fmtDate(today())}, ${me.email}): ${d.notes}`].filter(Boolean).join("\n");
    await q(sb.from("corrective_actions").update(patch).eq("id", id));
    if (ok && d.lift) {
      if (c.hold_placed === "supplier") await q(sb.from("suppliers").update({ fsvp_status: d.lift }).eq("id", c.supplier_id));
      if (c.hold_placed === "item") await q(sb.from("supplier_foods").update({ link_status: d.lift, hold_reason: null }).eq("id", c.food_id));
    }
    toast(ok ? "CAPA closed." : "Sent back for more work."); route();
  });
}

// ---------- Flow C: Inspection Export Builder ----------
async function exportBuilder() {
  const D = await loadAll();
  const P = qs();
  view.innerHTML = `${head("Inspection Export Builder", "Build the FSVP records packet FDA asks for: pick the scope, run the readiness check, then export a ZIP with an index and every evidence file.")}
    <div class="vault">
      <form id="vx" class="card filters"><h2>Scope</h2>
        <label>Supplier<select name="supplier">${opts([["", "All suppliers"], ...D.suppliers.filter((s) => s.fsvp_status !== "not_required").map((s) => [s.id, s.name])], P.get("supplier"))}</select></label>
        <label>Finished SKU / item<select name="item">${opts([["", "All items"], ...D.items.filter((i) => !i.archived_at).sort((a, b) => (a.item_type === "finished_sku" ? -1 : 1) - (b.item_type === "finished_sku" ? -1 : 1)).map((i) => [i.id, `${i.code} · ${i.name} (${ITEM_TYPE[i.item_type]})`])], P.get("item"))}</select></label>
        <div class="two"><label>Verification window from<input type="date" name="from" value="${addYears(-3)}"></label><label>to<input type="date" name="to" value="${today()}"></label></div>
        <label class="check"><input type="checkbox" name="gapsOnly" value="1"> Expiring / missing items only</label>
        <button class="primary" type="submit">Run readiness check</button>
      </form>
      <div id="vx-out"><div class="card">${empty("Choose a scope", "Then run the readiness check to see gaps before you export.")}</div></div>
    </div>`;
  const run = () => {
    const f = formData($("#vx"));
    const R = buildScope(D, f);
    $("#vx-out").innerHTML = `<div class="card"><h2>Readiness check</h2>
      <p class="help">${plural(R.sups.length, "supplier")} · ${plural(R.links.length, "item link")} · ${plural(R.docs.length, "document")} in scope.</p>
      <ul class="checks">${R.checks.map((c) => `<li class="${c.items.length ? "bad" : "ok"}"><span>${c.items.length ? "⚠" : "✓"}</span><div><strong>${esc(c.label)}</strong>${c.items.length ? ` — ${c.items.length}<details><summary>Show</summary><ul>${c.items.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : ""}</div></li>`).join("")}</ul>
      <p class="muted">${R.gapCount ? `${plural(R.gapCount, "gap")} found. You can still export what's on file; the gaps are listed on the packet's first page.` : "No gaps found. The packet is ready."}</p>
      <div class="actions"><button class="primary" id="vx-zip">Export ZIP packet</button><button id="vx-preview">Preview index</button></div></div><div id="vx-index"></div>`;
    $("#vx-preview").addEventListener("click", () => { $("#vx-index").innerHTML = `<div class="card"><div class="actions no-print"><button id="vx-print">Print / Save as PDF</button></div><article class="export">${indexHtml(D, R)}</article></div>`; $("#vx-print").addEventListener("click", () => window.print()); $("#vx-index").scrollIntoView(); });
    $("#vx-zip").addEventListener("click", () => exportZip(D, R, f));
  };
  $("#vx").addEventListener("submit", (e) => { e.preventDefault(); run(); });
  if (P.get("supplier") || P.get("item")) run();
}

function buildScope(D, f) {
  const inWin = (d) => !d || ((!f.from || d >= f.from) && (!f.to || d <= f.to));
  let links = D.links.filter((l) => l.link_status !== "archived" && (!f.supplier || l.supplier_id === f.supplier) && (!f.item || l.item_id === f.item));
  let sups = D.suppliers.filter((s) => s.fsvp_status !== "not_required" && (f.supplier ? s.id === f.supplier : f.item ? links.some((l) => l.supplier_id === s.id) : true));
  const sIds = new Set(sups.map((s) => s.id)), lIds = new Set(links.map((l) => l.id));
  const inScope = (r) => sIds.has(r.supplier_id) && (!f.item || !r.food_id || lIds.has(r.food_id) || r.item_id === f.item);
  const evals = D.evals.filter((e) => inScope(e) && inWin(e.evaluation_date));
  const verifs = D.verifs.filter((v) => inScope(v) && v.status === "done" && inWin(v.activity_date));
  const hazards = D.hazards.filter((h) => (f.item ? h.item_id === f.item : sIds.has(h.supplier_id) || links.some((l) => l.item_id === h.item_id)));
  const itemIds = new Set(links.map((l) => l.item_id).concat(f.item ? [f.item] : []));
  const docs = D.docs.filter((d) => d.doc_status === "current" && (inScope(d) || (!d.supplier_id && d.item_id && itemIds.has(d.item_id) && (f.item || f.supplier))));
  const cas = D.cas.filter((c) => inScope(c));
  const assur = D.assur.filter((a) => inScope(a));
  const events = D.events.filter((e) => sIds.has(e.supplier_id) && !e.match_rejected);
  const fname = (d) => d.file_path.split("/").pop().replace(/^\d+-/, "");
  const sname = (id) => esc(D.sup[id]?.name ?? "");
  const checks = [
    { label: "Foreign-language documents without an English translation", items: docs.filter((d) => !d.translation_of && !d.has_english_translation).map((d) => `${sname(d.supplier_id)}: ${esc(fname(d))} (${esc(d.language)})`) },
    { label: "Expired certificates or documents", items: docs.filter((d) => d.expires_on && daysUntil(d.expires_on) < 0).map((d) => `${sname(d.supplier_id)}: ${esc(fname(d))} expired ${fmtDate(d.expires_on)}`) },
    { label: "Unsigned evaluations", items: evals.filter((e) => !e.signed_at).map((e) => `${sname(e.supplier_id)}: ${fmtDate(e.evaluation_date)} · ${esc(D.linkById(e.food_id))}`) },
    { label: "Items with no hazard analysis", items: links.filter((l) => !D.hazards.some((h) => h.item_id === l.item_id || h.food_id === l.id)).map((l) => `${sname(l.supplier_id)}: ${esc(D.linkName(l))}`) },
    { label: "Hazard analyses not reviewed by a qualified individual", items: hazards.filter((h) => !h.reviewed_at).map((h) => `${esc(h.product ?? "")} · ${fmtDate(h.analysis_date)}`) },
    { label: "Items never evaluated, or evaluation overdue", items: links.filter((l) => !l.next_evaluation_due || daysUntil(l.next_evaluation_due) < 0).map((l) => `${sname(l.supplier_id)}: ${esc(D.linkName(l))}`) },
    { label: "Overdue verifications / audits", items: D.due.filter((d) => sIds.has(d.supplier_id) && ["audit_due", "verification_due"].includes(d.kind) && daysUntil(d.due_on) < 0).map((d) => `${esc(d.supplier_name)}: ${esc(d.item)} (${fmtDate(d.due_on)})`) },
    { label: "Supplier uploads not yet reviewed by QA", items: docs.filter((d) => d.review_status === "pending_review").map((d) => `${sname(d.supplier_id)}: ${esc(fname(d))}`) },
    { label: "Documents not linked to an item", items: docs.filter((d) => !d.food_id && !d.item_id).map((d) => `${sname(d.supplier_id)}: ${esc(fname(d))}`) },
    { label: "Suppliers with no FEI number", items: sups.filter((s) => !s.fei_number).map((s) => esc(s.name)) },
  ];
  const gapCount = checks.reduce((n, c) => n + c.items.length, 0);
  if (f.gapsOnly) {
    const gapSup = new Set([...docs.filter((d) => !d.has_english_translation || (d.expires_on && daysUntil(d.expires_on) <= 30)).map((d) => d.supplier_id), ...links.filter((l) => !l.next_evaluation_due || daysUntil(l.next_evaluation_due) <= 30).map((l) => l.supplier_id), ...D.due.filter((d) => daysUntil(d.due_on) <= 30).map((d) => d.supplier_id)]);
    sups = sups.filter((s) => gapSup.has(s.id));
  }
  return { f, sups, links, evals, verifs, hazards, docs: docs.filter((d) => !f.gapsOnly || sups.some((s) => s.id === d.supplier_id)), cas, assur, events, checks, gapCount, fname };
}

function indexHtml(D, R) {
  const table = (h, rows) => rows.length ? `<table><thead><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<p class="muted">None on file.</p>`;
  const qn = (id) => esc(D.qi[id]?.full_name ?? "");
  return `<h1>FSVP records packet — VICS Foods</h1>
    <p><strong>Prepared:</strong> ${fmtDateTime(new Date().toISOString())} by ${esc(me.email)} · <strong>Scope:</strong> ${esc(R.f.supplier ? D.sup[R.f.supplier]?.name : "All suppliers")}${R.f.item ? " · " + esc(D.item[R.f.item]?.code + " " + D.item[R.f.item]?.name) : ""} · verification window ${fmtDate(R.f.from)} – ${fmtDate(R.f.to)}</p>
    <h2>Readiness check</h2><ul>${R.checks.map((c) => `<li>${c.items.length ? "⚠" : "✓"} ${esc(c.label)}${c.items.length ? `: ${c.items.length}` : ""}</li>`).join("")}</ul>
    ${R.sups.map((s) => {
      const L = R.links.filter((l) => l.supplier_id === s.id);
      const by = (arr) => arr.filter((r) => r.supplier_id === s.id);
      return `<section class="exp-sup"><h2>${esc(s.name)}</h2>
        ${table(["Country", "FEI", "DUNS", "NetSuite vendor", "FSVP status", "Risk tier", "Next reevaluation"], [[esc(s.country ?? ""), esc(s.fei_number ?? "—"), esc(s.duns ?? "—"), esc(s.netsuite_vendor_id ?? ""), esc(STATUS_LABEL[s.fsvp_status]), esc(s.risk_level ?? "—"), fmtDate(s.next_evaluation_due)]])}
        <h3>Items</h3>${table(["Item", "Type", "Status", "SAHCODHA", "Controlled by", "Audit alternative"], L.map((l) => [esc(D.linkName(l)), esc(ITEM_TYPE[D.item[l.item_id]?.item_type] ?? ""), esc(LINK_STATUS[l.link_status]), l.sahcodha ? "Yes" : "No", esc(CONTROLLED_BY[l.controlled_by] ?? "—"), esc(l.audit_alternative ?? "—")]))}
        <h3>Hazard analyses (21 CFR 1.504)</h3>${table(["Item", "Date", "Biological", "Chemical", "Physical", "Controlled by", "Prepared", "Reviewed"], R.hazards.filter((h) => L.some((l) => l.item_id === h.item_id || l.id === h.food_id)).map((h) => [esc(h.product ?? ""), fmtDate(h.analysis_date), esc(h.biological_hazards ?? ""), esc(h.chemical_hazards ?? ""), esc(h.physical_hazards ?? ""), esc(CONTROLLED_BY[h.controlled_by] ?? ""), esc(h.prepared_by ?? ""), h.reviewed_at ? `${qn(h.reviewed_by_qi)} ${fmtDate(h.reviewed_at)}` : "Not reviewed"]))}
        <h3>Evaluations (21 CFR 1.505)</h3>${table(["Date", "Item", "Result", "Signed by", "Next due", "Summary"], by(R.evals).map((e) => [fmtDate(e.evaluation_date), esc(D.linkById(e.food_id)), esc(e.conclusion ?? ""), e.signed_at ? `${esc(e.signature_name ?? "")} ${fmtDateTime(e.signed_at)}` : "UNSIGNED", fmtDate(e.next_due_date), esc([e.hazards_identified, e.controls_applied, e.compliance_history_review, e.verification_activity].filter(Boolean).join(" | "))]))}
        <h3>Verification activities (21 CFR 1.506)</h3>${table(["Date", "Activity", "Item", "Performed by", "QI", "Result", "Notes"], by(R.verifs).map((v) => [fmtDate(v.activity_date), esc(ACTIVITY[v.activity_type] ?? ""), esc(D.linkById(v.food_id)), esc(v.performed_by ?? ""), qn(v.qi_id), esc(v.result ?? ""), esc(v.notes ?? "")]))}
        <h3>Corrective actions (21 CFR 1.508)</h3>${table(["Opened", "Source", "Issue", "Containment", "Root cause", "Action", "Status", "Effective?"], by(R.cas).map((c) => [fmtDate(c.opened_on), esc(SOURCE[c.source_type] ?? ""), esc(c.issue), esc(c.containment ?? ""), esc(c.root_cause ?? ""), esc(c.action_taken ?? ""), esc(CAPA_STATUS[c.status]), c.effectiveness_verified == null ? "—" : c.effectiveness_verified ? "Yes" : "No"]))}
        <h3>Customer assurances (21 CFR 1.507)</h3>${table(["Customer", "Item", "Hazard", "Received", "Valid until"], by(R.assur).map((a) => [esc(a.customer_name), esc(D.linkById(a.food_id)), esc(a.hazards ?? ""), fmtDate(a.assurance_received_on), fmtDate(a.valid_until)]))}
        <h3>FDA compliance records</h3>${table(["Date", "Type", "Classification", "FDA ID", "Summary"], by(R.events).map((e) => [fmtDate(e.event_date), esc(e.source.replace(/_/g, " ")), esc(e.classification ?? ""), esc(e.external_id), esc(e.summary ?? "")]))}
        <h3>Evidence files</h3>${table(["File in packet", "Type", "Item", "Ref no.", "Language", "English?", "Expires", "Version"], by(R.docs).map((d) => [`files/${esc(s.name.replace(/[^\w]+/g, "_"))}/${esc(R.fname(d))}`, esc(d.doc_type), esc(D.linkById(d.food_id)), esc(d.reference_no ?? ""), esc(d.language), d.has_english_translation ? "Yes" : "MISSING", fmtDate(d.expires_on), "v" + d.version_number]))}
      </section>`;
    }).join("")}
    ${R.docs.some((d) => !d.supplier_id) ? `<section><h2>VICS internal documents (specs, labels)</h2>${table(["File in packet", "Type", "Item", "Ref no.", "Expires"], R.docs.filter((d) => !d.supplier_id).map((d) => [`files/VICS_internal/${esc(R.fname(d))}`, esc(d.doc_type), esc(D.item[d.item_id]?.code ?? ""), esc(d.reference_no ?? ""), fmtDate(d.expires_on)]))}</section>` : ""}
    <h2>Qualified individuals (21 CFR 1.503)</h2>${table(["Name", "Role", "Training", "Date", "Languages"], D.qis.map((x) => [esc(x.full_name), esc(x.role ?? ""), esc(x.training ?? ""), fmtDate(x.training_date), esc(x.languages ?? "")]))}`;
}

async function exportZip(D, R, f) {
  const btn = $("#vx-zip"); btn.disabled = true;
  toast("Building the packet… downloading evidence files.", 60000);
  const zip = new JSZip();
  const css = `body{font:13px/1.4 system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%;margin:6px 0 14px}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}h2{border-bottom:2px solid #000;margin-top:24px}`;
  zip.file("index.html", `<!DOCTYPE html><html><head><meta charset="utf-8"><title>FSVP records packet</title><style>${css}</style></head><body>${indexHtml(D, R)}</body></html>`);
  const csvRows = [["supplier", "record_type", "date", "item", "detail", "file"]];
  const add = (s, t, d, i, x, file = "") => csvRows.push([s, t, d ?? "", i ?? "", x ?? "", file]);
  for (const e of R.evals) add(D.sup[e.supplier_id]?.name, "evaluation", e.evaluation_date, D.linkById(e.food_id), `${e.conclusion}${e.signed_at ? " signed " + e.signature_name : " UNSIGNED"}`);
  for (const v of R.verifs) add(D.sup[v.supplier_id]?.name, "verification", v.activity_date, D.linkById(v.food_id), `${v.activity_type} ${v.result ?? ""}`);
  for (const c of R.cas) add(D.sup[c.supplier_id]?.name, "capa", c.opened_on, D.linkById(c.food_id), `${c.status}: ${c.issue}`);
  let fetched = 0, failed = [];
  for (const d of R.docs) {
    const folder = `files/${(D.sup[d.supplier_id]?.name ?? "VICS internal").replace(/[^\w]+/g, "_")}/`;
    add(D.sup[d.supplier_id]?.name, "document", d.uploaded_at?.slice(0, 10), D.linkById(d.food_id), `${d.doc_type} (${d.language})`, folder + R.fname(d));
    try {
      const { data, error } = await sb.storage.from("fsvp-documents").download(d.file_path);
      if (error) throw error;
      zip.file(folder + R.fname(d), data); fetched++;
    } catch { failed.push(R.fname(d)); }
  }
  zip.file("index.csv", csvRows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n"));
  if (failed.length) zip.file("MISSING_FILES.txt", "These files could not be downloaded:\r\n" + failed.join("\r\n"));
  const blob = await zip.generateAsync({ type: "blob" });
  const name = `FSVP_packet_${(f.supplier ? D.sup[f.supplier]?.name : "all").replace(/[^\w]+/g, "_")}_${today()}.zip`;
  await q(sb.from("audit_trail_events").insert({ actor: me.email.toLowerCase(), table_name: "export_packet", action: "export_packet",
    details: { file: name, scope: f, suppliers: R.sups.length, documents: fetched, missing_files: failed.length, gaps: Object.fromEntries(R.checks.map((c) => [c.label, c.items.length])) } }));
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  btn.disabled = false;
  toast(`Packet ready: ${fetched} file(s)${failed.length ? `, ${failed.length} couldn't be fetched (listed in the ZIP)` : ""}. Logged in the audit trail.`, 7000);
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
const adminOnly = () => { if (myRole !== "admin") { view.innerHTML = `<div class="card">${empty("Admins only", "Ask an admin if you need this.")}</div>`; return true; } return false; };
async function adminUsers() {
  if (adminOnly()) return;
  const staff = await q(sb.from("staff").select("*").order("email"));
  view.innerHTML = `${head("Users & access", "Who can sign in to the FSVP app and what they can do. Turning someone off keeps their history; nobody is ever deleted.")}
    <div class="card"><table class="stack"><thead><tr><th>Person</th><th>Access level</th><th>Status</th><th></th></tr></thead><tbody>${staff.map((u) => `<tr>
      <td><strong>${esc(u.full_name ?? u.email)}</strong><div class="muted small">${esc(u.email)}</div></td>
      <td><select data-role="${esc(u.email)}" aria-label="Access level for ${esc(u.email)}" ${u.email === me.email.toLowerCase() ? "disabled" : ""}>${opts(Object.entries(ROLES), u.role)}</select></td>
      <td>${u.active ? badge("ok", "Active") : badge("muted", "Access off")}</td>
      <td>${u.email === me.email.toLowerCase() ? `<span class="muted small">That's you</span>` : `<button data-active="${esc(u.email)}" data-to="${!u.active}">${u.active ? "Turn access off" : "Turn access on"}</button>`}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><h2>Invite someone</h2>
      <form id="invite" class="form-grid">
        <label>Work email<input type="email" name="email" required></label>
        <label>Name<input name="full_name"></label>
        <label>Access level<select name="role">${opts(Object.entries(ROLES), "editor")}</select></label>
        <div class="wide"><button class="primary" type="submit">Send invite</button> <span class="muted small">They get an email to set a password.</span></div>
      </form></div>
    <div class="card"><h2>What each level can do</h2><table><tbody>
      <tr><th>Admin</th><td>Everything editors can do, plus manage users, see the audit trail, bulk import, and system settings.</td></tr>
      <tr><th>Editor</th><td>Add and change suppliers, items, hazard analyses, evaluations, verifications, documents and CAPAs.</td></tr>
      <tr><th>Viewer</th><td>See everything, change nothing. Good for purchasing or auditors.</td></tr></tbody></table>
      <p class="muted small">Signing evaluations and approving CAPAs also requires being listed as a qualified individual.</p></div>`;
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
  $("#invite").addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(e.target); if (await call({ action: "invite", ...d, redirect_to: location.origin + location.pathname })) route(); });
}

// ---------- Admin: audit trail ----------
const TABLE_LABEL = { suppliers: "Supplier", items: "Item", supplier_foods: "Supplier–item link", hazard_analyses: "Hazard analysis", fsvp_evaluations: "Evaluation", verification_activities: "Verification", corrective_actions: "CAPA", customer_assurances: "Customer assurance", supplier_documents: "Document", qualified_individuals: "Qualified individual", alerts: "Alert", fda_events: "FDA record", staff: "User access", export_packet: "Inspection packet" };
async function adminAudit() {
  if (adminOnly()) return;
  const P = qs();
  let query = sb.from("audit_trail_events").select("*").order("at", { ascending: false }).limit(300);
  if (P.get("table")) query = query.eq("table_name", P.get("table"));
  if (P.get("actor")) query = query.eq("actor", P.get("actor"));
  if (P.get("from")) query = query.gte("at", P.get("from"));
  if (P.get("to")) query = query.lte("at", P.get("to") + "T23:59:59");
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
  const D = await loadAll();
  view.innerHTML = `${head("Bulk import", "Load many items at once from a CSV file, or copy the cells from Excel and paste them here.")}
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
        else { item = (await q(sb.from("items").insert(row).select()))[0]; created++; }
        if (c.sup && !D.links.some((l) => l.item_id === item.id && l.supplier_id === c.sup.id)) { await q(sb.from("supplier_foods").insert({ supplier_id: c.sup.id, item_id: item.id, name: item.name })); linked++; }
      }
      toast(`Imported: ${created} created, ${updated} updated, ${linked} linked to suppliers.`, 6000); go("#/items");
    });
  });
}

// ---------- Admin: system ----------
async function adminSystem() {
  if (adminOnly()) return;
  const [fda, nsr, health] = await Promise.all([
    q(sb.from("monitor_runs").select("*").order("started_at", { ascending: false }).limit(15)),
    q(sb.from("netsuite_sync_runs").select("*").order("started_at", { ascending: false }).limit(15)),
    latestHealth(),
  ]);
  const errs = (e) => (e ?? []).map((x) => esc(x.note ?? `${x.supplier ?? x.vendor ?? ""} ${x.step ?? x.source ?? ""}: ${x.error ?? ""}`)).join("<br>");
  view.innerHTML = `${head("System", "Automatic jobs, connections and system health.")}
    ${healthCard(health)}
    <div class="card"><div class="card-head"><h2>FDA checks</h2><button id="run-fda" class="primary">Run FDA check now</button></div><p class="help">Every Tuesday at 6:17 AM ET.</p>
      <table class="stack"><thead><tr><th>When</th><th>Result</th><th>Suppliers</th><th>New records</th><th>Notes</th></tr></thead><tbody>${fda.map((r) => `<tr><td>${fmtDateTime(r.started_at)}</td><td>${badge(r.status ?? "muted", r.status ?? "running")}</td><td>${r.suppliers_checked ?? "—"}</td><td>${r.new_events ?? "—"}</td><td class="muted small">${errs(r.errors)}</td></tr>`).join("")}</tbody></table></div>
    <div class="card"><div class="card-head"><h2>NetSuite sync</h2><div class="actions"><button id="ns-preview" class="secondary">Preview (changes nothing)</button><button id="ns-run">Run sync now</button></div></div>
      <p class="help">Nightly at 5:43 AM ET: adds new foreign vendors and FEIs, and sends FSVP status to NetSuite (Conditional shows as "Watch" there until a matching list value is added). Never deletes anything.</p>
      <pre id="ns-out" class="hidden"></pre>
      ${nsr.length ? `<table class="stack"><thead><tr><th>When</th><th>Result</th><th>Vendors</th><th>Added</th><th>Updated</th><th>Statuses sent</th><th>Notes</th></tr></thead><tbody>${nsr.map((r) => `<tr><td>${fmtDateTime(r.started_at)}</td><td>${badge(r.status ?? "muted", r.status ?? "running")}</td><td>${r.vendors_seen ?? "—"}</td><td>${r.suppliers_added ?? "—"}</td><td>${r.suppliers_updated ?? "—"}</td><td>${r.statuses_pushed ?? "—"}</td><td class="muted small">${errs(r.errors)}</td></tr>`).join("")}</tbody></table>` : empty("No syncs yet", "NetSuite needs to be connected first.")}</div>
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
  const ns = async (dry) => {
    const out = $("#ns-out"); out.classList.remove("hidden"); out.textContent = "Working…";
    const { data, error } = await sb.functions.invoke("netsuite-sync", { body: { dry_run: dry } });
    let msg = data;
    if (error) { try { msg = await error.context.json(); } catch { msg = { error: error.message }; } }
    out.textContent = JSON.stringify(msg, null, 2);
  };
  $("#ns-preview").addEventListener("click", () => ns(true));
  $("#ns-run").addEventListener("click", async () => { if (await askYes("Run the NetSuite sync now? It adds or updates suppliers here and updates FSVP Status in NetSuite. Nothing is deleted.")) ns(false); });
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
    ...D.docs.filter((d) => d.doc_status === "current").map((d) => ({ group: "Documents", label: fname(d), sub: [d.reference_no && "Ref " + d.reference_no, d.doc_type, D.sup[d.supplier_id]?.name ?? "VICS internal"].filter(Boolean).join(" · "), hay: [fname(d), d.reference_no, d.doc_type, D.sup[d.supplier_id]?.name].join(" "), hash: `#/vault?doc=${d.id}` })),
    ...D.cas.map((c) => ({ group: "CAPAs", label: c.issue, sub: [CAPA_STATUS[c.status], D.sup[c.supplier_id]?.name].filter(Boolean).join(" · "), hay: [c.issue, D.sup[c.supplier_id]?.name].join(" "), hash: `#/capas/${c.id}` })),
  ].map((r) => ({ ...r, hay: r.hay.toLowerCase() }));
}
function wireSearch() {
  const input = $("#gsearch"), box = $("#gresults");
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
  view.innerHTML = `${head("Verification calendar", "Everything coming due across all suppliers: audits, verifications, 3-year reevaluations, expiring documents and assurances, and CAPA deadlines.")}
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
  view.innerHTML = `${head("Monitoring", "Day-to-day checks and lab/test results across all suppliers. A failed result opens a CAPA and offers a hold.")}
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
      <td class="actions edit-only">${v.status === "scheduled" ? linkBtn(`#/suppliers/${v.supplier_id}/verification?task=${v.id}`, "Log result", "primary") : v.result && v.result !== "pass" ? (D.cas.some((c) => c.verification_id === v.id) ? linkBtn(`#/capas/${D.cas.find((c) => c.verification_id === v.id).id}`, "View CAPA") : linkBtn(`#/capas/new?supplier=${v.supplier_id}&link=${v.food_id ?? ""}&verification=${v.id}&source=${v.activity_type === "sampling_testing" ? "lab_test" : "audit_gap"}&issue=${encodeURIComponent(ACTIVITY[v.activity_type] + " " + v.result)}`, "Open CAPA")) : ""}</td></tr>`).join("")}</tbody></table>` : empty("No checks match", "Log the first one above, or change the filters.")}</div>`;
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
  view.innerHTML = `${head("Document vault", "Every certificate, audit report, COA, specification and label in one place. Search by file name, certificate/reference number, supplier or item.", linkBtn("#/vault/export", "Inspection Export", "secondary") + (canEdit() ? linkBtn("#/vault?upload=1", "+ Upload", "primary") : ""))}
    ${P.get("upload") && canEdit() ? `<div class="card"><h2>Upload a document</h2><form id="vu-form" class="form-grid">
      <label>File<input type="file" name="file" required></label>
      <label>Type<select name="doc_type">${opts([...DOC_TYPES, "Label artwork"].map((t) => [t, t]))}</select></label>
      <label>Supplier<select name="supplier_id">${opts([["", "VICS internal (no supplier)"], ...D.suppliers.map((s) => [s.id, s.name])], P.get("supplier"))}</select></label>
      <label>Item<select name="item_id">${opts([["", "Not item-specific"], ...D.items.filter((i) => !i.archived_at).map((i) => [i.id, `${i.code} · ${i.name}`])], P.get("item"))}</select></label>
      <label>Certificate / reference number<input name="reference_no"></label>
      <label>Language<select name="language">${opts(LANGS.map((l) => [l, l]), "English")}</select></label>
      <label>Expires on<input type="date" name="expires_on"></label>
      <div class="wide"><button class="primary" type="submit">Upload</button></div></form></div>` : ""}
    <div class="toolbar">
      <input id="dv-search" type="search" placeholder="Search file, reference no., supplier, item…" value="${esc(P.get("q") ?? "")}" aria-label="Search documents">
      <select id="dv-type" aria-label="Type">${opts([["", "All types"], ...[...DOC_TYPES, "Label artwork"].map((t) => [t, t])])}</select>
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
      <td>${esc(d.doc_type)}</td><td>${d.supplier_id ? `<a href="#/suppliers/${d.supplier_id}/documents">${esc(D.sup[d.supplier_id]?.name ?? "")}</a>` : `<span class="muted">VICS internal</span>`}</td>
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
    const path = `${sid ?? "internal"}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
    toast("Uploading…", 20000);
    await q(sb.storage.from("fsvp-documents").upload(path, file, { upsert: false }));
    const link = sid && itemId ? D.links.find((l) => l.supplier_id === sid && l.item_id === itemId) : null;
    await q(sb.from("supplier_documents").insert({ supplier_id: sid, item_id: itemId, food_id: link?.id ?? null, doc_type: fd.get("doc_type"), file_path: path, reference_no: fd.get("reference_no") || null, language: fd.get("language"), expires_on: fd.get("expires_on") || null, uploaded_by: me.email }));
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
  if (s.fsvp_status === "not_required") { add("pass", "FSVP not required", "This supplier is marked as non-food (FSVP doesn't apply)."); return { light: "green", checks: C, link }; }

  // 1. Supplier approval
  const st = s.fsvp_status;
  if (st === "approved") add("pass", "Supplier approved", "FSVP status is Approved.");
  else if (st === "conditional" || st === "watch") add("warn", `Supplier is ${STATUS_LABEL[st]}`, "Buying is allowed, but confirm the conditions are met.", "QA confirmation that the supplier's conditions are met", [`#/suppliers/${sid}/reevaluations`, "See conditions"]);
  else if (st === "hold") add("fail", "Supplier is On Hold", "Do not buy from this supplier until the hold is lifted.", "Close the CAPA and lift the hold", [`#/suppliers/${sid}/capas`, "Open CAPAs"]);
  else add("fail", "Supplier not approved yet", "No signed FSVP approval for this supplier.", "A signed evaluation approving the supplier", [`#/suppliers/${sid}/reevaluations`, "Evaluate & sign"]);
  if (s.reevaluation_required) add("fail", "Re-evaluation required", s.reevaluation_reason ?? "Serious FDA event", "A new signed evaluation after the FDA event", [`#/suppliers/${sid}/reevaluations`, "Re-evaluate"]);

  // 2. This SKU from this supplier
  if (!link) {
    add("fail", "SKU not approved for this supplier", `${it.code} isn't linked to ${s.name}.`, "Onboard this SKU for this supplier (hazard analysis + signed evaluation)", [`#/onboard?supplier=${sid}&item=${itemId}`, "Onboard SKU"]);
  } else {
    const ls = link.link_status;
    if (ls === "on_hold") add("fail", "This SKU is On Hold for this supplier", link.hold_reason ?? "", "Close the CAPA and lift the item hold", [`#/suppliers/${sid}/capas`, "Open CAPAs"]);
    else if (ls === "pending") add("fail", "SKU not approved for this supplier yet", "No signed evaluation for this supplier + SKU.", "A signed evaluation for this SKU", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "Evaluate & sign"]);
    else if (ls === "conditional") add("warn", "SKU approved with conditions", "Check the conditions before buying.", "QA confirmation that conditions are met", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "See conditions"]);
    else add("pass", "SKU approved for this supplier", "Signed approval on file.");
    const evs = D.evals.filter((e) => e.food_id === link.id).sort((a, b) => b.evaluation_date.localeCompare(a.evaluation_date));
    if (evs[0] && !evs[0].signed_at) add("fail", "Latest evaluation isn't signed", `Evaluation of ${by(evs[0].evaluation_date)} needs a qualified individual's signature.`, "QI signature on the evaluation", [`#/suppliers/${sid}/reevaluations?sign=${evs[0].id}`, "Sign"]);
    const due = link.next_evaluation_due ?? s.next_evaluation_due;
    if (due && !okThrough(due)) add("fail", "3-year reevaluation falls due before arrival", `Due ${by(due)}; arrival ${by(arrival)}.`, "Complete and sign the reevaluation", [`#/suppliers/${sid}/reevaluations?link=${link.id}`, "Re-evaluate"]);
    else if (due) add("pass", "3-year reevaluation current", `Valid until ${by(due)}.`);
  }

  // 3. Hazard analysis for this exact SKU
  const has = D.hazards.filter((h) => h.item_id === itemId || (link && h.food_id === link.id));
  if (!has.length) add("fail", "No hazard analysis for this SKU", `${it.code} (${ITEM_TYPE[it.item_type]}) has no hazard analysis.`, "A hazard analysis for this exact SKU / pack format", [`#/items/${itemId}?ha=new`, "Create HA"]);
  else if (!has.some((h) => h.reviewed_at)) add("fail", "Hazard analysis not signed off", "No qualified individual has reviewed it.", "QI review / sign-off of the hazard analysis", [`#/items/${itemId}`, "Review HA"]);
  else add("pass", "Hazard analysis signed off", `Reviewed ${by(has.find((h) => h.reviewed_at).reviewed_at)} for ${it.code}.`);

  // 4. Annual audit for high-risk items
  if (link?.sahcodha && !link.audit_alternative) {
    const last = D.verifs.filter((v) => v.supplier_id === sid && v.status === "done" && v.activity_type === "onsite_audit" && (!v.food_id || v.food_id === link.id)).map((v) => v.activity_date).sort().pop();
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
    const failedOpen = D.verifs.filter((v) => v.supplier_id === sid && v.result === "fail" && (!v.food_id || v.food_id === link.id)).filter((v) => D.cas.some((c) => c.verification_id === v.id && c.status !== "closed"));
    failedOpen.forEach((v) => add("fail", `Failed ${ACTIVITY[v.activity_type].toLowerCase()} not resolved`, `${by(v.activity_date)} — CAPA still open.`, "Close the CAPA (fix verified)", [`#/capas/${D.cas.find((c) => c.verification_id === v.id).id}`, "Open CAPA"]));
    if (!pending.length && !lapsed.length && !failedOpen.length) add("pass", "Verification & lab tests up to date", "Nothing due before arrival.");
  }

  // 6. Open CAPAs
  const capas = D.cas.filter((c) => c.supplier_id === sid && c.status !== "closed" && (!c.food_id || c.food_id === link?.id) && !c.verification_id);
  capas.forEach((c) => add(c.hold_placed !== "none" ? "fail" : "warn", "Open CAPA", c.issue, "CAPA closed by the approver", [`#/capas/${c.id}`, "Open CAPA"]));

  // 7. Documents valid through arrival, in English
  const docs = D.docs.filter((d) => d.supplier_id === sid && d.doc_status === "current" && (!d.food_id || d.food_id === link?.id) && (!d.item_id || d.item_id === itemId));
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

async function readinessPage() {
  const D = await loadAll();
  const P = qs();
  const sid = P.get("supplier") ?? "", itemId = P.get("item") ?? "", arrival = P.get("arrival") ?? addDays(30), po = P.get("po") ?? "";
  const recent = await q(sb.from("shipment_checks").select("*").order("checked_at", { ascending: false }).limit(15));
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
  const saved = (await q(sb.from("shipment_checks").insert({ supplier_id: sid, item_id: itemId, food_id: R.link?.id ?? null, arrival_date: arrival, po_number: po || null, result: R.light,
    findings: R.checks.map((c) => ({ status: c.status, label: c.label, detail: c.detail, need: c.need })), checked_by: me.email.toLowerCase() }).select()))[0];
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
      <div class="actions">${c.request ? `<button class="primary" data-req="${i}">Request from supplier</button>` : ""}${c.fix && (canEdit() || /vault|overview/.test(c.fix[0])) ? linkBtn(c.fix[0], c.fix[1], c.request ? "" : "primary") : ""}</div></div>`).join("")}</div>` : ""}
    <div class="card"><h2>All checks</h2><ul class="checks">${R.checks.map((c) => `<li class="${c.status === "pass" ? "ok" : "bad"}"><span>${c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✕"}</span><div><strong>${esc(c.label)}</strong> <span class="muted">${esc(c.detail ?? "")}</span></div></li>`).join("")}</ul>
      <p class="muted small">Saved as check record ${esc(saved?.id?.slice(0, 8) ?? "")} at ${fmtDateTime(saved?.checked_at ?? new Date().toISOString())}.</p></div>`;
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
  const subject = `VICS Foods – document needed: ${rq.doc_type} (${it.code})`;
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
  await q(sb.from("supplier_documents").update({ review_status: accept ? "accepted" : "rejected", reviewed_by: me.email, reviewed_at: new Date().toISOString(), ...(accept ? {} : { doc_status: "archived" }) }).eq("id", id));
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
  if (myRole !== "admin") return;
  const [h] = await latestHealth();
  const st = healthState(h);
  const a = document.querySelector('[data-nav="admin/system"]');
  if (!a) return;
  a.querySelector(".hdot")?.remove();
  if (st !== "ok") a.insertAdjacentHTML("beforeend", `<span class="hdot hdot-${st}" title="${esc(HEALTH_LABEL[st])}"></span>`);
  return { h, st };
}
async function healthBanner() {
  if (myRole !== "admin") return "";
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
const APP_VERSION = "2026.11.28-2";
let lastRefresh = Date.now(), formDirty = false;
document.addEventListener("input", (e) => { if (e.target.closest("form") && !e.target.closest(".gsearch, .toolbar, #q-filter")) formDirty = true; });
window.addEventListener("hashchange", () => { formDirty = false; });
async function softRefresh(reason = "timer") {
  if (!me || !navigator.onLine) return;
  lastRefresh = Date.now();
  try { await sb.auth.getSession(); } catch {}
  try {
    const v = await fetch(new URL("version.json", location.href.split("#")[0]).href + "?ts=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (v?.version && v.version !== APP_VERSION && !$("#new-version")) {
      document.body.insertAdjacentHTML("beforeend", `<div id="new-version" class="update-bar" role="status">A new version of FSVP Monitor is available. <button class="primary" id="nv-reload">Reload now</button> <button class="link" id="nv-later">Later</button></div>`);
      $("#nv-reload").addEventListener("click", () => location.reload());
      $("#nv-later").addEventListener("click", () => $("#new-version").remove());
    }
  } catch {}
  searchIndex = [];
  if (!formDirty && !$(".modal") && !document.activeElement?.closest?.("form")) route();
  paintHealthDot();
}
setInterval(() => softRefresh("timer"), 2 * 3600e3);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - lastRefresh > 30 * 60e3) softRefresh("focus"); });
boot();
