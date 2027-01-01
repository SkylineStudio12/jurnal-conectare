// Jurnal: widget Scriptable. Nu contine tokenul: se cere la prima rulare si ramane in Keychain.
// Burned = doar activitatea, de la 0. Left = repaus (din profil) + Burned - Consumed, calculat de server.
// Pasii vin din Shortcuts: actiunea "Run Script" cu parametru Dictionary { days, energy } sau { steps, distance_km }.
// days: cate un rand pe zi, "2026-12-30 9.67 km"; se pastreaza ultimele 7 zile, deci o zi ratata se completeaza la urmatoarea rulare.
// energy: la fel, cu Active Energy din Health, "2026-12-30 190 kcal". Optional: fara el, serverul estimeaza din distanta.
const URL_API = "https://iclkpjfryfslkquhlebm.supabase.co/functions/v1/mcp/widget/today";
const KEY = "jurnal_widget_token";
const fm = FileManager.local();
const FILE = fm.joinPath(fm.documentsDirectory(), "jurnal-widget.json");

const readStore = () => { try { return JSON.parse(fm.readString(FILE)); } catch (e) { return {}; } };
const store = Object.assign({ activity: {}, last: null }, fm.fileExists(FILE) ? readStore() : {});
const save = () => fm.writeString(FILE, JSON.stringify(store));
const dayKey = (d) => { const f = new DateFormatter(); f.locale = "en_US_POSIX"; f.dateFormat = "yyyy-MM-dd"; return f.string(d); };
const today = dayKey(new Date());

// "12.851", "9,67 km" sau 9.67 -> numar
function toNumber(v, integer) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  let s = String(v == null ? "" : v).replace(/[^\d.,]/g, "");
  if (!s) return null;
  if (integer) s = s.replace(/[.,]\d{1,2}$/, "").replace(/[.,]/g, "");
  else s = s.replace(/[.,](?=.*[.,])/g, "").replace(",", ".");
  const n = Number(s);
  return isFinite(n) ? n : null;
}

// Randuri "data valoare" -> { zi: km } sau { zi: kcal }. Mai multe randuri pe aceeasi zi se aduna. Ziua a 8-a in urma e doar partiala in Health, deci cade.
function readDays(v) {
  const days = {}, min = dayKey(new Date(Date.now() - 6 * 86400000));
  for (const line of (Array.isArray(v) ? v : [v]).join("\n").split("\n")) {
    const m = line.match(/^\s*(\d{4})(-\d\d-\d\d)(?:T\S*)?(.*)$/);
    if (!m) continue;
    const day = (m[1] > "2400" ? m[1] - 543 : m[1]) + m[2]; // calendarul thailandez
    let n = toNumber(m[3], false);
    if (/\d\s*m\s*$/.test(m[3])) n = n / 1000;   // metri
    if (/kJ\s*$/i.test(m[3])) n = n / 4.184;
    if (n && day >= min && day <= today) days[day] = (days[day] || 0) + n;
  }
  return days;
}

function saveActivity(input) {
  let p = input;
  if (typeof p === "string") { try { p = JSON.parse(p); } catch (e) { return false; } }
  if (!p || typeof p !== "object") return false;
  const days = p.days == null ? {} : readDays(p.days), energy = p.energy == null ? {} : readDays(p.energy);
  for (const k of Object.keys(days)) store.activity[k] = Object.assign({}, store.activity[k], { distance_km: Math.round(days[k] * 100) / 100 });
  const steps = toNumber(p.steps, true);
  let km = toNumber(p.distance_km, false);
  if (km > 200) km = km / 1000; // Shortcuts a trimis metri
  if (!steps && !km && !Object.keys(days).length && !Object.keys(energy).length) return false; // 0 inseamna de obicei ca Health nu a dat acces
  const day = {};
  if (steps) day.steps = Math.round(steps);
  if (km) day.distance_km = Math.round(km * 100) / 100;
  if (steps || km) store.activity[today] = day;
  for (const k of Object.keys(energy)) store.activity[k] = Object.assign({}, store.activity[k], { active_kcal: Math.round(energy[k]) });
  const min = dayKey(new Date(Date.now() - 8 * 86400000));
  for (const k of Object.keys(store.activity)) if (k < min) delete store.activity[k];
  save();
  return true;
}

