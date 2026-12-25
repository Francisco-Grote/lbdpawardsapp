// ---------------------------------------------------------------------------
// Fiestas: saludo arriba de las noticias. Sale solo según la fecha de Argentina, todos los años.
//  - Para verlo antes: ?news&fiesta=01-01 (MM-DD)
// ---------------------------------------------------------------------------
const FIESTAS = {
  "12-24": { cls: "navidad", emoji: "🎄", title: () => "¡Feliz Nochebuena!", text: "Hoy se brinda. Salud, Banda del Petardo 🥂" },
  "12-25": { cls: "navidad", emoji: "🎄", title: () => "¡Feliz Navidad!", text: "Felicidades a toda La Banda Del Petardo 🧨" },
  "12-31": { cls: "anio", emoji: "🥂", title: () => "¡Feliz fin de año!", text: (y) => `Últimas horas del ${y}. Nos vemos del otro lado 🧨` },
  "01-01": { cls: "anio", emoji: "🎆", title: (y) => `¡Feliz ${y}!`, text: "Feliz año nuevo a toda La Banda Del Petardo 🧨" },
};

export function createFiestas({ h, confetti, isVisible, render }) {
  const forced = new URLSearchParams(location.search).get("fiesta");
  const now = () => {
    const d = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
    // en la vista previa, enero es el del año que viene
    if (FIESTAS[forced]) return { key: forced, year: Number(d.slice(0, 4)) + (forced === "01-01" && d.slice(5) !== "01-01" ? 1 : 0) };
    return { key: d.slice(5), year: Number(d.slice(0, 4)) };
  };
  let last = now().key, thrown = null;

  function card() {
    const { key, year } = now(), f = FIESTAS[key];
    if (!f) return null;
    if (thrown !== key) { // papelitos una sola vez por fiesta
      thrown = key;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) setTimeout(confetti, 250);
    }
    return h("div", { class: "fiesta " + f.cls },
      Array.from({ length: 9 }, () => h("i", { "aria-hidden": "true" })),
      h("span", { class: "fiesta-e", "aria-hidden": "true" }, f.emoji),
      h("div", null, h("b", null, f.title(year)), h("small", null, typeof f.text === "function" ? f.text(year) : f.text)));
  }
  // Si la app está abierta a las 00:00, cambia sola
  setInterval(() => { const k = now().key; if (k !== last) { last = k; if (isVisible()) render(); } }, 5000);
  return { card };
}
