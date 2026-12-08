/* The grocery app (/grocery/): the family's shared grocery list, for shopping with.
 * docs/grocery-app.md has the whole story.
 *
 * It's the same list the hub page and every screen show (/api/grocery, worker/grocery.js),
 * made for the store: it never rotates away, keeps the screen on, files items under the
 * store's sections, and works without a signal.
 *
 * Sync model: every change is saved on the phone first (localStorage) and sent with the
 * next sync, a second or so later. Each item carries updatedAt; the hub keeps the newer
 * edit. While the app is open it reads the list every 20 seconds, so what someone adds at
 * home shows up in the store.
 */
(() => {
  "use strict";

  const KEY = "hub-grocery";               // localStorage. Don't rename: it holds unsent changes.
  const API = "/api/grocery";
  const READ_EVERY_MS = 20 * 1000;
  const SEND_AFTER_MS = 1200;              // a few quick taps go as one write
  const SETTLE_MS = 900;                   // a checked item stays put this long before moving to the cart

  // ── Store sections, in the order a store is usually walked ─────────────────────
  // Names are matched from the last word back ("chocolate milk" is milk), phrases
  // first ("peanut butter" is pantry). Anyone can refile an item; the phone
  // remembers it for next time.
  const SECTIONS = [
    ["Produce", "apple banana orange lemon lime avocado tomato potato onion garlic lettuce spinach kale carrot celery cucumber pepper jalapeno broccoli cauliflower zucchini squash mushroom berry strawberry blueberry raspberry blackberry grape melon watermelon cantaloupe pineapple mango peach pear plum cherry cilantro parsley basil mint ginger salad cabbage corn asparagus fruit veggie vegetable kiwi pomegranate radish beet scallion shallot leek arugula sprout clementine grapefruit nectarine herb|green bean|sweet potato|bell pepper|green onion|romaine heart"],
    ["Bakery", "bread bagel bun roll tortilla muffin croissant baguette pita naan cake donut doughnut pie brioche loaf sourdough|english muffin|hamburger bun|hot dog bun"],
    ["Meat & seafood", "chicken beef steak pork bacon sausage turkey ham salmon shrimp fish cod tilapia lamb brisket rib meatball chorizo crab lobster scallop|ground beef|ground turkey|hot dog|chicken breast|chicken thigh"],
    ["Deli", "deli salami prosciutto pepperoni hummus|lunch meat|rotisserie chicken|sliced turkey"],
    ["Dairy & eggs", "milk egg cheese butter yogurt cream creamer cheddar mozzarella parmesan kefir ricotta feta|sour cream|cream cheese|half and half|cottage cheese|whipped cream|heavy cream"],
    ["Frozen", "popsicle waffle|ice cream|frozen pizza|frozen vegetable|frozen fruit|tater tot"],
    ["Pantry", "rice pasta spaghetti noodle flour sugar salt oil vinegar sauce salsa ketchup mustard mayo mayonnaise jelly jam honey syrup cereal oatmeal oat bean soup broth stock spice cinnamon vanilla tuna lentil quinoa seasoning dressing taco|peanut butter|black pepper|baking soda|baking powder|tomato sauce|tomato paste|olive oil|maple syrup|canned tomato|chicken broth|chicken stock|refried bean"],
    ["Snacks", "chip cracker cookie pretzel popcorn nut almond cashew peanut candy chocolate goldfish jerky|granola bar|trail mix|fruit snack"],
    ["Drinks", "water soda juice coffee tea beer wine seltzer lemonade gatorade kombucha coke sprite|sparkling water|la croix"],
    ["Household", "towel tissue napkin detergent soap sponge foil bag battery bleach cleaner wipe candle ziploc|paper towel|toilet paper|trash bag|aluminum foil|plastic wrap|light bulb|dish soap|dishwasher pod|laundry detergent"],
    ["Health & beauty", "shampoo conditioner toothpaste toothbrush deodorant lotion sunscreen razor floss vitamin medicine tylenol advil ibuprofen bandaid|band aid|q tip|cotton ball|contact solution"],
    ["Baby", "diaper formula|baby food|baby wipe"],
    ["Pets", "kibble litter|dog food|cat food|dog treat|cat treat|pet food"],
  ];
  const OTHER = "Other";
  const SECTION_NAMES = SECTIONS.map(s => s[0]).concat(OTHER);
  const WORDS = {}, PHRASES = [];
  for (const [name, spec] of SECTIONS) {
    const [words, ...phrases] = spec.split("|");
    for (const w of words.split(" ")) if (w) WORDS[w] = name;
    for (const p of phrases) PHRASES.push([p, name]);
  }
  PHRASES.sort((a, b) => b[0].length - a[0].length);
  const PHRASE_WORDS = {};
  for (const [p] of PHRASES) for (const w of p.split(" ")) PHRASE_WORDS[w] = true;

  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 60);
  const singular = w => [w, w.replace(/ies$/, "y"), w.replace(/es$/, ""), w.replace(/s$/, "")];

  function guessSection(name) {
    const n = norm(name);
    if (state.learned[n]) return state.learned[n];
    if (/\bfrozen\b/.test(n)) return "Frozen";
    // Each word in the form the lists use: "green beans" → "green bean".
    const listed = s => WORDS[s] || PHRASE_WORDS[s];
    const sing = n.split(" ").map(w => singular(w).find(listed) || w).join(" ");
    for (const [p, sec] of PHRASES) if ((" " + sing + " ").indexOf(" " + p + " ") >= 0) return sec;
    const words = n.split(" ");
    for (let i = words.length - 1; i >= 0; i--) {
      for (const s of singular(words[i])) if (WORDS[s]) return WORDS[s];
    }
    return OTHER;
  }
  const sectionOf = item => item.section || guessSection(item.name);

  // ── State ──────────────────────────────────────────────────────────────────────
  const blank = () => ({
    items: [],        // the list as the hub last sent it
    pend: {},         // id → item changed on this phone, not yet confirmed
    gone: {},         // id → true: deleted on this phone, not yet confirmed
    me: null,         // the signed-in family member, from the hub
    members: [],      // [{ id, name }], for "added by"
    learned: {},      // name → section this phone filed it under
    history: {},      // name → { name, n, at }: what's been bought, for "buy again"
    store: "",        // the store chip that's on ("" = every store)
    wake: true,       // keep the screen on while the app is open
    cartOpen: true,
    lastSync: 0,
  });
  let state = load();
  const sync = { status: "idle", busy: false, again: false, timer: null };
  const ui = { settling: {}, offlineReady: false, editing: null, toastTimer: null, undo: null };

  function load() {
    try { const raw = localStorage.getItem(KEY); return raw ? Object.assign(blank(), JSON.parse(raw)) : blank(); }
    catch { return blank(); }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode / full */ } }

  const $ = sel => document.querySelector(sel);
  const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const newId = () => "g" + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const ago = ts => {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };
  const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  const CHECK = svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>');
  const DOTS = svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>');

  // ── The list: the hub's copy with this phone's changes on top ──────────────────
  function items() {
    const map = new Map(state.items.map(i => [i.id, i]));
    for (const p of Object.values(state.pend)) {
      const s = map.get(p.id);
      if (!s || s.updatedAt < p.updatedAt) map.set(p.id, p);
    }
    for (const id of Object.keys(state.gone)) map.delete(id);
    return [...map.values()].sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  }
  const find = id => items().find(i => i.id === id);

  function put(item) {
    state.pend[item.id] = item;
    delete state.gone[item.id];          // an undone removal
    save();
    render();
    sendSoon();
  }
  function change(item, fields) {
    put(Object.assign({}, item, fields, { updatedAt: Math.max(Date.now(), (item.updatedAt || 0) + 1) }));
  }
  function remove(ids) {
    for (const id of ids) { state.gone[id] = true; delete state.pend[id]; }
    save();
    render();
    sendSoon();
  }

  /** "2 avocados", "avocados x2", "avocados ×2" → { name, quantity }. */
  function parseAdd(text) {
    let name = text.replace(/\s+/g, " ").trim(), quantity = 1, m;
    if ((m = name.match(/^(\d{1,2})\s*[x×]?\s+(.+)$/i))) { quantity = +m[1]; name = m[2]; }
    else if ((m = name.match(/^(.+?)\s*[x×]\s*(\d{1,2})$/i))) { name = m[1]; quantity = +m[2]; }
    return { name: name.slice(0, 80), quantity: Math.min(99, Math.max(1, quantity)) };
  }

  function add(text) {
    const { name, quantity } = parseAdd(text);
    if (!name) return;
    const key = norm(name);
    const already = items().find(i => !i.done && norm(i.name) === key);
    if (already) {
      change(already, { quantity: Math.min(99, (already.quantity || 1) + quantity) });
      toast(`${already.name} was on the list: now ${Math.min(99, (already.quantity || 1) + quantity)}`);
      flash(already.id);
      return;
    }
    const now = Date.now();
    const item = { id: newId(), name, quantity, section: guessSection(name), done: false, addedAt: now, updatedAt: now };
    if (state.store) item.store = state.store;
    if (state.me) item.addedBy = state.me;
    put(item);
    flash(item.id);
  }

  function toggle(id) {
    const item = find(id);
    if (!item) return;
    const done = !item.done;
    if (done) {
      // Leave it where it is for a moment, so the rows under a thumb don't jump.
      ui.settling[id] = true;
      setTimeout(() => { delete ui.settling[id]; render(); }, SETTLE_MS);
      const k = norm(item.name);
      const hst = state.history[k] || { name: item.name, n: 0 };
      state.history[k] = { name: item.name, n: hst.n + 1, at: Date.now(), section: item.section || hst.section };
      trimHistory();
      toast(`${item.name}: in the cart`, () => change(find(id) || item, { done: false }));
    }
    change(item, { done });
  }

  function trimHistory() {
    const keys = Object.keys(state.history);
    if (keys.length <= 300) return;
    keys.sort((a, b) => state.history[a].at - state.history[b].at).slice(0, keys.length - 300).forEach(k => delete state.history[k]);
  }

  function doneShopping() {
    const got = items().filter(i => i.done);
    if (!got.length) return;
    remove(got.map(i => i.id));
    toast(`Cleared ${got.length} from the cart`, () => {
      const now = Date.now();
      got.forEach((i, n) => put(Object.assign({}, i, { updatedAt: now + n })));
    });
  }

  // ── Sync ───────────────────────────────────────────────────────────────────────
  function sendSoon() {
    clearTimeout(sync.timer);
    sync.timer = setTimeout(() => doSync(), SEND_AFTER_MS);
    renderSync();
  }
  const pendingCount = () => Object.keys(state.pend).length + Object.keys(state.gone).length;

  async function api(body) {
    const opts = { credentials: "same-origin", cache: "no-store", redirect: "manual", headers: {} };
    if (body) { opts.method = "POST"; opts.body = JSON.stringify(body); opts.headers["Content-Type"] = "application/json"; }
    const r = await fetch(API, opts);
    // A demo hub refuses every write and says so; show its message, not "sign in".
    if (r.status === 403 && (r.headers.get("content-type") || "").includes("json")) {
      const j = await r.json().catch(() => null);
      if (j && j.demo) throw Object.assign(new Error(j.error), { demo: true });
    }
    // Cloudflare Access redirects to its sign-in page when the session has lapsed.
    if (r.type === "opaqueredirect" || r.status === 401 || r.status === 403) throw Object.assign(new Error("auth"), { auth: true });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function doSync() {
    if (sync.busy) { sync.again = true; return; }
    if (!navigator.onLine) { sync.status = "offline"; renderSync(); return; }
    sync.busy = true; sync.status = "syncing"; renderSync();
    const upserts = Object.values(state.pend).slice(0, 100);
    const deletes = Object.keys(state.gone).slice(0, 100);
    try {
      const data = await api(upserts.length || deletes.length ? { upserts, deletes } : null);
      state.items = Array.isArray(data.items) ? data.items : [];
      // Sent and answered: forget it, unless it changed again while on its way.
      for (const u of upserts) if (state.pend[u.id] && state.pend[u.id].updatedAt === u.updatedAt) delete state.pend[u.id];
      for (const id of deletes) delete state.gone[id];
      if (data.viewer) state.me = data.viewer;
      state.lastSync = Date.now();
      sync.status = "ok";
      save();
      if (!state.members.length) loadMembers();
      if (pendingCount()) sync.again = true;
    } catch (e) {
      sync.status = e.demo ? "demo" : e.auth ? "auth" : (navigator.onLine ? "error" : "offline");
      if (e.demo) { state.pend = {}; state.gone = {}; save(); toast(e.message); }
    } finally {
      sync.busy = false;
      render();
      if (sync.again) { sync.again = false; setTimeout(doSync, 300); }
    }
  }

  /** Who's who, for "added by". /api/config.js is the hub page's config script. */
  function loadMembers() {
    fetch("/api/config.js", { credentials: "same-origin", redirect: "manual" })
      .then(r => (r.ok ? r.text() : ""))
      .then(t => {
        const m = t.match(/=\s*(\{[\s\S]*\});?\s*$/);
        const cfg = m ? JSON.parse(m[1]) : null;
        if (cfg && Array.isArray(cfg.members)) { state.members = cfg.members.map(({ id, name }) => ({ id, name })); save(); }
      })
      .catch(() => {});
  }

  function renderSync() {
    const el = $("#sync");
    const p = pendingCount();
    let txt, st = "ok";
    switch (sync.status) {
      case "syncing": txt = "Syncing"; break;
      case "ok":      txt = p ? `${p} to send` : (ui.offlineReady ? "Offline ready" : "Synced"); break;
      case "auth":    txt = "Sign in"; st = "warn"; break;
      case "demo":    txt = "Demo: read-only"; st = "warn"; break;
      case "offline": txt = p ? `${p} waiting` : "Offline"; st = p ? "warn" : "ok"; break;
      case "error":   txt = p ? `${p} waiting` : "Can't reach hub"; st = "warn"; break;
      default:        txt = p ? `${p} to send` : "";
    }
    el.textContent = txt;
    el.dataset.state = st;
    el.title = state.lastSync ? `Last synced ${ago(state.lastSync)}` : "Not synced yet";
  }

  // ── Keep the screen on ─────────────────────────────────────────────────────────
  const wake = { lock: null, supported: "wakeLock" in navigator };
  async function keepAwake() {
    if (!wake.supported) return;
    if (state.wake && !wake.lock && document.visibilityState === "visible") {
      try {
        wake.lock = await navigator.wakeLock.request("screen");
        wake.lock.addEventListener("release", () => { wake.lock = null; renderWake(); });
      } catch { /* not allowed just now: try again on the next tap */ }
    } else if (!state.wake && wake.lock) {
      try { await wake.lock.release(); } catch { /* already gone */ }
      wake.lock = null;
    }
    renderWake();
  }
  function renderWake() {
    const el = $("#wake");
    el.hidden = !wake.supported;
    const on = !!(state.wake && wake.lock);
    el.textContent = on ? "Screen on" : "Screen off";
    el.setAttribute("aria-pressed", on ? "true" : "false");
  }

  // ── Views ──────────────────────────────────────────────────────────────────────
  function render() {
    const all = items();
    const toGet = all.filter(i => !i.done || ui.settling[i.id]);
    const cart = all.filter(i => i.done && !ui.settling[i.id]);
    const stores = [...new Set(all.filter(i => !i.done && i.store).map(i => i.store))].sort();
    if (state.store && !stores.includes(state.store)) state.store = "";
    const here = toGet.filter(i => !state.store || !i.store || i.store === state.store);

    const left = toGet.filter(i => !i.done).length;
    $("#title").innerHTML = left ? `<b>${left}</b> to get` : (all.length ? "All in the cart" : "Nothing to get");
    $("#sub").textContent = [
      cart.length ? `${cart.length} in the cart` : "",
      state.store ? `showing ${state.store} and any store` : "",
    ].filter(Boolean).join(" · ");

    $("#stores").innerHTML = stores.length
      ? [["", "Any store"]].concat(stores.map(s => [s, s])).map(([v, label]) =>
        `<button class="chip ${state.store === v ? "on" : ""}" data-store="${h(v)}">${h(label)}</button>`).join("")
      : "";

    let html = "";
    if (!all.length) {
      html = `<div class="empty"><h2>The list is empty</h2>Add what you need above. Everyone on the hub sees it.</div>`;
    } else if (!here.length && !cart.length) {
      html = `<div class="empty"><h2>Nothing for ${h(state.store)}</h2></div>`;
    } else {
      const groups = {};
      for (const i of here) (groups[sectionOf(i)] = groups[sectionOf(i)] || []).push(i);
      const order = Object.keys(groups).sort((a, b) => rank(a) - rank(b));
      html = order.map(sec => `<section class="sec">
        <div class="sec-h"><span class="label">${h(sec)}</span><span class="n">${groups[sec].length}</span></div>
        <div class="rows">${groups[sec].map(row).join("")}</div></section>`).join("");
      if (!here.length && cart.length) html = `<div class="empty"><h2>Everything’s in the cart</h2>Tap Done shopping to clear it.</div>`;
      if (cart.length) {
        html += `<section class="sec cart ${state.cartOpen ? "" : "closed"}">
          <button class="sec-h cart-h" data-act="cart"><span class="label">In the cart</span><span class="n">${cart.length}</span></button>
          <div class="rows">${cart.map(row).join("")}</div></section>`;
      }
    }
    const list = $("#list");
    if (render._html !== html) { list.innerHTML = html; render._html = html; }
    for (const id of Object.keys(ui.flash || {})) {
      const el = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (el) { el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
    }
    ui.flash = {};

    $("#doneBar").innerHTML = cart.length ? `<button data-act="done">Done shopping · clear <b>${cart.length}</b> from the cart</button>` : "";
    renderSuggest();
    renderSync();
    renderWake();
  }
  const rank = sec => { const i = SECTION_NAMES.indexOf(sec); return i < 0 ? SECTION_NAMES.length - 1.5 : i; };

  function row(i) {
    const meta = [i.store, i.fromPlan ? "from the plan" : ""].filter(Boolean).join(" · ");
    return `<div class="item ${i.done ? "got" : ""}" data-id="${h(i.id)}">
      <button class="check" data-act="toggle" aria-label="${i.done ? "Put back" : "Got it"}"><span>${CHECK}</span></button>
      <button class="name" data-act="toggle"><span class="n">${i.quantity > 1 ? `<span class="q">${i.quantity}</span>` : ""}${h(i.name)}</span>${meta ? `<span class="meta">${h(meta)}</span>` : ""}</button>
      <button class="more" data-act="edit" aria-label="Edit ${h(i.name)}">${DOTS}</button>
    </div>`;
  }
  function flash(id) { ui.flash = ui.flash || {}; ui.flash[id] = true; render(); }

  /** While typing: things bought before. With an empty box: what's bought most. */
  function renderSuggest() {
    const input = $("#addInput");
    const el = $("#suggest");
    const focused = document.activeElement === input;
    const q = norm(input.value);
    if (!focused && !q) { el.innerHTML = ""; return; }
    const onList = new Set(items().filter(i => !i.done).map(i => norm(i.name)));
    let picks = Object.entries(state.history).filter(([k]) => !onList.has(k));
    if (q) picks = picks.filter(([k]) => k.indexOf(q) >= 0 && k !== q);
    picks.sort((a, b) => b[1].n - a[1].n || b[1].at - a[1].at);
    picks = picks.slice(0, q ? 5 : 8);
    el.innerHTML = picks.length
      ? `${q ? "" : `<span class="label">Buy again</span>`}${picks.map(([, v]) => `<button type="button" class="chip" data-add="${h(v.name)}">${h(v.name)}</button>`).join("")}`
      : "";
  }

  // ── Toast (with Undo) ──────────────────────────────────────────────────────────
  function toast(text, undo) {
    const el = $("#toast");
    el.innerHTML = `<span>${h(text)}</span><button type="button" data-act="undo">${undo ? "Undo" : ""}</button>`;
    ui.undo = undo || null;
    el.classList.add("show");
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => { el.classList.remove("show"); ui.undo = null; }, undo ? 5000 : 2600);
  }

  // ── Edit sheet ─────────────────────────────────────────────────────────────────
  function openEdit(id) {
    const i = find(id);
    if (!i) return;
    ui.editing = { id, quantity: i.quantity || 1, section: sectionOf(i) };
    const stores = [...new Set(items().map(x => x.store).filter(Boolean))].sort();
    const who = state.members.find(m => m.id === i.addedBy);
    const by = [who ? `Added by ${who.name}` : "", i.fromPlan ? "from the week’s plan" : ""].filter(Boolean).join(", ");
    $("#sheet").innerHTML = `<div class="sheet-wrap"><div class="sheet-scrim" data-act="close"></div>
      <form class="sheet" id="editForm" autocomplete="off">
        <span class="label">Item</span>
        <input class="field" id="editName" maxlength="80" value="${h(i.name)}" autocapitalize="sentences">
        <span class="label">How many</span>
        <div class="qty"><button type="button" data-act="qty" data-d="-1" aria-label="Fewer">−</button><output id="editQty">${ui.editing.quantity}</output><button type="button" data-act="qty" data-d="1" aria-label="More">+</button></div>
        <span class="label">Section</span>
        <div class="chips" id="editSections">${sectionChips(ui.editing.section)}</div>
        <span class="label">Store</span>
        <input class="field" id="editStore" maxlength="40" value="${h(i.store || "")}" placeholder="Any store" list="storeList">
        <datalist id="storeList">${stores.map(s => `<option value="${h(s)}">`).join("")}</datalist>
        ${by ? `<div class="who">${h(by)}</div>` : ""}
        <div class="sheet-actions">
          <button type="button" class="btn ghost" data-act="close">Cancel</button>
          <button type="submit" class="btn">Save</button>
          <button type="button" class="btn danger" data-act="delete">Remove from the list</button>
        </div>
      </form></div>`;
  }
  const sectionChips = cur => SECTION_NAMES.map(s =>
    `<button type="button" class="chip ${s === cur ? "on" : ""}" data-section="${h(s)}">${h(s)}</button>`).join("");
  function closeEdit() { ui.editing = null; $("#sheet").innerHTML = ""; }

  function saveEdit() {
    const e = ui.editing, i = e && find(e.id);
    if (!i) return closeEdit();
    const name = $("#editName").value.replace(/\s+/g, " ").trim().slice(0, 80) || i.name;
    const store = $("#editStore").value.trim().slice(0, 40);
    if (e.section !== sectionOf(i) || norm(name) !== norm(i.name)) state.learned[norm(name)] = e.section;
    change(i, { name, quantity: e.quantity, section: e.section, store });
    closeEdit();
  }

  // ── Events ─────────────────────────────────────────────────────────────────────
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-act], [data-store], [data-add], [data-section]");
    if (!t) return;
    if (t.dataset.store != null) { state.store = t.dataset.store; save(); render(); return; }
    if (t.dataset.add != null) { add(t.dataset.add); $("#addInput").value = ""; renderSuggest(); return; }
    if (t.dataset.section != null && ui.editing) {
      ui.editing.section = t.dataset.section;
      $("#editSections").innerHTML = sectionChips(ui.editing.section);
      return;
    }
    const id = t.closest("[data-id]")?.dataset.id;
    switch (t.dataset.act) {
      case "toggle": toggle(id); break;
      case "edit":   openEdit(id); break;
      case "cart":   state.cartOpen = !state.cartOpen; save(); render(); break;
      case "done":   doneShopping(); break;
      case "undo":   if (ui.undo) { const u = ui.undo; ui.undo = null; $("#toast").classList.remove("show"); u(); } break;
      case "close":  closeEdit(); break;
      case "qty":    ui.editing.quantity = Math.min(99, Math.max(1, ui.editing.quantity + +t.dataset.d)); $("#editQty").textContent = ui.editing.quantity; break;
      case "delete": { const i = find(ui.editing.id); closeEdit(); if (i) { remove([i.id]); toast(`Removed ${i.name}`, () => put(Object.assign({}, i, { updatedAt: Date.now() }))); } break; }
    }
  });
  document.addEventListener("submit", e => {
    e.preventDefault();
    if (e.target.id === "editForm") return saveEdit();
    const input = $("#addInput");
    if (input.value.trim()) add(input.value);
    input.value = "";
    renderSuggest();
  });
  $("#addInput").addEventListener("input", renderSuggest);
  $("#addInput").addEventListener("focus", renderSuggest);
  // Let a tap on a suggestion land before the list of them goes away.
  $("#addInput").addEventListener("blur", () => setTimeout(renderSuggest, 200));
  $("#wake").addEventListener("click", () => { state.wake = !state.wake; save(); keepAwake(); });
  $("#sync").addEventListener("click", () => (sync.status === "auth" ? location.reload() : doSync()));
  // Some browsers grant the wake lock only after a tap.
  document.addEventListener("touchend", () => { if (state.wake && !wake.lock) keepAwake(); }, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { doSync(); keepAwake(); }
  });
  window.addEventListener("online", doSync);
  window.addEventListener("offline", () => { sync.status = "offline"; renderSync(); });
  setInterval(() => { if (document.visibilityState === "visible") doSync(); }, READ_EVERY_MS);
  setInterval(renderSync, 30 * 1000);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
    if (navigator.serviceWorker.controller) ui.offlineReady = true;
    navigator.serviceWorker.addEventListener("message", e => {
      if (e.data && e.data.type === "cached") { ui.offlineReady = true; renderSync(); }
    });
  }

  render();
  keepAwake();
  doSync();
})();
