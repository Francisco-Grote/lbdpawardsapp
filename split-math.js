// Cuentas de Gastos, sin pantalla. Todo en centavos enteros para que no se pierda ni un peso.
export const CURRENCIES = { ARS: "$", USD: "US$", BRL: "R$", EUR: "€", UYU: "$U", CLP: "CLP$" };

// "12.500,50" · "12500.5" · "1.500" (mil quinientos) → centavos; null si no es un número
export function parseMoney(text) {
  let s = String(text ?? "").replace(/[^\d.,-]/g, "");
  if (!/\d/.test(s) || s.includes("-")) return null;
  const c = s.lastIndexOf(","), d = s.lastIndexOf(".");
  let dec = -1;
  if (c >= 0 && d >= 0) dec = Math.max(c, d);
  else if (c >= 0) dec = s.indexOf(",") === c ? c : -1;
  else if (d >= 0 && s.indexOf(".") === d && s.length - d - 1 !== 3) dec = d;
  const int = (dec < 0 ? s : s.slice(0, dec)).replace(/\D/g, ""), frac = dec < 0 ? "" : s.slice(dec + 1).replace(/\D/g, "");
  if (frac.length > 2) return null;
  const n = Number(int || 0) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(n) ? n : null;
}
export function fmtMoney(cents, cur) {
  const v = Math.abs(cents) / 100;
  return `${CURRENCIES[cur] || cur} ${v.toLocaleString("es-AR", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
// Para volver a escribirlo en un campo
export const toInput = (cents) => cents % 100 ? (cents / 100).toFixed(2).replace(".", ",") : String(cents / 100);

// Reparte el total según pesos; los centavos que sobran van a los que quedaron con el resto más grande
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return null;
  const raw = weights.map((w) => total * w / sum), out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - out[i], i]).filter(([, i]) => weights[i] > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length][1]]++;
  return out;
}

// Saldo de cada uno por moneda: positivo = le deben, negativo = debe
export function balances(expenses) {
  const out = {};
  for (const e of expenses) {
    const m = (out[e.currency] ||= new Map());
    m.set(e.paid_by, (m.get(e.paid_by) || 0) + e.cents);
    for (const s of e.shares) m.set(s.member_id, (m.get(s.member_id) || 0) - s.cents);
  }
  return out;
}
// Menos transferencias posibles: el que más debe le paga al que más le deben
export function transfers(net) {
  const debt = [], cred = [];
  for (const [id, v] of net) if (v < 0) debt.push({ id, v: -v }); else if (v > 0) cred.push({ id, v });
  const out = [], by = (a, b) => b.v - a.v || a.id - b.id;
  while (debt.length && cred.length) {
    debt.sort(by); cred.sort(by);
    // Si hay un par que se cancela justo, primero ese
    let d = debt[0], c = cred[0];
    for (const x of debt) { const y = cred.find((k) => k.v === x.v); if (y) { d = x; c = y; break; } }
    const cents = Math.min(d.v, c.v);
    out.push({ from: d.id, to: c.id, cents });
    d.v -= cents; c.v -= cents;
    if (!d.v) debt.splice(debt.indexOf(d), 1);
    if (!c.v) cred.splice(cred.indexOf(c), 1);
  }
  return out;
}
