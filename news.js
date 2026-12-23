// ---------------------------------------------------------------------------
// LBDP NEWS: noticias del grupo con fotos, que se ven una semana y después pasan al archivo del admin
//  - Publican todos (o dejan borradores, que ve solo su autor). Cada uno edita y borra las suyas; el admin, todas.
//  - Las fotos van a un bucket privado y se muestran con links firmados.
//  - WhatsApp: se comparte desde el celu de cada uno al grupo; la app no guarda teléfonos.
//  - ?news abre las noticias, ?news=12 va a esa noticia, ?news=nueva abre el formulario.
// ---------------------------------------------------------------------------
const MAX_PHOTOS = 10, MAX_SIDE = 1600, URL_TTL = 6 * 3600, LIVE_DAYS = 7; // LIVE_DAYS: el mismo plazo está en supabase/news.sql (news_read)

export function createNews({ push, h, sb, S, toast, fail, confirmModal, icon, avatar, joinNames, dropdown, cols, render, loader }) {
  let items = [], failed = false, loaded = false, year = null, target = null, archive = false;
  const urls = new Map(); // ruta → { url, exp }
  const isAdmin = () => !!S.me?.is_admin;
  const isMine = (n) => n.author_id != null && n.author_id === S.me?.member_id;
  const canEdit = (n) => isAdmin() || isMine(n); // la misma regla está en supabase/news.sql
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const asDate = (d) => new Date(d + "T12:00:00");
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const monthOf = (d) => cap(asDate(d).toLocaleDateString("es-AR", { month: "long" }));
  const dayOf = (d) => cap(asDate(d).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" }));
  // Cada noticia se ve 7 días desde que se publica. Después queda guardada en el archivo (solo admin).
  const endsAt = (n) => new Date(new Date(n.published_at).getTime() + LIVE_DAYS * 86400000);
  const isLive = (n) => n.published && endsAt(n) > new Date();
  const linkTo = (n) => `${location.origin}${location.pathname}?news=${n.id}`;

  async function load() {
    const { data, error } = await sb.from("news").select("*").order("happened_on", { ascending: false }).order("id", { ascending: false });
    loaded = true; failed = !!error;
    if (error) { console.error(error); return; }
    items = data;
    await sign(items.flatMap((n) => n.photos));
  }
  async function sign(paths) {
    const now = Date.now();
    const need = paths.filter((p) => !(urls.get(p)?.exp > now));
    if (!need.length) return;
    const { data, error } = await sb.storage.from("news").createSignedUrls(need, URL_TTL);
    if (error) { console.error(error); return; }
    for (const r of data) if (r.signedUrl) urls.set(r.path, { url: r.signedUrl, exp: now + (URL_TTL - 600) * 1000 });
  }
  const urlOf = (p) => urls.get(p)?.url;

  // ---------- Pantalla ----------
  function view() {
    if (!loaded) return loader("Cargando noticias…");
    const old = items.filter((n) => n.published && !isLive(n));
    if (target) { const t = items.find((n) => n.id === target); if (t) { archive = isAdmin() && old.includes(t); year = Number(t.happened_on.slice(0, 4)); } }
    if (!isAdmin()) archive = false;
    const pool = archive ? old : items.filter((n) => isLive(n) || (!n.published && (isMine(n) || (isAdmin() && n.author_id == null))));
    const ys = [...new Set(pool.map((n) => Number(n.happened_on.slice(0, 4))))].sort((a, b) => b - a);
    if (!ys.includes(year)) year = ys[0];
    const list = archive ? pool.filter((n) => n.happened_on.startsWith(String(year))) : pool;
    const months = [];
    for (const n of list) {
      const m = monthOf(n.happened_on);
      if (months.at(-1)?.m !== m) months.push({ m, list: [] });
      months.at(-1).list.push(n);
    }
    if (target && list.some((n) => n.id === target)) {
      const id = target; target = null;
      requestAnimationFrame(() => document.getElementById("news-" + id)?.scrollIntoView({ block: "start" }));
    }
    return [
      push.card(),
      birthdays(),
      h("div", { class: "nw-top" },
        h("button", { class: "btn", onclick: () => compose() }, icon("camera"), "Subir noticia"),
        isAdmin() ? h("button", { class: "btn ghost", onclick: push.notifyAll }, icon("bell"), "Avisar a todos") : null,
        isAdmin() ? waLink("Avisar por WhatsApp", `*LBDP NEWS* 🧨\n\nEntrá a la app para ver las noticias de esta semana 👇\n${location.origin}${location.pathname}?news`, "nw-wa") : null),
      isAdmin() ? h("div", { class: "seg" }, [[false, "Esta semana"], [true, `Archivo (${old.length})`]].map(([k, l]) =>
        h("button", { class: archive === k ? "on" : "", onclick: () => { archive = k; render(); } }, l))) : null,
      archive ? h("p", { class: "muted small nw-note" }, "Las que ya cumplieron una semana. Solo las ves vos.") : null,
      archive && ys.length > 1 ? dropdown("Año", year, ys.map((y) => [y, String(y)]), (v) => { year = Number(v); render(); }) : null,
      failed ? h("div", { class: "empty" }, "No se pudieron cargar las noticias. ", h("button", { class: "btn ghost small", onclick: async () => { await load(); render(); } }, "Reintentar"))
        : list.length ? months.map(({ m, list }) => [h("h3", null, m), cols(list.map(card))])
        : h("div", { class: "empty" }, archive ? "Todavía no hay noticias archivadas." : "No hay noticias esta semana."),
    ];
  }

  const waLink = (label, text, cls) => h("a", { class: cls, href: "https://wa.me/?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener" }, label);

  // ---------- Cumpleaños (members.birthday = "MM-DD") ----------
  function birthdays() {
    const now = today(), y = Number(now.slice(0, 4));
    const next = S.members.filter((m) => m.active && m.birthday).map((m) => {
      const d = `${y}-${m.birthday}` >= now ? `${y}-${m.birthday}` : `${y + 1}-${m.birthday}`;
      return { m, d, days: Math.round((new Date(d) - new Date(now)) / 86400000) };
    }).sort((a, b) => a.days - b.days);
    if (!next.length) return null;
    const group = next.filter((x) => x.d === next[0].d), days = next[0].days;
    const names = joinNames(group.map((x) => x.m.name)), many = group.length > 1;
    return h("div", { class: "nw-bday" + (days === 0 ? " today" : "") },
      avatar(group[0].m.id, 44),
      h("div", { class: "nw-bday-t" }, h("small", null, days === 0 ? "¡Feliz cumple!" : "Próximo cumpleaños"),
        h("b", null, days === 0 ? `Hoy ${many ? "cumplen" : "cumple"} ${names}` : names),
        days === 0 ? null : h("small", null, days === 1 ? "Mañana" : `${dayOf(next[0].d)} · faltan ${days} días`)),
      days === 0 ? waLink("Saludar", `*LBDP NEWS* 🧨\n\n🎂 ¡Hoy ${many ? "cumplen" : "cumple"} años ${names}! ¡Feliz cumple!`, "btn small") : null);
  }

  function card(n) {
    const author = S.members.find((m) => m.id === n.author_id);
    const count = h("span", { class: "nw-count" }, `1/${n.photos.length}`);
    return h("article", { class: "nw", id: "news-" + n.id },
      n.photos.length ? h("div", { class: "nw-media" },
        h("div", { class: "nw-strip", onscroll: (e) => { count.textContent = `${Math.round(e.target.scrollLeft / e.target.clientWidth) + 1}/${n.photos.length}`; } },
          n.photos.map((p, i) => h("button", { class: "nw-ph", "aria-label": `Ver foto ${i + 1} de ${n.photos.length}`, onclick: () => lightbox(n, i) },
            urlOf(p) ? h("img", { src: urlOf(p), alt: "", loading: "lazy" }) : null))),
        n.photos.length > 1 ? count : null) : null,
      h("div", { class: "nw-body" },
        h("div", { class: "nw-date" }, dayOf(n.happened_on), n.published ? null : h("span", { class: "pill tbd" }, "BORRADOR"),
          canEdit(n) && isLive(n) ? h("span", null, "· se ve hasta el " + endsAt(n).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "numeric" })) : null),
        h("h4", null, n.title),
        n.body ? h("p", null, n.body) : null,
        author ? h("div", { class: "nw-by" }, avatar(author.id, 24), "Subida por " + (isMine(n) ? "vos" : author.name)) : null,
        canEdit(n) ? h("div", { class: "nw-actions" },
          isLive(n) ? h("button", { class: "btn small", onclick: () => shareSheet(n) }, "Mandar por WhatsApp")
            : n.published ? h("button", { class: "btn ghost small", onclick: () => again(n) }, "Mostrar otra semana")
            : h("button", { class: "btn small", onclick: () => publish(n) }, "Publicar"),
          h("button", { class: "icon-btn", "aria-label": "Editar noticia", onclick: () => compose(n) }, icon("pencil", 18)),
          h("button", { class: "icon-btn", "aria-label": "Borrar noticia", onclick: () => remove(n) }, icon("trash", 18))) : null));
  }

  function lightbox(n, start) {
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => { bg.remove(); document.removeEventListener("keydown", onKey); };
    const strip = h("div", { class: "nw-lb-strip", onclick: (e) => { if (e.target.tagName !== "IMG") close(); } },
      n.photos.map((p) => h("div", null, h("img", { src: urlOf(p), alt: "" }))));
    const bg = h("div", { class: "nw-lb", role: "dialog", "aria-label": n.title }, strip,
      h("button", { class: "nw-lb-x", "aria-label": "Cerrar", onclick: close }, "×"));
    document.body.append(bg);
    document.addEventListener("keydown", onKey);
    strip.scrollLeft = strip.clientWidth * start;
  }

  // ---------- Publicar / editar ----------
  async function shrink(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
    bmp.close?.();
    const blob = await new Promise((res) => cv.toBlob(res, "image/jpeg", 0.82));
    if (!blob) throw new Error("No se pudo procesar la foto");
    return blob;
  }

  function compose(n = null) {
    let photos = (n?.photos || []).map((path) => ({ path, src: urlOf(path) })), busy = false;
    const title = h("input", { class: "input", placeholder: "Título", maxlength: "120", "aria-label": "Título", value: n?.title ?? "" });
    const body = h("textarea", { class: "input", rows: "5", maxlength: "4000", placeholder: "¿Qué pasó?", "aria-label": "Texto", value: n?.body ?? "" });
    const date = h("input", { class: "input", type: "date", "aria-label": "Fecha", max: today(), value: n?.happened_on ?? today() });
    const file = h("input", { type: "file", accept: "image/*", multiple: true, style: "display:none", onchange: async () => {
      const files = [...file.files]; file.value = "";
      if (photos.length + files.length > MAX_PHOTOS) toast(`Máximo ${MAX_PHOTOS} fotos por noticia`, true);
      for (const f of files.slice(0, MAX_PHOTOS - photos.length)) {
        try { const blob = await shrink(f); photos.push({ blob, src: URL.createObjectURL(blob) }); draw(); }
        catch (e) { fail(e, "No pude leer una de las fotos"); }
      }
    } });
    const grid = h("div", { class: "nw-pick" });
    function draw() {
      grid.replaceChildren(...photos.map((p, i) => h("div", { class: "nw-thumb" }, h("img", { src: p.src, alt: "" }),
        h("button", { type: "button", "aria-label": `Sacar foto ${i + 1}`, onclick: () => { if (!busy) { photos.splice(i, 1); draw(); } } }, "×"))),
        ...(photos.length < MAX_PHOTOS ? [h("button", { type: "button", class: "nw-add", onclick: () => !busy && file.click() }, icon("camera", 24), "Fotos")] : []));
    }
    const close = () => { photos.forEach((p) => p.blob && URL.revokeObjectURL(p.src)); bg.remove(); };
    const dirty = () => title.value.trim() !== (n?.title ?? "") || body.value.trim() !== (n?.body ?? "") || photos.some((p) => p.blob);
    const tryClose = async () => { if (!busy && (!dirty() || await confirmModal("¿Salir sin guardar?", "Se pierde lo que cargaste.", "Salir", true))) close(); };

    async function save(published) {
      if (busy) return;
      if (!title.value.trim()) { title.focus(); return toast("Ponele un título", true); }
      if (!date.value) return toast("Elegí la fecha", true);
      busy = true; btns.forEach((b) => (b.disabled = true));
      const uploaded = [];
      try {
        toast("Guardando…", false, true);
        for (const p of photos) {
          if (p.path) continue;
          const path = `${S.me.member_id}/${crypto.randomUUID()}.jpg`; // cada uno sube a su carpeta
          const up = await sb.storage.from("news").upload(path, p.blob, { contentType: "image/jpeg", cacheControl: "31536000" });
          if (up.error) throw up.error;
          p.path = path; uploaded.push(p);
        }
        const row = { title: title.value.trim(), body: body.value.trim() || null, happened_on: date.value, photos: photos.map((p) => p.path), published };
        const q = n ? sb.from("news").update(row).eq("id", n.id) : sb.from("news").insert(row);
        const { data, error } = await q.select().single();
        if (error) throw error;
        const gone = (n?.photos || []).filter((p) => !row.photos.includes(p));
        if (gone.length) sb.storage.from("news").remove(gone).catch(() => {});
        close();
        await load();
        archive = data.published && !isLive(data); year = Number(data.happened_on.slice(0, 4)); render();
        toast(published ? "¡Publicada!" : "Borrador guardado");
      } catch (e) {
        // si falló, no dejar fotos sueltas: se vuelven a subir en el próximo intento
        if (uploaded.length) sb.storage.from("news").remove(uploaded.map((p) => p.path)).catch(() => {});
        uploaded.forEach((p) => delete p.path);
        busy = false; btns.forEach((b) => (b.disabled = false));
        fail(e, "No se pudo guardar. Probá de nuevo.");
      }
    }
    const btns = [
      h("button", { class: "btn ghost", onclick: () => save(false) }, n?.published ? "Pasar a borrador" : "Guardar borrador"),
      h("button", { class: "btn", onclick: () => save(true) }, n?.published ? "Guardar" : "Publicar"),
    ];
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && tryClose() },
      h("div", { class: "modal nw-form" }, h("h4", null, n ? "Editar noticia" : "Nueva noticia"), grid, file, title, body, date,
        h("div", { class: "actions" }, btns),
        h("button", { class: "btn ghost block", onclick: tryClose }, "Cancelar")));
    draw();
    document.body.append(bg);
  }

  async function publish(n) {
    const { error } = await sb.from("news").update({ published: true }).eq("id", n.id);
    if (error) return fail(error, "No se pudo publicar");
    await load(); render(); toast("¡Publicada!");
  }
  async function again(n) {
    const { error } = await sb.from("news").update({ published_at: new Date().toISOString() }).eq("id", n.id);
    if (error) return fail(error, "No se pudo volver a mostrar");
    archive = false; await load(); render(); toast("Se ve una semana más");
  }
  async function remove(n) {
    if (!await confirmModal("Borrar noticia", `Se borra "${n.title}" con sus fotos. No se puede deshacer.`, "Borrar", true)) return;
    const { error } = await sb.from("news").delete().eq("id", n.id);
    if (error) return fail(error, "No se pudo borrar");
    if (n.photos.length) sb.storage.from("news").remove(n.photos).catch(() => {});
    await load(); render(); toast("Noticia borrada");
  }

  // ---------- WhatsApp ----------
  const waText = (n) => [`*LBDP NEWS* 🧨`, `*${n.title}*`, n.body, linkTo(n)].filter(Boolean).join("\n\n");
  function shareSheet(n) {
    const text = waText(n);
    const close = () => bg.remove();
    const withPhotos = h("button", { class: "btn block", disabled: true }, "Preparando fotos…");
    const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && close() },
      h("div", { class: "modal nw-share" }, h("h4", null, "Mandar por WhatsApp"),
        h("p", null, "Se abre WhatsApp con la noticia lista: elegís el grupo y mandás."),
        n.photos.length ? withPhotos : null,
        h("a", { class: "btn block" + (n.photos.length ? " ghost" : ""), href: "https://wa.me/?text=" + encodeURIComponent(text), target: "_blank", rel: "noopener", onclick: () => setTimeout(close, 300) }, n.photos.length ? "Mandar solo texto y link" : "Abrir WhatsApp"),
        h("button", { class: "btn ghost block", onclick: close }, "Ahora no")));
    document.body.append(bg);
    // Las fotos se bajan antes: el celu solo deja compartir justo después de tocar el botón
    if (n.photos.length) (async () => {
      try {
        await sign(n.photos);
        const files = await Promise.all(n.photos.map(async (p, i) => {
          const r = await fetch(urlOf(p)); if (!r.ok) throw new Error("foto " + r.status);
          return new File([await r.blob()], `lbdp-news-${n.id}-${i + 1}.jpg`, { type: "image/jpeg" });
        }));
        if (!navigator.canShare?.({ files, text })) return withPhotos.remove();
        withPhotos.disabled = false; withPhotos.textContent = "Mandar con fotos";
        withPhotos.addEventListener("click", async () => {
          try { await navigator.share({ files, text }); close(); }
          catch (e) { if (e.name !== "AbortError") fail(e, "No se pudo compartir. Probá con texto y link."); }
        });
      } catch (e) { console.error(e); withPhotos.remove(); }
    })();
  }

  // Link directo (?news…): se usa una sola vez al entrar
  function open(param) {
    if (/^\d+$/.test(param)) target = Number(param);
    else if (param === "nueva") compose();
  }

  return { load, view, open };
}
