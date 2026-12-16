import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, EMAIL_DOMAIN } from "./config.js";
import { createAwards } from "./awards.js?v=202612161700";
import { createFutTenis } from "./futtenis.js?v=202612161700";
import { createQuiz } from "./quiz.js?v=202612161700";

const $app = document.getElementById("app");

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let pendingValue;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") pendingValue = v;
    else if (["checked", "disabled", "selected"].includes(k)) el[k] = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c)); // texto siempre como texto, nunca HTML
  }
  if (pendingValue !== undefined) el.value = pendingValue;
  return el;
}

let toastTimer;
function toast(msg, isErr = false, loading = false) {
  const t = document.getElementById("toast");
  t.replaceChildren(...(loading ? [walker("mini")] : []), msg);
  t.className = "show" + (isErr ? " err" : "") + (loading ? " wait" : "");
  clearTimeout(toastTimer);
  if (!loading) toastTimer = setTimeout(() => (t.className = ""), 2600);
}

function confirmModal(title, text, okLabel = "Confirmar", danger = false) {
  return new Promise((resolve) => {
    const close = (v) => { bg.remove(); resolve(v); };
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close(false) },
      h("div", { class: "modal" },
        h("h4", null, title),
        h("p", null, text),
        h("div", { class: "actions" },
          h("button", { class: "btn ghost", onclick: () => close(false) }, "Cancelar"),
          h("button", { class: "btn" + (danger ? " danger" : ""), onclick: () => close(true) }, okLabel))));
    document.body.append(bg);
  });
}

const fail = (error, fallback = "Algo salió mal") => {
  console.error(error);
  toast(error?.message?.includes("presentadores") ? error.message : fallback, true);
};
const byName = (a, b) => a.name.localeCompare(b.name, "es");
const joinNames = (arr) => arr.length <= 1 ? arr.join("") : arr.slice(0, -1).join(", ") + " y " + arr.at(-1);

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const S = {
  session: null,
  me: null,               // { user_id, username, member_id, is_admin }
  presenterYears: new Set(),
  members: [], categories: [], editions: [], edCats: [], winners: [], presenters: [],
  tab: "votar",
  voteYear: null, myVotes: {}, draft: {}, votesLoadedFor: null, saving: false,
  hist: "anio", histYear: null, histCat: null,
  resYear: null, results: null, resTimer: null, reveal: false, revealIdx: 0, revealShown: false,
  adminSec: "ediciones", adminYear: null, adminProfiles: [], adminSettings: null,
  allMyVotes: [],
  bpYear: 2026, bpSec: "vivo", hoySec: "agenda", bpLiveId: null, bpUndo: [], bpMatches: [], bpShots: [], bpScorers: [], bpConfig: [],
  hidden: (() => { try { return localStorage.getItem("lbdp-hidden") !== "0"; } catch { return true; } })(),
};
const VOTES_FROM_YEAR = 2026; // "Mis votos" arranca acá
const USERNAME_RE = /^[a-z0-9._-]{3,20}$/;
function setHidden(v) {
  S.hidden = v;
  try { localStorage.setItem("lbdp-hidden", v ? "1" : "0"); } catch {}
  render();
}

const configured = !SUPABASE_URL.includes("TU-PROYECTO") && !SUPABASE_ANON_KEY.includes("TU-ANON");
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// Derivados
const member = (id) => S.members.find((m) => m.id === id);
const mName = (id) => member(id)?.name ?? "¿?";
const category = (id) => S.categories.find((c) => c.id === id);
const edition = (y) => S.editions.find((e) => e.year === y);
const years = () => S.editions.map((e) => e.year).sort((a, b) => b - a);
const catsForYear = (y, onlyVotable = false) =>
  S.edCats.filter((ec) => ec.year === y && (!onlyVotable || ec.votable))
    .map((ec) => ({ ...category(ec.category_id), votable: ec.votable }))
    .filter((c) => c.id != null)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
const nominees = () => S.members.filter((m) => m.active && m.nominable).sort(byName);
const isPublished = (y) => !!edition(y)?.results_published;
const publishedWinners = () => S.winners.filter((w) => isPublished(w.year));
const winnersOf = (y, catId) => S.winners.filter((w) => w.year === y && w.category_id === catId).map((w) => mName(w.member_id)).sort();
function votingOpen(y) {
  const e = edition(y);
  if (!e || !e.voting_open || e.results_published) return false;
  return !e.voting_closes_at || new Date(e.voting_closes_at) > new Date();
}
const fmtDate = (iso) => new Date(iso).toLocaleString("es-AR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------------------
// UI: íconos, petardo, avatares y tema (oscuro / claro / automático)
// ---------------------------------------------------------------------------
// Íconos estilo Lucide. Marcado fijo escrito acá (nunca datos de usuarios).
const ICONS = {
  calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  vote: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/><path d="M12 15v7"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/>',
  settings: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.8l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.8v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  chev: '<path d="m9 18 6-6-6-6"/>', back: '<path d="m15 18-6-6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', cap: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5"/><path d="M22 10v6"/>', shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  crown: '<path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"/><path d="M5 20h14"/>',
  up: '<path d="m18 15-6-6-6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/>',
};
const SVGNS = "http://www.w3.org/2000/svg";
function icon(name, size = 20) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", size); svg.setAttribute("height", size);
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", "i"); svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICONS[name] || "";
  return svg;
}
// Logo del grupo: el petardo de LBDP (logo.png, fondo transparente con borde blanco tipo sticker)
function petardo(cls = "petardo") {
  return h("img", { src: "logo.png", class: cls, alt: "LBDP", draggable: "false" });
}
// El petardo animado: en cargas y esperas corre y salta los premios; "logo" = versión angosta del
// encabezado; "mini" = solo camina (botones y avisos). Con "reducir movimiento" queda quieto.
const STILL = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const walker = (cls = "") => h("img", {
  src: STILL ? "logo.png" : cls === "mini" ? "petardo-camina.svg" : cls === "logo-run" ? "petardo-logo.svg" : "petardo-salta.svg",
  class: "walker " + cls, alt: "", draggable: "false" });