async function askToken() {
  const a = new Alert();
  a.title = "Food journal token";
  a.message = "Paste the token you created on the account page. It stays in the Keychain on this phone.";
  a.addSecureTextField("jw_...");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  if ((await a.presentAlert()) === -1) return;
  const t = a.textFieldValue(0).trim();
  if (/^jw_[A-Za-z0-9_-]{43}$/.test(t)) return Keychain.set(KEY, t);
  const e = new Alert(); e.title = "The token is incomplete"; e.message = "Copy it again from the account page."; e.addAction("OK"); await e.presentAlert();
}

async function getData() {
  if (!Keychain.contains(KEY)) return { error: "Run the script in Scriptable to add your token." };
  try {
    const r = new Request(URL_API);
    r.method = "POST"; r.timeoutInterval = 15;
    r.headers = { Authorization: "Bearer " + Keychain.get(KEY), "Content-Type": "application/json" };
    r.body = JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, activity: store.activity });
    const j = await r.loadJSON(), code = r.response.statusCode;
    if (code === 200) { store.last = { at: Date.now(), data: j }; save(); return { data: j }; }
    if (code === 401) { Keychain.remove(KEY); store.last = null; save(); return { error: "Token revoked or incorrect. Run the script to add a new one." }; }
    if (code === 400) return { error: "The journal rejected the data. Check the steps sent by Shortcuts." };
  } catch (e) { console.error(String(e)); }
  if (store.last) return { data: store.last.data, old: new Date(store.last.at) }; // fara internet: ultimele cifre, cu ora lor
  return { error: "The journal is not responding. Try again later." };
}

const nr = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const C = { top: "#43602a", bottom: "#20211c", track: "#4b5c30", from: [126, 214, 60], to: [199, 247, 112], text: "#ffffff", label: "#aab59f" };

// Inelul: cat a mai ramas. Plin dimineata, gol cand consumul ajunge la repaus + activitate.
function drawRing(g, cx, cy, r, width, part) {
  const dot = (a, size, color) => { g.setFillColor(color); g.fillEllipse(new Rect(cx + r * Math.sin(a) - size / 2, cy - r * Math.cos(a) - size / 2, size, size)); };
  const steps = Math.ceil(r * 6), end = Math.round(steps * Math.max(0, Math.min(1, part)));
  for (let i = 0; i < steps; i++) dot((i / steps) * 2 * Math.PI, width, new Color(C.track));
  if (!end) return;
  const hex = (n) => Math.round(n).toString(16).padStart(2, "0");
  for (let i = 0; i <= end; i++) dot((i / steps) * 2 * Math.PI, width, new Color("#" + C.from.map((c, k) => hex(c + (C.to[k] - c) * (i / end))).join("")));
  if (part < 1) dot((end / steps) * 2 * Math.PI, width * 0.6, new Color(C.bottom));
}

function drawFork(g, cx, y, h) {
  const p = new Path(), bar = (x, top, w, height) => p.addRoundedRect(new Rect(x, top, w, height), w / 2, Math.min(w, height) / 2), u = h / 14;
  for (const x of [-6, -3.7, -1.4]) bar(cx + x * u, y, 1.4 * u, 5.5 * u);   // furculita
  p.addRoundedRect(new Rect(cx - 6 * u, y + 4 * u, 6 * u, 2.6 * u), 1.3 * u, 1.3 * u); bar(cx - 3.9 * u, y + 5 * u, 1.8 * u, 9 * u);
  p.addRoundedRect(new Rect(cx + 2.4 * u, y, 3.2 * u, 8.4 * u), 1.6 * u, 2.6 * u); bar(cx + 3.8 * u, y + 5 * u, 1.8 * u, 9 * u);   // cutit
  g.addPath(p); g.setFillColor(new Color("#8fd957")); g.fillPath();
}

