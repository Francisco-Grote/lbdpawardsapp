// ---------------------------------------------------------------------------
// Notificaciones de la app (web push): noticias de la semana y cumpleaños.
// Android y compu: desde el navegador. iPhone: solo con la app agregada a la pantalla de inicio.
// ---------------------------------------------------------------------------
export function createPush({ h, sb, S, toast, fail, confirmModal, icon, render, onOpen }) {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
  const DISMISS = "lbdp-push-no";
  let reg = null, key = null, on = false, busy = false, ready = false;

  const bytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  async function call(action) {
    const { data, error } = await sb.functions.invoke("push", { body: { action } });
    if (error) throw error;
    return data;
  }
  async function store(sub) {
    const j = sub.toJSON();
    const { error } = await sb.rpc("save_push", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    if (error) throw error;
  }

  // Al entrar: deja todo listo para que el permiso se pida apenas tocan el botón (iPhone lo exige)
  async function start() {
    if (!supported || ready) return;
    try {
      navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "open-news") onOpen(); });
      reg = await navigator.serviceWorker.register("sw.js");
      const sub = await reg.pushManager.getSubscription();
      if (sub && Notification.permission === "granted") { await store(sub); on = true; }
      key = (await call("key")).key;
    } catch (e) { console.error(e); }
    ready = true;
    render();
  }

  async function enable() {
    if (busy) return;
    busy = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { toast("Quedaron bloqueadas. Se habilitan en los ajustes del celu.", true); return; }
      toast("Activando…", false, true);
      key ||= (await call("key")).key;
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      await store(sub);
      on = true;
      const r = await call("test");
      if (r.people) toast("¡Activadas! Te mandamos una de prueba.");
      else toast("Se activaron, pero la de prueba no salió.", true);
    } catch (e) { fail(e, "No se pudieron activar. Probá de nuevo."); }
    finally { busy = false; render(); }
  }
  async function disable() {
    if (busy) return;
    busy = true;
    try {
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const { error } = await sb.rpc("remove_push", { p_endpoint: sub.endpoint });
        if (error) throw error;
        await sub.unsubscribe();
      }
      on = false; toast("Notificaciones desactivadas");
    } catch (e) { fail(e, "No se pudieron desactivar"); }
    finally { busy = false; render(); }
  }
  // Al cerrar sesión, este celu deja de recibir
  async function forget() { try { const s = await reg?.pushManager.getSubscription(); if (s) { await sb.rpc("remove_push", { p_endpoint: s.endpoint }); await s.unsubscribe(); } } catch (e) { console.error(e); } on = false; ready = false; }

  const needsInstall = isIOS && !installed;
  const blocked = () => supported && Notification.permission === "denied";
  const howTo = "En iPhone: tocá Compartir, después \"Agregar a inicio\", y abrí la app desde ese ícono.";
  const dismissed = () => { try { return localStorage.getItem(DISMISS) === "1"; } catch { return false; } };

  // Cartel arriba de las noticias
  function card() {
    if (on || dismissed() || blocked() || (!needsInstall && !(supported && ready))) return null;
    return h("div", { class: "nw-bday nw-push" }, icon("bell", 24),
      h("div", { class: "nw-bday-t" }, h("b", null, "Activá las notificaciones"), h("small", null, needsInstall ? howTo : "Te avisamos cuando hay noticias y cumpleaños.")),
      needsInstall ? null : h("button", { class: "btn small", onclick: enable }, "Activar"),
      h("button", { class: "nw-x", "aria-label": "Ahora no", onclick: () => { try { localStorage.setItem(DISMISS, "1"); } catch {} render(); } }, "×"));
  }
  // Fila en Mi perfil
  function row() {
    const text = on ? "Activadas" : needsInstall ? howTo : !supported ? "Este navegador no las permite" : blocked() ? "Bloqueadas: habilitalas en los ajustes del celu" : "Desactivadas";
    const can = supported && !needsInstall && !blocked();
    return h("div", { class: "list" }, h("button", { class: "list-row nw-prow", disabled: !can, onclick: () => on ? disable() : enable() },
      icon("bell"), h("span", { class: "lr-t" }, h("small", null, "Notificaciones"), h("b", null, text)), can ? h("span", { class: "end" }, on ? "Desactivar" : "Activar") : null));
  }

  async function notifyAll() {
    if (!await confirmModal("Avisar a todos", "Les llega una notificación: \"LBDP NEWS 🧨 Entrá a la app para ver las noticias de esta semana\".", "Avisar")) return;
    try {
      toast("Avisando…", false, true);
      const r = await call("week");
      toast(r.people ? `Avisados: ${r.people} de ${S.members.filter((m) => m.active).length}` : "Todavía nadie activó las notificaciones", !r.people);
    } catch (e) { fail(e, "No se pudo avisar. Probá de nuevo."); }
  }
  return { start, card, row, notifyAll, forget };
}
