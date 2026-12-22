// Notificaciones push de LBDP. Se despliega sin verify_jwt porque valida acá adentro:
//  key       → clave pública (para suscribirse)
//  test      → al que llama, a sus propios celulares
//  week      → a todos: "entrá a ver las noticias de esta semana" (solo admin)
//  birthdays → la llama la base todos los días, con x-cron-secret
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const APP = "https://francisco-grote.github.io/lbdpawardsapp/";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "https://francisco-grote.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function config() {
  const read = async () => {
    const { data, error } = await db.from("push_config").select("*").eq("id", 1).single();
    if (error) throw error;
    return data;
  };
  const c = await read();
  if (c.public_key) return c;
  const k = webpush.generateVAPIDKeys();
  // "is null": si dos llamadas llegan juntas, queda una sola clave
  await db.from("push_config").update({ public_key: k.publicKey, private_key: k.privateKey }).eq("id", 1).is("public_key", null);
  return await read();
}

type Msg = { title: string; body: string; url: string; tag: string };
type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string };
async function send(cfg: { public_key: string; private_key: string }, subs: Sub[], msg: (s: Sub) => Msg) {
  const people = new Set<string>();
  let failed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg(s)),
        { vapidDetails: { subject: APP, publicKey: cfg.public_key, privateKey: cfg.private_key }, TTL: 86400, urgency: "high", timeout: 10000 });
      people.add(s.user_id);
    } catch (e) {
      failed++;
      const code = (e as { statusCode?: number }).statusCode;
      console.error("push", code, new URL(s.endpoint).host, String(e));
      if (code === 404 || code === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint); // celu desuscripto
    }
  }));
  return { people: people.size, failed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const { action } = await req.json().catch(() => ({}));
    const cfg = await config();
    if (action === "key") return json({ key: cfg.public_key });

    if (action === "birthdays") {
      if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "No autorizado" }, 401);
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).slice(5);
      const [m, p, s] = await Promise.all([
        db.from("members").select("id, name").eq("active", true).eq("birthday", today),
        db.from("profiles").select("user_id, member_id"), db.from("push_subs").select("*")]);
      if (m.error || p.error || s.error) throw m.error || p.error || s.error;
      if (!m.data.length) return json({ people: 0 });
      const memberOf = new Map(p.data.map((x) => [x.user_id, x.member_id]));
      const names = m.data.map((x) => x.name).join(" y ");
      return json(await send(cfg, s.data, (sub) => m.data.some((x) => x.id === memberOf.get(sub.user_id))
        ? { title: "🎂 ¡Feliz cumple!", body: "Te saluda toda La Banda Del Petardo 🧨", url: APP + "?news", tag: "cumple" }
        : { title: `🎂 Hoy ${m.data.length > 1 ? "cumplen" : "cumple"} ${names}`, body: "Entrá y mandale un saludo", url: APP + "?news", tag: "cumple" }));
    }

    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: "No autorizado" }, 401);
    const me = await db.from("profiles").select("is_admin").eq("user_id", user.id).maybeSingle();
    if (!me.data) return json({ error: "No autorizado" }, 403);

    if (action === "test") {
      const s = await db.from("push_subs").select("*").eq("user_id", user.id);
      if (s.error) throw s.error;
      return json(await send(cfg, s.data, () => ({ title: "LBDP NEWS 🧨", body: "¡Listo! Acá te van a llegar las noticias y los cumples.", url: APP + "?news", tag: "prueba" })));
    }
    if (action === "week") {
      if (!me.data.is_admin) return json({ error: "No autorizado" }, 403);
      const s = await db.from("push_subs").select("*");
      if (s.error) throw s.error;
      return json(await send(cfg, s.data, () => ({ title: "LBDP NEWS 🧨", body: "Entrá a la app para ver las noticias de esta semana", url: APP + "?news", tag: "news" })));
    }
    return json({ error: "Acción desconocida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Error interno" }, 500);
  }
});