function draw(res, wide) {
  const W = wide ? 340 : 160, H = 160, g = new DrawContext(), d = res.data;
  g.size = new Size(W, H); g.opaque = false; g.respectScreenScale = true; g.setTextAlignedCenter();
  const text = (t, cx, y, w, size, color, bold) => { g.setFont(bold ? Font.boldSystemFont(size) : Font.mediumSystemFont(size)); g.setTextColor(new Color(color)); g.drawTextInRect(t, new Rect(cx - w / 2, y, w, size * 1.3)); };
  const cx = wide ? 82 : 80, cy = wide ? 80 : 59, r = wide ? 60 : 47;
  const burned = d.active_kcal, left = d.left_kcal;
  drawRing(g, cx, cy, r, wide ? 10 : 8, left == null ? 0 : left / (d.rest_kcal + burned));
  drawFork(g, cx, cy - (wide ? 40 : 32), wide ? 18 : 14);
  text(left == null ? "–" : nr(Math.abs(left)), cx, cy - (wide ? 17 : 14), r * 1.75, wide ? 30 : 23, C.text, true);
  let label = left < 0 ? "OVER" : "LEFT";
  if (res.old) { const f = new DateFormatter(); f.locale = "en_US_POSIX"; f.dateFormat = d.date === today ? "HH:mm" : "MMM d"; label += " · " + f.string(res.old).toUpperCase(); }
  text(label, cx, cy + (wide ? 20 : 15), r * 1.7, wide ? 11 : 10, res.old ? "#f2c94c" : C.text);

  const stats = [["CONSUMED", nr(d.eaten_kcal)], ["BURNED", burned == null ? "no profile" : nr(burned)]];
  const line = (x, y, w, h) => { g.setFillColor(new Color("#ffffff", 0.14)); g.fillRect(new Rect(x, y, w, h)); };
  if (wide) stats.forEach(([l, v], i) => { const y = 23 + i * 68; text(l, 246, y, 170, 12, C.label); text(v, 246, y + 14, 170, 24, C.text, true); if (i) line(196, 80, 100, 1); });
  else stats.forEach(([l, v], i) => { const x = 44 + i * 72; text(l, x, 117, 72, 10, C.label); text(v, x, 129, 72, burned == null && i ? 12 : 15, C.text, true); if (i) line(80, 120, 1, 26); });
  return g.getImage();
}

function build(res, family) {
  const w = new ListWidget(), bg = new LinearGradient();
  bg.colors = [new Color(C.top), new Color(C.bottom), new Color(C.bottom)]; bg.locations = [0, 0.6, 1]; bg.startPoint = new Point(0.7, 0); bg.endPoint = new Point(0.4, 1);
  w.backgroundGradient = bg;
  w.refreshAfterDate = new Date(Date.now() + 30 * 60000); // iOS decide momentul exact
  if (res.error) { const t = w.addText(res.error); t.font = Font.mediumSystemFont(13); t.textColor = Color.white(); t.minimumScaleFactor = 0.7; return w; }
  w.setPadding(0, 0, 0, 0);
  const img = w.addImage(draw(res, family === "medium")); img.applyFittingContentMode(); img.centerAlignImage();
  return w;
}

if (args.shortcutParameter != null) {
  // Din Shortcuts: salveaza si trimite imediat, fara nimic pe ecran. Daca trimiterea nu reuseste, o face widgetul la urmatoarea actualizare
  if (saveActivity(args.shortcutParameter)) { try { await getData(); } catch (e) { console.error(String(e)); } }
} else {
  if (config.runsInApp && !Keychain.contains(KEY)) await askToken();
  const widget = build(await getData(), config.widgetFamily || "small");
  if (config.runsInApp) await widget.presentSmall(); // previzualizare in aplicatie
  Script.setWidget(widget);
}
Script.complete();