const loader = (text, ...extra) => h("div", { class: "loader", role: "status" }, walker(), h("p", null, text), extra);
// En el celu es una lista común; en tablet y compu, dos columnas (responsive.css)
const cols = (...kids) => h("div", { class: "cols" }, kids);
const initials = (name) => { const w = (name || "?").trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };
function avatar(id, size = 36, extra = "") {
  const m = member(id);
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.34)}px`;
  if (m?.avatar_url) return h("span", { class: "av " + extra, style }, h("img", { src: m.avatar_url, alt: "", loading: "lazy" }));
  return h("span", { class: "av " + extra, style, "aria-hidden": "true" }, initials(m?.name));
}

// Íconos de cada premio (dibujados a mano, mismo estilo que el resto)
const CAT_ICONS = {
  rata: '<path d="M20.6 15.6C19.9 12 16.4 9 12 9c-4.4 0-8 3-8 7h14.8c.9 0 1.7-.6 1.8-1.4z"/><circle cx="14" cy="8.3" r="2.4"/><circle cx="17.3" cy="12.6" r=".8" fill="currentColor"/><path d="M4 16c-1.8.1-2.6 1.3-2.1 2.6.5 1.2 2.3 1.4 3.8.6"/><path d="M8.5 16v2.2M13.5 16v2.2"/>',
  pollera: '<path d="M8 3h8l1 4H7z"/><path d="M7 7 4 21h16L17 7"/><path d="M10 7 8.6 21M14 7l1.4 14"/>',
  papelonero: '<path d="M3 10.5v3a1 1 0 0 0 1 1h2.5L12 19V5L6.5 9.5H4a1 1 0 0 0-1 1z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12"/>',
  leches: '<path d="M8 2h8v3l2 3v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V8l2-3z"/><path d="M6 8h12M8 5h8"/><path d="M9.5 13.5h5M9.5 16.5h5"/>',
  warro: '<path d="M3 15a8 8 0 0 1 16 0z"/><path d="M19 15h2.4c.4 0 .7.5.4.8-.6.8-1.6 1.2-2.6 1.2H3"/><path d="M11 7V5.5"/><path d="M8.2 7.6c-.9 2-1.2 4.5-1 7.4"/>',
  fantasma: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.3-1.7-2.4 1.7-2.3-1.7-2.3 1.7-2.4-1.7z"/><circle cx="9.5" cy="10.5" r="1.1" fill="currentColor"/><circle cx="14.5" cy="10.5" r="1.1" fill="currentColor"/>',
  evda: '<path d="M8.6 12.4 3.2 17.8a2.3 2.3 0 0 0 3.2 3.2l5.4-5.4z"/><path d="M10.2 14 19.5 4.7"/><path d="m17.5 2.5 4 4"/>',
  decepcion: '<path d="M19.5 13.5c1.4-1.4 2.5-3 2.5-5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2 1.1 3.6 2.5 5L12 21z"/><path d="m12 5-1.6 4.2 3.2 2-2 4.3"/>',
  revelacion: '<path d="M11 3.5 13 9l5.7 1.5L13 12l-2 5.5L9 12l-5.7-1.5L9 9z"/><path d="M19 15v5M16.5 17.5h5"/>',
  petardo: '<rect x="8" y="9" width="8" height="13" rx="2"/><path d="M8 13h8M8 17.5h8"/><path d="M12 9c0-3 1.5-4.5 3-6"/><path d="M17.5 1.5v1.5M19.5 3.5H21M18.9 2.1 20 1"/>',
  copa: ICONS.trophy,
};
const normCat = (n) => (n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function catKey(name) {
  const n = normCat(name);
  if (n.includes("petardo")) return "petardo";
  if (n.includes("copa") || n.includes("andy")) return "copa";
  if (n.includes("vago") || n === "evda") return "evda";
  return Object.keys(CAT_ICONS).find((k) => n.startsWith(k)) || "copa";
}
function catIcon(name, size = 22) {
  const svg = icon("trophy", size);
  svg.innerHTML = CAT_ICONS[catKey(name)];
  return svg;
}
const catBadge = (name, size = 42, cls = "") => h("span", { class: "cat-ic " + cls, style: `width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.33)}px` }, catIcon(name, Math.round(size * 0.55)));

const THEME_KEY = "lbdp-theme";
const themeMQ = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
function themePref() { try { return localStorage.getItem(THEME_KEY) || "dark"; } catch { return "dark"; } }
function resolvedTheme() { const p = themePref(); return p === "auto" ? (themeMQ?.matches ? "light" : "dark") : p; }
function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "light" ? "#F3F7FC" : "#070B14");
}
function setTheme(p) { try { localStorage.setItem(THEME_KEY, p); } catch {} applyTheme(); render(); }
applyTheme();
themeMQ?.addEventListener?.("change", () => { if (themePref() === "auto") applyTheme(); });

function confetti() {
  const wrap = h("div", { class: "conf-wrap", "aria-hidden": "true" });
  const cols = ["#4FC3F7", "#2563EB", "#7DD3FC", "#818CF8", "#FFB020", "#E0F2FE"];
  for (let i = 0; i < 70; i++) {
    wrap.append(h("span", { class: "conf", style: `left:${Math.random() * 100}%;background:${cols[i % cols.length]};animation-delay:${Math.random() * 0.8}s;animation-duration:${2 + Math.random() * 1.6}s;transform:rotate(${Math.random() * 360}deg)` }));
  }
  document.body.append(wrap);
  setTimeout(() => wrap.remove(), 4200);
}


// ---------------------------------------------------------------------------
// Datos
// ---------------------------------------------------------------------------
async function loadPublic() {
  const [m, c, e, ec, w, pr] = await Promise.all([
    sb.from("members").select("*"),
    sb.from("categories").select("*"),
    sb.from("editions").select("*"),
    sb.from("edition_categories").select("*"),
    sb.from("winners").select("*"),
    sb.from("presenters").select("*"),
  ]);
  for (const r of [m, c, e, ec, w, pr]) if (r.error) throw r.error;
  S.members = m.data; S.categories = c.data; S.editions = e.data; S.edCats = ec.data; S.winners = w.data; S.presenters = pr.data;
  await Promise.all([loadBeerPong(), ft.load()]);
}

async function loadBeerPong() {
  const [bm, bs, bsc, bc] = await Promise.all([
    sb.from("bp_matches").select("*").order("sort_order"),
    sb.from("bp_shots").select("*"),
    sb.from("bp_scorers").select("*"),
    sb.from("bp_config").select("*"),
  ]);
  const err = bm.error || bs.error || bsc.error || bc.error;
  if (err) { console.error(err); return; }
  S.bpMatches = bm.data; S.bpShots = bs.data; S.bpScorers = bsc.data; S.bpConfig = bc.data;
}

async function loadMe() {
  const uid = S.session.user.id;
  const p = await sb.from("profiles").select("*").eq("user_id", uid).maybeSingle();
  if (p.error) throw p.error;
  S.me = p.data;
  S.presenterYears = new Set();
  if (S.me) {
    const pr = await sb.from("presenters").select("year").eq("member_id", S.me.member_id);
    S.presenterYears = new Set((pr.data || []).map((r) => r.year));
  }
}

async function loadAllMyVotes() {
  const { data, error } = await sb.from("votes").select("year, category_id, nominee_id").gte("year", VOTES_FROM_YEAR);
  if (!error) S.allMyVotes = data;
}

async function loadMyVotes(year, force = false) {
  if (!force && S.votesLoadedFor === year) return;
  const { data, error } = await sb.from("votes").select("category_id, nominee_id").eq("year", year);
  if (error) return fail(error, "No pude cargar tus votos");
  S.myVotes = Object.fromEntries(data.map((v) => [v.category_id, v.nominee_id]));
  S.draft = { ...S.myVotes };
  S.votesLoadedFor = year;
}

let rtTimer, rtChannel;
function subscribeRealtime() {
  if (rtChannel) sb.removeChannel(rtChannel);
  const ch = (rtChannel = sb.channel("lbdp-public"));
  for (const table of ["editions", "edition_categories", "winners", "members", "categories", "presenters", "bp_matches", "bp_shots", "bp_scorers", "bp_config", "ft_matches", "ft_config"]) {
    ch.on("postgres_changes", { event: "*", schema: "public", table }, () => {
      clearTimeout(rtTimer);
      rtTimer = setTimeout(async () => {
        try { await Promise.all([loadPublic(), loadMe()]); render(); } catch (e) { console.error(e); }
      }, 300);
    });
  }
  ch.subscribe();
}

// ---------------------------------------------------------------------------
// Arranque y login
// ---------------------------------------------------------------------------
async function boot() {
  if (!configured) {
    $app.replaceChildren(h("div", { class: "login" },
      logo(),
      h("p", { class: "hint" }, "Falta configurar config.js con la URL y la anon key de Supabase.")));
    return;
  }
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((_ev, session) => {
    const was = !!S.session;
    S.session = session;
    if (was !== !!session) start();
  });
  start();
  setInterval(() => { if ((S.tab === "votar" || (S.tab === "hoy" && S.hoySec === "agenda")) && S.me) render(); }, 30000); // cierre automático por fecha
}

async function start() {
  stopResultsPolling();
  if (!S.session) return renderLogin();
  const splash = (...kids) => $app.replaceChildren(h("div", { class: "splash" }, kids));
  if (!$app.querySelector(".splash .walker")) splash(loader("Cargando…"));
  try {
    await loadMe();
    if (!S.me) return renderClaim();
    await loadPublic();
  } catch (e) {
    console.error(e);
    splash(logo(), h("p", { class: "muted" }, "No hay conexión con la app."), h("button", { class: "btn", onclick: () => { splash(loader("Cargando…")); start(); } }, "Reintentar"));
    return;
  }
  const ys = years();
  const openYear = ys.find((y) => votingOpen(y));
  S.voteYear = S.voteYear ?? openYear ?? ys[0];
  S.histYear = S.histYear ?? ys.find((y) => isPublished(y)) ?? ys[0];
  S.histCat = S.histCat ?? S.categories.slice().sort((a, b) => a.sort_order - b.sort_order)[0]?.id;
  S.resYear = S.resYear ?? [...S.presenterYears].sort((a, b) => b - a)[0] ?? null;
  S.adminYear = S.adminYear ?? ys[0];
  if (!S.tabPicked && daysToEvent() === 0) { S.tab = "hoy"; const n = new Date(); S.hoySec = n >= dayTime("15:15") && n < dayTime("17:00") ? "futtenis" : n >= dayTime("17:00") && n < dayTime("19:15") ? "beerpong" : "agenda"; }
  subscribeRealtime();
  await Promise.all([loadMyVotes(S.voteYear), loadAllMyVotes(), quiz.start()]);
  if (PARAMS.has("quiz") && !S.tabPicked && quiz.visible()) { S.tab = "hoy"; S.hoySec = "quiz"; }
  render();
}

// Quiz en vivo (quiz.js). ?pantalla=quiz = pantalla para proyectar; ?quiz = entra directo a jugar (QR).
const PARAMS = new URLSearchParams(location.search);
const IS_SCREEN = PARAMS.get("pantalla") === "quiz";
const quiz = sb ? createQuiz({ h, sb, S, toast, fail, confirmModal, icon, avatar, mName, petardo, walker, confetti, toggle, render, cols, year: 2026, isScreen: IS_SCREEN }) : null;
// ?pantalla=premios = entrega de premios para proyectar (solo presentadores)
const IS_AWARDS = PARAMS.get("pantalla") === "premios";
const awards = sb ? createAwards({ h, sb, S, toast, catsForYear, catIcon, catKey, member, mName, joinNames, initials, petardo, walker, confetti, votingOpen }) : null;
const ft = sb ? createFutTenis({ h, sb, S, toast, fail, confirmModal, icon, avatar, mName, joinNames, confetti, render, edition, byName, canScore: bpCanScore, editTeams: bpEditTeams, cols, year: 2026 }) : null;
const goQuiz = () => { S.hoySec = "quiz"; setTab("hoy"); };

const pageHead = (title, sub) => h("div", { class: "page-head" }, h("h2", { class: "title" }, title), sub ? h("p", { class: "sub" }, sub) : null);
const logo = () => h("div", { class: "logo" }, petardo(), h("span", { class: "lg-t" }, "LBDP"), h("span", { class: "lg-s" }, "AWARDS"));

function renderLogin(mode = "login") {
  const reg = mode === "register";
  const user = h("input", { class: "input", placeholder: "Usuario (ej. nachito)", autocomplete: "username", autocapitalize: "none", spellcheck: "false" });
  const pass = h("input", { class: "input", type: "password", placeholder: "Contraseña", autocomplete: reg ? "new-password" : "current-password" });
  const pass2 = reg ? h("input", { class: "input", type: "password", placeholder: "Repetí la contraseña", autocomplete: "new-password" }) : null;
  const code = reg ? h("input", { class: "input", placeholder: "Código del grupo", autocapitalize: "characters", spellcheck: "false" }) : null;
  const btn = h("button", { class: "btn block", type: "submit" }, reg ? "Crear cuenta" : "Entrar");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      const u = user.value.trim().toLowerCase().replace(/\s+/g, "");
      if (!u || !pass.value) return;
      if (reg) {
        if (!USERNAME_RE.test(u)) return toast("Usuario: 3 a 20 letras o números, sin espacios", true);
        if (pass.value.length < 6) return toast("La contraseña necesita mínimo 6 caracteres", true);
        if (pass.value !== pass2.value) return toast("Las contraseñas no coinciden", true);
        if (!code.value.trim()) return toast("Pedile el código del grupo a Francisco", true);
        try { sessionStorage.setItem("lbdp-code", code.value.trim()); } catch {}
      }
      btn.disabled = true;
      btn.replaceChildren(walker("mini"), reg ? "Creando tu cuenta…" : "Entrando…");
      const email = `${u}@${EMAIL_DOMAIN}`;
      const { data, error } = reg
        ? await sb.auth.signUp({ email, password: pass.value })
        : await sb.auth.signInWithPassword({ email, password: pass.value });
      btn.disabled = false;
      btn.replaceChildren(reg ? "Crear cuenta" : "Entrar");
      if (error) {
        const msg = reg
          ? (/registered|exists/i.test(error.message) ? "Ese usuario ya existe" : "No se pudo crear la cuenta")
          : "Usuario o contraseña incorrectos";
        return fail(error, msg);
      }
      if (reg && !data.session) toast("Cuenta creada. Ahora ingresá con tu usuario.");
    },
  }, user, pass, pass2, code, btn);
  $app.replaceChildren(h("div", { class: "login" },
    logo(),
    h("div", { class: "seg", style: "width:100%;max-width:340px;margin-top:36px;margin-bottom:0" },
      h("button", { class: reg ? "" : "on", onclick: () => renderLogin("login") }, "Ingresar"),
      h("button", { class: reg ? "on" : "", onclick: () => renderLogin("register") }, "Registrarme")),
    h("div", { style: "width:100%;max-width:340px" }, form),
    h("p", { class: "hint" }, reg ? "Usá un usuario que te acuerdes: con eso vas a entrar." : "¿Primera vez? Tocá Registrarme.")));
}

// Paso 2 del registro: "¿Quién sos?"
async function renderClaim() {
  let savedCode = "";
  try { savedCode = sessionStorage.getItem("lbdp-code") || ""; } catch {}
  const code = h("input", { class: "input", placeholder: "Código del grupo", value: savedCode, autocapitalize: "characters" });
  const list = h("div", { class: "stack", style: "width:100%;max-width:340px" });

  async function loadList() {
    list.replaceChildren(h("p", { class: "hint" }, "Buscando…"));
    const { data, error } = await sb.rpc("unclaimed_members", { p_code: code.value.trim() });
    if (error) { list.replaceChildren(h("p", { class: "hint" }, error.message.includes("Código") ? "Código incorrecto" : "No pude cargar la lista")); return; }
    if (!data.length) { list.replaceChildren(h("p", { class: "hint" }, "No quedan integrantes sin cuenta. Hablá con el admin.")); return; }
    list.replaceChildren(...data.map((m) => h("button", {
      class: "btn ghost block", onclick: async () => {
        if (!(await confirmModal("¿Sos " + m.name + "?", "Tu cuenta queda vinculada a " + m.name + ". No se puede cambiar sin el admin.", "Sí, soy yo"))) return;
        const { error: err } = await sb.rpc("claim_member", { p_member: m.id, p_code: code.value.trim() });
        if (err) return fail(err, err.message);
        try { sessionStorage.removeItem("lbdp-code"); } catch {}
        toast("¡Bienvenido, " + m.name + "!");
        start();
      },
    }, m.name + (m.aka ? " (" + m.aka + ")" : ""))));
  }

  $app.replaceChildren(h("div", { class: "login" },
    logo(),
    h("h2", { class: "title", style: "margin-top:28px" }, "¿Quién sos?"),
    h("div", { class: "form-inline", style: "width:100%;max-width:340px;margin-bottom:14px" }, code,
      h("button", { class: "btn small", onclick: loadList }, "Ver")),
    list,
    h("button", { class: "btn ghost", style: "margin-top:20px", onclick: () => sb.auth.signOut() }, "Salir")));
  if (savedCode) loadList();
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
function tabsList() {
  const t = [["hoy", "calendar", "LBDP Day"], ["votar", "vote", "Votar"], ["misvotos", "user", "Mis votos"], ["historico", "trophy", "Histórico"]];
  if (S.presenterYears.size) t.push(["resultados", "chart", "Resultados"]);
  if (S.me?.is_admin) t.push(["admin", "settings", "Admin"]);
  return t;
}

function setTab(tab) {
  if (tab === "perfil" && S.tab !== "perfil") S.prevTab = S.tab;
  S.tab = tab; S.tabPicked = true;
  if (tab === "resultados") startResultsPolling(); else stopResultsPolling();
  if (tab === "admin") loadAdminExtras().then(render);
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (!S.me) return;
  const tv = IS_SCREEN && quiz.visible();
  const aw = IS_AWARDS && S.presenterYears.has(S.resYear);
  document.body.classList.toggle("tv", tv || aw);
  if (tv) { $app.replaceChildren(quiz.screen()); return; }
  if (aw) { const el = awards.screen(); if (!el.isConnected) $app.replaceChildren(el); return; }
  if (S.tab !== "perfil" && !tabsList().some(([k]) => k === S.tab)) S.tab = "votar";
  const view = { votar: viewVotar, misvotos: viewMisVotos, historico: viewHistorico, hoy: viewHoy, resultados: viewResultados, admin: viewAdmin, perfil: viewPerfil }[S.tab]();
  const light = resolvedTheme() === "light";
  const header = h("header", { class: "top" },
    h("div", { class: "brand" }, walker("logo-run"), h("div", { style: "min-width:0" }, h("div", { class: "brand-t" }, "LBDP AWARDS"), h("small", null, "@" + S.me.username))),
    h("div", { class: "hdr-actions" },
      h("button", { class: "icon-btn", "aria-label": light ? "Pasar a modo oscuro" : "Pasar a modo claro", onclick: () => setTheme(light ? "dark" : "light") }, icon(light ? "moon" : "sun", 19)),
      h("button", {
        class: "icon-btn eye" + (S.hidden ? " off" : ""), title: S.hidden ? "Mostrar mis votos" : "Ocultar mis votos",
        "aria-label": S.hidden ? "Mostrar mis votos" : "Ocultar mis votos", onclick: () => setHidden(!S.hidden),
      }, icon(S.hidden ? "eyeoff" : "eye", 19)),
      h("button", { class: "me-btn", "aria-label": "Mi perfil", onclick: () => setTab("perfil") }, avatar(S.me.member_id, 38, "grad"))));
  const nav = h("nav", { class: "tabs" }, h("div", { class: "inner" },
    tabsList().map(([k, ic, label]) =>
      h("button", { class: S.tab === k ? "on" : "", onclick: () => setTab(k) }, h("span", { class: "ic" }, icon(ic, 22)), label))));
  const y = window.scrollY;
  const anim = S.lastTab !== S.tab; S.lastTab = S.tab;
  $app.replaceChildren(header, h("main", { class: (S.hidden ? "masked" : "") + (anim ? " anim" : "") }, S.tab === "hoy" && S.hoySec === "quiz" ? null : quiz.banner(goQuiz), view), nav);
  window.scrollTo(0, y);
}

// Texto que se tapa cuando el ojito está cerrado
const secret = (text) => h("span", { class: "secret" }, text);

// ---------------------------------------------------------------------------
// PERFIL: foto estilo WhatsApp, nombre, info, apariencia y cuenta
// ---------------------------------------------------------------------------
function viewPerfil() {
  const me = member(S.me.member_id);
  const pref = themePref();
  const row = (ic, label, value, onclick) => h("button", { class: "list-row", onclick },
    icon(ic), h("span", { class: "lr-t" }, h("small", null, label), h("b", null, value)), h("span", { class: "end" }, icon("pencil", 18)));
  return [
    h("div", { class: "row", style: "justify-content:flex-start;gap:12px;margin-bottom:6px" },
      h("button", { class: "icon-btn", "aria-label": "Volver", onclick: () => setTab(S.prevTab || "votar") }, icon("back")),
      h("h2", { class: "title", style: "margin:0" }, "Mi perfil")),
    h("div", { class: "prof-top" },
      h("div", { class: "prof-ring" }, avatar(S.me.member_id, 136),
        h("button", { class: "prof-cam", "aria-label": "Cambiar foto de perfil", onclick: photoSheet }, icon("camera"))),
      h("div", null, h("div", { class: "prof-name" }, me?.name ?? "¿?"),
        h("div", { class: "prof-sub" }, "@" + S.me.username + (S.presenterYears.size ? " · Presentador" : "") + (S.me.is_admin ? " · Admin" : "")),
        me?.degree ? h("div", { class: "prof-deg" }, icon("cap", 16), "Recibido: " + me.degree) : null)),
    h("div", { class: "list" },
      row("user", "Nombre (como te ven todos)", me?.name ?? "", async () => {
        const v = await promptModal("Tu nombre", "Así te van a ver todos en la app.", "Nombre", "Guardar", me?.name ?? "");
        if (v == null || v === me?.name) return;
        updateProfile({ p_name: v }, "Nombre actualizado");
      }),
      row("info", "Info", me?.bio || "Escribí algo", async () => {
        const v = await promptModal("Tu info", "Una frase corta, como el estado de WhatsApp (máx. 80).", "Ej: Listo para el LBDP Day", "Guardar", me?.bio ?? "");
        if (v == null) return;
        updateProfile({ p_bio: v }, "Info actualizada");
      })),
    h("h3", null, "Apariencia"),
    h("div", { class: "seg" }, [["dark", "Oscuro"], ["light", "Claro"], ["auto", "Automático"]].map(([k, l]) =>
      h("button", { class: pref === k ? "on" : "", onclick: () => setTheme(k) }, l))),
    h("div", { class: "list" },
      h("button", { class: "list-row", onclick: passwordSheet }, icon("lock"), h("span", { class: "lr-t" }, h("b", null, "Cambiar contraseña"))),
      h("button", { class: "list-row danger", onclick: async () => {
        if (await confirmModal("Cerrar sesión", "Vas a tener que entrar de nuevo con tu usuario y contraseña.", "Cerrar sesión", true)) sb.auth.signOut();
      } }, icon("logout"), h("span", { class: "lr-t" }, h("b", null, "Cerrar sesión")))),
  ];
}

async function updateProfile(args, okMsg) {
  const { error } = await sb.rpc("update_my_profile", { p_name: null, p_bio: null, p_avatar_url: null, ...args });
  if (error) return fail(error, error.message || "No se pudo guardar");
  await loadPublic(); render();
  if (okMsg) toast(okMsg);
}

function photoSheet() {
  const has = !!member(S.me.member_id)?.avatar_url;
  const close = () => bg.remove();
  const choose = (capture) => {
    close();
    const input = h("input", { type: "file", accept: "image/*", style: "display:none" });
    if (capture) input.setAttribute("capture", "user");
    input.addEventListener("change", () => { if (input.files?.[0]) uploadAvatar(input.files[0]); input.remove(); });
    document.body.append(input);
    input.click();
  };
  const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() },
    h("div", { class: "modal" },
      h("h4", { style: "margin-bottom:14px" }, "Foto de perfil"),
      h("button", { class: "sheet-btn", onclick: () => choose(true) }, icon("camera"), "Sacar foto"),
      h("button", { class: "sheet-btn", onclick: () => choose(false) }, icon("image"), "Elegir de la galería"),
      has ? h("button", { class: "sheet-btn danger", onclick: async () => { close(); await updateProfile({ p_avatar_url: "" }, "Foto eliminada"); } }, icon("trash"), "Eliminar foto") : null,
      h("button", { class: "btn ghost block", style: "margin-top:6px", onclick: close }, "Cancelar")));
  document.body.append(bg);
}

// Recorta al centro, achica a 512 px y sube como JPEG
async function uploadAvatar(file) {
  try {
    toast("Subiendo foto…", false, true);
    const bmp = await createImageBitmap(file);
    const side = Math.min(bmp.width, bmp.height);
    const cv = document.createElement("canvas");
    const px = (cv.width = cv.height = Math.min(1024, side)); // se proyecta en grande en la entrega de premios
    cv.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, px, px);
    const blob = await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.85));
    const path = `${S.me.member_id}/avatar-${Date.now()}.jpg`;
    const up = await sb.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (up.error) throw up.error;
    const url = sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    const old = member(S.me.member_id)?.avatar_url;
    await updateProfile({ p_avatar_url: url }, "¡Foto actualizada!");
    const oldPath = old?.split("/avatars/")[1];
    if (oldPath && oldPath !== path) sb.storage.from("avatars").remove([oldPath]).catch(() => {});
  } catch (e) {
    fail(e, "No se pudo subir la foto. Probá con otra imagen.");
  }
}

function passwordSheet() {
  const p1 = h("input", { class: "input", type: "password", placeholder: "Contraseña nueva (mín. 6)", autocomplete: "new-password", style: "margin-bottom:14px" });
  const close = () => bg.remove();
  const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() },
    h("div", { class: "modal" }, h("h4", null, "Cambiar contraseña"), h("p", null, "La próxima vez entrás con la nueva."), p1,
      h("div", { class: "actions" },
        h("button", { class: "btn ghost", onclick: close }, "Cancelar"),
        h("button", { class: "btn", onclick: async () => {
          if (p1.value.length < 6) return toast("Mínimo 6 caracteres", true);
          const { error } = await sb.auth.updateUser({ password: p1.value });
          if (error) return fail(error, "No pude cambiar la contraseña");
          toast("Contraseña actualizada"); close();
        } }, "Guardar"))));
  document.body.append(bg);
  p1.focus();
}

// Desplegable (select nativo: en el celular abre la lista del sistema, sin scroll al costado)
function dropdown(label, value, options, onChange) {
  return h("label", { class: "dd" }, h("span", { class: "dd-l" }, label),
    h("select", { class: "input", value: String(value ?? ""), onchange: (e) => onChange(e.target.value) },
      options.map(([v, l]) => h("option", { value: String(v) }, l))));
}
const yearChips = (current, list, onPick, label = "Año") =>
  dropdown(label, current, list.map((y) => [y, String(y)]), (v) => onPick(Number(v)));

// ---------------------------------------------------------------------------
// VOTAR
// ---------------------------------------------------------------------------
function viewVotar() {
  const y = S.voteYear;
  const open = votingOpen(y);
  const e = edition(y);
  const cats = catsForYear(y, true);
  const noms = nominees();
  const voted = cats.filter((c) => S.draft[c.id]).length;
  const changes = cats.filter((c) => (S.draft[c.id] ?? null) !== (S.myVotes[c.id] ?? null));
  const left = cats.length - voted;
  if (S.openCat === undefined) S.openCat = open ? cats.find((c) => !S.draft[c.id])?.id ?? null : null;

  let status, big;
  if (e?.results_published) { status = "GANADORES " + y + " PUBLICADOS"; big = "Mirá el Histórico"; }
  else if (open) { status = "VOTACIÓN " + y + " ABIERTA"; big = cats.length ? (left ? `Te ${left === 1 ? "falta 1 premio" : `faltan ${left} premios`}` : "¡Votaste todo!") : "Sin premios"; }
  else { status = "VOTACIÓN " + y + " CERRADA"; big = voted ? `Votaste ${voted} de ${cats.length}` : "No votaste"; }

  const pick = (c, id) => {
    S.draft[c.id] = S.draft[c.id] === id ? null : id;
    if (S.draft[c.id]) {
      const idx = cats.indexOf(c);
      const next = cats.slice(idx + 1).concat(cats.slice(0, idx)).find((x) => !S.draft[x.id]);
      S.openCat = next ? next.id : null;
    }
    render();
  };

  return [
    pageHead("Votar", "Tocá un premio, elegí a quién se lo das y guardá. Podés cambiarlo hasta que cierre."),
    years().length > 1 ? yearChips(y, years(), async (yy) => { S.voteYear = yy; S.openCat = undefined; await loadMyVotes(yy); render(); }) : null,
    h("div", { class: "vote-hero" + (open ? "" : " off") },
      h("div", { class: "status" }, status),
      h("div", { class: "big" }, big),
      cats.length ? h("div", { class: "progress" }, h("i", { style: `width:${(voted / cats.length) * 100}%` })) : null,
      h("div", { class: "foot" }, h("span", null, `${voted} de ${cats.length} votados`),
        h("span", null, icon("shield", 14), "Voto anónimo")),
      open && e?.voting_closes_at ? h("div", { class: "muted small", style: "margin-top:6px" }, "Cierra " + fmtDate(e.voting_closes_at)) : null),
    cats.length === 0 ? h("div", { class: "empty" }, "No hay premios para votar en " + y + ".") : null,
    cols(cats.map((c, i) => {
      const val = S.draft[c.id] ?? null;
      const changed = val !== (S.myVotes[c.id] ?? null);
      const isOpen = open && S.openCat === c.id;
      return h("div", { class: "vc" + (val ? " done" : "") + (isOpen ? " open" : "") + (changed ? " changed" : "") },
        h("button", { class: "vc-head", "aria-expanded": isOpen ? "true" : "false", onclick: () => { if (!open) return; S.openCat = isOpen ? null : c.id; render(); } },
          catBadge(c.name, 42, val ? "done" : ""),
          h("span", { class: "vc-txt" }, h("b", null, c.name),
            h("span", null, val ? ["Votaste a ", secret(mName(val)), changed ? " · sin guardar" : ""] : (open ? "Sin votar" : "No votaste"))),
          val && !S.hidden ? avatar(val, 30) : null,
          open ? h("span", { class: "chev" }, icon("chev", 18)) : null),
        isOpen ? h("div", { class: "vc-body" },
          c.description ? h("p", { class: "vc-desc" }, c.description) : null,
          h("div", { class: "nom-grid" },
            noms.map((m) => h("button", { class: "nom" + (val === m.id ? " on" : ""), "aria-pressed": val === m.id ? "true" : "false", onclick: () => pick(c, m.id) },
              avatar(m.id, 40), h("span", { class: "nm" }, m.name))))) : null);
    })),
    open && changes.length
      ? h("div", { class: "savebar" }, h("button", { class: "btn", disabled: S.saving, onclick: () => saveVotes(y, changes) },
          S.saving ? [walker("mini"), "Guardando…"] : `Guardar ${changes.length} ${changes.length === 1 ? "voto" : "votos"}`))
      : null,
  ];
}

async function saveVotes(y, changes) {
  S.saving = true; render();
  const ups = changes.filter((c) => S.draft[c.id]).map((c) => ({
    year: y, category_id: c.id, nominee_id: S.draft[c.id], voter_id: S.me.user_id,
  }));
  const dels = changes.filter((c) => !S.draft[c.id]).map((c) => c.id);
  try {
    if (ups.length) {
      const { error } = await sb.from("votes").upsert(ups, { onConflict: "year,category_id,voter_id" });
      if (error) throw error;
    }
    if (dels.length) {
      const { error } = await sb.from("votes").delete().eq("year", y).in("category_id", dels);
      if (error) throw error;
    }
    await Promise.all([loadMyVotes(y, true), loadAllMyVotes()]);
    toast("¡Votos guardados!");
  } catch (e) {
    await loadPublic().catch(() => {});
    fail(e, votingOpen(y) ? "No se pudieron guardar los votos" : "La votación ya cerró");
  } finally {
    S.saving = false; render();
  }
}

// ---------------------------------------------------------------------------
// MIS VOTOS (módulo personal, se oculta con el ojito)
// ---------------------------------------------------------------------------
function viewMisVotos() {
  const ys = years().filter((y) => y >= VOTES_FROM_YEAR);
  const petardo = S.categories.find((c) => c.name === "Petardo de Oro")?.id;
  const head = [
    pageHead("Mis votos", "Lo que votaste vos. Nadie más lo ve."),
    h("div", { class: "banner closed" },
      S.hidden ? "Tus votos están ocultos. Tocá el ojito de arriba para verlos." : "Tus votos están visibles. Tocá el ojito para ocultarlos."),
  ];
  if (!ys.length) return [head, h("div", { class: "empty" }, "Todavía no hay votaciones desde " + VOTES_FROM_YEAR + ".")];

  return [head, ys.map((y) => {
    const mine = S.allMyVotes.filter((v) => v.year === y && v.category_id !== petardo);
    const cats = catsForYear(y).filter((c) => c.id !== petardo && (c.votable || mine.some((v) => v.category_id === c.id)));
    const pub = isPublished(y);
    let hits = 0;
    const lines = cats.map((c) => {
      const v = mine.find((x) => x.category_id === c.id);
      const won = pub && v && S.winners.some((w) => w.year === y && w.category_id === c.id && w.member_id === v.nominee_id);
      if (won) hits++;
      return h("div", { class: "winner-line" }, h("span", { class: "wl-cat" }, catBadge(c.name, 30), c.name),
        h("span", { class: "who" + (v ? "" : " none") },
          v ? secret([mName(v.nominee_id), won ? " · ganó" : ""]) : "Sin voto"));
    });
    return [
      h("h3", null, String(y) + (pub ? " · publicado" : votingOpen(y) ? " · votación abierta" : "")),
      mine.length ? h("div", { class: "card two" }, lines) : h("p", { class: "muted" }, "No votaste en " + y + "."),
      pub && mine.length ? h("p", { class: "muted small" }, `Le pegaste a ${hits} de ${mine.length} ganadores.`) : null,
    ];
  })];
}

// ---------------------------------------------------------------------------
// HISTÓRICO
// ---------------------------------------------------------------------------
function viewHistorico() {
  return [
    pageHead("Histórico", "Todos los ganadores desde 2021."),
    h("div", { class: "dd-row" },
      dropdown("Ver", S.hist, [["anio", "Por año"], ["premio", "Por premio"], ["ranking", "Ranking general"], ["recibidos", "Recibidos"]], (v) => { S.hist = v; render(); }),
      S.hist === "anio" ? yearChips(S.histYear, years(), (yy) => { S.histYear = yy; render(); })
        : S.hist === "premio" ? dropdown("Premio", S.histCat, S.categories.slice().sort((a, b) => a.sort_order - b.sort_order).map((c) => [c.id, c.name]), (v) => { S.histCat = Number(v); render(); })
        : null),
    { anio: histPorAnio, premio: histPorPremio, ranking: histRanking, recibidos: histRecibidos }[S.hist](),
  ];
}

function histRecibidos() {
  const grads = S.members.filter((m) => m.degree).sort(byName);
  if (!grads.length) return h("div", { class: "empty" }, "Todavía no hay recibidos cargados.");
  return [
    h("div", { class: "card hero" },
      h("span", { class: "cat-ic big", style: "width:58px;height:58px;border-radius:19px" }, icon("cap", 30)),
      h("div", { class: "hero-name" }, grads.length + " recibidos"),
      h("div", { class: "muted small" }, "Los del grupo que ya tienen el título")),
    h("div", { class: "card two" }, grads.map((m) => h("div", { class: "rank wav" },
      icon("cap", 20), avatar(m.id, 40),
      h("div", null, h("div", { class: "name" }, m.name), h("div", { class: "det" }, m.degree)),
      h("span"))),
    ),
    h("p", { class: "muted small" }, "El admin carga los títulos en Admin → Gente."),
  ];
}

function histPorAnio() {
  const y = S.histYear;
  const e = edition(y);
  const cats = catsForYear(y);
  return [
    e?.venue ? h("p", { class: "muted" }, "Sede: " + e.venue) : null,
    !isPublished(y)
      ? h("div", { class: "empty" }, "Los premios " + y + " todavía no se entregaron.")
      : h("div", { class: "card two" }, cats.map((c) => {
          const w = winnersOf(y, c.id);
          return h("div", { class: "winner-line" }, h("span", { class: "wl-cat" }, catBadge(c.name, 30), c.name),
            h("span", { class: "who" + (w.length ? "" : " none") }, w.length ? joinNames(w) : "Desierto"));
        })),
  ];
}

function histPorPremio() {
  const cats = S.categories.slice().sort((a, b) => a.sort_order - b.sort_order);
  const cid = S.histCat;
  const ws = publishedWinners().filter((w) => w.category_id === cid);
  const pubYears = years().filter((y) => isPublished(y) && S.edCats.some((ec) => ec.year === y && ec.category_id === cid));

  const counts = new Map();
  for (const w of ws) {
    const r = counts.get(w.member_id) || { id: w.member_id, n: 0, years: [] };
    r.n++; r.years.push(w.year); counts.set(w.member_id, r);
  }
  const ranking = [...counts.values()].sort((a, b) => b.n - a.n || mName(a.id).localeCompare(mName(b.id)));
  const never = S.members.filter((m) => m.active && m.nominable && !counts.has(m.id)).sort(byName);
  let pos = 0, prev = null;

  return [
    category(cid)?.description ? h("p", { class: "muted" }, category(cid).description) : null,
    cols(h("div", null, h("h3", null, "Ganadores por año"),
    h("div", { class: "card" }, pubYears.length ? pubYears.map((y) => {
      const w = winnersOf(y, cid);
      return h("div", { class: "winner-line" }, h("span", { class: "year-badge" }, String(y)),
        h("span", { class: "who" + (w.length ? "" : " none") }, w.length ? joinNames(w) : "Desierto"));
    }) : h("div", { class: "empty" }, "Sin datos todavía"))),
    h("div", null, h("h3", null, "Quién lo ganó más"),
    h("div", { class: "card" }, ranking.length ? ranking.map((r) => {
      if (r.n !== prev) { pos++; prev = r.n; }
      return h("div", { class: "rank" + (pos === 1 ? " top1" : "") },
        h("span", { class: "pos" }, String(pos)),
        h("div", null, h("div", { class: "name" }, mName(r.id) + (member(r.id)?.active ? "" : " (ex)")),
          h("div", { class: "det" }, r.years.sort().join(" · "))),
        h("span", { class: "num" }, "×" + r.n));
    }) : h("div", { class: "empty" }, "Nadie lo ganó todavía")))),
    h("h3", null, "Nunca lo ganaron"),
    never.length ? h("div", { class: "tags" }, never.map((m) => h("span", { class: "tag" }, m.name)))
      : h("p", { class: "muted" }, "Todos lo ganaron alguna vez"),
  ];
}

function histRanking() {
  const ws = publishedWinners();
  const map = new Map();
  for (const w of ws) {
    const r = map.get(w.member_id) || { id: w.member_id, n: 0, cats: new Map() };
    r.n++;
    const cn = category(w.category_id)?.name ?? "?";
    r.cats.set(cn, (r.cats.get(cn) || 0) + 1);
    map.set(w.member_id, r);
  }
  const rows = [...map.values()].sort((a, b) => b.n - a.n || mName(a.id).localeCompare(mName(b.id)));
  const zero = S.members.filter((m) => m.nominable && m.active && !map.has(m.id)).sort(byName);
  let pos = 0, prev = null;
  return [
    h("p", { class: "muted small" }, "Total de premios ganados, todas las categorías y todos los años."),
    h("div", { class: "card" }, rows.map((r) => {
      if (r.n !== prev) { pos++; prev = r.n; }
      return h("div", { class: "rank" + (pos === 1 ? " top1" : "") },
        h("span", { class: "pos" }, String(pos)),
        h("div", null, h("div", { class: "name" }, mName(r.id) + (member(r.id)?.active ? "" : " (ex)")),
          h("div", { class: "det" }, [...r.cats].sort((a, b) => b[1] - a[1]).map(([c, n]) => n > 1 ? `${c} ×${n}` : c).join(" · "))),
        h("span", { class: "num" }, String(r.n)));
    })),
    zero.length ? [h("h3", null, "Todavía sin premio"), h("div", { class: "tags" }, zero.map((m) => h("span", { class: "tag" }, m.name)))] : null,
  ];
}

// ---------------------------------------------------------------------------
// HOY: agenda del LBDP Day + torneo de beer pong
// ---------------------------------------------------------------------------
const DAY = {
  date: "2026-12-19", venue: "Italia",
  items: [
    { from: "14:00", to: "15:00", title: "Llegada a la sede", note: "Llegada tarde = shot" },
    { from: "15:30", to: "17:00", title: "Torneo de fútbol tenis", ft: true },
    { from: "17:00", to: "19:00", title: "Torneo de beer pong", bp: true },
    { from: "19:00", to: "20:00", title: "Cena" },
    { from: "21:00", to: "22:30", title: "Entrega de premios", note: "LBDP Awards 2026" },
    { from: "22:30", to: "23:59", title: "Post: ¿Quién es Paco?", note: "Y salida", open: true },
  ],
};
const dayTime = (hhmm) => new Date(`${DAY.date}T${hhmm}:00-03:00`);
const todayAR = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
const daysToEvent = () => Math.round((new Date(DAY.date) - new Date(todayAR())) / 86400000);

// El torneo lo habilita el admin (Admin → Ediciones). Mientras tanto solo lo ve él.
const bpOpen = () => !!edition(S.bpYear)?.bp_open;
const bpVisible = () => bpOpen() || !!S.me?.is_admin;

function viewHoy() {
  if ((S.hoySec === "quiz" && !quiz.visible()) || (S.hoySec === "beerpong" && !bpVisible()) || (S.hoySec === "futtenis" && !ft.visible())) S.hoySec = "agenda";
  // [sección, nombre, oculta para el resto]
  const secs = [["agenda", "Agenda"]];
  if (ft.visible()) secs.push(["futtenis", "Fútbol tenis", !ft.open()]);
  if (bpVisible()) secs.push(["beerpong", "Beer pong", !bpOpen()]);
  if (quiz.visible()) secs.push(["quiz", "Quiz", !quiz.unlocked()]);
  return [
    pageHead("LBDP Day", "Sábado 19/12 · Sede: " + DAY.venue),
    secs.length < 2 ? null : h("div", { class: "seg days" }, secs.map(([k, l, hid]) =>
      h("button", { class: S.hoySec === k ? "on" : "", onclick: () => { S.hoySec = k; render(); } }, l, hid ? h("small", null, "oculto") : null))),
    S.hoySec === "agenda" ? viewAgenda() : S.hoySec === "quiz" ? quiz.view() : S.hoySec === "futtenis" ? ft.view() : [
      bpOpen() ? null : h("div", { class: "banner pub" }, "Solo lo ves vos. Habilitalo para todos en Admin → Ediciones."),
      viewBeerPong()],
  ];
}

function viewAgenda() {
  const now = new Date();
  const items = DAY.items.map((it) => ({ ...it, start: dayTime(it.from), end: dayTime(it.to) }));
  const nowIdx = items.findIndex((it) => now >= it.start && now < it.end);
  const nextIdx = items.findIndex((it) => now < it.start);
  const d = daysToEvent();
  let banner;
  if (d > 1) banner = h("div", { class: "banner pub" }, `Faltan ${d} días. Llegada 14:00 en punto: el que llega tarde toma shot.`);
  else if (d === 1) banner = h("div", { class: "banner pub" }, "¡Es mañana! Llegada 14:00 en punto: el que llega tarde toma shot.");
  else if (d === 0 && nowIdx >= 0) banner = h("div", { class: "banner open" }, "Ahora: " + items[nowIdx].title);
  else if (d === 0 && nextIdx >= 0) banner = h("div", { class: "banner pub" }, "Lo próximo: " + items[nextIdx].title + " a las " + items[nextIdx].from);
  else if (d <= 0) banner = h("div", { class: "banner closed" }, "Terminó el LBDP Day. ¡Hasta el año que viene!");

  const live = bpOpen() ? bpLiveMatch(S.bpYear) : null, ftLive = ft.liveTitle();
  return [
    banner,
    h("div", { class: "timeline" }, items.map((it, i) => {
      const state = d === 0 && i === nowIdx ? "now" : d === 0 && i === nextIdx ? "next" : (d < 0 || (d === 0 && now >= it.end)) ? "past" : "";
      return h("div", { class: "tl-item " + state },
        h("div", { class: "tl-time" }, h("b", null, it.from), it.open ? null : h("span", null, it.to)),
        h("div", { class: "tl-body" },
          h("div", { class: "tl-title" }, it.title,
            state === "now" ? h("span", { class: "pill live-pill" }, "AHORA") : null,
            state === "next" ? h("span", { class: "pill" }, "DESPUÉS") : null),
          it.note ? h("div", { class: "muted small" }, it.note) : null,
          it.bp && live ? h("div", { class: "small", style: "margin-top:4px" }, "Se juega: " + bpMatchTitle(live.m, live.r)) : null,
          it.ft && ftLive ? h("div", { class: "small", style: "margin-top:4px" }, (state === "now" ? "Se juega: " : "Próximo: ") + ftLive) : null,
          it.ft && ft.visible() ? h("button", { class: "btn ghost small", style: "margin-top:8px", onclick: () => { S.hoySec = "futtenis"; render(); } }, "Ver torneo →") : null,
          it.bp && bpVisible() ? h("button", { class: "btn ghost small", style: "margin-top:8px", onclick: () => { S.hoySec = "beerpong"; render(); } }, "Ver torneo →") : null));
    })),
  ];
}

// ----- Beer pong: datos derivados -----
const bpMatchesOf = (y) => S.bpMatches.filter((m) => m.year === y).sort((a, b) => a.sort_order - b.sort_order);
const bpConfig = (y) => S.bpConfig.find((c) => c.year === y) || {};
const bpCups = (matchId, memberId) => S.bpShots.find((x) => x.match_id === matchId && x.member_id === memberId)?.cups ?? 0;
const bpSum = (matchId, ids) => ids.reduce((s, id) => s + bpCups(matchId, id), 0);
const bpTeamName = (ids, label) => ids.length ? ids.map(mName).join(" / ") : (label || "A definir");
const isGroup = (m) => m.stage.startsWith("Grupo");
function bpCanScore(y) {
  if (!S.me) return false;
  return S.me.is_admin || S.presenterYears.has(y) || S.bpScorers.some((s) => s.year === y && s.member_id === S.me.member_id);
}

// Tablas de grupos y cruces automáticos (repechaje, semis, final)
function bpBracket(y) {
  const ms = bpMatchesOf(y);
  const cfg = bpConfig(y);
  const groupMs = ms.filter(isGroup);
  const groups = new Map();
  for (const m of groupMs) {
    if (!groups.has(m.stage)) groups.set(m.stage, new Map());
    const g = groups.get(m.stage);
    for (const [label, ids] of [[m.label_a, m.team_a], [m.label_b, m.team_b]])
      if (!g.has(label)) g.set(label, { label, ids, group: m.stage, pj: 0, pg: 0, vf: 0, vc: 0 });
  }
  for (const m of groupMs) {
    if (!m.winner) continue;
    const g = groups.get(m.stage), A = g.get(m.label_a), B = g.get(m.label_b);
    const ca = bpSum(m.id, m.team_a), cb = bpSum(m.id, m.team_b);
    A.pj++; B.pj++; A.vf += ca; A.vc += cb; B.vf += cb; B.vc += ca;
    (m.winner === "a" ? A : B).pg++;
  }
  const cmp = (p, q) => q.pg - p.pg || q.vf - p.vf || (q.vf - q.vc) - (p.vf - p.vc) || p.label.localeCompare(q.label);
  const tables = [...groups.keys()].sort().map((name) => ({ name, rows: [...groups.get(name).values()].sort(cmp) }));
  const groupsDone = groupMs.length > 0 && groupMs.every((m) => m.winner);
  const groupDone = (name) => { const gm = groupMs.filter((m) => m.stage === name); return gm.length > 0 && gm.every((m) => m.winner); };
  // Los cruces se arman con las etiquetas: "1° A" = primero del Grupo A, "Gan. Cuartos 1" = ganador de ese partido
  const resolved = new Map();
  const winnerOf = (stage) => { const m = ms.find((x) => x.stage === stage); const r = m && resolved.get(m.id); return m?.winner && r ? r[m.winner] : []; };
  const fromLabel = (label) => {
    let mm = /^(\d+)° ([A-Z])$/.exec(label || "");
    if (mm) { const t = tables.find((x) => x.name === "Grupo " + mm[2]); return t && groupDone(t.name) ? (t.rows[Number(mm[1]) - 1]?.ids || []) : []; }
    mm = /^Gan\. (.+)$/.exec(label || "");
    return mm ? winnerOf(mm[1]) : [];
  };
  for (const m of ms) {
    const a = m.team_a.length || isGroup(m) ? m.team_a : fromLabel(m.label_a);
    const b = m.team_b.length || isGroup(m) ? m.team_b : fromLabel(m.label_b);
    resolved.set(m.id, { a, b });
  }
  return { ms, cfg, tables, groupsDone, eliminated: [], resolved };
}
const bpReady = (r) => r.a.length > 0 && r.b.length > 0;
const bpMatchTitle = (m, r) => bpTeamName(r.a, m.label_a) + " vs " + bpTeamName(r.b, m.label_b);
function bpLiveMatch(y, B = bpBracket(y)) {
  const m = B.ms.find((x) => x.id === S.bpLiveId) || B.ms.find((x) => !x.winner && bpReady(B.resolved.get(x.id)));
  return m ? { m, r: B.resolved.get(m.id) } : null;
}
function bpStatus(m, r) {
  if (m.winner) return ["Terminado", "done"];
  if (!bpReady(r)) return ["A definir", "tbd"];
  if (bpSum(m.id, r.a) + bpSum(m.id, r.b) > 0) return ["En juego", "live"];
  return ["Próximo", ""];
}

// ----- Beer pong: pantallas -----
function viewBeerPong() {
  const y = S.bpYear;
  const B = bpBracket(y);
  const can = bpCanScore(y);
  return [
    can ? h("p", { class: "muted small", style: "margin:-4px 0 10px" }, "Sos anotador: podés cargar vasos y marcar ganadores.") : null,
    h("div", { class: "chips" }, [["vivo", "En vivo"], ["mvp", "MVP"], ["llaves", "Partidos"], ["grupos", "Grupos"]].map(([k, l]) =>
      h("button", { class: "chip" + (S.bpSec === k ? " on" : ""), onclick: () => { S.bpSec = k; render(); } }, l))),
    { vivo: bpVivo, mvp: bpMvp, llaves: bpLlaves, grupos: bpGrupos }[S.bpSec](y, B, can),
  ];
}

function bpVivo(y, B, can) {
  if (!B.ms.length) return h("div", { class: "empty" }, "No hay torneo cargado.");
  const cur = bpLiveMatch(y, B);
  if (!cur) {
    if (B.ms.every((m) => m.winner)) return h("div", { class: "empty" }, "Terminó el torneo. Mirá quién fue el MVP.");
    if (B.groupsDone && B.cfg.comodin_id && !B.cfg.partner_id) return [h("div", { class: "empty" }, "Terminaron los grupos."), bpPartnerCard(y, B, can)];
    return h("div", { class: "empty" }, "No hay ningún partido listo para jugar.");
  }
  const { m, r } = cur;
  const idx = B.ms.indexOf(m);
  const partnerPending = B.groupsDone && B.cfg.comodin_id && !B.cfg.partner_id && m.stage !== "Repechaje";
  const ca = bpSum(m.id, r.a), cb = bpSum(m.id, r.b);
  const team = (k, ids, label, score, other) => h("div", { class: "lv-team" + (m.winner === k ? " won" : "") + (!m.winner && score > other ? " lead" : "") },
    ids.length === 1 ? avatar(ids[0], 64) : h("span", { class: "av", style: "width:64px;height:64px;font-size:22px" }, ids.length ? ids.length : "?"),
    h("div", { class: "lv-name" }, (m.winner === k ? "Ganó · " : "") + bpTeamName(ids, label)),
    h("div", { class: "lv-score", key: score }, String(score)),
    h("div", { class: "lv-unit" }, score === 1 ? "vaso" : "vasos"),
    ids.length ? h("div", { class: "lv-players" }, ids.map((id) => {
      const n = bpCups(m.id, id);
      return can && !m.winner
        ? h("button", { class: "lv-plus", onclick: () => bpSetCups(m, id, n + 1), "aria-label": "Sumar vaso a " + mName(id) },
            "+1 VASO", ids.length > 1 ? h("small", null, mName(id) + " · " + n) : null)
        : ids.length > 1 ? h("div", { class: "lv-row" }, h("span", null, mName(id)), h("b", null, String(n))) : null;
    })) : null);
  const lead = bpMvpRows(B)[0];
  const last = S.bpUndo.at(-1);
  return [
    partnerPending ? bpPartnerCard(y, B, can) : null,
    h("div", { class: "lv-head" },
      h("button", { class: "icon-btn", "aria-label": "Partido anterior", disabled: idx <= 0, onclick: () => { S.bpLiveId = B.ms[idx - 1].id; render(); } }, icon("back")),
      h("div", { class: "mid" },
        !m.winner && bpReady(r) ? h("span", { class: "pill red", style: "margin-bottom:8px" }, "EN VIVO") : null,
        h("b", null, m.stage), h("div", { class: "muted small", style: "margin-top:4px" }, `Partido ${idx + 1} de ${B.ms.length}` + (m.starts_at ? " · " + m.starts_at : ""))),
      h("button", { class: "icon-btn", "aria-label": "Partido siguiente", disabled: idx >= B.ms.length - 1, onclick: () => { S.bpLiveId = B.ms[idx + 1].id; render(); } }, icon("chev"))),
    !bpReady(r) ? h("div", { class: "banner closed" }, "Este cruce se arma solo cuando termina su grupo o el partido anterior.") : null,
    h("div", { class: "lv-board" }, team("a", r.a, m.label_a, ca, cb), team("b", r.b, m.label_b, cb, ca)),
    can && last ? h("button", { class: "btn ghost block", style: "margin-top:12px", onclick: bpUndo },
      icon("undo", 18), "Deshacer vaso de " + mName(last.member_id)) : null,
    can && bpReady(r) && !m.winner ? h("div", { class: "finish" },
      h("p", null, "Cuando termina"),
      h("div", { class: "actions" },
        h("button", { class: "btn" + (ca >= cb ? "" : " ghost"), onclick: () => bpFinish(m, "a", bpTeamName(r.a)) }, "Ganó " + bpTeamName(r.a)),
        h("button", { class: "btn" + (cb > ca ? "" : " ghost"), onclick: () => bpFinish(m, "b", bpTeamName(r.b)) }, "Ganó " + bpTeamName(r.b)))) : null,
    m.winner ? h("div", { class: "stack", style: "margin-top:12px" },
      h("div", { class: "banner pub" }, "Ganó " + bpTeamName(m.winner === "a" ? r.a : r.b)),
      can ? h("button", { class: "btn ghost block", onclick: async () => {
        if (!(await confirmModal("Reabrir partido", "Se borra el ganador para poder corregir vasos. Los vasos cargados se mantienen.", "Reabrir"))) return;
        bpUpdateMatch(m, { winner: null });
      } }, "Reabrir partido") : null,
      h("button", { class: "btn block", onclick: () => { S.bpLiveId = null; render(); } }, "Ir al próximo partido")) : null,
    m.stage === "Repechaje" ? bpPartnerCard(y, B, can) : null,
    lead ? h("div", { class: "mvp-strip" }, icon("crown", 22), h("span", null, h("b", null, "Líder MVP: "), mName(lead.id) + " · " + lead.cups + (lead.cups === 1 ? " vaso" : " vasos"))) : null,
  ];
}

async function bpFinish(m, side, name) {
  if (!(await confirmModal("¿Ganó " + name + "?", "Se cierra el partido y la llave avanza sola.", "Sí, ganó"))) return;
  await bpUpdateMatch(m, { winner: side });
  S.bpLiveId = null; S.bpUndo = []; render();
  confetti();
  toast("¡Ganó " + name + "!");
}

async function bpSetCups(m, id, n, record = true) {
  if (n < 0) return;
  const prevVal = bpCups(m.id, id);
  const prev = S.bpShots.slice();
  const i = S.bpShots.findIndex((x) => x.match_id === m.id && x.member_id === id);
  if (i >= 0) S.bpShots[i] = { ...S.bpShots[i], cups: n }; else S.bpShots.push({ match_id: m.id, member_id: id, cups: n });
  if (record) { S.bpUndo.push({ match_id: m.id, member_id: id, prev: prevVal }); if (S.bpUndo.length > 30) S.bpUndo.shift(); }
  if (navigator.vibrate) navigator.vibrate(15);
  render();
  const { error } = await sb.from("bp_shots").upsert({ match_id: m.id, member_id: id, cups: n, updated_at: new Date().toISOString() }, { onConflict: "match_id,member_id" });
  if (error) { S.bpShots = prev; if (record) S.bpUndo.pop(); render(); fail(error, "No se pudo guardar el vaso"); }
}

function bpUndo() {
  const u = S.bpUndo.pop();
  if (!u) return;
  const m = S.bpMatches.find((x) => x.id === u.match_id);
  if (m) bpSetCups(m, u.member_id, u.prev, false);
  toast("Deshecho");
}

async function bpUpdateMatch(m, patch) {
  const { error } = await sb.from("bp_matches").update(patch).eq("id", m.id);
  if (error) return fail(error, "No se pudo guardar");
  await loadBeerPong(); render();
}

function bpPartnerCard(y, B, can) {
  const cfg = B.cfg;
  if (!cfg.comodin_id) return null;
  const com = mName(cfg.comodin_id);
  const rep = B.ms.find((m) => m.stage === "Repechaje");
  const started = rep && (rep.winner || bpSum(rep.id, B.resolved.get(rep.id).b) > 0);
  if (!B.groupsDone) return h("div", { class: "card" }, h("div", { class: "cat" }, h("b", null, "Comodín: " + com)),
    h("p", { class: "muted small", style: "margin:0" }, "Cuando terminen los grupos, elige compañero entre los 4 eliminados y juega el repechaje."));
  if (cfg.partner_id) return h("div", { class: "card" },
    h("div", { class: "row" }, h("div", null, h("b", null, com + " eligió a " + mName(cfg.partner_id)), h("div", { class: "muted small" }, "Juegan el repechaje")),
      can && !started ? h("button", { class: "btn ghost small", onclick: () => bpSetPartner(y, null) }, "Cambiar") : null));
  return h("div", { class: "card changed" },
    h("div", { class: "cat" }, h("b", null, com + " elige compañero"), h("small", null, "eliminados en grupos")),
    can ? h("div", { class: "pick" }, B.eliminated.map((id) => h("button", { onclick: () => bpSetPartner(y, id) }, mName(id))))
        : h("p", { class: "muted small", style: "margin:0" }, "Esperando que elija: " + B.eliminated.map(mName).join(", ")));
}

async function bpSetPartner(y, id) {
  const { error } = await sb.from("bp_config").update({ partner_id: id }).eq("year", y);
  if (error) return fail(error, "No se pudo guardar");
  await loadBeerPong(); render();
  if (id) toast(mName(bpConfig(y).comodin_id) + " juega con " + mName(id));
}

function bpMvpStats(B) {
  const stats = new Map();
  for (const m of B.ms) {
    const r = B.resolved.get(m.id);
    const played = !!m.winner || bpSum(m.id, [...r.a, ...r.b]) > 0;
    for (const id of [...r.a, ...r.b]) {
      const s = stats.get(id) || { id, cups: 0, pj: 0 };
      s.cups += bpCups(m.id, id);
      if (played) s.pj++;
      stats.set(id, s);
    }
  }
  return [...stats.values()];
}
const bpMvpRows = (B) => bpMvpStats(B).filter((s) => s.pj || s.cups).map((s) => ({ ...s, avg: s.pj ? s.cups / s.pj : 0 }))
  .sort((a, b) => b.cups - a.cups || b.avg - a.avg || mName(a.id).localeCompare(mName(b.id), "es"));

function bpMvp(y, B) {
  const waiting = bpMvpStats(B).filter((s) => !s.pj && !s.cups).map((s) => s.id);
  const rows = bpMvpRows(B);
  if (!rows.length) return h("div", { class: "empty" }, "Todavía no se jugó ningún partido. Acá va a aparecer quién emboca más vasos.");
  const leader = rows[0].cups > 0 ? rows[0] : null;
  let pos = 0, prevKey = null;
  return [
    leader ? h("div", { class: "card hero" },
      avatar(leader.id, 76, "grad"),
      h("div", { class: "muted small", style: "margin-top:10px" }, "MVP del torneo"),
      h("div", { class: "hero-name" }, mName(leader.id)),
      h("div", { class: "muted small" }, `${leader.cups} vasos en ${leader.pj} ${leader.pj === 1 ? "partido" : "partidos"}`)) : null,
    h("div", { class: "card" }, rows.map((s) => {
      const key = s.cups + "|" + s.avg;
      if (key !== prevKey) { pos++; prevKey = key; }
      return h("div", { class: "rank wav" + (pos === 1 && s.cups > 0 ? " top1" : "") },
        h("span", { class: "pos" }, String(pos)), avatar(s.id, 36),
        h("div", null, h("div", { class: "name" }, mName(s.id)),
          h("div", { class: "det" }, `${s.pj} ${s.pj === 1 ? "partido" : "partidos"} · promedio ${s.avg.toFixed(1)}`)),
        h("span", { class: "num" }, String(s.cups)));
    })),
    h("p", { class: "muted small" }, "Número = vasos embocados en todo el torneo. Si hay empate, gana el mejor promedio por partido."),
    waiting.length ? [h("h3", null, "Todavía no jugaron"), h("div", { class: "tags" }, waiting.map((id) => h("span", { class: "tag" }, mName(id))))] : null,
  ];
}

function bpLlaves(y, B, can) {
  const row = (m) => {
    const r = B.resolved.get(m.id);
    const [st, cls] = bpStatus(m, r);
    const ca = bpSum(m.id, r.a), cb = bpSum(m.id, r.b);
    return h("button", { class: "match-row", onclick: () => { S.bpLiveId = m.id; S.bpSec = "vivo"; render(); window.scrollTo(0, 0); } },
      h("div", { class: "mr-head" }, h("span", null, (m.starts_at || "") + " · " + m.stage), h("span", { class: "pill " + cls }, st)),
      h("div", { class: "mr-team" + (m.winner === "a" ? " won" : "") }, r.a.length === 1 ? avatar(r.a[0], 26) : null, h("span", { class: "n" }, bpTeamName(r.a, m.label_a)), h("b", null, bpReady(r) ? String(ca) : "")),
      h("div", { class: "mr-team" + (m.winner === "b" ? " won" : "") }, r.b.length === 1 ? avatar(r.b[0], 26) : null, h("span", { class: "n" }, bpTeamName(r.b, m.label_b)), h("b", null, bpReady(r) ? String(cb) : "")),
      S.me?.is_admin && !isGroup(m) ? h("span", { class: "mr-edit", onclick: (e) => { e.stopPropagation(); bpEditTeams(m, r); } }, "Editar equipos a mano") : null);
  };
  return [
    h("h3", null, "Fase de grupos"),
    cols(B.ms.filter(isGroup).map(row)),
    h("h3", null, "Eliminación"),
    !B.groupsDone ? h("p", { class: "muted small" }, "Pasan los 2 primeros de cada grupo a cuartos. Cada cruce se arma solo cuando termina su grupo o el partido anterior.") : null,
    bpPartnerCard(y, B, can),
    cols(B.ms.filter((m) => !isGroup(m)).map(row)),
    S.me?.is_admin ? bpScorersCard(y) : null,
  ];
}

function bpEditTeams(m, r, save = bpUpdateMatch) {
  let a = [...m.team_a], b = [...m.team_b];
  const pool = S.members.filter((x) => x.active).sort(byName);
  const close = () => bg.remove();
  const picker = (getList, setList) => h("div", { class: "pick" }, pool.map((x) =>
    h("button", { class: getList().includes(x.id) ? "on" : "", onclick: (e) => {
      const l = getList();
      setList(l.includes(x.id) ? l.filter((v) => v !== x.id) : [...l, x.id]);
      e.currentTarget.classList.toggle("on");
    } }, x.name)));
  const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() },
    h("div", { class: "modal" },
      h("h4", null, m.stage + " · equipos a mano"),
      h("p", null, "Solo si la llave automática no sirve. Dejá un lado vacío para que vuelva a ser automático (" + bpTeamName(r.a, m.label_a) + " / " + bpTeamName(r.b, m.label_b) + ")."),
      h("p", null, (m.label_a || "Equipo A") + ":"), picker(() => a, (v) => (a = v)),
      h("p", { style: "margin-top:14px" }, (m.label_b || "Equipo B") + ":"), picker(() => b, (v) => (b = v)),
      h("div", { class: "actions", style: "margin-top:16px" },
        h("button", { class: "btn ghost", onclick: close }, "Cancelar"),
        h("button", { class: "btn", onclick: async () => {
          if (a.some((id) => b.includes(id))) return toast("Alguien está en los dos equipos", true);
          close();
          await save(m, { team_a: a, team_b: b });
          toast("Equipos guardados");
        } }, "Guardar"))));
  document.body.append(bg);
}

function bpGrupos(y, B) {
  if (!B.tables.length) return h("div", { class: "empty" }, "Sin fase de grupos.");
  return [
    cols(B.tables.map((t) => h("div", null,
      h("h3", null, t.name),
      h("div", { class: "card" },
        h("div", { class: "gt gt-head" }, h("span", null, "Jugador"), h("span", null, "PJ"), h("span", null, "PG"), h("span", null, "Vasos")),
        t.rows.map((r, i) => h("div", { class: "gt" + (i < 2 && r.pj ? " qual" : "") },
          h("span", null, r.ids.length === 1 ? avatar(r.ids[0], 28) : null, h("b", null, bpTeamName(r.ids, r.label)), h("small", { class: "muted" }, r.label)),
          h("span", null, String(r.pj)), h("span", null, String(r.pg)), h("span", null, `${r.vf}-${r.vc}`)))),
    ))),
    h("p", { class: "muted small" }, "PJ jugados · PG ganados · Vasos a favor-en contra. Ordena por ganados y después vasos a favor. Pasan los 2 primeros de cada grupo a cuartos."),
    B.cfg.comodin_id ? h("p", { class: "muted small" }, "Comodín: " + mName(B.cfg.comodin_id) + ".") : null,
  ];
}

function bpScorersCard(y) {
  const set = new Set(S.bpScorers.filter((s) => s.year === y).map((s) => s.member_id));
  return h("div", { class: "card", style: "margin-top:16px" },
    h("div", { class: "cat" }, h("b", null, "Anotadores"), h("small", null, "además de admin y presentadores")),
    h("div", { class: "pick" }, S.members.filter((m) => m.active).sort(byName).map((m) =>
      h("button", { class: set.has(m.id) ? "on" : "", onclick: async () => {
        const q = set.has(m.id) ? sb.from("bp_scorers").delete().match({ year: y, member_id: m.id })
                                : sb.from("bp_scorers").insert({ year: y, member_id: m.id });
        const { error } = await q;
        if (error) return fail(error);
        await loadBeerPong(); render();
      } }, m.name))));
}

// ---------------------------------------------------------------------------
// RESULTADOS (solo presentadores del año)
// ---------------------------------------------------------------------------
async function fetchResults() {
  if (!S.resYear) return;
  const { data, error } = await sb.rpc("get_results", { p_year: S.resYear });
  if (error) { S.results = { error: error.message }; }
  else S.results = { ...data, year: S.resYear, at: new Date() };
  if (S.tab === "resultados") render();
}
function startResultsPolling() {
  stopResultsPolling();
  fetchResults();
  S.resTimer = setInterval(() => { if (!document.hidden) fetchResults(); }, 4000);
}
function stopResultsPolling() { clearInterval(S.resTimer); S.resTimer = null; }

function viewResultados() {
  const y = S.resYear;
  const presYears = [...S.presenterYears].sort((a, b) => b - a);
  const r = S.results?.year === y ? S.results : null;
  const e = edition(y);
  const head = [
    pageHead("Resultados", "Conteo de votos en vivo para los presentadores."),
    presYears.length > 1 ? yearChips(y, presYears, (yy) => { S.resYear = yy; S.results = null; fetchResults(); render(); }) : null,
    h("div", { class: "banner pub" }, "Solo los presentadores de " + y + " ven esta pantalla."),
  ];
  if (!r) return [head, loader("Contando los votos…")];
  if (r.error) return [head, h("div", { class: "empty" }, r.error)];

  const counts = r.counts || [];
  const pct = r.eligible ? Math.round((r.voters / r.eligible) * 100) : 0;
  return [
    head,
    h("div", { class: "card" },
      h("div", { class: "row" }, h("span", { class: "live" }, "EN VIVO"), h("span", { class: "muted small" }, votingOpen(y) ? "Votación abierta" : "Votación cerrada")),
      h("div", { class: "row", style: "margin-top:10px" },
        h("div", null, h("div", { class: "big-num" }, `${r.voters}/${r.eligible}`),
          h("div", { class: "muted small" }, `ya votaron · ${r.registered ?? "?"} con cuenta`)),
        h("div", { class: "big-num" }, pct + "%")),
      h("div", { class: "progress" }, h("i", { style: `width:${pct}%` }))),

    h("button", { class: "btn block", style: "margin-top:14px", onclick: awards.open }, "Proyectar la entrega de premios"),
    h("div", { class: "seg", style: "margin-top:14px" },
      h("button", { class: S.reveal ? "" : "on", onclick: () => { S.reveal = false; render(); } }, "Todo en vivo"),
      h("button", { class: S.reveal ? "on" : "", onclick: () => { S.reveal = true; S.revealShown = false; render(); } }, "Uno por uno")),

    S.reveal ? h("div", { class: "narrow" }, revealView(y, counts)) : cols(catsForYear(y).map((c) => resultCard(y, c, counts))),

    h("div", { class: "stack", style: "margin-top:16px" },
      e?.results_published
        ? h("button", { class: "btn ghost block", onclick: async () => {
            if (!(await confirmModal("Ocultar ganadores", `Los ganadores de ${y} dejan de verse en el Histórico.`, "Ocultar"))) return;
            const { error } = await sb.rpc("unpublish_results", { p_year: y });
            if (error) return fail(error);
            await loadPublic(); toast("Resultados ocultos"); render();
          } }, "Ocultar ganadores")
        : h("button", { class: "btn block", onclick: async () => {
            if (!(await confirmModal("Publicar ganadores " + y,
              "Se cierra la votación y el más votado de cada premio pasa al Histórico (empates = ganan todos). Los premios que no se votan quedan como los cargaste.", "Publicar"))) return;
            const { error } = await sb.rpc("publish_results", { p_year: y });
            if (error) return fail(error, "No se pudo publicar");
            await loadPublic(); toast("¡Ganadores publicados!"); render();
          } }, "Publicar ganadores"),
      h("p", { class: "muted small" }, "Actualizado " + r.at.toLocaleTimeString("es-AR"))),
  ];
}

function resultCard(y, c, counts, big = false) {
  if (!c.votable) return winnerPicker(y, c, "Se define en la entrega");
  const rows = counts.filter((x) => x.category_id === c.id).sort((a, b) => b.votes - a.votes || mName(a.member_id).localeCompare(mName(b.member_id)));
  const total = rows.reduce((s, x) => s + x.votes, 0);
  const max = rows[0]?.votes || 0;
  return h("div", { class: "card" + (big ? " big" : "") },
    h("div", { class: "cat" }, h("b", { class: "wl-cat" }, catBadge(c.name, 32), c.name), h("small", null, total + " votos")),
    rows.length ? rows.map((x) => h("div", { class: "bar-row" + (x.votes === max ? " lead" : "") },
      h("div", { class: "lbl" }, h("b", null, "" + mName(x.member_id)), h("span", { class: "muted" }, `${x.votes} · ${Math.round((x.votes / total) * 100)}%`)),
      h("div", { class: "bar" }, h("i", { style: `width:${(x.votes / max) * 100}%` }))))
      : h("p", { class: "muted small" }, "Sin votos todavía"));
}

// Modo presentación: un premio por pantalla, se revela con un botón
function revealView(y, counts) {
  const cats = catsForYear(y);
  if (!cats.length) return h("div", { class: "empty" }, "Sin premios");
  S.revealIdx = Math.min(Math.max(S.revealIdx, 0), cats.length - 1);
  const c = cats[S.revealIdx];
  const go = (d) => { S.revealIdx += d; S.revealShown = false; render(); };
  const rows = counts.filter((x) => x.category_id === c.id).sort((p, q) => q.votes - p.votes);
  const total = rows.reduce((t, x) => t + x.votes, 0);
  const max = rows[0]?.votes || 0;
  const winners = c.votable ? rows.filter((x) => x.votes === max && max > 0).map((x) => x.member_id)
    : S.winners.filter((w) => w.year === y && w.category_id === c.id).map((w) => w.member_id);
  const shown = S.revealShown;
  return [
    h("div", { class: "rv-dots" }, cats.map((_, i) => h("span", { class: i <= S.revealIdx ? "on" : "" }))),
    h("div", { class: "reveal-stage" },
      h("div", { class: "rv-kicker" }, `PREMIO ${S.revealIdx + 1} DE ${cats.length}`),
      petardo(),
      h("div", { class: "rv-kicker" }, "Y EL PREMIO"),
      h("div", { class: "reveal-title" }, c.name),
      c.description ? h("p", { class: "muted small", style: "margin:2px 0 0" }, c.description) : null,
      h("div", { class: "rv-kicker", style: "margin-top:10px" }, "ES PARA…"),
      shown
        ? (winners.length
            ? h("div", { class: "rv-winner" },
                h("div", { class: "row", style: "justify-content:center;gap:8px" }, winners.map((id) => avatar(id, 86))),
                h("div", { class: "nm" }, joinNames(winners.map(mName))),
                c.votable ? h("div", { class: "muted small" }, `${max} ${max === 1 ? "voto" : "votos"} de ${total}` + (winners.length > 1 ? " · empate" : "")) : h("div", { class: "muted small" }, "Elegido a mano"))
            : h("div", { class: "rv-mystery", style: "font-size:28px" }, c.votable ? "Sin votos" : "Cargalo en Ganadores"))
        : h("div", { class: "rv-mystery" }, "?")),
    h("div", { class: "stack" },
      shown
        ? h("button", { class: "btn block", style: "height:58px;font-size:18px", disabled: S.revealIdx === cats.length - 1, onclick: () => go(1) }, "Siguiente premio")
        : h("button", { class: "btn block", style: "height:58px;font-size:18px", onclick: () => { S.revealShown = true; render(); confetti(); } }, "Revelar ganador"),
      h("div", { class: "row" },
        h("button", { class: "btn ghost small", disabled: S.revealIdx === 0, onclick: () => go(-1) }, icon("back", 16), "Anterior"),
        shown && c.votable ? h("button", { class: "btn ghost small", onclick: () => { S.reveal = false; render(); } }, "Ver todos los votos") : null)),
  ];
}

// Selector de ganadores a mano (premios no votables o corrección de histórico)
function winnerPicker(y, c, subtitle) {
  const current = new Set(S.winners.filter((w) => w.year === y && w.category_id === c.id).map((w) => w.member_id));
  const pool = S.members.filter((m) => m.active || current.has(m.id)).sort(byName);
  return h("div", { class: "card" },
    h("div", { class: "cat" }, h("b", { class: "wl-cat" }, catBadge(c.name, 32), c.name), h("small", null, subtitle || "")),
    h("div", { class: "pick" }, pool.map((m) =>
      h("button", {
        class: current.has(m.id) ? "on" : "",
        onclick: async () => {
          const q = current.has(m.id)
            ? sb.from("winners").delete().match({ year: y, category_id: c.id, member_id: m.id })
            : sb.from("winners").insert({ year: y, category_id: c.id, member_id: m.id });
          const { error } = await q;
          if (error) return fail(error, "No se pudo guardar");
          await loadPublic(); render();
        },
      }, m.name))));
}

// ---------------------------------------------------------------------------
// ADMIN
// ---------------------------------------------------------------------------
async function loadAdminExtras() {
  if (!S.me?.is_admin) return;
  const [p, st] = await Promise.all([
    sb.from("profiles").select("*").order("username"),
    sb.from("app_settings").select("*").eq("id", 1).maybeSingle(),
    quiz.loadAdmin(),
  ]);
  if (!p.error) S.adminProfiles = p.data;
  if (!st.error) S.adminSettings = st.data;
}

async function run(q, okMsg) {
  const { error } = await q;
  if (error) { fail(error, "No se pudo guardar"); return false; }
  await loadPublic();
  if (okMsg) toast(okMsg);
  render();
  return true;
}

function toggle(checked, onChange) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked, onchange: (e) => onChange(e.target.checked) }), h("span"));
}

function viewAdmin() {
  const secs = [["ediciones", "Ediciones"], ["usuarios", "Usuarios"], ["premios", "Premios"], ["integrantes", "Gente"], ["presentadores", "Presentan"], ["ganadores", "Ganadores"], ["quiz", "Quiz"]];
  return [
    pageHead("Admin", "Ediciones, usuarios, premios y gente del grupo."),
    dropdown("Sección", S.adminSec, secs, (v) => { S.adminSec = v; render(); }),
    { ediciones: adminEdiciones, usuarios: adminUsuarios, premios: adminPremios, integrantes: adminIntegrantes, presentadores: adminPresentadores, ganadores: adminGanadores, quiz: quiz.admin }[S.adminSec](),
  ];
}

function promptModal(title, text, placeholder, okLabel = "Guardar", value = "") {
  return new Promise((resolve) => {
    const input = h("input", { class: "input", placeholder, value, style: "margin-bottom:14px" });
    const close = (v) => { bg.remove(); resolve(v); };
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close(null) },
      h("div", { class: "modal" }, h("h4", null, title), h("p", null, text), input,
        h("div", { class: "actions" },
          h("button", { class: "btn ghost", onclick: () => close(null) }, "Cancelar"),
          h("button", { class: "btn", onclick: () => close(input.value.trim()) }, okLabel))));
    document.body.append(bg);
    input.focus();
  });
}

function adminUsuarios() {
  const st = S.adminSettings;
  const withAccount = new Set(S.adminProfiles.map((p) => p.member_id));
  const missing = S.members.filter((m) => m.active && !withAccount.has(m.id)).sort(byName);
  return [
    h("div", { class: "card" },
      h("div", { class: "cat" }, h("b", null, "Código del grupo"), h("small", null, "lo piden al registrarse")),
      h("div", { class: "form-inline" },
        h("input", { class: "input", value: st?.group_code || "", onchange: (e) => {
          const v = e.target.value.trim();
          if (v.length < 4) return toast("Mínimo 4 caracteres", true);
          sb.from("app_settings").update({ group_code: v }).eq("id", 1).then(({ error }) => {
            if (error) return fail(error);
            S.adminSettings = { ...st, group_code: v }; toast("Código actualizado");
          });
        } }))),
    h("h3", null, `Con cuenta (${S.adminProfiles.length})`),
    h("div", { class: "card two" }, S.adminProfiles.length ? S.adminProfiles.map((p) =>
      h("div", { class: "row", style: "padding:6px 0" },
        h("div", null, h("b", null, mName(p.member_id)), h("div", { class: "muted small" }, "usuario: " + p.username + (p.is_admin ? " · admin" : ""))),
        h("div", { class: "row", style: "gap:6px" },
          h("button", { class: "btn ghost small", onclick: async () => {
            const pw = await promptModal("Nueva contraseña para " + p.username, "Pasásela por privado. Después la puede cambiar desde Cuenta.", "Mínimo 6 caracteres", "Resetear");
            if (pw == null) return;
            if (pw.length < 6) return toast("Mínimo 6 caracteres", true);
            const { error } = await sb.rpc("admin_reset_password", { p_user: p.user_id, p_password: pw });
            if (error) return fail(error, "No se pudo resetear");
            toast("Contraseña de " + p.username + " cambiada");
          } }, icon("lock", 16)),
          p.user_id === S.me.user_id ? null : h("button", { class: "btn danger small", onclick: async () => {
            if (!(await confirmModal("Desvincular a " + p.username, "La cuenta queda sin integrante y " + mName(p.member_id) + " se libera para registrarse de nuevo. Sus votos de este año se mantienen.", "Desvincular", true))) return;
            const { error } = await sb.from("profiles").delete().eq("user_id", p.user_id);
            if (error) return fail(error);
            await loadAdminExtras(); render(); toast("Desvinculado");
          } }, "Quitar")))) : h("p", { class: "muted" }, "Nadie se registró todavía.")),
    h("h3", null, `Sin cuenta todavía (${missing.length})`),
    missing.length ? h("div", { class: "tags" }, missing.map((m) => h("span", { class: "tag" }, m.name))) : h("p", { class: "muted" }, "¡Están todos!"),
  ];
}

function adminEdiciones() {
  const newYear = h("input", { class: "input", type: "number", placeholder: "Año (ej. " + (Math.max(...years(), 2025) + 1) + ")" });
  return [
    h("div", { class: "card" },
      h("div", { class: "cat" }, h("b", null, "Nueva edición")),
      h("div", { class: "form-inline" }, newYear,
        h("button", { class: "btn small", onclick: async () => {
          const y = Number(newYear.value);
          if (!y || edition(y)) return toast("Año inválido o ya existe", true);
          const prevYear = years()[0];
          const { error } = await sb.from("editions").insert({ year: y });
          if (error) return fail(error);
          const rows = S.categories.map((c) => {
            const prev = S.edCats.find((ec) => ec.year === prevYear && ec.category_id === c.id);
            return { year: y, category_id: c.id, votable: prev ? prev.votable : true };
          });
          if (rows.length) await sb.from("edition_categories").insert(rows);
          S.adminYear = y;
          await run(Promise.resolve({}), "Edición " + y + " creada");
        } }, "Crear")),
      h("p", { class: "muted small" }, "Copia los premios del último año. Después ajustás en Premios.")),

    cols(years().map((y) => {
      const e = edition(y);
      const venue = h("input", { class: "input", value: e.venue || "", placeholder: "Sede",
        onchange: (ev) => run(sb.from("editions").update({ venue: ev.target.value || null }).eq("year", y), "Sede guardada") });
      const closes = h("input", { class: "input", type: "datetime-local",
        value: e.voting_closes_at ? toLocalInput(e.voting_closes_at) : "",
        onchange: (ev) => run(sb.from("editions").update({ voting_closes_at: ev.target.value ? new Date(ev.target.value).toISOString() : null }).eq("year", y), "Cierre guardado") });
      return h("div", { class: "card" },
        h("div", { class: "cat" }, h("b", null, String(y)),
          h("small", null, e.results_published ? "Publicada" : votingOpen(y) ? "Votando" : "Cerrada")),
        h("div", { class: "stack" },
          venue,
          h("div", { class: "row" }, h("span", null, "Votación abierta"),
            toggle(e.voting_open, async (v) => {
              if (v && e.results_published) return toast("Primero ocultá los ganadores en Resultados", true), render();
              run(sb.from("editions").update({ voting_open: v }).eq("year", y), v ? "Votación abierta" : "Votación cerrada");
            })),
          h("label", { class: "fld" }, "Cierre automático (opcional)", closes),
          y === 2026 ? h("div", { class: "row" },
            h("div", null, "Torneo de fútbol tenis", h("div", { class: "muted small" }, e.ft_open ? "Lo ven todos en LBDP Day." : "Oculto: solo lo ves vos.")),
            toggle(e.ft_open, (v) => run(sb.from("editions").update({ ft_open: v }).eq("year", y), v ? "Fútbol tenis habilitado" : "Fútbol tenis oculto"))) : null,
          bpMatchesOf(y).length ? h("div", { class: "row" },
            h("div", null, "Torneo de beer pong", h("div", { class: "muted small" }, e.bp_open ? "Lo ven todos en LBDP Day." : "Oculto: solo lo ves vos.")),
            toggle(e.bp_open, (v) => run(sb.from("editions").update({ bp_open: v }).eq("year", y), v ? "Beer pong habilitado" : "Beer pong oculto"))) : null));
    })),
  ];
}
const toLocalInput = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function adminPremios() {
  const y = S.adminYear;
  const name = h("input", { class: "input", placeholder: "Nombre del premio nuevo" });
  const all = S.categories.slice().sort((a, b) => a.sort_order - b.sort_order);
  return [
    yearChips(y, years(), (yy) => { S.adminYear = yy; render(); }),
    h("p", { class: "muted small" }, "“En " + y + "” = el premio existe ese año. “Se vota” = aparece en Votar (si no, se carga a mano en Resultados/Ganadores)."),
    cols(all.map((c) => {
      const ec = S.edCats.find((x) => x.year === y && x.category_id === c.id);
      return h("div", { class: "card" },
        h("div", { class: "cat" }, h("b", { class: "wl-cat" }, catBadge(c.name, 32), c.name), h("small", null, c.description || "")),
        h("div", { class: "row" }, h("span", null, "En " + y), toggle(!!ec, async (v) => {
          if (v) return run(sb.from("edition_categories").insert({ year: y, category_id: c.id, votable: true }));
          if (!(await confirmModal("Sacar " + c.name + " de " + y, "Se borran los votos y ganadores de ese premio en " + y + ".", "Sacar", true))) return render();
          run(sb.from("edition_categories").delete().match({ year: y, category_id: c.id }));
        })),
        ec ? h("div", { class: "row" }, h("span", null, "Se vota en la app"),
          toggle(ec.votable, (v) => run(sb.from("edition_categories").update({ votable: v }).match({ year: y, category_id: c.id })))) : null);
    })),
    h("div", { class: "card" },
      h("div", { class: "cat" }, h("b", null, "Premio nuevo")),
      h("div", { class: "form-inline" }, name, h("button", { class: "btn small", onclick: async () => {
        const n = name.value.trim();
        if (!n) return;
        const maxOrder = Math.max(0, ...S.categories.map((c) => c.sort_order));
        const { data, error } = await sb.from("categories").insert({ name: n, sort_order: maxOrder + 1 }).select().single();
        if (error) return fail(error, "No se pudo crear (¿ya existe?)");
        await run(sb.from("edition_categories").insert({ year: y, category_id: data.id, votable: true }), "Premio creado");
      } }, "Agregar"))),
  ];
}

function adminIntegrantes() {
  const name = h("input", { class: "input", placeholder: "Nombre" });
  return [
    h("div", { class: "card" },
      h("div", { class: "cat" }, h("b", null, "Sumar integrante")),
      h("div", { class: "form-inline" }, name, h("button", { class: "btn small", onclick: () => {
        const n = name.value.trim(); if (!n) return;
        run(sb.from("members").insert({ name: n }), n + " agregado");
      } }, "Agregar")),
      h("p", { class: "muted small" }, "Después se registra solo desde la app con el código del grupo.")),
    cols(S.members.slice().sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name)).map((m) =>
      h("div", { class: "card" },
        h("div", { class: "cat" }, h("b", null, m.name), h("small", null, m.active ? "" : "ex integrante")),
        h("input", { class: "input", style: "margin-bottom:10px", value: m.aka || "", placeholder: "Otros nombres (ej. Nachito)",
          onchange: (e) => run(sb.from("members").update({ aka: e.target.value.trim() || null }).eq("id", m.id), "Guardado") }),
        h("input", { class: "input", style: "margin-bottom:10px", value: m.degree || "", placeholder: "Título si se recibió (ej. Arquitecto)",
          onchange: (e) => run(sb.from("members").update({ degree: e.target.value.trim() || null }).eq("id", m.id), "Guardado") }),
        h("div", { class: "row" }, h("span", null, "Está en el grupo"), toggle(m.active, (v) => run(sb.from("members").update({ active: v }).eq("id", m.id)))),
        h("div", { class: "row" }, h("span", null, "Se lo puede votar"), toggle(m.nominable, (v) => run(sb.from("members").update({ nominable: v }).eq("id", m.id))))))),
  ];
}

function adminPresentadores() {
  const y = S.adminYear;
  const set = new Set(S.presenters.filter((p) => p.year === y).map((p) => p.member_id));
  return [
    yearChips(y, years(), (yy) => { S.adminYear = yy; render(); }),
    h("p", { class: "muted small" }, "Los presentadores de " + y + " son los únicos que ven los resultados en vivo de ese año. También votan y se los puede votar."),
    h("div", { class: "card two" }, S.members.filter((m) => m.active).sort(byName).map((m) =>
      h("div", { class: "row" }, h("span", null, m.name),
        toggle(set.has(m.id), async (v) => {
          const q = v ? sb.from("presenters").insert({ year: y, member_id: m.id })
                      : sb.from("presenters").delete().match({ year: y, member_id: m.id });
          const { error } = await q;
          if (error) return fail(error);
          await Promise.all([loadPublic(), loadMe()]);
          render();
        })))),
  ];
}

function adminGanadores() {
  const y = S.adminYear;
  return [
    yearChips(y, years(), (yy) => { S.adminYear = yy; render(); }),
    h("p", { class: "muted small" }, "Corregí ganadores a mano (histórico, empates, premios que no se votan). Tocá un nombre para marcarlo o desmarcarlo."),
    cols(catsForYear(y).map((c) => winnerPicker(y, c, c.votable ? "votado" : "a mano"))),
  ];
}

boot();
