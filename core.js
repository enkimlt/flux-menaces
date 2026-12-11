// Logique du flux de menaces, sans affichage : état, règle de retrait, composition des séances et des tests.
// Chargée par index.html (window.FluxCore) et par les tests Node (require).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FluxCore = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const CATS_MENACE = ['mat', 'P', 'N', 'B', 'R', 'Q', 'dec'];
  const CATS_RIEN = ['ra', 'rc'];
  const DAY = 86400000;
  const TARGET_MS = [10000, 6000, 4000, 4000];   // temps cible par niveau ; le niveau 3 est le contrôle
  const REST_DAYS = [1, 3, 7, 21];               // repos après réussite au niveau
  const STREAK = 5;                              // réponses justes de suite, sous le temps cible
  const SESSION_N = 30;
  const SESSION_RIEN = 12;                       // 40 % de positions sans menace
  const TEST_PER_MENACE = 4;
  const TEST_PER_RIEN = 6;
  const TEST_EVERY_DAYS = 21;
  const N_ACTIVE = 4;

  function rng(seed) {                           // mulberry32
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled(list, rand) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function hash(text) {                          // entier stable tiré d'une chaîne
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function blankCat() {
    return { lvl: 0, streak: 0, due: 0, seen: 0, ok: 0 };
  }

  function newState(seed, now) {
    const order = shuffled(CATS_MENACE, rng(seed));
    const active = CATS_MENACE.filter((c) => order.indexOf(c) < N_ACTIVE);
    const cats = {};
    for (const c of [...CATS_MENACE, ...CATS_RIEN]) cats[c] = blankCat();
    return { v: 1, seed: seed >>> 0, created: now, active, held: CATS_MENACE.filter((c) => !active.includes(c)),
             released: false, cats, ptr: {}, tests: [], usedTest: [], sessions: 0 };
  }

  function dayStart(now) {                       // minuit, heure locale, du jour de `now`
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function isState(raw) {
    return !!raw && typeof raw === 'object' && Array.isArray(raw.active) && Array.isArray(raw.held) &&
      raw.active.length + raw.held.length === CATS_MENACE.length &&
      [...raw.active, ...raw.held].every((c) => CATS_MENACE.includes(c));
  }

  function normalize(raw, seed, now) {
    if (!isState(raw)) return newState(seed, now);
    const s = newState(typeof raw.seed === 'number' ? raw.seed : seed, typeof raw.created === 'number' ? raw.created : now);
    s.active = raw.active.slice();
    s.held = raw.held.slice();
    s.released = raw.released === true;
    s.sessions = typeof raw.sessions === 'number' ? raw.sessions : 0;
    if (typeof raw.updated === 'number') s.updated = raw.updated;
    if (Array.isArray(raw.tests)) s.tests = raw.tests.slice();
    if (Array.isArray(raw.usedTest)) s.usedTest = raw.usedTest.slice();
    if (raw.ptr && typeof raw.ptr === 'object') s.ptr = Object.assign({}, raw.ptr);
    if (raw.cats && typeof raw.cats === 'object') {
      for (const c of Object.keys(s.cats)) {
        const r = raw.cats[c];
        if (r && typeof r === 'object') {
          for (const k of Object.keys(s.cats[c])) if (typeof r[k] === 'number') s.cats[c][k] = r[k];
        }
      }
    }
    return s;
  }

  // Fusion de deux copies de l'état (stockage distant, appareil) : rien ne se perd. On garde le premier tirage des
  // catégories, l'union des tests et des positions de test déjà servies, et pour chaque catégorie la copie la plus
  // avancée. Renvoie null si aucune des deux copies n'est un état lisible.
  function merge(a, b) {
    const va = isState(a), vb = isState(b);
    if (!va && !vb) return null;
    if (!va) return normalize(b, 0, 0);
    if (!vb) return normalize(a, 0, 0);
    const x = normalize(a, 0, 0), y = normalize(b, 0, 0);
    const out = normalize((x.created || 0) <= (y.created || 0) ? x : y, 0, 0);
    out.sessions = Math.max(x.sessions, y.sessions);
    out.updated = Math.max(x.updated || 0, y.updated || 0);
    out.usedTest = Array.from(new Set(x.usedTest.concat(y.usedTest)));
    const tests = new Map();
    for (const t of x.tests.concat(y.tests)) tests.set(t.t, t);
    out.tests = Array.from(tests.values()).sort((p, q) => p.t - q.t);
    out.released = x.released || y.released || out.tests.length >= 2;
    for (const c of Object.keys(out.cats)) {
      const p = x.cats[c], q = y.cats[c];
      const lead = p.lvl !== q.lvl ? (p.lvl > q.lvl ? p : q) : p.due !== q.due ? (p.due > q.due ? p : q) : (p.seen >= q.seen ? p : q);
      out.cats[c] = { lvl: lead.lvl, streak: lead.streak, due: lead.due, seen: Math.max(p.seen, q.seen), ok: Math.max(p.ok, q.ok) };
    }
    out.ptr = {};
    for (const k of new Set(Object.keys(x.ptr).concat(Object.keys(y.ptr)))) out.ptr[k] = Math.max(x.ptr[k] || 0, y.ptr[k] || 0);
    return out;
  }

  function isCorrect(item, answer) {
    if (item.k === 'r') return answer === 'rien';
    if (item.c === 'mat') return answer === 'mat';
    return Array.isArray(item.t) && item.t.includes(answer);
  }

  function applyAnswer(state, item, correct, ms, now) {
    const cat = state.cats[item.c];
    cat.seen += 1;
    if (correct) cat.ok += 1;
    if (item.k !== 'm' || cat.due > now) return { mastered: false };     // sans menace, ou catégorie au repos
    if (correct && ms <= TARGET_MS[cat.lvl]) cat.streak += 1;
    else cat.streak = 0;
    if (cat.streak < STREAK) return { mastered: false };
    cat.due = dayStart(now) + REST_DAYS[cat.lvl] * DAY;     // jours de calendrier : de retour dès minuit
    cat.lvl = Math.min(cat.lvl + 1, TARGET_MS.length - 1);
    cat.streak = 0;
    return { mastered: true };
  }

  function trainable(state, now) {
    const pool = state.released ? CATS_MENACE : state.active;
    return pool.filter((c) => state.cats[c].due <= now);
  }

  function ordered(state, items, cat) {          // ses propres positions d'abord, puis les autres, ordre fixe
    const mine = items.filter((i) => i.c === cat && i.p === 'e');
    mine.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const rand = rng(hash(state.seed + '-' + cat));
    return shuffled(mine.filter((i) => i.s === 'j'), rand).concat(shuffled(mine.filter((i) => i.s !== 'j'), rand));
  }

  function take(state, items, cat, n) {
    const list = ordered(state, items, cat);
    const out = [];
    if (!list.length) return out;
    let p = state.ptr[cat] || 0;
    for (let i = 0; i < n && i < list.length; i++) {
      out.push(list[p % list.length]);
      p += 1;
    }
    state.ptr[cat] = p % list.length;
    return out;
  }

  function composeSession(state, items, now, rand) {
    let cats = trainable(state, now);
    const maintenance = cats.length === 0;
    if (maintenance) cats = state.released ? CATS_MENACE.slice() : state.active.slice();
    const out = [];
    const nMenace = SESSION_N - SESSION_RIEN;
    cats.forEach((c, i) => {
      const share = Math.floor(nMenace / cats.length) + (i < nMenace % cats.length ? 1 : 0);
      out.push(...take(state, items, c, share));
    });
    CATS_RIEN.forEach((c) => out.push(...take(state, items, c, SESSION_RIEN / CATS_RIEN.length)));
    return { items: shuffled(out, rand), maintenance };
  }

  function composeTest(state, items, rand) {
    const used = new Set(state.usedTest);
    const out = [];
    for (const c of [...CATS_MENACE, ...CATS_RIEN]) {
      const fresh = items.filter((i) => i.c === c && i.p === 't' && !used.has(i.id));
      fresh.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      out.push(...shuffled(fresh, rand).slice(0, CATS_RIEN.includes(c) ? TEST_PER_RIEN : TEST_PER_MENACE));
    }
    return shuffled(out, rand);
  }

  function median(values) {
    if (!values.length) return null;
    const a = values.slice().sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  }

  function summarize(results) {
    const byCat = {};
    for (const r of results) (byCat[r.c] = byCat[r.c] || []).push(r);
    const out = { n: results.length, ok: results.filter((r) => r.ok).length, medianMs: median(results.map((r) => r.ms)), byCat: {} };
    for (const c of Object.keys(byCat)) {
      out.byCat[c] = { n: byCat[c].length, ok: byCat[c].filter((r) => r.ok).length, medianMs: median(byCat[c].map((r) => r.ms)) };
    }
    return out;
  }

  function testGroups(state, results) {
    const g = { entrainees: { n: 0, ok: 0 }, attente: { n: 0, ok: 0 }, rien: { n: 0, ok: 0 } };
    for (const r of results) {
      const key = CATS_RIEN.includes(r.c) ? 'rien' : state.active.includes(r.c) ? 'entrainees' : 'attente';
      g[key].n += 1;
      if (r.ok) g[key].ok += 1;
    }
    return g;
  }

  function recordTest(state, results, now) {
    const s = summarize(results);
    state.tests.push(Object.assign({ t: now, n: s.n, ok: s.ok, medianMs: s.medianMs }, testGroups(state, results)));
    state.usedTest = state.usedTest.concat(results.map((r) => r.id));
    if (state.tests.length >= 2) state.released = true;
  }

  function testDue(state, now) {
    if (!state.tests.length) return true;
    return now - state.tests[state.tests.length - 1].t >= TEST_EVERY_DAYS * DAY;
  }

  return { CATS_MENACE, CATS_RIEN, TARGET_MS, REST_DAYS, STREAK, SESSION_N, SESSION_RIEN, TEST_EVERY_DAYS, DAY,
           rng, shuffled, dayStart, newState, normalize, isState, merge, isCorrect, applyAnswer, trainable,
           composeSession, composeTest,
           summarize, testGroups, recordTest, testDue };
});
