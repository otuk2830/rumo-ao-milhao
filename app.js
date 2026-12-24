/* Rumo ao Milhão — personal investment tracker (web app).
   All data lives only on this device, encrypted with your PIN (AES-GCM, key from PBKDF2).
   The only network calls are price lookups (ticker names only, never amounts). */
'use strict';

const APP_ID = 'rumo-ao-milhao';
const APP_VERSION = '11.16';
document.addEventListener('touchstart', () => {}, { passive: true }); // lets iPhone show the pressed state
const K_META = 'rumo.meta.v1';   // { salt }
const K_DATA = 'rumo.data.v1';   // { iv, ct }  (encrypted app data)
const AUTOLOCK_MS = 2 * 60 * 1000;
const COINS = [
  { k: 'BTC', id: 'bitcoin', dec: 8 },
  { k: 'ETH', id: 'ethereum', dec: 6 },
  { k: 'XRP', id: 'ripple', dec: 4 },
  { k: 'SOL', id: 'solana', dec: 4 },
];
const CLASSES = [
  { k: 'acoes', n: 'Ações', c: 'var(--c1)', hex: '#2563EB' },
  { k: 'fiis', n: 'FIIs', c: 'var(--c2)', hex: '#0EA5A4' },
  { k: 'rf', n: 'Renda fixa', c: 'var(--c3)', hex: '#F59E0B' },
  { k: 'stocks', n: 'Stocks', c: 'var(--c4)', hex: '#8B5CF6' },
  { k: 'crypto', n: 'Cripto', c: 'var(--c5)', hex: '#EC4899' },
];
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MON3 = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

let DB = null, KEY = null, hiddenAt = 0, charts = [];
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ---------------- helpers ---------------- */
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brl = (v, d = 0) => 'R$ ' + (d ? nf2 : nf0).format(v || 0);
const gbp = (v, d = 0) => '£ ' + (d ? nf2 : nf0).format(v || 0);
const usd = (v, d = 0) => 'US$ ' + (d ? nf2 : nf0).format(v || 0);
const pct = (v) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';   // all percentages: 2 decimals
const pctS = (v) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';   // daily moves: always 2 decimals (−0,04%, +1,23%)
const pct1 = (v) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';   // Alocação: 1 decimal, rounded (10,66% → 10,7%)
const signed = (s, v) => (v > 0 ? '+' : v < 0 ? '−' : '') + s(Math.abs(v));
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : 0);
const tickOk = (s) => String(s ?? '').trim().toUpperCase().replace(/[^A-Z0-9.\-_:^]/g, '');   // ticker symbols: letters, digits and . - _ : ^ only
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function parseNum(s) {
  if (s === null || s === undefined) return null;
  s = String(s).trim().replace(/\s|R\$|£|US\$|\$/g, '');
  if (!s) return null;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc > -1) s = s.replace(',', '.');
  const v = Number(s);
  return isFinite(v) ? v : null;
}
const ym = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const ymLabel = (m) => { const [y, mo] = m.split('-').map(Number); return MON3[mo - 1] + '/' + String(y).slice(2); };
const ymLong = (m) => { const [y, mo] = m.split('-').map(Number); return MONTHS[mo - 1] + ' ' + y; };
const ymAdd = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return ym(d); };
const ymDiff = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const fmtDate = (iso) => { if (!iso) return '–'; const d = new Date(iso); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function toast(msg, ms = 2600, act) {
  const t = $('#toast'); t.textContent = msg; t.classList.toggle('act', !!act);
  if (act) { const b = document.createElement('button'); b.className = 'toast-act'; b.textContent = act.label; b.onclick = (e) => { e.stopPropagation(); t.classList.add('hidden'); act.fn(); }; t.appendChild(b); }
  t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
// while a sheet is open the page behind it is pinned, so swiping a long list never scrolls the page underneath (iPhone ignores overflow:hidden)
let SHEET_Y = null;
function lockPage() { if (SHEET_Y !== null) return; SHEET_Y = window.scrollY; Object.assign(document.body.style, { position: 'fixed', top: -SHEET_Y + 'px', left: '0', right: '0' }); }
function unlockPage() { if (SHEET_Y === null) return; const y = SHEET_Y; SHEET_Y = null; Object.assign(document.body.style, { position: '', top: '', left: '', right: '' }); window.scrollTo(0, y); }
function openSheet(html, onMount) {
  const X = '<div class="sh-top"><button class="sh-x" aria-label="Fechar" onclick="closeSheet()"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
  clearTimeout(SHEET_T); const md = $('#modal');
  $('#sheet').innerHTML = X + html; $('#sheet').scrollTop = 0; const was = !md.classList.contains('hidden') && md.classList.contains('show');
  md.classList.remove('hidden'); lockPage(); if (!was) { md.classList.remove('show'); void md.offsetWidth; requestAnimationFrame(() => md.classList.add('show')); }
  // long lists: a close button appears pinned at the top once you scroll down
  const sh = $('#sheet'); sh.classList.remove('scrolled'); sh.onscroll = () => sh.classList.toggle('scrolled', sh.scrollTop > 120);
  if (onMount) onMount($('#sheet'));
}
// Sim / Não dialog in Portuguese (the iPhone's own confirm box always says OK / Cancel in the phone's language)
function ask(msg, { yes = 'Sim', no = 'Não', danger = false } = {}) {
  return new Promise((done) => {
    const w = document.createElement('div'); w.className = 'ask';
    w.innerHTML = `<div class="ask-box"><p></p><div class="ask-b"><button class="btn" data-a="0"></button><button class="btn ${danger ? 'danger' : 'primary'}" data-a="1"></button></div></div>`;
    $('p', w).textContent = msg; w.querySelector('[data-a="0"]').textContent = no; w.querySelector('[data-a="1"]').textContent = yes;
    w.onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; w.remove(); done(b.dataset.a === '1'); };
    document.body.appendChild(w);
  });
}
let SHEET_T = null;
function closeSheet() { const md = $('#modal'); const fe = document.activeElement; if (fe && $('#sheet').contains(fe)) fe.blur();   // iPhone: the box keeps focus when you tap Pronto, so commit it before the sheet goes
  md.classList.remove('show'); unlockPage(); clearTimeout(SHEET_T);
  SHEET_T = setTimeout(() => { md.classList.add('hidden'); $('#sheet').innerHTML = ''; }, 260); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeSheet(); });

/* ---------------- crypto (encryption) ---------------- */
const enc = new TextEncoder(), dec = new TextDecoder();
// in chunks: one big String.fromCharCode(...bytes) breaks once the data passes ~64 KB (Safari's argument limit)
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function deriveKey(secret, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptObj(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
async function decryptObj(box, key) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(dec.decode(pt));
}

/* ---------------- data model ---------------- */
function emptyDB() {
  return {
    app: APP_ID, version: 1,
    settings: { meta: 1000000, targets: { acoes: .2, fiis: .2, rf: .2, stocks: .2, crypto: .2 }, aportePlanGBP: 0, retornoAnual: .07, lastBackup: null },
    balances: { acoes: 0, fiis: 0, pieStocks: 0, pieReits: 0, pieEtfs: 0, t212cash: 0, rfBrasil: 0, caixa: 0 },
    prices: { gbpbrl: 0, usdbrl: 0, BTC: 0, ETH: 0, XRP: 0, SOL: 0, updatedAt: null, source: '' },
    draft: { month: ym(), divFII: null, divAcoes: null, divStocks: null, aporteGBP: null },
    crypto: { people: ['Eu'], pre: {}, fees: {}, log: [] },
    assets: [],
    history: [],
    daily: [],
    divLog: [],
    apLog: [],
  };
}
function normalize(d) {
  const e = emptyDB();
  d = Object.assign(e, d || {});
  for (const k of ['settings', 'balances', 'prices', 'draft', 'crypto']) d[k] = Object.assign(emptyDB()[k], d[k] || {});
  d.settings.targets = Object.assign(emptyDB().settings.targets, d.settings.targets || {});
  d.settings.auto = { acoes: true, fiis: true, stocks: true };   // classes always come from your assets (the old typed-total switch is gone)
  d.settings.keys = Object.assign({ brapi: '', finnhub: '', alpha: '', sheet: '' }, d.settings.keys || {});
  delete d.settings.keys.hg; if (d.settings.keyStatus) delete d.settings.keyStatus.hg;
  for (const a of d.assets || []) {
    if (a.market === 'HG') a.market = 'GS'; // HG Brasil removed (free plan has no quotes)
    if (!a.avgCur) a.avgCur = a.cls === 'stocks' ? 'GBP' : 'ASSET'; // Exterior: average price in £, as Trading 212 shows it
  }
  d.settings.keyStatus = d.settings.keyStatus || {};
  // coins you added yourself (Novo registro → Comprei → + Moeda nova): join the built-in list, prices come from CoinGecko like the others
  d.settings.coins = (d.settings.coins || []).filter((c) => c && c.k && c.id);
  for (const c of d.settings.coins) { if (!COINS.some((x) => x.k === c.k)) COINS.push({ k: c.k, id: c.id, dec: c.dec || 6 }); if (!COINMETA[c.k]) COINMETA[c.k] = [c.name || c.k, c.k[0], '#334155']; }
  d.assets = (d.assets || []).map((a) => ({ id: a.id || uid(), ...a }));
  d.history = (d.history || []).filter((h) => h && h.month).sort((a, b) => a.month.localeCompare(b.month));
  d.apLog = (d.apLog || []).filter((x) => x && x.date && typeof x.gbp === 'number');
  d.divLog = (d.divLog || []).filter((x) => x && x.date && typeof x.amount === 'number');
  d.mvLog = (d.mvLog || []).filter((x) => x && x.date && typeof x.amt === 'number');
  d.daily = (d.daily || []).filter((x) => x && x.d && typeof x.v === 'number').sort((a, b) => a.d.localeCompare(b.d));
  d.crypto.log = (d.crypto.log || []).map((x) => ({ id: x.id || uid(), ...x })).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return d;
}
let SAVE_ERR = null;
let SAVE_N = 0, SAVED_N = 0;   // a newer save always wins, even if an older one finishes encrypting later
async function save() {
  if (!DB || !KEY) return;
  const n = ++SAVE_N, data = JSON.stringify(await encryptObj(DB, KEY));
  if (n < SAVED_N) return; SAVED_N = n;
  try { localStorage.setItem(K_DATA, data); if (SAVE_ERR) { SAVE_ERR = null; render(); } }
  catch (e) { console.error('save', e); const first = !SAVE_ERR; SAVE_ERR = String(e?.name || e); toast('⚠ Não consegui salvar neste aparelho. Faça um backup agora (Ajustes → Backup).', 8000); if (first) render(); }
}

/* ---------------- calculations ---------------- */
function cryptoSummary() {
  const c = DB.crypto, p = DB.prices, people = c.people;
  const coins = COINS.map((co) => {
    const per = {}, got = {};
    for (const who of people) {
      const pre = num(c.pre?.[co.k]?.[who]), ops = c.log.filter((x) => x.coin === co.k && x.name === who);
      per[who] = pre + ops.reduce((s, x) => s + (x.op === 'Sold' ? -1 : 1) * num(x.qty), 0);
      got[who] = pre + ops.filter((x) => x.op !== 'Sold').reduce((s, x) => s + num(x.qty), 0);
    }
    const fee = num(c.fees?.[co.k]);
    // transfer fees are shared by how much each person ever received (doesn't change when someone sells)
    const gotT = Object.values(got).reduce((a, b) => a + b, 0), net = {};
    for (const who of people) { const v = per[who] - (gotT ? fee * got[who] / gotT : 0); net[who] = Math.abs(v) < 1e-9 ? 0 : v; }
    const units = Object.values(per).reduce((a, b) => a + b, 0) - fee;
    const valUSD = units * num(p[co.k]);
    return { ...co, per, net, fee, units, valUSD, valBRL: valUSD * num(p.usdbrl) };
  });
  const totalUSD = coins.reduce((s, x) => s + x.valUSD, 0);
  // BTC profit per person: Buy rows of the log, plus coins received at no cost
  // average-cost method: a sale removes coins at the average price paid, so a full sale leaves 0
  const pos = (who) => { let qty = 0, cost = 0;
    for (const x of c.log) { if (x.coin !== 'BTC' || x.name !== who) continue;
      if (x.op === 'Buy') { qty += num(x.qty); cost += num(x.value); }
      else if (x.op === 'Received') qty += num(x.qty);   // rewards: coins with no cost
      else if (x.op === 'Sold' && qty > 0) { const q = Math.min(qty, num(x.qty)); cost -= cost * q / qty; qty -= q; } }
    return { qty: qty > 1e-12 ? qty : 0, cost: qty > 1e-12 ? cost : 0 }; };
  const pl = (who) => {
    const ps = (who ? [who] : people).map(pos);
    const qty = ps.reduce((s, x) => s + x.qty, 0), cost = ps.reduce((s, x) => s + x.cost, 0);
    const now = qty * num(p.BTC);
    return { qty, cost, avg: qty ? cost / qty : 0, now, pl: now - cost, plPct: cost ? (now - cost) / cost : 0 };
  };
  // profit since purchase, per coin: an optional starting point you type (quantity + average price on a date), then the log from that date on.
  // Buy adds coins and cost · Sold removes coins at the average (the average stays) · Received adds coins with no cost (rewards count as profit)
  const basis = c.basis || {};
  const cost = (k) => { const st = basis[k]; let q = st ? num(st.qty) : 0, cst = st ? num(st.qty) * num(st.avg) : 0, r = 0;
    const after = (x) => { const d = x.date || ''; return d > st.d || (d === st.d && Array.isArray(st.ids) && !st.ids.includes(x.id)); };
    for (const x of [...c.log].filter((x) => x.coin === k && (!st || after(x))).sort((a, b) => (a.date || '').localeCompare(b.date || ''))) {
      if (x.op === 'Buy') { q += num(x.qty); cst += num(x.value); }
      else if (x.op === 'Sold') { const k2 = Math.min(q, num(x.qty)); if (q > 0) { cst -= cst * k2 / q; q -= k2; } }
      else if (x.op === 'Received') r += num(x.qty); }
    if (q <= 1e-12) return null; const now = (q + r) * num(p[k]);
    return { qty: q, rec: r, cost: cst, avg: cst / q, now, pl: now - cst, plPct: cst ? now / cst - 1 : 0, start: !!st }; };
  coins.forEach((co) => { co.pl = cost(co.k); });
  const W = coins.filter((x) => x.pl), plTot = W.length ? { cost: W.reduce((t, x) => t + x.pl.cost, 0), now: W.reduce((t, x) => t + x.pl.now, 0) } : null;
  if (plTot) { plTot.pl = plTot.now - plTot.cost; plTot.plPct = plTot.cost ? plTot.now / plTot.cost - 1 : 0; plTot.n = W.length; }
  return { coins, totalUSD, totalBRL: totalUSD * num(p.usdbrl), plTot, btcPL: pl(null), btcPLby: Object.fromEntries(people.map((w) => [w, pl(w)])) };
}
function portfolio() {
  const b = DB.balances, p = DB.prices, cs = cryptoSummary();
  const au = DB.settings.auto || {};
  const v = {
    acoes: au.acoes ? classTotal('acoes') : num(b.acoes), fiis: au.fiis ? classTotal('fiis') : num(b.fiis),
    rf: num(b.t212cash) * num(p.gbpbrl) + num(b.rfBrasil),
    stocks: au.stocks ? classTotal('stocks') : (num(b.pieStocks) + num(b.pieReits) + num(b.pieEtfs)) * num(p.gbpbrl),
    crypto: cs.totalBRL,
  };
  const invested = Object.values(v).reduce((a, c) => a + c, 0);
  const total = invested + num(b.caixa);
  const t = DB.settings.targets;
  const alloc = CLASSES.map((c) => ({ ...c, v: v[c.k], cur: invested ? v[c.k] / invested : 0, tgt: num(t[c.k]), gap: invested * num(t[c.k]) - v[c.k] }));
  const next = alloc.reduce((a, c) => (c.gap > a.gap ? c : a), alloc[0]);
  return { v, invested, total, alloc, next, cs };
}
// a month's dividends in R$: logged payments keep the R$ value of the day they were paid; typed totals use the month's saved rate
const divTotal = (h) => {
  const L = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === h.month), byF = {};
  for (const e of L) { const f = DTYPES[e.type].f; byF[f] = (byF[f] || 0) + divInField(e, 'divFII'); }
  const part = (f, typed) => (f in byF ? byF[f] : typed);
  return part('divFII', num(h.divFII)) + part('divAcoes', num(h.divAcoes)) + part('divStocks', h.fx ? num(h.divStocks) * h.fx : 0);
};
// history with the current month replaced by today's live figures (the 1st of next month saves the real close)
function histLive() {
  const m = ym(), H = DB.history, prev = H.filter((h) => typeof h.pat === 'number' && h.month < m).slice(-1)[0];
  if (!prev) return H;
  const P = portfolio(); if (!(P.total > 0)) return H;
  const saved = H.find((h) => h.month === m) || {}, src = DB.draft.month === m ? DB.draft : saved, a = apSum(m);
  const row = { ...saved, month: m, pat: P.total, aporteGBP: apOf(m, src.aporteGBP ?? null), fx: DB.prices.gbpbrl || saved.fx || null, usd: DB.prices.usdbrl || saved.usd || null, live: true };
  for (const f of DIV_FIELDS) if ((row[f] === null || row[f] === undefined) && src[f] !== null && src[f] !== undefined) row[f] = src[f];
  return [...H.filter((h) => h.month !== m), row];
}
function historyStats() {
  const H = histLive(), withPat = H.filter((h) => typeof h.pat === 'number');
  const last = withPat[withPat.length - 1] || null;
  let cresc12 = null;
  if (last) {
    const prev = withPat.find((h) => h.month === ymAdd(last.month, -12));
    if (prev) cresc12 = (last.pat - prev.pat) / 12;
  }
  const year = last ? last.month.slice(0, 4) : String(new Date().getFullYear());
  const inYear = H.filter((h) => h.month.startsWith(year));
  const divYear = inYear.reduce((s, h) => s + divTotal(h), 0);
  const monthsWithDiv = inYear.filter((h) => divTotal(h) > 0).length;
  const divLife = H.reduce((s, h) => s + divTotal(h), 0);
  return { last, cresc12, year, divYear, monthsWithDiv, divLife };
}
// Each R$ 10 mil of dividends received in total: the month it was passed (this month included)
function marcos() {
  const H = histLive(), div = []; let acc = 0, k = 1; const step = 10000;
  for (const h of H) { acc += divTotal(h); while (acc >= k * step) { div.push({ v: k * step, m: h.month }); k++; } }
  return { div };
}
// Fixed R$ 100 mil steps that keep going past the goal: every one you reached keeps its date forever.
// The goal itself is one of the dots (added if it isn't a round 100 mil) and is marked; changing it only moves that mark.
function milestones() {
  const meta = num(DB.settings.meta), step = 100000, H = histLive().filter((h) => typeof h.pat === 'number');
  const top = H.reduce((m, h) => Math.max(m, h.pat), 0), end = Math.max(meta, (Math.floor(top / step) + 3) * step);   // 2 more past the next one
  const vs = []; for (let v = step; v <= end + 1e-6; v += step) vs.push(v);
  if (meta > 0 && !vs.some((v) => Math.abs(v - meta) < 1)) vs.push(meta);
  return vs.sort((a, b) => a - b).map((v) => { const h = H.find((x) => x.pat >= v); return { v, hit: h ? h.month : null, goal: Math.abs(v - meta) < 1 }; });
}
function projections(total) {
  const st = historyStats(), s = DB.settings, meta = num(s.meta), base = ym();   // total is today's live value, so count from this month
  const falta = Math.max(0, meta - total);
  let ritmo = null, cenario = null;
  if (falta === 0) ritmo = cenario = base;
  else {
    if (st.cresc12 > 0) ritmo = ymAdd(base, Math.ceil(falta / st.cresc12));
    const r = Math.pow(1 + num(s.retornoAnual), 1 / 12) - 1, pmt = num(s.aportePlanGBP) * num(DB.prices.gbpbrl);
    let n = null;
    if (r > 0) { const a = (meta * r + pmt) / (total * r + pmt); if (a > 0) n = Math.log(a) / Math.log(1 + r); }
    else if (pmt > 0) n = falta / pmt;
    if (n !== null && isFinite(n) && n < 1200) cenario = ymAdd(base, Math.ceil(n));
  }
  return { falta, ritmo, cenario };
}

/* ---------------- prices ---------------- */
async function fetchJSON1(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
  try { const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' }); if (!r.ok) { const e = new Error(r.status); e.status = r.status; throw e; } return await r.json(); }
  finally { clearTimeout(t); }
}
async function fetchJSON(url) {
  try { return await fetchJSON1(url); }
  catch (e) { if (e.status && e.status !== 429 && e.status < 500) throw e; await new Promise((r) => setTimeout(r, e.status === 429 ? 2500 : 1200)); return fetchJSON1(url); }
}
// the ⟳ button spins while prices load, so a tap always shows something happening
async function refreshPrices(silent, fromPull) {
  const b = fromPull ? null : document.getElementById('btn-refresh'); b?.classList.add('spin'); document.body.classList.add('loading'); const u0 = DB?.prices?.updatedAt;
  try { const r = await refreshPricesNow(silent); if (PREVIEW && !silent) await new Promise((z) => setTimeout(z, 900)); return r; }
  finally { setTimeout(() => { b?.classList.remove('spin'); document.body.classList.remove('loading'); const el = document.getElementById('top-sub'); if (el && DB?.prices?.updatedAt && DB.prices.updatedAt !== u0) { el.classList.remove('justnow'); void el.offsetWidth; el.classList.add('justnow'); } }, 400); }
}
const PREVIEW = !!window.RUMO_PREVIEW;
async function refreshPricesNow(silent) {
  if (PREVIEW) { if (!silent) toast('Na prévia os preços não são buscados — valores de exemplo'); return false; }
  if (!navigator.onLine) { if (!silent) toast('Sem internet — usando os últimos preços salvos'); return false; }
  const p = DB.prices; let ok = 0;
  const assetsP = refreshAssetPrices(!silent).catch((e) => { console.warn('assets', e); return null; });
  // live exchange rates from the Google Sheet (rows CURRENCY:GBPBRL, CURRENCY:USDBRL, CURRENCY:EURBRL), at most every 10 min
  // crypto price at 00:00 today (once a day), so "hoje" starts from zero at midnight
  const cmidGo = () => (!p.cmid || p.cmid.d !== today()) && navigator.onLine ? (async () => {
    const mid = new Date(); mid.setHours(0, 0, 0, 0); const o = { d: today() };
    for (const c of COINS) { await new Promise((r) => setTimeout(r, 1200)); try { const j = await fetchJSON1(`https://api.coingecko.com/api/v3/coins/${c.id}/market_chart?vs_currency=usd&days=1`);
      const pt = (j?.prices || []).find((x) => x[0] >= mid.getTime()); if (pt && pt[0] - mid.getTime() < 2 * 3600 * 1000) o[c.k] = pt[1]; } catch (e) { console.warn('cg midnight', c.k, e); } }
    if (COINS.some((c) => o[c.k])) p.cmid = o; })().catch(() => null) : null;
  let cmidP = null;
  // live exchange rates with no setup: AwesomeAPI (Brazil) first, Coinbase second
  const liveFxP = navigator.onLine ? (async () => {
    try { const j = await fetchJSON('https://economia.awesomeapi.com.br/json/last/GBP-BRL,USD-BRL,EUR-BRL');
      const g = parseFloat(j?.GBPBRL?.bid), u = parseFloat(j?.USDBRL?.bid), e = parseFloat(j?.EURBRL?.bid); if (g > 0 && u > 0) return { g, u, e: e > 0 ? e : null, src: 'ao vivo' }; } catch (e) { console.warn('fx awesome', e); }
    try { const j = await fetchJSON('https://api.coinbase.com/v2/exchange-rates?currency=GBP'), r = j?.data?.rates || {};
      const g = parseFloat(r.BRL), us = parseFloat(r.USD), eu = parseFloat(r.EUR); if (g > 0 && us > 0) return { g, u: g / us, e: eu > 0 ? g / eu : null, src: 'ao vivo' }; } catch (e) { console.warn('fx coinbase', e); }
    return null; })() : null;
  const ks = DB.settings.keys || {}, sfOld = !p.sheetFx || Date.now() - new Date(p.sheetFx.at) > 10 * 60 * 1000;
  const sheetFxP = ks.sheet && sfOld && navigator.onLine ? (async () => { const keep = LASTERR.sheet; const q = await sheetQuotes(FX_SHEET, ks.sheet); LASTERR.sheet = keep;
    if (q[FX_SHEET[0]]) p.sheetFx = { g: q[FX_SHEET[0]], u: q[FX_SHEET[1]] || null, e: q[FX_SHEET[2]] || null, at: new Date().toISOString() }; })().catch(() => null) : null;   // shares run at the same time as crypto + FX
  try {
    const j = await fetchJSON('https://api.coingecko.com/api/v3/simple/price?ids=' + COINS.map((c) => c.id).join(',') + '&vs_currencies=usd&include_24hr_change=true');
    for (const c of COINS) if (j[c.id]?.usd) { p[c.k] = j[c.id].usd; p[c.k + '_24h'] = j[c.id].usd_24h_change ?? null; ok++; }
  } catch (e) { console.warn('crypto price', e); }
  cmidP = cmidGo();
  let fx = false;
  if (!p.ecb || Date.now() - new Date(p.ecb.at) > 6 * 3600 * 1000) {   // the ECB rate changes once a day: backup and sanity check only
    const put = (j) => { if (j?.rates?.BRL && j.rates?.USD) p.ecb = { g: j.rates.BRL, u: j.rates.BRL / j.rates.USD, e: j.rates.EUR ? j.rates.BRL / j.rates.EUR : null, at: new Date().toISOString() }; };
    try { let j; try { j = await fetchJSON('https://api.frankfurter.dev/v1/latest?base=GBP&symbols=BRL,USD,EUR'); } catch { j = await fetchJSON('https://api.frankfurter.app/latest?from=GBP&to=BRL,USD,EUR'); } put(j); } catch (e) { console.warn('fx frankfurter', e); }
    if (!p.ecb || Date.now() - new Date(p.ecb.at) > 6 * 3600 * 1000) { try { put(await fetchJSON('https://open.er-api.com/v6/latest/GBP')); } catch (e) { console.warn('fx er-api', e); } }
  }
  if (p.ecb) { p.gbpbrl = p.ecb.g; p.usdbrl = p.ecb.u; if (p.ecb.e) p.eurbrl = p.ecb.e; fx = true; }
  const ar = await assetsP; await sheetFxP; const lv = await liveFxP; await cmidP;
  // live rate first (moves during the day); the ECB rate is set once a day and stays as the backup and sanity check
  const near = (a, b) => !b || (a / b > 0.8 && a / b < 1.25);
  const sf = lv && near(lv.g, fx ? p.gbpbrl : null) ? { ...lv, at: new Date().toISOString() } : p.sheetFx;
  if (sf && sf.g && Date.now() - new Date(sf.at) < 40 * 60 * 1000 && near(sf.g, fx ? p.gbpbrl : null)) {
    const ecbG = p.gbpbrl, ecbU = p.usdbrl; p.gbpbrl = sf.g;
    p.usdbrl = sf.u && near(sf.u, ecbU) ? sf.u : ecbU && ecbG ? ecbU * (sf.g / ecbG) : p.usdbrl;
    if (sf.e && near(sf.e, p.eurbrl)) p.eurbrl = sf.e; p.fxSrc = 'planilha'; p.fxAt = sf.at; fx = true;
  } else if (fx) p.fxSrc = 'BCE';
  if (ok || fx || ar?.ok) {   // something really came back (an all-failed share refresh doesn't count)
    p.updatedAt = new Date().toISOString(); await save(); if (await closeYesterday().catch((e) => (console.warn('close day', e), false))) render(); render(); dailySnap();
    const miss = [ok < COINS.length ? 'cripto' : '', fx ? '' : 'câmbio', ...(ar?.fail || [])].filter(Boolean);
    if (miss.length) retrySoon(); else RETRY.n = 0;
    if (!silent) toast(miss.length ? `Não atualizou: ${miss.slice(0, 6).join(', ')}${miss.length > 6 ? '…' : ''} — tento de novo em 20 s` : 'Preços atualizados', miss.length ? 4500 : 2200);
    return true;
  }
  retrySoon();
  if (!silent) toast('Não consegui buscar preços agora — tento de novo em 20 s');
  return false;
}
// after a failed or partial refresh: try again quietly (twice at most)
const RETRY = { n: 0, t: null };
function retrySoon() { if (RETRY.t || RETRY.n >= 2) return; RETRY.n++; RETRY.t = setTimeout(() => { RETRY.t = null; if (DB && !document.hidden && navigator.onLine) { if (DB.prices.assetsAt) DB.prices.assetsAt = null; refreshPrices(true); } }, 20000); }

/* ---------------- keys: one random data key, unlocked by PIN, Face ID or recovery code ---------------- */
let DKRAW = null; // raw data key while unlocked
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const getMeta = () => { try { return JSON.parse(localStorage.getItem(K_META)); } catch { return null; } };
const setMeta = (m) => localStorage.setItem(K_META, JSON.stringify(m));
const rawToKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function wrapRaw(kek, raw) { const iv = rnd(12); return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, raw)) }; }
async function unwrapRaw(kek, box) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, kek, unb64(box.ct))); }
async function wrapWithSecret(secret) { const salt = rnd(16); return { salt: b64(salt), ...(await wrapRaw(await deriveKey(secret, salt), DKRAW)) }; }
async function unwrapWithSecret(secret, w) { return unwrapRaw(await deriveKey(secret, unb64(w.salt)), w); }
async function prfKey(out) {
  const base = await crypto.subtle.importKey('raw', out, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('rumo-faceid') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const RC_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRecoveryCode() { const b = rnd(20); let s = ''; for (let i = 0; i < 20; i++) { s += RC_ALPHA[b[i] % 32]; if (i % 4 === 3 && i < 19) s += '-'; } return s; }
const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');
async function openWithRaw(raw) { DKRAW = raw; KEY = await rawToKey(raw); DB = normalize(await decryptObj(JSON.parse(localStorage.getItem(K_DATA)), KEY)); }

/* Face ID (passkey + PRF extension: the iPhone releases a secret only after Face ID) */
async function faceGetSecret(credId, salt) {
  const a = await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: credId }],
    userVerification: 'required', timeout: 60000, extensions: { prf: { eval: { first: salt } } } } });
  const r = a.getClientExtensionResults()?.prf?.results?.first;
  if (!r) throw new Error('noprf');
  return r;
}
async function enableFaceID() {
  if (!DKRAW) throw new Error('locked');   // only while unlocked
  if (!window.PublicKeyCredential || !navigator.credentials?.create) throw new Error('unsupported');
  const prfSalt = rnd(32);
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rnd(32), rp: { name: 'Rumo ao Milhão', id: location.hostname },
    user: { id: rnd(16), name: 'Rumo ao Milhão', displayName: 'Rumo ao Milhão' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    timeout: 60000, extensions: { prf: { eval: { first: prfSalt } } } } });
  const ext = cred.getClientExtensionResults()?.prf;
  if (!ext || ext.enabled === false) throw new Error('noprf');
  let out = ext.results?.first;
  if (!out) out = await faceGetSecret(cred.rawId, prfSalt);
  const meta = getMeta();
  meta.face = { credId: b64(cred.rawId), prfSalt: b64(prfSalt), ...(await wrapRaw(await prfKey(out), DKRAW)) };
  setMeta(meta);
}
async function unlockWithFace() {
  const f = getMeta()?.face; if (!f) return false;
  const out = await faceGetSecret(unb64(f.credId), unb64(f.prfSalt));
  await openWithRaw(await unwrapRaw(await prfKey(out), f));
  return true;
}

/* recovery code sheet */
function showRecovery(code, then) {
  openSheet(`<h3>🔑 Código de recuperação</h3>
    <p class="small">Se esquecer o PIN, este código abre o app. <b>Anote num lugar seguro</b> (papel, gerenciador de senhas). Ele só aparece agora.</p>
    <div class="code-box" id="rc">${code}</div>
    <button class="btn block" id="rc-copy">Copiar</button>
    <button class="btn primary block" id="rc-ok">Já anotei</button>`, (el) => {
    $('#rc-copy', el).onclick = () => navigator.clipboard?.writeText(code).then(() => toast('Copiado'), () => toast('Selecione e copie o código'));
    $('#rc-ok', el).onclick = () => { closeSheet(); then && then(); };
  });
}

/* ---------------- lock screen ---------------- */
function showLock(mode) {
  // mode: 'unlock' | 'setup' (new PIN; when DKRAW exists it only changes the PIN)
  $('#app').classList.add('hidden'); $('#welcome').classList.add('hidden'); $('#lock').classList.remove('hidden');
  let pin = '', first = '', confirming = false;
  const meta = getMeta();
  PG_I = 0;
  const msg = $('#lock-msg'), dots = $('#dots'), foot = $('#lock-foot');
  { const h = new Date().getHours(), g = h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; const hi = $('#lock-hi'); if (hi) hi.textContent = g; }
  const changing = mode === 'setup' && !!DKRAW;
  const setMsg = () => {
    msg.textContent = mode === 'unlock' ? 'Digite seu PIN' : confirming ? 'Confirme o PIN' : changing ? 'Crie o novo PIN' : 'Crie um PIN de 6 dígitos';
    foot.innerHTML = mode === 'unlock'
      ? (meta?.rec || meta?.salt ? '<button class="link" id="forgot">Esqueci o PIN</button>' : '')
      : changing ? '<button class="link" id="cancel-pin">Cancelar</button>' : 'Você também vai receber um código de recuperação, caso esqueça o PIN.';
    $('#forgot') && ($('#forgot').onclick = forgotPin);
    $('#cancel-pin') && ($('#cancel-pin').onclick = () => enterApp());
  };
  const draw = () => $$('#dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  const fail = (m) => { msg.textContent = m; dots.classList.add('shake'); setTimeout(() => dots.classList.remove('shake'), 400); pin = ''; draw(); };
  setMsg(); draw();
  const fb = $('#face-btn');
  fb.classList.toggle('hidden', !(mode === 'unlock' && meta?.face));
  fb.onclick = async () => {
    try { msg.textContent = 'Abrindo…'; if (await unlockWithFace()) enterApp(); }
    catch (e) { setMsg(); if (e.name !== 'NotAllowedError') toast('Face ID não funcionou — use o PIN'); }
  };
  if (mode === 'unlock' && meta?.face && showLock.auto !== false) { showLock.auto = false; setTimeout(() => fb.click(), 300); }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  $('#pad').innerHTML = keys.map((k) => `<button class="${k === '' ? 'blank' : ''}" data-k="${k}">${k}</button>`).join('');
  $('#pad').onclick = async (e) => {
    const k = e.target.dataset?.k; if (k === undefined || k === '') return;
    if (k === '⌫') { pin = pin.slice(0, -1); draw(); return; }
    if (pin.length >= 6) return;
    pin += k; draw();
    if (pin.length < 6) return;
    if (mode === 'setup') {
      if (!confirming) { first = pin; pin = ''; confirming = true; setMsg(); draw(); return; }
      if (pin !== first) { confirming = false; first = ''; setMsg(); fail('Os PINs não batem — tente de novo'); return; }
      if (changing) {
        const m = getMeta(); const was = !!m.open; m.pin = await wrapWithSecret(pin); delete m.open; setMeta(m); toast(was ? '🔒 O app agora pede PIN ao abrir' : 'PIN alterado'); enterApp(); return;
      }
      // first run: new data key + recovery code
      DKRAW = rnd(32); KEY = await rawToKey(DKRAW);
      const code = newRecoveryCode();
      setMeta({ v: 2, pin: await wrapWithSecret(pin), rec: await wrapWithSecret(code.replace(/-/g, '')), face: null });
      showRecovery(code, () => {
        if (DB) { save().then(enterApp); } else { $('#lock').classList.add('hidden'); $('#welcome').classList.remove('hidden'); }
      });
      return;
    }
    msg.textContent = 'Abrindo…';
    try {
      const m = getMeta();
      if (m && m.v === 2) { await openWithRaw(await unwrapWithSecret(pin, m.pin)); try { localStorage.removeItem('rumo.legacy.bak'); } catch {} enterApp(); }   // the old-format safety copy isn't needed once the new one opens
      else {
        // version 1 (data encrypted directly with the PIN): open, then upgrade to the new key system
        const key = await deriveKey(pin, unb64(m.salt));
        DB = normalize(await decryptObj(JSON.parse(localStorage.getItem(K_DATA)), key));
        localStorage.setItem('rumo.legacy.bak', JSON.stringify({ meta: m, data: localStorage.getItem(K_DATA) })); // safety copy during upgrade
        DKRAW = rnd(32); KEY = await rawToKey(DKRAW);
        const code = newRecoveryCode();
        const nm = { v: 2, pin: await wrapWithSecret(pin), rec: await wrapWithSecret(code.replace(/-/g, '')), face: null };
        await save(); setMeta(nm);
        showRecovery(code, enterApp);
      }
    } catch (err) { console.warn(err); fail('PIN incorreto'); }
  };
}
function forgotPin() {
  const m = getMeta();
  if (!m?.rec) { alert('Esta versão do app ainda não tinha código de recuperação. A única saída é importar um backup (Ajustes não está acessível sem o PIN): apague o app da tela inicial, adicione de novo e importe seu backup.'); return; }
  openSheet(`<h3>Esqueci o PIN</h3><p class="small">Digite o código de recuperação que você anotou.</p>
    <div class="field"><label>Código</label><input id="rc-in" autocapitalize="characters" autocomplete="off" style="text-align:left" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"></div>
    <button class="btn primary block" id="rc-go">Abrir e criar novo PIN</button><button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $('#rc-go', el).onclick = async () => {
      try { await openWithRaw(await unwrapWithSecret(normCode($('#rc-in', el).value).replace(/-/g, ''), m.rec)); closeSheet(); showLock('setup'); }
      catch { toast('Código incorreto'); }
    };
  });
}
function lockNow() { DB = null; KEY = null; DKRAW = null; charts.forEach((c) => c.destroy()); charts = []; $('#view').innerHTML = ''; showLock.auto = true; showLock('unlock'); }
// Tap anywhere on a form row (the label too) to type in its box: easier than hitting the small box after coming back from another app
document.addEventListener('click', (e) => {
  if (e.target.closest('input, select, textarea, button, a, label input')) return;
  const f = e.target.closest('#sheet .field, #view .field'); if (!f) return;
  const i = f.querySelector('input:not([type=checkbox]):not([type=range]):not([type=date]), textarea'); if (i && document.activeElement !== i) { i.focus(); try { const n = i.value.length; i.setSelectionRange(n, n); } catch {} }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (DB && hiddenAt && Date.now() - hiddenAt > AUTOLOCK_MS && !getMeta()?.open) lockNow();
  else if (DB) maybeRefreshPrices();
});
$('#w-empty').onclick = async () => { DB = emptyDB(); await save(); enterApp(); };
if (PREVIEW && $('#w-demo')) { $('#w-demo').classList.remove('hidden'); $('#w-demo').onclick = async () => { DB = demoDB(); await save(); enterApp(); }; }
// invented example portfolio for the preview (no real data)
function demoDB() {
  const D = emptyDB(), now = new Date().toISOString(), td = today();
  Object.assign(D.prices, { gbpbrl: 7.26, usdbrl: 5.43, eurbrl: 6.31, BTC: 64852, ETH: 1803, XRP: 0.97, SOL: 73.29, BTC_24h: 1.02, ETH_24h: -0.2, XRP_24h: 2.59, SOL_24h: 4.4, updatedAt: now, assetsAt: now, fxSrc: 'planilha' });
  D.settings.aportePlanGBP = 1000; D.settings.auto = { acoes: true, fiis: true, stocks: true }; D.settings.lastBackup = now;
  const A = (cls, ticker, name, qty, price, avg, pc, extra = {}) => ({ id: uid(), cls, ticker, name, market: 'MANUAL', manualPrice: price, price, currency: 'BRL', avgCur: 'ASSET', qty, avg, pc, pcAt: td, priceAt: now, ...extra });
  D.assets = [
    A('acoes', 'BBSE3', 'BB Seguridade', 180, 43.12, 28.1, 42.8), A('acoes', 'ITSA4', 'Itaúsa', 500, 13.32, 8.05, 13.37), A('acoes', 'EGIE3', 'Engie Brasil', 200, 27.5, 29.0, 27.42),
    A('acoes', 'BBAS3', 'Banco do Brasil', 300, 17.78, 19.9, 18.07), A('acoes', 'SAPR4', 'Sanepar', 600, 6.7, 4.52, 6.63), A('acoes', 'TAEE11', 'Taesa', 50, 40.42, 36.1, 40.2),
    A('fiis', 'HGLG11', 'CSHG Logística', 120, 160.2, 165.4, 160.0), A('fiis', 'XPML11', 'XP Malls', 200, 105.3, 110.2, 104.9), A('fiis', 'MXRF11', 'Maxi Renda', 1500, 9.81, 10.2, 9.84), A('fiis', 'KNRI11', 'Kinea Renda Imobiliária', 100, 150.1, 145.0, 149.6),
    A('stocks', 'VWRP', 'Vanguard FTSE All-World', 60, 143.96, 120, 143.0, { currency: 'GBP', kind: 'ETF', avgCur: 'GBP' }),
    A('stocks', 'O', 'Realty Income', 40, 57.1, 45, 56.8, { currency: 'USD', kind: 'REIT', avgCur: 'GBP' }),
    A('stocks', 'AAPL', 'Apple', 8, 228.4, 150, 226.0, { currency: 'USD', kind: 'Stock', avgCur: 'GBP' }),
  ];
  Object.assign(D.balances, { t212cash: 3000, rfBrasil: 25000, caixa: 5000 });
  D.crypto = { people: ['Eu'], pre: { BTC: { Eu: 0.15 }, ETH: { Eu: 0.2 }, XRP: { Eu: 150 } }, fees: {}, log: [] };
  D.prices.cmid = { d: td, BTC: 64200, ETH: 1810, XRP: 0.95, SOL: 72 };
  DB = D; const P = portfolio(), n = natNow(P), c = catNow(P), T = P.total;
  // the last 13 closed months: steady growth with £1.000 a month
  const y = Number(ym().slice(0, 4)), last = Number(ym().slice(5)) - 1;
  for (let m = last - 13; m <= last; m++) { const f = 0.62 + 0.38 * ((m + 14 - last) / 15) + (((m % 3) + 3) % 3 === 0 ? -0.012 : 0.008);
    D.history.push({ month: ymAdd(`${y}-01`, m - 1), pat: Math.round(T * f * 0.985), aporteGBP: 1000, fx: 7.1 + m * 0.01, usd: 5.35, divFII: 950 + m * 12, divAcoes: 120 + (m % 4) * 40, divStocks: 18 + m, cat: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Math.round(v * f * 0.985)])), nat: { brl: n.brl * f * 0.985, gbp: n.gbp * f * 0.985, usd: n.usd * f * 0.985 }, savedAt: now }); }
  // daily records for the last 25 days
  for (let i = 25; i >= 1; i--) { const t = new Date(Date.now() - i * 864e5), f = 1 - i * 0.0006 + Math.sin(i / 2.5) * 0.004;
    D.daily.push({ d: ymdL(t), a: Object.fromEntries(D.assets.map((as, k) => [as.id, [+(as.price * (1 - i * 0.0012 * ((k % 3) - 1) + Math.sin(i / 2 + k) * 0.012)).toFixed(2), as.qty]])), v: T * f, g: 7.26, u: 5.43, c: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v * f])), n: { brl: n.brl * f, gbp: n.gbp * f, usd: n.usd * f } }); }
  const dm = (k) => ym() + '-' + String(k).padStart(2, '0');
  D.divLog = [{ id: uid(), type: 'fii', cur: 'BRL', amount: 132.0, date: dm(5), ticker: 'HGLG11' }, { id: uid(), type: 'fii', cur: 'BRL', amount: 165.0, date: dm(8), ticker: 'MXRF11' }, { id: uid(), type: 'acoes', cur: 'BRL', amount: 48.6, date: dm(10), ticker: 'BBSE3' }, { id: uid(), type: 'reits', cur: 'GBP', amount: 0.74, date: dm(12), ticker: 'O', g: 7.26 }];
  D.apLog = [{ id: uid(), gbp: 1000, dest: 'gbp', date: dm(5), g: 7.24, note: 'exemplo' }];
  D.draft = { month: ym(), divFII: null, divAcoes: null, divStocks: null, aporteGBP: null }; DB = null;
  return D;
}
$('#w-import').onclick = () => pickImport(true);

const PRICE_EVERY = 5 * 60 * 1000;   // while the app is open: shares every 5 min (Finnhub is real-time), the Google Sheet every 15
function maybeRefreshPrices() {
  const age = DB?.prices.updatedAt ? Date.now() - new Date(DB.prices.updatedAt) : Infinity;
  if (DB && age > PRICE_EVERY && !maybeRefreshPrices.wait) { maybeRefreshPrices.wait = true; RETRY.n = 0; setTimeout(() => { maybeRefreshPrices.wait = false; if (DB) refreshPrices(true); }, 1500); }
}
setInterval(() => { if (DB && !document.hidden) maybeRefreshPrices(); }, 60 * 1000);
// ---- dividends as they arrive: each payment is logged; the month's totals are the sum of its payments
const DTYPES = {
  fii: { n: 'FIIs', f: 'divFII', cur: 'BRL', cls: 'fiis' }, acoes: { n: 'Ações', f: 'divAcoes', cur: 'BRL', cls: 'acoes' },
  stocks: { n: 'Stocks', f: 'divStocks', cur: 'GBP', cls: 'stocks', kinds: ['Stock', 'ETF'] }, reits: { n: 'REITs', f: 'divStocks', cur: 'GBP', cls: 'stocks', kinds: ['REIT'] },
};
const DIV_FIELDS = ['divFII', 'divAcoes', 'divStocks'];
function divInField(e, field) {   // FIIs/Ações in R$, Stocks+REITs in £ (as the monthly fields have always been)
  const pr = DB.prices, g = e.g || pr.gbpbrl || 1, rate = { BRL: 1, GBP: g, USD: e.u || pr.usdbrl || 1, EUR: e.e || pr.eurbrl || 1 }[e.cur] || 1;
  const brlV = e.amount * rate; return field === 'divStocks' ? brlV / g : brlV;
}
function divSums(month) {
  const out = {}, L = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === month);
  for (const e of L) { const f = DTYPES[e.type].f; out[f] = (out[f] || 0) + divInField(e, f); }
  for (const f of DIV_FIELDS) if (f in out) out[f] = Math.round(out[f] * 100) / 100;
  return out;
}
function applyDivLog(month) {
  const sums = divSums(month), h = DB.history.find((x) => x.month === month);
  for (const f of DIV_FIELDS) {
    const logged = (DB.divLog || []).some((e) => e.date.slice(0, 7) === month && DTYPES[e.type].f === f);
    if (!logged) continue;
    if (DB.draft.month === month) DB.draft[f] = sums[f];
    if (h) h[f] = sums[f];
  }
}
const lastDiv = () => [...(DB.divLog || [])].sort((a, b) => (a.at || a.date).localeCompare(b.at || b.date)).pop() || null;
const divLabel = (e) => (e.cur === 'GBP' ? gbp(e.amount, 2) : e.cur === 'USD' ? usd(e.amount, 2) : e.cur === 'EUR' ? '€ ' + nf2.format(e.amount) : brl(e.amount, 2));
const dmy = (d) => new Date(d + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
function editDiv(id) {
  const x = id ? DB.divLog.find((e) => e.id === id) : { id: uid(), type: 'fii', cur: 'BRL', amount: null, date: today(), ticker: '' };
  const tickers = (t) => { const D = DTYPES[t]; return [...new Set((DB.assets || []).filter((a) => a.cls === D.cls && (!D.kinds || D.kinds.includes(a.kind || 'Stock'))).map((a) => a.ticker))].sort(); };
  openSheet(`<h3>${id ? 'Editar dividendo' : 'Recebi dividendos'}</h3>
    <div class="field"><label>Tipo</label><select id="dv-t">${Object.entries(DTYPES).map(([k, v]) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${v.n}</option>`).join('')}</select></div>
    <div class="field"><label>Moeda</label><select id="dv-c">${[['BRL', 'R$'], ['GBP', '£'], ['USD', 'US$'], ['EUR', '€']].map(([v, l]) => `<option value="${v}" ${x.cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Valor recebido</label><input id="dv-a" class="pt" inputmode="decimal" value="${fmtN(x.amount, 2)}"></div>
    <div class="field"><label>Data</label><input type="date" id="dv-d" value="${x.date}"></div>
    <div class="tk-field"><label>Ticker <small>opcional — comece a digitar</small></label>
      <input id="dv-k" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" value="${esc(x.ticker || '')}" placeholder="ex.: HGLG11">
      <div class="tk-dd hidden" id="dv-sug"></div></div>
    ${placeSelect('dv-pl', id ? x.to || '' : (DB.settings.lastTo || {}).div || '', 'Onde caiu')}
    <button class="btn primary block" id="dv-save">Salvar</button>
    ${id ? '<button class="btn danger block" id="dv-del">Apagar</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    // dropdown under the box: only while typing, at most 5 of your own tickers of this type
    const dd = $('#dv-sug', el), box = $('#dv-k', el);
    const fill = () => {
      const q = box.value.trim().toUpperCase(), all = tickers($('#dv-t', el).value);
      if (!q || document.activeElement !== box) { dd.classList.add('hidden'); return; }
      const L = [...all.filter((t) => t.startsWith(q)), ...all.filter((t) => !t.startsWith(q) && t.includes(q))];
      if (L.length === 1 && L[0] === q) { dd.classList.add('hidden'); return; }
      dd.innerHTML = L.length ? L.slice(0, 5).map((t) => `<button type="button" data-tk="${esc(t)}"><b>${esc(t.slice(0, t.indexOf(q)))}<u>${esc(q)}</u>${esc(t.slice(t.indexOf(q) + q.length))}</b><span>${DTYPES[$('#dv-t', el).value].n}</span></button>`).join('')
        : '<div class="tk-none">Nenhum ativo seu com esse nome — pode salvar assim mesmo</div>';
      dd.classList.remove('hidden');
      $$('[data-tk]', dd).forEach((b) => {   // keep the keyboard open while tapping, choose on the finished tap (so nothing underneath gets it)
        b.onpointerdown = (e) => e.preventDefault();
        b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); box.value = b.dataset.tk; dd.classList.add('hidden'); box.blur(); };
      });
    };
    box.addEventListener('input', fill); box.addEventListener('focus', fill); box.addEventListener('blur', () => setTimeout(() => dd.classList.add('hidden'), 250));
    $('#dv-t', el).onchange = () => { $('#dv-c', el).value = DTYPES[$('#dv-t', el).value].cur; fill(); }; fill();
    if (!id) setTimeout(() => $('#dv-a', el).focus(), 250);
    $('#dv-save', el).onclick = async () => {
      const o = { ...x, type: $('#dv-t', el).value, cur: $('#dv-c', el).value, amount: parsePT($('#dv-a', el).value), date: $('#dv-d', el).value || today(),
        ticker: tickOk($('#dv-k', el).value), at: new Date().toISOString(), g: DB.prices.gbpbrl, u: DB.prices.usdbrl, e: DB.prices.eurbrl };
      if (!(o.amount > 0)) return toast('Digite o valor');
      const pl = $('#dv-pl', el).value; o.to = pl || undefined; o.toAmt = pl ? toPlace(o.amount, o.cur, pl, o) : undefined;
      const m = o.date.slice(0, 7), f = DTYPES[o.type].f;
      const firstOfMonth = !(DB.divLog || []).some((e) => e.id !== o.id && e.date.slice(0, 7) === m && DTYPES[e.type].f === f);
      const typed = DB.draft.month === m ? DB.draft[f] : DB.history.find((h) => h.month === m)?.[f];
      if (firstOfMonth && typed) {   // keep what was typed by hand before switching this month to logged payments
        const keep = await ask(`${ymLong(m)} já tem ${f === 'divStocks' ? gbp(typed, 2) : brl(typed, 2)} de dividendos ${f === 'divStocks' ? 'Stocks/REITs' : DTYPES[o.type].n} digitados à mão.\n\nGuardar esse valor como um lançamento (para não perder) e somar o novo?`);
        if (keep) DB.divLog.push({ id: uid(), type: f === 'divStocks' ? 'stocks' : o.type, cur: f === 'divStocks' ? 'GBP' : 'BRL', amount: typed, date: m + '-01', ticker: '', note: 'digitado antes', at: new Date(0).toISOString(), g: DB.prices.gbpbrl });
      }
      const old = DB.divLog.find((e) => e.id === o.id)?.date.slice(0, 7);
      const i = DB.divLog.findIndex((e) => e.id === o.id); if (i > -1) placeApply(DB.divLog[i], -1); placeApply(o, 1); (DB.settings.lastTo ||= {}).div = o.to || '';
      if (i > -1) DB.divLog[i] = o; else DB.divLog.push(o);
      applyDivLog(m); if (old && old !== m) applyDivLog(old);
      await save(); closeSheet(); render(); fillMissingFx(); doneTick(); toast(`✓ ${divLabel(o)}${o.ticker ? ' · ' + o.ticker : ''} em ${ymLong(m)}${placeTxt(o)}`);
    };
    if (id) $('#dv-del', el).onclick = async () => {
      if (!(await ask('Apagar este dividendo?', { yes: 'Sim, apagar', danger: true }))) return;
      const m = x.date.slice(0, 7), f = DTYPES[x.type].f; placeApply(x, -1); DB.divLog = DB.divLog.filter((e) => e.id !== id);
      const still = DB.divLog.some((e) => e.date.slice(0, 7) === m && DTYPES[e.type].f === f);
      if (!still) { if (DB.draft.month === m) DB.draft[f] = null; const h = DB.history.find((q) => q.month === m); if (h) h[f] = null; } else applyDivLog(m);
      await save(); closeSheet(); render();
    };
  });
}
function divLogList(limit) {
  const L = [...(DB.divLog || [])].sort((a, b) => b.date.localeCompare(a.date) || (b.at || '').localeCompare(a.at || '')).slice(0, limit);
  return L.length ? L.map((e) => `<div class="item click" data-div="${e.id}"><div><div class="t">${DTYPES[e.type].n}${e.ticker ? ' · ' + esc(e.ticker) : ''}</div><div class="s">${new Date(e.date + 'T12:00').toLocaleDateString('pt-BR')}${e.note ? ' · ' + esc(e.note) : ''}</div></div><div class="r"><div class="t">${divLabel(e)}</div>${e.cur !== 'BRL' ? `<div class="s">${brl(divInField(e, 'divFII'), 2)}</div>` : ''}</div></div>`).join('')
    : '<p class="muted small">Nenhum dividendo lançado ainda.</p>';
}
const wireDivList = () => $$('#view [data-div]').forEach((el) => (el.onclick = () => editDiv(el.dataset.div)));

// ---- aportes with their date: the month's aporte is the sum; daily returns use the exact day the money arrived
const apBRL = (e) => (typeof e.brl === 'number' ? e.brl : e.gbp * (e.g || DB.prices.gbpbrl || 0));   // typed in R$ → exact R$
// ---- base currency: every return is measured in it (Ajustes). R$ by default; £ for someone whose life is in the UK.
// Amounts on screen still follow ⇄; only percentages and results depend on the base. Exchange rate always included.
const BASE = () => (DB?.settings?.base === 'GBP' ? 'GBP' : 'BRL');
const BSYM = () => (BASE() === 'GBP' ? '£' : 'R$');
const inB = (vBRL, g) => (BASE() === 'GBP' ? vBRL / (num(g) || num(DB.prices.gbpbrl) || 1) : vBRL);   // R$ at that day's rate → base
const fromB = (vB) => (BASE() === 'GBP' ? vB * num(DB.prices.gbpbrl) : vB);                            // base → R$ at today's rate (for ⇄ display)
const apB = (e) => (BASE() === 'GBP' ? num(e.gbp) : apBRL(e));
const apMonthB = (m, fx, gbpTot) => (BASE() === 'GBP' ? num(gbpTot) : apMonthBRL(m, fx, gbpTot));
// a month's aportes in R$: each logged entry at the rate of its own day (typed in R$ = exact); only a monthly total typed by hand, with no entries behind it, uses the month's rate
const apMonthBRL = (m, fx, gbpTot) => { const L = (DB.apLog || []).filter((e) => e.date.slice(0, 7) === m);
  return L.reduce((t, e) => t + apBRL(e), 0) + (num(gbpTot) - L.reduce((t, e) => t + num(e.gbp), 0)) * num(fx); };
// Modified Dietz weight of a month's new money, in the base currency. Each logged aporte/retirada counts for the part of the
// period it was invested: an entry on day d of a T-day period counts (T − d) ÷ T (end of day d). A total typed by hand with
// no dated entries behind it keeps the old mid-month guess (½). T = days in the month, or days so far for the current month.
const daysInM = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
const periodDays = (m) => (m === ym() ? new Date().getDate() : daysInM(m));
const apWeightB = (m, fx, gbpTot, T = periodDays(m)) => { const L = (DB.apLog || []).filter((e) => e.date.slice(0, 7) === m);
  let w = 0; for (const e of L) w += apB(e) * Math.max(0, Math.min(1, (T - Number(e.date.slice(8))) / T));
  const rest = num(gbpTot) - L.reduce((t, e) => t + num(e.gbp), 0); return w + 0.5 * (BASE() === 'GBP' ? rest : rest * num(fx)); };
const apTxt = (e) => (typeof e.brl === 'number' ? brl(Math.abs(e.brl)) : gbp(Math.abs(e.gbp), 2));
// once you log aportes in the app, a month with no entries simply had no new money (0), instead of "não informado"
const apLogStart = () => { let m = null; for (const e of DB.apLog || []) if (e.note !== 'digitado antes' && (!m || e.date < m)) m = e.date; return m ? m.slice(0, 7) : null; };
const apOf = (month, typed) => { const a = apSum(month); if (a !== null) return a; if (typed !== null && typed !== undefined) return typed; const st = apLogStart(); return st && month >= st ? 0 : null; };
function apSum(month) { const L = (DB.apLog || []).filter((e) => e.date.slice(0, 7) === month); return L.length ? Math.round(L.reduce((a, e) => a + e.gbp, 0) * 100) / 100 : null; }
function applyApLog(month) {
  const v = apSum(month); if (v === null) return;
  if (DB.draft.month === month) DB.draft.aporteGBP = v;
  const h = DB.history.find((x) => x.month === month); if (h) h.aporteGBP = v;
}
const lastAp = () => [...(DB.apLog || [])].sort((a, b) => (a.at || a.date).localeCompare(b.at || b.date)).pop() || null;
function editAp(id) {
  const x = id ? DB.apLog.find((e) => e.id === id) : { id: uid(), gbp: null, date: today(), note: '' };
  let out = num(x.gbp) < 0;
  openSheet(`<h3 id="ap-h">${id ? (out ? 'Editar retirada' : 'Editar aporte') : 'Fiz um aporte'}</h3>
    <div class="seg ap-seg" style="margin:4px 0 10px"><button data-k="in" class="${out ? '' : 'on'}">Aporte</button><button data-k="out" class="${out ? 'on' : ''}">Retirada</button><button data-k="mv">Mover</button></div>
    <div class="small muted" style="margin-bottom:8px" id="ap-hint"></div>
    <div class="field"><label id="ap-v-l">Valor (£)</label><input id="ap-v" class="pt" inputmode="decimal" value="${x.gbp === null || x.gbp === undefined ? '' : fmtN(Math.abs(typeof x.brl === 'number' ? x.brl : x.gbp), 2)}"></div>
    <div class="field"><label>Data</label><input type="date" id="ap-d" value="${x.date}"></div>
    <div class="field"><label><span id="ap-to-l">Para onde foi</span><small id="ap-to-h"></small></label><select id="ap-to">${(() => { const sel = id ? apOptOf(x) : (DB.settings.lastTo || {}).ap2 || 't212cash'; return Object.entries(AP_OPTS).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${v.n} (${v.cur})</option>`).join(''); })()}</select></div>
    <div id="ap-coinbox" class="hidden">${coinFields('ap', x.opId ? (DB.crypto.log.find((o) => o.id === x.opId) || {}) : {})}</div>
    <div class="field"><label>Nota<small>opcional</small></label><input id="ap-n" value="${esc(x.note || '')}" style="text-align:left" placeholder="ex.: salário"></div>
    <button class="btn primary block" id="ap-save">Salvar</button>
    ${id ? '<button class="btn danger block" id="ap-del">Apagar</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat); if (!id) setTimeout(() => $('#ap-v', el).focus(), 250);
    const mode = () => { $$('.ap-seg button', el).forEach((b) => b.classList.toggle('on', b.dataset.k === (out ? 'out' : 'in')));   // Mover opens its own form, so it is never 'on' here
      $('#ap-hint', el).textContent = out ? 'Dinheiro que você TIROU dos investimentos. Depois atualize o saldo de onde saiu.' : 'Dinheiro NOVO que entrou nos investimentos.';
      $('#ap-to-l', el).textContent = out ? 'De onde saiu' : 'Para onde foi'; if (!id) $('#ap-h', el).textContent = out ? 'Fiz uma retirada' : 'Fiz um aporte';
      const hint = $('#ap-to-h', el); if (hint) hint.textContent = AP_OPTS[$('#ap-to', el).value].to ? (out ? 'sai do saldo sozinho' : 'soma no saldo sozinho') : (out ? '' : 'atualize a quantidade'); };
    $$('.ap-seg button', el).forEach((b) => (b.onclick = () => { if (b.dataset.k === 'mv') return editMove(null, id ? x : null); out = b.dataset.k === 'out'; mode(); curL(); })); mode();
    const curL = () => { $('#ap-v-l', el).textContent = AP_OPTS[$('#ap-to', el).value].dest === 'brl' ? 'Valor (R$)' : 'Valor (£)'; $('#ap-coinbox', el).classList.toggle('hidden', out || $('#ap-to', el).value !== 'cripto'); mode(); };
    $('#ap-to', el).addEventListener('change', curL); curL();
    $('#ap-save', el).onclick = async () => {
      const raw = $('#ap-v', el).value.trim(), neg = out || raw.startsWith('-'), v = parsePT(raw.replace(/^-/, ''));
      if (!v) return toast('Digite o valor');
      if (neg && !id) {   // the most common mistake: a transfer between your own accounts logged as a retirada
        const left = await ask('Esse dinheiro saiu do seu patrimônio (gasto, conta paga) ou só mudou de conta (ex.: T212 → Coinbase para comprar cripto)?', { yes: 'Saiu (gasto)', no: 'Só mudou de conta' });
        if (!left) { const k = $('#ap-to', el).value; return editMove(null, null, { from: MV_FROM[k] ? k : 't212cash', amt: v, date: $('#ap-d', el).value || today(), note: $('#ap-n', el).value.trim() }); }
      }
      const opt = AP_OPTS[$('#ap-to', el).value], inBRL = opt.dest === 'brl', g0 = DB.prices.gbpbrl || 1, sv = neg ? -v : v;
      const o = { ...x, gbp: inBRL ? Math.round((sv / g0) * 100) / 100 : sv, brl: inBRL ? sv : undefined, gFixed: false, date: $('#ap-d', el).value || today(), dest: opt.dest, note: $('#ap-n', el).value.trim(), at: new Date().toISOString(), g: DB.prices.gbpbrl, u: DB.prices.usdbrl };
      const pl = opt.to; o.to = pl || undefined; o.toAmt = pl ? toPlace(inBRL ? sv : o.gbp, inBRL ? 'BRL' : 'GBP', pl, { g: o.g }) : undefined;
      const cf = !neg && $('#ap-to', el).value === 'cripto' ? readCoin('ap', el) : null; if (cf === false) return;
      o.opId = linkBuy(x.opId, cf, o.date);   // the coins bought with this money go into the crypto log (one step)
      const m = o.date.slice(0, 7), first = !(DB.apLog || []).some((e) => e.id !== o.id && e.date.slice(0, 7) === m);
      const typed = DB.draft.month === m ? DB.draft.aporteGBP : DB.history.find((h) => h.month === m)?.aporteGBP;
      if (first && typed) {
        const keep = await ask(`${ymLong(m)} já tem ${gbp(typed, 2)} de aporte digitado à mão.\n\nGuardar esse valor como um lançamento (para não perder) e somar este?`);
        if (keep) DB.apLog.push({ id: uid(), gbp: typed, date: m + '-01', note: 'digitado antes', at: new Date(0).toISOString(), g: DB.history.find((h) => h.month === m)?.fx || DB.prices.gbpbrl });
      }
      const old = DB.apLog.find((e) => e.id === o.id)?.date.slice(0, 7);
      const i = DB.apLog.findIndex((e) => e.id === o.id); if (i > -1) placeApply(DB.apLog[i], -1); placeApply(o, 1); (DB.settings.lastTo ||= {}).ap2 = $('#ap-to', el).value;
      if (i > -1) DB.apLog[i] = o; else DB.apLog.push(o);
      applyApLog(m); if (old && old !== m) { if (apSum(old) === null) { if (DB.draft.month === old) DB.draft.aporteGBP = null; const h = DB.history.find((q) => q.month === old); if (h) h.aporteGBP = null; } else applyApLog(old); }
      await save(); closeSheet(); render(); fillMissingFx();
      doneTick(); toast(o.to ? `✓ ${o.gbp < 0 ? 'Retirada' : 'Aporte'} de ${apTxt(o)}${placeTxt(o)}` : `✓ ${o.gbp < 0 ? 'Retirada' : 'Aporte'} de ${apTxt(o)} em ${new Date(o.date + 'T12:00').toLocaleDateString('pt-BR')} — atualize hoje os saldos/quantidades que mudaram`, 5000);
    };
    if (id) $('#ap-del', el).onclick = async () => { if (await delAp(id)) { closeSheet(); render(); } };
  });
}
async function delAp(id) {
  const x = DB.apLog.find((e) => e.id === id); if (!x) return false;
  if (!(await ask(`Apagar ${x.gbp < 0 ? 'esta retirada' : 'este aporte'} de ${apTxt(x)} (${new Date(x.date + 'T12:00').toLocaleDateString('pt-BR')})?`, { yes: 'Sim, apagar', danger: true }))) return false;
  const m = x.date.slice(0, 7); placeApply(x, -1); linkBuy(x.opId, null); DB.apLog = DB.apLog.filter((e) => e.id !== id);
  if (apSum(m) === null) { if (DB.draft.month === m) DB.draft.aporteGBP = 0; const h = DB.history.find((q) => q.month === m); if (h) h.aporteGBP = 0; } else applyApLog(m);   // no entries left = £0 that month
  await save(); return true;
}
// coin details (crypto bought with this money): optional — blank = nothing logged in the crypto register
function coinFields(px, o = {}) {
  const c = DB.crypto;
  return `<div class="small muted" style="margin:2px 0 6px">Compra de cripto <small>(deixe em branco se já lançou em Cripto)</small></div>
    ${c.people.length > 1 ? `<div class="field"><label>Quem</label><select id="${px}-who">${c.people.map((w) => `<option ${w === (o.name || c.people[0]) ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>Moeda</label><select id="${px}-coin">${COINS.map((co) => `<option ${co.k === (o.coin || 'BTC') ? 'selected' : ''}>${co.k}</option>`).join('')}</select></div>
    <div class="field"><label>Quantidade</label><input id="${px}-qty" class="pt" inputmode="decimal" value="${o.qty ? fmtN(o.qty, 8) : ''}"></div>
    <div class="field"><label>Valor pago (US$)<small>com taxas</small></label><input id="${px}-usd" class="pt" inputmode="decimal" value="${o.value ? fmtN(o.value, 2) : ''}"></div>`;
}
function readCoin(px, el) {   // null = nothing to log · false = half filled (toast shown)
  const q = parsePT($(`#${px}-qty`, el)?.value || ''), u = parsePT($(`#${px}-usd`, el)?.value || '');
  if (!q && !u) return null; if (!(q > 0) || !(u > 0)) { toast('Para lançar a compra, preencha quantidade e valor pago (ou deixe os dois em branco)'); return false; }
  return { name: $(`#${px}-who`, el)?.value || DB.crypto.people[0], coin: $(`#${px}-coin`, el).value, qty: q, value: u, price: u / q };
}
function linkBuy(opId, cf, date) {   // create / update / remove the Buy row tied to an aporte or a move
  const c = DB.crypto; c.log = c.log.filter((o) => o.id !== opId);
  if (!cf) return undefined; const id = opId || uid();
  c.log.push({ id, date, op: 'Buy', ...cf }); c.log.sort((a, b) => (a.date || '').localeCompare(b.date || '')); return id;
}
// ---- moving money between your own accounts: balances change, results don't (not an aporte, not a retirada)
const MV_FROM = { t212cash: 'T212 caixa', caixa: 'Caixa', rfBrasil: 'Renda fixa' };
const MV_TO = { ...MV_FROM, cripto: 'Cripto' };
function mvApply(e, sign) {
  const b = DB.balances, at = new Date().toISOString(); (DB.settings.balAt ||= {});
  if (PLACES[e.from]) { b[e.from] = Math.round((num(b[e.from]) - sign * num(e.amt)) * 100) / 100; DB.settings.balAt[e.from] = at; }
  if (PLACES[e.to] && e.toAmt) { b[e.to] = Math.round((num(b[e.to]) + sign * num(e.toAmt)) * 100) / 100; DB.settings.balAt[e.to] = at; }
}
const mvTxt = (e) => `${PLACES[e.from]?.cur === 'GBP' ? gbp(e.amt, 2) : brl(e.amt, 2)} · ${MV_FROM[e.from] || e.from} → ${MV_TO[e.to] || e.to}`;
function editMove(id, fromAp, pre) {   // fromAp: an aporte/retirada being turned into a move · pre: values typed in the retirada form
  const x = id ? (DB.mvLog || []).find((e) => e.id === id) : { id: uid(), date: fromAp?.date || today(), from: fromAp && fromAp.gbp < 0 && MV_FROM[fromAp.to] ? fromAp.to : 't212cash', amt: fromAp ? Math.abs(typeof fromAp.brl === 'number' ? fromAp.brl : fromAp.gbp) : null, to: 'cripto', note: fromAp?.note || '', ...(pre || {}) };
  const op = x.opId ? DB.crypto.log.find((o) => o.id === x.opId) || {} : {};
  openSheet(`<h3>${id ? 'Editar movimentação' : 'Mover entre contas'}</h3>
    <div class="small muted" style="margin:-2px 0 10px">Dinheiro que mudou de lugar entre suas contas. Não é aporte nem retirada: os saldos mudam, seus resultados não.${fromAp ? '<br><b>Este lançamento vai virar uma movimentação.</b>' : ''}</div>
    <div class="field"><label>De</label><select id="mv-from">${Object.entries(MV_FROM).map(([k, n]) => `<option value="${k}" ${k === x.from ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="field"><label id="mv-v-l">Valor</label><input id="mv-v" class="pt" inputmode="decimal" value="${x.amt ? fmtN(x.amt, 2) : ''}"></div>
    <div class="field"><label>Para</label><select id="mv-to">${Object.entries(MV_TO).map(([k, n]) => `<option value="${k}" ${k === x.to ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="field hidden" id="mv-in-f"><label id="mv-in-l">Chegou</label><input id="mv-in" class="pt" inputmode="decimal" value="${x.toAmt ? fmtN(x.toAmt, 2) : ''}"></div>
    <div id="mv-coinbox" class="hidden">${coinFields('mv', op)}</div>
    <div class="field"><label>Data</label><input type="date" id="mv-d" value="${x.date}"></div>
    <div class="field"><label>Nota<small>opcional</small></label><input id="mv-n" value="${esc(x.note || '')}" style="text-align:left" placeholder="ex.: comprar bitcoin"></div>
    <button class="btn primary block" id="mv-save">Salvar</button>
    ${id ? '<button class="btn danger block" id="mv-del">Apagar</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    const sym = (k) => (PLACES[k]?.cur === 'GBP' ? '£' : 'R$');
    let typedIn = !!x.toAmt; $('#mv-in', el).addEventListener('input', () => (typedIn = true));
    const sync = () => { const f = $('#mv-from', el).value, t = $('#mv-to', el).value, v = parsePT($('#mv-v', el).value);
      $('#mv-v-l', el).textContent = `Valor (${sym(f)})`; $('#mv-coinbox', el).classList.toggle('hidden', t !== 'cripto');
      const cross = PLACES[t] && PLACES[t].cur !== PLACES[f].cur; $('#mv-in-f', el).classList.toggle('hidden', !cross);
      if (cross) { $('#mv-in-l', el).textContent = `Chegou (${sym(t)})`; if (!typedIn && v) $('#mv-in', el).value = fmtN(toPlace(v, PLACES[f].cur, t, { g: DB.prices.gbpbrl }), 2); } };
    ['#mv-from', '#mv-to'].forEach((k) => ($(k, el).onchange = sync)); $('#mv-v', el).addEventListener('input', sync); sync();
    $('#mv-save', el).onclick = async () => {
      const f = $('#mv-from', el).value, t = $('#mv-to', el).value, v = parsePT($('#mv-v', el).value);
      if (!(v > 0)) return toast('Digite o valor'); if (f === t) return toast('Escolha contas diferentes');
      const cf = t === 'cripto' ? readCoin('mv', el) : null; if (cf === false) return;
      const toAmt = PLACES[t] ? (PLACES[t].cur === PLACES[f].cur ? v : parsePT($('#mv-in', el).value) || toPlace(v, PLACES[f].cur, t, { g: DB.prices.gbpbrl })) : 0;
      const o = { id: x.id, date: $('#mv-d', el).value || today(), from: f, amt: v, to: t, toAmt, note: $('#mv-n', el).value.trim(), at: new Date().toISOString() };
      DB.mvLog ||= []; const i = DB.mvLog.findIndex((e) => e.id === o.id); if (i > -1) mvApply(DB.mvLog[i], -1);
      o.opId = linkBuy(x.opId, cf, o.date);
      if (fromAp) {   // the old aporte/retirada stops counting as new money; its balance change is undone and replaced by this move
        placeApply(fromAp, -1); linkBuy(fromAp.opId, null); DB.apLog = DB.apLog.filter((e) => e.id !== fromAp.id); const m = fromAp.date.slice(0, 7);
        if (apSum(m) === null) { if (DB.draft.month === m) DB.draft.aporteGBP = 0; const h = DB.history.find((q) => q.month === m); if (h) h.aporteGBP = 0; } else applyApLog(m);
      }
      mvApply(o, 1); if (i > -1) DB.mvLog[i] = o; else DB.mvLog.push(o);
      await save(); closeSheet(); render(); doneTick(); toast(`✓ Movido: ${mvTxt(o)}${o.opId ? ' · compra lançada em Cripto' : ''}`, 5000);
    };
    if (id) $('#mv-del', el).onclick = async () => { if (!(await ask('Apagar esta movimentação? Os saldos voltam ao que eram.', { yes: 'Sim, apagar', danger: true }))) return;
      mvApply(x, -1); linkBuy(x.opId, null); DB.mvLog = DB.mvLog.filter((e) => e.id !== id); await save(); closeSheet(); render(); };
  });
}
function openApList() {
  const MV = [...(DB.mvLog || [])].sort((a, b) => b.date.localeCompare(a.date));
  openSheet(`<h3>Aportes e retiradas</h3><div class="small muted" style="margin-bottom:6px">Toque para editar · × para apagar</div>${apList()}
    ${MV.length ? `<div class="ps-h">Movimentações entre contas</div>${MV.map((e) => `<div class="item click" data-mv="${e.id}"><div><div class="t">${new Date(e.date + 'T12:00').toLocaleDateString('pt-BR')}</div><div class="s">${e.note ? esc(e.note) + ' · ' : ''}${MV_FROM[e.from]} → ${MV_TO[e.to]}</div></div><div class="r"><div class="t">↔ ${PLACES[e.from]?.cur === 'GBP' ? gbp(e.amt, 2) : brl(e.amt, 2)}</div></div></div>`).join('')}` : ''}
    <button class="btn block" id="ap-manual" style="margin-top:10px">+ Adicionar à mão <small class="muted">— só o aporte, sem mexer em saldos</small></button>
    <button class="btn block" onclick="closeSheet()">Fechar</button>`, (el) => {
    $('#ap-manual', el).onclick = () => editAp(null);
    $$('[data-ap]', el).forEach((x) => (x.onclick = () => editAp(x.dataset.ap)));
    $$('[data-mv]', el).forEach((x) => (x.onclick = () => editMove(x.dataset.mv)));
    $$('[data-apx]', el).forEach((b) => (b.onclick = async (e) => { e.stopPropagation(); if (await delAp(b.dataset.apx)) { render(); openApList(); } }));
  });
}
function apList() {
  const L = [...(DB.apLog || [])].sort((a, b) => b.date.localeCompare(a.date));
  return L.length ? L.map((e) => `<div class="item click" data-ap="${e.id}"><div><div class="t">${new Date(e.date + 'T12:00').toLocaleDateString('pt-BR')}</div><div class="s">${e.note ? esc(e.note) : e.gbp < 0 ? 'retirada' : 'aporte'} · ${AP_OPTS[apOptOf(e)].n}</div></div><div class="r" style="display:flex;align-items:center;gap:10px"><div>${typeof e.brl === 'number' ? `<div class="t ${e.gbp < 0 ? 'neg' : ''}">${brl(e.brl)}</div><div class="s">${gbp(e.gbp, 2)}</div>` : `<div class="t ${e.gbp < 0 ? 'neg' : ''}">${gbp(e.gbp, 2)}</div><div class="s">${brl(apBRL(e))}</div>`}</div><button class="apx" data-apx="${e.id}" aria-label="Apagar">×</button></div></div>`).join('') : '<p class="muted small">Nenhum aporte lançado ainda.</p>';
}
// daily chained return for a month: needs a snapshot from the last days of the month before
function dailyMonth(month) {
  const D = DB.daily || [], start = month + '-01', base = [...D].filter((x) => x.d < start).pop();
  if (!base || (new Date(start) - new Date(base.d)) / 864e5 > 7) return null;
  const pts = [base, ...D.filter((x) => x.d.slice(0, 7) === month)]; if (pts.length < 2) return null;
  let f = 1, gain = 0, cfT = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], cf = (DB.apLog || []).filter((e) => e.date > a.d && e.date <= b.d).reduce((s2, e) => s2 + apB(e), 0);
    const va = inB(a.v, a.g), vb = inB(b.v, b.g);
    if (va > 0) f *= 1 + (vb - va - cf) / va; gain += vb - va - cf; cfT += cf;
  }
  return { month, r: f - 1, gain, aporte: cfT, daily: true, days: pts.length - 1, start: inB(pts[0].v, pts[0].g), end: inB(pts.at(-1).v, pts.at(-1).g), method: `cadeia diária (${pts.length - 1} dias)` };
}

// old months (imported from the spreadsheet) have no GBP/BRL rate: fetch the official rate of the month's last day (ECB, Frankfurter)
async function fxOn(date) {   // official GBP/BRL of a past day (ECB via Frankfurter)
  for (const u of ['https://api.frankfurter.dev/v1/' + date + '?base=GBP&symbols=BRL', 'https://api.frankfurter.app/' + date + '?from=GBP&to=BRL']) {
    try { const j = await fetchJSON(u); if (j?.rates?.BRL) return j.rates.BRL; } catch (e) { console.warn('fx hist', u, e); }
  }
  return null;
}
async function fxPair(date, cur) {   // USD/BRL or EUR/BRL of a past day
  for (const u of ['https://api.frankfurter.dev/v1/' + date + '?base=' + cur + '&symbols=BRL', 'https://api.frankfurter.app/' + date + '?from=' + cur + '&to=BRL']) {
    try { const j = await fetchJSON(u); if (j?.rates?.BRL) return j.rates.BRL; } catch (e) { console.warn('fx hist', u, e); }
  }
  return null;
}
async function fillMissingFx() {
  if (PREVIEW) return;
  if (!DB || !navigator.onLine) return; let changed = false;
  for (const h of DB.history) {
    if (h.fx || h.aporteGBP === null || h.aporteGBP === undefined || !num(h.aporteGBP)) continue;
    const [y, m] = h.month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const rate = await fxOn(last); if (rate) { h.fx = rate; h.fxAuto = true; changed = true; }
  }
  for (const e of DB.divLog || []) {   // dividends paid in £/US$/€ on a past day get that day's rate
    if (e.cur === 'BRL' || e.gFixed || e.date >= today()) continue;
    const g = await fxOn(e.date); if (g) { const k = e.cur === 'GBP' ? null : await fxPair(e.date, e.cur); e.g = g; if (e.cur === 'USD' && k) e.u = k; if (e.cur === 'EUR' && k) e.e = k; if (e.cur === 'GBP' || k) e.gFixed = true; changed = true; }   // a missing US$/€ rate is tried again next time
  }
  for (const e of DB.apLog || []) {   // aportes logged with a past date get that day's rate
    if (e.gFixed || e.date >= today()) continue;
    const rate = await fxOn(e.date); if (rate) { e.g = rate; if (typeof e.brl === 'number') e.gbp = Math.round((e.brl / rate) * 100) / 100; const u = e.dest === 'usd' ? await fxPair(e.date, 'USD') : null; if (u) e.u = u; if (e.dest !== 'usd' || u) e.gFixed = true; changed = true; }
  }
  for (const h of DB.history.filter((x) => typeof x.pat === 'number' && !x.nat).slice(-4)) {   // recent months: both rates of the month's last day
    if (h.fx && h.usd) continue; const [y, m] = h.month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    if (!h.fx) { const g = await fxOn(last); if (g) { h.fx = g; h.fxAuto = true; changed = true; } }
    if (!h.usd) { const u = await fxPair(last, 'USD'); if (u) { h.usd = u; changed = true; } }
  }
  // still missing (offline or service down): use the nearest saved month's rate, so the month can be measured
  for (const h of DB.history) {
    if (h.fx || !num(h.aporteGBP)) continue;
    const near = DB.history.filter((x) => x.fx && Math.abs(ymDiff(x.month, h.month)) <= 2).sort((a, b) => Math.abs(ymDiff(a.month, h.month)) - Math.abs(ymDiff(b.month, h.month)))[0];
    if (near) { h.fx = near.fx; h.fxAuto = 'aprox'; changed = true; }
  }
  if (changed) { await save(); render(); }
}
// ---- daily snapshot: today's patrimônio, saved quietly after prices load (later the same day replaces it)
const today = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
const CAT_N = { acoes: 'Ações', fiis: 'FIIs', rf: 'Renda fixa', stocks: 'Stocks', crypto: 'Cripto', caixa: 'Caixa' };
// three blocks, each in its own currency: Brazil (R$), Trading 212 (£), Cripto (US$)
const natNow = (P) => { const b = DB.balances, pr = DB.prices, r2 = (v) => Math.round(v * 100) / 100;
  return { brl: r2(P.v.acoes + P.v.fiis + num(b.rfBrasil) + num(b.caixa)), gbp: r2(P.v.stocks / (pr.gbpbrl || 1) + num(b.t212cash)), usd: r2(P.v.crypto / (pr.usdbrl || 1)) }; };
// where a logged aporte / dividend lands: its amount is added to that balance automatically (and taken back if edited or deleted)
const PLACES = { caixa: { n: 'Caixa', cur: 'BRL' }, rfBrasil: { n: 'Renda fixa Brasil', cur: 'BRL' }, t212cash: { n: 'Trading 212 · caixa', cur: 'GBP' } };
const placeSelect = (id, sel, label) => `<div class="field"><label>${label}<small>soma no saldo sozinho</small></label><select id="${id}"><option value="">Não somar (já atualizei / comprei ativos)</option>${Object.entries(PLACES).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${v.n} (${v.cur === 'GBP' ? '£' : 'R$'})</option>`).join('')}</select></div>`;
function toPlace(amount, cur, place, r) {   // amount in its own currency → the balance's currency, at the rates r = {g, u, e}
  const g = num(r.g || DB.prices.gbpbrl) || 1, brlV = cur === 'BRL' ? amount : cur === 'GBP' ? amount * g : cur === 'USD' ? amount * num(r.u || DB.prices.usdbrl) : amount * num(r.e || DB.prices.eurbrl);
  return Math.round((PLACES[place].cur === 'GBP' ? (cur === 'GBP' ? amount : brlV / g) : brlV) * 100) / 100;
}
function placeApply(e, sign) {   // sign 1 = add, −1 = undo
  if (!e || !e.to || !PLACES[e.to] || !e.toAmt) return; const b = DB.balances;
  b[e.to] = Math.round((num(b[e.to]) + sign * e.toAmt) * 100) / 100; (DB.settings.balAt ||= {})[e.to] = new Date().toISOString();
}
const placeTxt = (e) => (e.to && PLACES[e.to] ? ` · ${e.toAmt < 0 ? 'tirado de' : 'somado em'} ${PLACES[e.to].n}` : '');
// one list for "Para onde foi": each choice sets the currency block and, when it is a cash balance, adds to it automatically
const AP_OPTS = {
  t212cash: { n: 'Trading 212 · caixa', cur: '£', dest: 'gbp', to: 't212cash' },
  t212buy: { n: 'Trading 212 · comprei ações', cur: '£', dest: 'gbp', to: '' },
  caixa: { n: 'Caixa', cur: 'R$', dest: 'brl', to: 'caixa' },
  rfBrasil: { n: 'Renda fixa Brasil', cur: 'R$', dest: 'brl', to: 'rfBrasil' },
  brbuy: { n: 'Brasil · comprei ações/FIIs', cur: 'R$', dest: 'brl', to: '' },
  cripto: { n: 'Cripto', cur: '£', dest: 'usd', to: '' },
};
const apOptOf = (e) => (e.to && AP_OPTS[e.to] ? e.to : (e.dest || 'gbp') === 'brl' ? 'brbuy' : e.dest === 'usd' ? 'cripto' : 't212buy');
const BLK = { brl: { n: 'Brasil', cur: 'R$' }, gbp: { n: 'Trading 212', cur: '£' }, usd: { n: 'Cripto', cur: 'US$' } };
const rateOf = (k, g, u) => (k === 'brl' ? 1 : k === 'gbp' ? g : u);
// new money of a period, split by where it went, in each block's own currency
// US$→R$ on the aporte's own day: stored rate, else the nearest daily snapshot on/before it, else today's
const usdOnDay = (e) => { if (num(e.u) > 0) return num(e.u); let u = 0; for (const x of DB.daily || []) { if (x.d > e.date) break; if (num(x.u) > 0) u = num(x.u); } return u || num(DB.prices.usdbrl) || 1; };
function flowsBetween(d1, d2, mode) {   // mode 'day': (d1, d2]  ·  mode 'month': whole month d1
  const L = (DB.apLog || []).filter((e) => (mode === 'month' ? e.date.slice(0, 7) === d1 : e.date > d1 && e.date <= d2)), f = { brl: 0, gbp: 0, usd: 0 };
  for (const e of L) { const g = e.g || DB.prices.gbpbrl || 1, k = e.dest || 'gbp'; f[k] += k === 'gbp' ? e.gbp : k === 'brl' ? apBRL(e) : (e.gbp * g) / usdOnDay(e); }
  return { f, any: L.length > 0 };
}
// return without exchange-rate effect for one period: each block in its own currency, weighted by its size at the start
function localPeriod(a, b, f, half) {
  let num_ = 0, den = 0, gainEnd = 0;
  for (const k of Object.keys(BLK)) {
    const Va = num(a.n[k]), Vb = num(b.n[k]), cf = num(f[k]), ra = rateOf(k, a.g || 1, a.u || 1), rb = rateOf(k, b.g || 1, b.u || 1);
    const base = Va + (half ? 0.5 * cf : 0); if (base > 0) { num_ += ((Vb - Va - cf) / base) * base * ra; den += base * ra; }
    gainEnd += (Vb - Va - cf) * rb;   // investment gain valued at today's rates (R$)
  }
  return { r: den ? num_ / den : 0, gainR: gainEnd };
}
// months imported from the spreadsheet have only the total: split it by the currency mix of the nearest daily snapshot, valued at that month's rates
function estNat(pat, g, u, S) {
  if (!S?.n || !(pat > 0) || !g || !u) return null;
  const w = { brl: num(S.n.brl), gbp: num(S.n.gbp) * g, usd: num(S.n.usd) * u }, t = w.brl + w.gbp + w.usd; if (!t) return null;
  return { brl: (pat * w.brl) / t, gbp: (pat * w.gbp) / t / g, usd: (pat * w.usd) / t / u };
}
const chainLocal = (pts, halfFirst) => { let f = 1, gR = 0; for (let i = 1; i < pts.length; i++) { const L = localPeriod(pts[i - 1], pts[i], flowsBetween(pts[i - 1].d, pts[i].d, 'day').f, halfFirst && i === 1); f *= 1 + L.r; gR += L.gainR; } return { r: f - 1, gainR: gR }; };
// return of a month without the exchange rate. now = live point for the current month (or null)
function monthLocal(month, now) {
  const D = (DB.daily || []).filter((x) => x.n && (!now || x.d < today())), start = month + '-01', base = [...D].filter((x) => x.d < start).pop();
  const inM = D.filter((x) => x.d.slice(0, 7) === month), tail = now ? [...inM, now] : inM;
  if (base && (new Date(start) - new Date(base.d)) / 864e5 <= 7 && tail.length) return chainLocal([base, ...tail], false);   // exact: daily chain
  const H = DB.history, a = H.filter((h) => h.month < month && typeof h.pat === 'number').slice(-1)[0];
  if (!a || ymDiff(a.month, month) !== 1) return null;
  const aEnd = a.month + '-31';   // after any day of the month before
  if (a.nat && tail.length) return chainLocal([{ d: aEnd, n: a.nat, g: a.fx, u: a.usd }, ...tail], true);
  if (!a.nat && tail.length) {   // month before has only the total: estimate its split with the first snapshot of this month
    const n = estNat(a.pat, a.fx, a.usd, tail[0]); if (n) return { ...chainLocal([{ d: aEnd, n, g: a.fx, u: a.usd }, ...tail], true), est: true };
  }
  const h = H.find((x) => x.month === month); if (!h || typeof h.pat !== 'number') return null;   // a past month with no snapshots inside
  const S = D.find((x) => x.d > month + '-31' && (new Date(x.d) - new Date(start)) / 864e5 <= 75);
  const nA = a.nat || estNat(a.pat, a.fx, a.usd, S), nH = h.nat || estNat(h.pat, h.fx, h.usd, S); if (!nA || !nH) return null;
  const fl = flowsBetween(month, null, 'month'); let f = fl.f;
  if (!fl.any) { if (h.aporteGBP === null || h.aporteGBP === undefined) return null; f = { brl: 0, gbp: num(h.aporteGBP), usd: 0 }; }   // typed aporte → Trading 212
  const L = localPeriod({ n: nA, g: a.fx, u: a.usd }, { n: nH, g: h.fx, u: h.usd }, f, true); return { r: L.r, gainR: L.gainR, est: !(a.nat && h.nat) };
}
function liveLocal(P) { return monthLocal(ym(), { d: today(), n: natNow(P), g: DB.prices.gbpbrl, u: DB.prices.usdbrl }); }
function localMonth(month) { return monthLocal(month, null); }
const catNow = (P) => { const o = {}; for (const k in P.v) o[k] = Math.round(P.v[k] * 100) / 100; o.caixa = Math.round(num(DB.balances.caixa) * 100) / 100; return o; };
// "where did the growth come from": total change − aportes = real growth; split into dividends + price/FX, and by category when both ends have it
function growthBreak(from, to, apBRLv, divBRL, loc, pctM) {
  const chg = to.v - from.v, real = chg - apBRLv, cats = from.c && to.c ? Object.keys(CAT_N).map((k) => ({ k, n: CAT_N[k], d: num(to.c[k]) - num(from.c[k]) })) : null;
  const inv = loc ? loc.gainR : real, fx = loc ? real - loc.gainR : null;   // investment result (no FX) and the exchange-rate part
  return { chg, ap: apBRLv, real, div: divBRL, val: inv - divBRL, fx, rl: loc ? loc.r : null, pct: typeof pctM === 'number' ? pctM : from.v ? real / (from.v + 0.5 * apBRLv) : 0, cats };
}
function yearTable() {   // one line per year, no-FX return when known
  const R = returnsData(); if (!R.years.length) return '';
  return `<div class="ps-h">Por ano · em ${BSYM()}</div><div class="ps-card">${[...R.years].reverse().map((y) => { const v = y.r;
    return `<div class="ps-step"><span>${y.year}<small> · ${y.n} ${y.n === 1 ? 'mês' : 'meses'}</small></span><b class="${v < 0 ? 'neg' : 'pos'}">${signed(pct, v)}</b></div>`; }).join('')}</div>`;
}
function breakHtml(B, title, sub) {   // plain-language: what changed, how much was new money, what the investments did, and why
  const R = (v) => (Math.abs(v) < 0.5 ? 0 : v), sg = (v) => signed((x) => brl(x), R(v)), cl = (v) => (R(v) < 0 ? 'neg' : R(v) > 0 ? 'pos' : '');
  const why = [['Dividendos', B.div], ...(B.fx !== null ? [['Preços', B.val], ['Câmbio', B.fx]] : [['Preços e câmbio', B.val]])];
  const mx = Math.max(1, ...why.map((w) => Math.abs(w[1])));
  const pc = B.pct;
  return `<div class="ps">
    <div class="ps-top"><div class="ps-sub">${sub}</div><h3>${title}</h3>
      <div class="ps-big ${pc < 0 ? 'neg' : pc > 0 ? 'pos' : ''}">${signed(pct, pc)}</div>
      <div class="ps-sub">os investimentos ${R(B.real) < 0 ? 'perderam' : 'renderam'} <b class="${cl(B.real)}">${brl(Math.abs(R(B.real)))}</b></div></div>
    <div class="ps-card">
      <div class="ps-step"><span>Seu patrimônio ${B.chg < 0 ? 'caiu' : 'subiu'}</span><b>${brl(Math.abs(R(B.chg)))}</b></div>
      ${R(B.ap) ? `<div class="ps-step"><span>${B.ap > 0 ? 'mas foi dinheiro novo (aportes)' : 'e você retirou'}</span><b>${brl(Math.abs(B.ap))}</b></div>` : ''}
      <div class="ps-step ps-res"><span>Resultado dos investimentos</span><b class="${cl(B.real)}">${sg(B.real)}</b></div>
    </div>
    <div class="ps-h">Por quê</div>
    <div class="ps-card">${why.map(([n, v]) => `<div class="ps-why"><span>${n}</span><div class="ps-bar"><i class="${cl(v)}" style="width:${(Math.abs(R(v)) / mx * 100).toFixed(1)}%"></i></div><b class="${cl(v)}">${sg(v)}</b></div>`).join('')}</div>
    ${B.rl !== null && Math.abs(B.pct - B.rl) >= 0.0005 ? `<div class="ps-note">Sem câmbio (como se a libra e o dólar não tivessem mudado): ${signed(pct, B.rl)}.</div>` : ''}
    <button class="btn block" onclick="closeSheet()" style="margin-top:16px">Fechar</button></div>`;
}
// Yesterday's snapshot is the last moment you had the app open; prices kept moving until the markets closed.
// The first refresh of a new day brings those closing prices, so the snapshot is completed with them (and with the
// day's closing exchange rate and the crypto price at midnight) before "hoje" is worked out. Only prices and rates
// change: quantities and balances stay as they were at your last check-in. Anything it can't get stays as it was.
const dayShift = (d, n) => { const t = new Date(d + 'T12:00:00'); t.setDate(t.getDate() + n); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
const sameDayLocal = (iso) => { if (!iso) return false; const t = new Date(iso); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0') === today(); };
async function closeFx(d) {   // closing rates of a past day (last quote of that day), from AwesomeAPI; null if not available
  const k = d.replace(/-/g, ''), out = {};
  for (const [c, key] of [['GBP', 'g'], ['USD', 'u'], ['EUR', 'eu']]) {
    try { const j = await fetchJSON1(`https://economia.awesomeapi.com.br/json/daily/${c}-BRL/?start_date=${k}&end_date=${k}`); const b = Array.isArray(j) && j[0] ? parseFloat(j[0].bid) || 0 : 0; /* AwesomeAPI sends numbers as text */ if (b > 0) out[key] = b; } catch (e) { console.warn('close fx', c, e); }
  }
  return out;
}
async function closeYesterday() {
  // tries again on every refresh for whatever it couldn't get yet (each price / rate is applied once, then marked done);
  // when everything is in, the snapshot is marked closed and it stops trying
  if (!DB) return false; const Y = [...(DB.daily || [])].filter((x) => x.d < today()).pop();
  if (!Y || Y.cl || !Y.a || !(Y.v > 0)) return false;
  for (let d = dayShift(Y.d, 1); d < today(); d = dayShift(d, 1)) { const w = new Date(d + 'T12:00:00').getDay(); if (w !== 0 && w !== 6) { Y.cl = 'skip'; await save(); return false; } }   // a weekday was missed: its close isn't the one we have
  const done = (Y.cd ||= { a: {}, k: {}, fx: {}, cash: Math.max(0, num(Y.n?.gbp) - num(Y.c?.stocks) / (num(Y.g) || 1)) }), rate = () => ({ BRL: 1, GBP: num(Y.g), GBX: num(Y.g) / 100, USD: num(Y.u), EUR: num(Y.eu) });
  let dv = 0, todo = 0; const dc = {};
  for (const a of DB.assets || []) {
    const s0 = Y.a[a.id]; if (!s0 || !(s0[0] > 0) || !(s0[1] > 0) || done.a[a.id]) continue;
    if (a.market === 'MANUAL') { done.a[a.id] = 1; continue; }
    const fx = rate()[curOf(a)]; let c = null;
    if (sameDayLocal(a.priceAt)) c = tradedToday(a) ? (a.pc > 0 && a.pcAt === today() ? a.pc : null) : priceOf(a);   // before today's open, the price shown IS yesterday's close
    if (!(c > 0) || !(fx > 0)) { todo++; continue; }
    if (Math.abs(c / s0[0] - 1) < 0.5) { const d = s0[1] * (c - s0[0]) * fx; dv += d; dc[a.cls] = (dc[a.cls] || 0) + d; s0[0] = c; }
    done.a[a.id] = 1;
  }
  const mid = DB.prices.cmid?.d === today() ? DB.prices.cmid : null, ok1 = Y.d === dayShift(today(), -1);
  for (const k in Y.k || {}) { if (done.k[k]) continue; const s0 = Y.k[k], px = num(s0[0]), m = mid ? num(mid[k]) : 0;
    if (!ok1 || !(px > 0)) { done.k[k] = 1; continue; }   // only last night's midnight price fits; otherwise leave it
    if (!(m > 0) || !(num(Y.u) > 0)) { todo++; continue; }
    if (Math.abs(m / px - 1) < 0.5) { const d = num(s0[1]) * (m - px) * num(Y.u); dv += d; dc.crypto = (dc.crypto || 0) + d; s0[0] = m; }
    done.k[k] = 1; }
  const need = ['g', 'u', 'eu'].filter((k) => num(Y[k]) > 0 && !done.fx[k]);
  if (need.length) {
    const r = await closeFx(Y.d), R = rate();
    let fGBP = 0, fUSDs = 0, fEUR = 0, fUSDc = 0;   // what you held in each currency, at the snapshot's (now closing) prices
    for (const a of DB.assets || []) { const s0 = Y.a[a.id]; if (!s0) continue; const c = curOf(a), v = num(s0[0]) * num(s0[1]);
      if (c === 'GBP') fGBP += v; else if (c === 'GBX') fGBP += v / 100; else if (c === 'USD') fUSDs += v; else if (c === 'EUR') fEUR += v; }
    for (const k in Y.k || {}) fUSDc += num(Y.k[k][0]) * num(Y.k[k][1]);
    const cashGBP = num(done.cash);   // T212 cash at your last check-in (it sits in Renda fixa)
    for (const k of need) { const nv = num(r[k]), ov = num(Y[k]);
      if (!(nv > 0)) { todo++; continue; }
      if (Math.abs(nv / ov - 1) <= 0.1) { const parts = k === 'g' ? [[fGBP, 'stocks'], [cashGBP, 'rf']] : k === 'u' ? [[fUSDs, 'stocks'], [fUSDc, 'crypto']] : [[fEUR, 'stocks']];
        for (const [val, cls] of parts) { const d = val * (nv - ov); dv += d; dc[cls] = (dc[cls] || 0) + d; } Y[k] = nv; }
      done.fx[k] = 1; }
  }
  if (Math.abs(dv) >= 0.005) {
    Y.v = Math.round((Y.v + dv) * 100) / 100;
    if (Y.c) for (const k in dc) Y.c[k] = Math.round((num(Y.c[k]) + dc[k]) * 100) / 100;
    if (Y.n) { Y.n.brl = Math.round((num(Y.n.brl) + (dc.acoes || 0) + (dc.fiis || 0)) * 100) / 100; if (Y.c) { Y.n.usd = Math.round((num(Y.c.crypto) / (num(Y.u) || 1)) * 100) / 100; Y.n.gbp = Math.round((num(Y.c.stocks) / (num(Y.g) || 1) + num(done.cash)) * 100) / 100; } }
    const h = DB.history.find((x) => x.month === Y.d.slice(0, 7));   // a month already closed from this snapshot gets the closing values too
    if (h && h.auto && h.savedAt && h.savedAt.slice(0, 10) === Y.d) Object.assign(h, { pat: Y.v, fx: Y.g, usd: Y.u, cat: Y.c, nat: Y.n });
  }
  if (!todo) { Y.cl = today(); delete Y.cd; }   // everything is in: stop trying
  await save(); return Math.abs(dv) >= 0.005 || !todo;
}
async function dailySnap() {
  if (!DB || !DB.prices.updatedAt || Date.now() - new Date(DB.prices.updatedAt) > 2 * 3600 * 1000) return;   // only with fresh prices
  const P = portfolio(); if (!(P.total > 0)) return;
  const e = { d: today(), v: Math.round(P.total * 100) / 100, g: DB.prices.gbpbrl || null, u: DB.prices.usdbrl || null, eu: DB.prices.eurbrl || null, c: catNow(P), n: natNow(P),
    a: Object.fromEntries((DB.assets || []).filter((x) => priceOf(x) > 0).map((x) => [x.id, [priceOf(x), num(x.qty)]])),
    k: Object.fromEntries(P.cs.coins.filter((x) => x.units).map((x) => [x.k, [num(DB.prices[x.k]), x.units]])) };
  const D = (DB.daily ||= []), last = D[D.length - 1];
  if (last && last.d === e.d) D[D.length - 1] = e; else D.push(e);
  const cut = (() => { const t = new Date(Date.now() - 60 * 864e5); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); })();
  for (const x of D) if (x.d < cut && (x.a || x.k)) { delete x.a; delete x.k; }   // older days keep only the totals (all charts and returns use those)
  await save(); autoCloseMonth();
}
// on the 1st (or later), last month is saved from its last daily snapshot, unless you saved it yourself on/after that day
async function autoCloseMonth() {
  if (!DB) return; const m = ymAdd(ym(), -1), D = (DB.daily || []).filter((x) => x.d.slice(0, 7) === m && x.n && x.c), last = D[D.length - 1];
  if (!last) return; const [y, mo] = m.split('-').map(Number), endDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (Number(last.d.slice(8)) < endDay - 3) return;   // no record near the end of the month: leave it to you
  const h = DB.history.find((x) => x.month === m); if (h && h.savedAt && h.savedAt.slice(0, 10) >= last.d) return;
  const src = DB.draft.month === m ? DB.draft : h || {};
  const entry = { month: m, pat: last.v, aporteGBP: apOf(m, src.aporteGBP ?? null), divFII: src.divFII ?? null, divAcoes: src.divAcoes ?? null, divStocks: src.divStocks ?? null, fx: last.g, usd: last.u, cat: last.c, nat: last.n, savedAt: new Date(last.d + 'T22:00:00Z').toISOString(), auto: true };
  if (h?.note) entry.note = h.note;
  const i = DB.history.findIndex((x) => x.month === m); if (i > -1) DB.history[i] = entry; else DB.history.push(entry);
  DB.history.sort((a, b) => a.month.localeCompare(b.month)); applyDivLog(m); applyApLog(m);
  if (DB.draft.month <= m) { DB.draft = { month: ym(), divFII: null, divAcoes: null, divStocks: null, aporteGBP: null }; applyDivLog(ym()); applyApLog(ym()); }
  await save(); render();
  const e2 = DB.history.find((x) => x.month === m);
  toast(`✓ ${ymLong(m)} fechado sozinho com os valores de ${dmy(last.d)}${e2.aporteGBP === null || e2.aporteGBP === undefined ? ' — informe o aporte do mês em Histórico' : ''}`, 6000);
}
async function enterApp() {
  $('#lock').classList.add('hidden'); $('#welcome').classList.add('hidden'); $('#app').classList.remove('hidden');
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  render();
  maybeRefreshPrices();
  setTimeout(() => dailySnap(), 20000);   // fallback if prices were already fresh (no refresh needed)
  setTimeout(() => fillMissingFx(), 4000);
  setTimeout(() => autoCloseMonth(), 3000);
}

/* ---------------- backup ---------------- */
async function exportBackup() {
  openSheet(`<h3>Exportar backup</h3>
    <p class="small">Crie uma senha para o arquivo (mínimo 6 caracteres). Sem ela o arquivo não pode ser aberto — nem por você.</p>
    <div class="field"><label>Senha do backup</label><input id="bk-p1" type="password" autocomplete="new-password" value="${esc(DB.settings.backupPass || '')}"></div>
    <div class="field"><label>Repita a senha</label><input id="bk-p2" type="password" autocomplete="new-password" value="${esc(DB.settings.backupPass || '')}"></div>
    <label class="small" style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="bk-rem" ${DB.settings.backupPass ? 'checked' : ''}> Lembrar a senha neste aparelho (fica guardada criptografada)</label>
    <p class="small">O arquivo se chama sempre <b>rumo-backup.json</b>. Salve na mesma pasta do iCloud Drive/OneDrive e escolha <b>Substituir</b> — assim fica só a cópia mais recente.</p>
    <button class="btn primary block" id="bk-go">Criar arquivo</button>
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $('#bk-go', el).onclick = async () => {
      const p1 = $('#bk-p1', el).value, p2 = $('#bk-p2', el).value;
      if (p1.length < 6) return toast('A senha precisa ter pelo menos 6 caracteres');
      if (p1 !== p2) return toast('As senhas não batem');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const box = await encryptObj({ ...DB, settings: { ...DB.settings, lastBackup: new Date().toISOString() } }, await deriveKey(p1, salt));   // the file knows its own date
      const file = JSON.stringify({ app: APP_ID, format: 1, encrypted: true, salt: b64(salt), ...box, createdAt: new Date().toISOString() });
      const name = 'rumo-backup.json';
      if ($('#bk-rem', el)?.checked) DB.settings.backupPass = p1; else delete DB.settings.backupPass;
      const blob = new Blob([file], { type: 'application/json' });
      const f = new File([blob], name, { type: 'application/json' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: name });
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
        DB.settings.lastBackup = new Date().toISOString(); await save(); closeSheet(); render(); toast('Backup criado — salve em Arquivos (iCloud Drive ou OneDrive)');
      } catch (e) { if (e.name !== 'AbortError') toast('Não foi possível salvar o arquivo'); }
    };
  });
}
async function pickImport(fromWelcome) {
  const inp = $('#file-in'); inp.value = '';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    let obj; try { obj = JSON.parse(await file.text()); } catch { return toast('Arquivo inválido'); }
    if (obj.app !== APP_ID) return toast('Este arquivo não é um backup do Rumo ao Milhão');
    const finish = async (data) => {
      DB = normalize(data); await save(); closeSheet();
      if (fromWelcome) enterApp(); else render();
      toast(`Importado: ${DB.history.length} meses, ${DB.crypto.log.length} operações de cripto`);
    };
    if (!obj.encrypted) return finish(obj.data);
    openSheet(`<h3>Senha do backup</h3><div class="field"><label>Senha</label><input id="im-p" type="password"></div>
      <button class="btn primary block" id="im-go">Importar</button><button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
      $('#im-go', el).onclick = async () => {
        try { const data = await decryptObj(obj, await deriveKey($('#im-p', el).value, unb64(obj.salt))); await finish(data); }
        catch { toast('Senha incorreta'); }
      };
    });
  };
  if (!fromWelcome && !(await ask('Importar um backup substitui TODOS os dados atuais deste aparelho. Continuar?'))) return;
  inp.click();
}

/* ---------------- Ativos: holdings with live prices ---------------- */
const ACLS = [
  { k: 'acoes', n: 'Ações', market: 'B3' },
  { k: 'fiis', n: 'FIIs', market: 'GS' },
  { k: 'stocks', n: 'Stocks', market: 'US' },
];
// today's rate; if it hasn't loaded yet (first ever open, offline), the last one saved in a daily snapshot — never 0
const lastRate = (live, k) => { if (num(live) > 0) return num(live); const x = [...(DB.daily || [])].reverse().find((y) => num(y[k]) > 0); return x ? num(x[k]) : 0; };
const FXOF = (cur) => (cur === 'BRL' ? 1 : cur === 'USD' ? lastRate(DB.prices.usdbrl, 'u') : cur === 'GBP' ? lastRate(DB.prices.gbpbrl, 'g') : cur === 'GBX' ? lastRate(DB.prices.gbpbrl, 'g') / 100 : cur === 'EUR' ? lastRate(DB.prices.eurbrl, 'eu') : 1);
const curOf = (a) => (a.market === 'B3' ? 'BRL' : a.market === 'GS' ? a.currency || 'BRL' : a.market === 'US' ? 'USD' : a.currency || 'BRL');
const priceOf = (a) => (a.market === 'MANUAL' ? num(a.manualPrice) : (typeof a.price === 'number' && a.price > 0 ? a.price : num(a.manualPrice)));
const STALE_MS = 4 * 864e5;
function assetRows(cls) {
  return (DB.assets || []).filter((a) => !cls || a.cls === cls).map((a) => {
    const cur = curOf(a), fx = FXOF(cur), pr = priceOf(a), value = num(a.qty) * pr * fx;
    const avgFx = a.avgCur === 'GBP' ? FXOF('GBP') : fx;   // "€93,01 (£80,34)" → £80,34 compares what you paid in £ with today's value in £
    const cost = a.avg ? num(a.qty) * num(a.avg) * avgFx : null;
    const auto = a.market !== 'MANUAL';
    const stale = auto && (!a.priceAt || Date.now() - new Date(a.priceAt) > STALE_MS || !!a.priceErr);
    return { a, cur, fx, pr, value, cost, pl: cost !== null ? value - cost : null, plPct: cost ? (value - cost) / cost : null, auto, stale };
  });
}
const classTotal = (cls) => assetRows(cls).reduce((s, r) => s + r.value, 0);
const curSym = (c) => ({ BRL: 'R$', USD: 'US$', GBP: '£', GBX: 'p', EUR: '€' }[c] || c);
const fmtPx = (c, v) => (c === 'GBX' ? nf2.format(v || 0) + 'p' : curSym(c) + ' ' + nf2.format(v || 0));

async function fetchJSONo(url, opts = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal, cache: 'no-store' }); const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j?.message || j?.error || r.status); e.status = r.status; throw e; } return j; }
  finally { clearTimeout(t); }
}
const LASTERR = {};
// a few requests at a time: the iPhone queues more than ~6 per site and price APIs refuse bursts
async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); })); }
async function fetchRetry(url, opts) {
  try { return await fetchJSONo(url, opts); }
  catch (e) { if (e.status === 429 || e.name === 'AbortError' || !e.status) { await new Promise((r) => setTimeout(r, 1500)); return fetchJSONo(url, opts); } throw e; }
}
function brapiParse(j) {
  const out = {};
  for (const r of j?.results || []) {
    const sym = String(r.symbol || r.data?.symbol || r.stock || '').toUpperCase();
    const px = r.data?.regularMarketPrice ?? r.regularMarketPrice, pc = r.data?.regularMarketPreviousClose ?? r.regularMarketPreviousClose, tt = r.data?.regularMarketTime ?? r.regularMarketTime;
    if (sym && typeof px === 'number' && px > 0) { out[sym] = px; { const nm = r.data?.longName || r.longName || r.data?.shortName || r.shortName; if (nm) NMQ[sym] = String(nm).trim(); } if (typeof pc === 'number' && pc > 0) PCQ.b[sym] = pc; if (tt) { const d = typeof tt === 'number' ? tradeDay(tt) : ymdL(new Date(tt)); if (d && d !== 'NaN-NaN-NaN') TDQ.b[sym] = d; } }
  }
  return out;
}
// brapi free plan: 15.000 calls/month, 1 ticker per call. Count every call and stop before the limit.
const BRAPI_MONTH = 14000, BRAPI_DAY = 450;
function brapiUse() { const u = (DB.settings.brapiUse ||= {}); const m = ym(), d = today(); if (u.m !== m) { u.m = m; u.n = 0; } if (u.d !== d) { u.d = d; u.dn = 0; } return u; }
function brapiCanCall(k = 1) { const u = brapiUse(); return u.n + k <= BRAPI_MONTH && u.dn + k <= BRAPI_DAY; }
function brapiCount() { const u = brapiUse(); u.n++; u.dn++; }
async function brapiQuotes(syms, key) {
  if (!brapiCanCall(syms.length)) { LASTERR.brapi = `limite de segurança atingido (${brapiUse().n} chamadas este mês) — use Google Sheets para as ações`; return {}; }
  const got = {}, list = syms.join(',');
  const tries = [
    () => { brapiCount(); return fetchJSONo('https://brapi.dev/api/v2/stocks/quote?symbols=' + encodeURIComponent(list), key ? { headers: { Authorization: 'Bearer ' + key } } : {}); },
    () => { brapiCount(); return fetchJSONo('https://brapi.dev/api/quote/' + encodeURIComponent(list) + (key ? '?token=' + encodeURIComponent(key) : '')); },
  ];
  const mode = DB?.settings?.brapiMode;   // remembers what works with your plan, so refused requests aren't repeated
  if (mode !== 'single') for (const [i, t] of tries.entries()) { if (mode === 'v1' && i === 0) continue;
    try { Object.assign(got, brapiParse(await t())); if (syms.every((s) => got[s])) { if (DB) DB.settings.brapiMode = i ? 'v1' : 'v2'; return got; } } catch (e) { console.warn('brapi', e); LASTERR.brapi = e.message; } }
  const single = syms.filter((x) => !got[x]);
  await pool(single, 3, async (s) => {   // free plans allow only one ticker per request
    brapiCount(); try { Object.assign(got, brapiParse(await fetchRetry('https://brapi.dev/api/quote/' + encodeURIComponent(s) + (key ? '?token=' + encodeURIComponent(key) : '')))); } catch (e) { console.warn('brapi one', s, e); LASTERR.brapi = e.message; }
  });
  if (DB && single.length && single.every((x) => got[x]) && !Object.keys(got).some((k) => !single.includes(k))) DB.settings.brapiMode = 'single';
  return got;
}
async function finnhubQuotes(syms, key) {
  const got = {}; if (!key) return got;
  await pool(syms, 4, async (s) => {   // 4 at a time (Finnhub allows ~60/minute, but not big bursts)
    try { const j = await fetchRetry('https://finnhub.io/api/v1/quote?symbol=' + encodeURIComponent(s) + '&token=' + encodeURIComponent(key)); if (j.c > 0) { got[s] = j.c; if (j.pc > 0) PCQ.f[s] = j.pc; if (j.t > 0) TDQ.f[s] = tradeDay(j.t); } else LASTERR.finnhub = 'ticker sem preço (' + s + ')'; } catch (e) { console.warn('finnhub', s, e); LASTERR.finnhub = e.message; }
  });
  return got;
}
// Alpha Vantage: London (.LON, prices in pence) and European exchanges (.DEX, .PAR, .AMS…). End-of-day prices, ~25 requests/day on the free plan.
async function alphaQuotes(syms, key) {
  const got = {}; if (!key) return got;
  for (const s of syms) {
    try {
      const j = await fetchJSONo('https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=' + encodeURIComponent(s) + '&apikey=' + encodeURIComponent(key));
      const px = Number(j?.['Global Quote']?.['05. price']);
      if (px > 0) got[s] = px; else LASTERR.alpha = j?.Information || j?.Note || j?.['Error Message'] || 'ticker sem preço (' + s + ')';
    } catch (e) { console.warn('alpha', s, e); LASTERR.alpha = e.message; }
  }
  return got;
}
// Google Sheets: a sheet in YOUR Google Drive with =GOOGLEFINANCE("BVMF:"&A2) next to each ticker.
// Share it as "anyone with the link can view"; the app reads it as CSV. No key, no daily limit.
function sheetCsvUrl(link) {
  link = String(link || '').trim(); if (!link) return null;
  if (/\/pub\?|output=csv|tqx=out:csv/.test(link)) return link;
  const m = link.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/); if (!m) return null;
  const gid = (link.match(/[#&?]gid=(\d+)/) || [])[1];
  return `https://docs.google.com/spreadsheets/d/${m[1]}/gviz/tq?tqx=out:csv${gid ? '&gid=' + gid : ''}`;
}
function csvRows(t) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
function sheetNum(v) {
  v = String(v || '').replace(/[R$\s]/g, ''); if (!v || /N\/A|#|ERR/i.test(v)) return null;
  if (v.includes(',') && v.includes('.')) v = v.lastIndexOf(',') > v.lastIndexOf('.') ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '');
  else v = v.replace(',', '.');
  const n = Number(v); return n > 0 ? n : null;
}
const PCQ = { b: {}, f: {}, s: {} }, NMQ = {};
// "BB SEGURIDADE PARTICIPACOES S.A." → "BB Seguridade Participacoes": short and readable
const tidyName = (n) => { let t = String(n).replace(/\b(S\.?\s?A\.?|S\/A|Inc\.?|Corp\.?|Corporation|PLC|plc|Ltd\.?|N\.?V\.?|SE|ON|PN|UNT|NM|N1|N2|ED|EJ|ADR|Class [A-Z])\b\.?/g, '').replace(/\s{2,}/g, ' ').replace(/[\s,.-]+$/, '').trim();
  if (t === t.toUpperCase()) t = t.split(' ').map((w, i) => (w.length <= 2 && i === 0) || /\d/.test(w) ? w : /^(DE|DO|DA|DOS|DAS|E|OF|AND|THE)$/.test(w) && i ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
  return t.length > 34 ? t.slice(0, 33).trim() + '…' : t; };   // NMQ: company names found by the price sources
const TDQ = { b: {}, f: {}, s: {} }, EXQ = {};   // last trade day per source · exchange prefix from the sheet (LON, EPA…)
// a new price more than 5× away from the last good one is suspicious — unless the previous close agrees with it (e.g. a split)
const far = (a, b) => a > 0 && b > 0 && (a / b > 5 || b / a > 5);
const suspectPx = (a, px, pc) => (num(a.price) > 0 && far(px, num(a.price)) && !(pc > 0 && !far(px, pc) && px / pc < 2 && pc / px < 2)) || (!(num(a.price) > 0) && pc > 0 && far(px, pc));
const ymdL = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function tradeDay(v) {   // "28/10 13:56", "28/10/2026 13:56:00", "2026-10-28 …", a sheet serial number or a unix time → 'YYYY-MM-DD'
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return ymdL(new Date(v > 1e11 ? v : v > 1e9 ? v * 1000 : Date.UTC(1899, 11, 30) + v * 864e5));
  const t = String(v).trim(); let m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (m) { const now = new Date(), mo = Number(m[2]); let y = m[3] ? Number(m[3].length === 2 ? '20' + m[3] : m[3]) : now.getFullYear(); if (!m[3] && mo > now.getMonth() + 1) y--; return y + '-' + String(mo).padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
  if (/^\d{5}([.,]\d+)?$/.test(t)) return tradeDay(Number(t.replace(',', '.')));
  return null;
}
// has this exchange opened today (by our clock)? used when the source gives no trade time
const EXCH = { LON: ['Europe/London', 8, 0], EPA: ['Europe/Paris', 9, 0], AMS: ['Europe/Paris', 9, 0], EBR: ['Europe/Paris', 9, 0], ETR: ['Europe/Berlin', 9, 0], FRA: ['Europe/Berlin', 9, 0], BVMF: ['America/Sao_Paulo', 10, 0], US: ['America/New_York', 9, 30] };
function exchOpenedToday(ex) {
  const [z, h, mi] = EXCH[ex] || EXCH.BVMF;
  try {
    const f = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    if (f.weekday === 'Sat' || f.weekday === 'Sun') return false;
    if (`${f.year}-${f.month}-${f.day}` !== today()) return false;   // over there it's still yesterday
    return Number(f.hour) * 60 + Number(f.minute) >= h * 60 + mi;
  } catch { return true; }
}
const exchOf = (a) => a.exch || (a.market === 'US' ? 'US' : a.market === 'B3' ? 'BVMF' : curOf(a) === 'BRL' ? 'BVMF' : ['GBP', 'GBX'].includes(curOf(a)) ? 'LON' : curOf(a) === 'EUR' ? 'EPA' : 'US');
// counts only if its exchange has opened today AND (when the source says) the last trade was today — a source's clock alone isn't trusted
const tradedToday = (a) => exchOpenedToday(exchOf(a)) && (!a.tradeD || a.tradeD === today());   // previous close per source (brapi, Finnhub, Google Sheet column E)
const FX_SHEET = ['CURRENCY:GBPBRL', 'CURRENCY:USDBRL', 'CURRENCY:EURBRL'];
// the sheet is downloaded once and shared for 60 s (prices + exchange-rate rows use the same copy); waits up to 20 s and tries twice
const SHEETC = { url: null, at: 0, p: null };
function sheetCsv(url) {
  if (SHEETC.p && SHEETC.url === url && Date.now() - SHEETC.at < 60 * 1000) return SHEETC.p;
  const one = async () => { const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try { const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' }); return { ok: r.ok, txt: await r.text() }; } finally { clearTimeout(t); } };
  SHEETC.url = url; SHEETC.at = Date.now();
  SHEETC.p = one().catch(async (e) => { if (!navigator.onLine) throw e; await new Promise((r) => setTimeout(r, 1500)); return one(); });
  SHEETC.p.catch(() => { SHEETC.p = null; });   // a failure isn't reused
  return SHEETC.p;
}
async function sheetQuotes(syms, link) {
  const got = {}, url = sheetCsvUrl(link);
  if (!url) { LASTERR.sheet = 'link inválido — copie o link do botão Compartilhar'; return got; }
  try {
    const { ok: rok, txt } = await sheetCsv(url);
    if (!rok || /<html/i.test(txt.slice(0, 200))) { LASTERR.sheet = 'sem acesso — no Google Sheets: Compartilhar → "Qualquer pessoa com o link" → Leitor'; return got; }
    const all = {}, cur = {}, pcAll = {}, tdAll = {};
    for (const row of csvRows(txt)) { const tk = String(row[0] || '').trim().toUpperCase().replace(/^BVMF:/, ''); const px = sheetNum(row[1]); if (tk && px) { all[tk] = px; const pc0 = sheetNum(row[4]); if (pc0) pcAll[tk] = pc0; const td0 = tradeDay(row[2]); if (td0) tdAll[tk] = td0; const nm0 = String(row[5] || '').trim(); if (nm0 && !/^#/.test(nm0)) { NMQ[tk] = nm0; const sh0 = tk.includes(':') ? tk.split(':').pop() : null; if (sh0) NMQ[sh0] ||= nm0; } const c = String(row[3] || '').trim().toUpperCase(); if (/^(BRL|USD|GBP|GBX|EUR)$/.test(c)) cur[tk] = c; } }
    // also match without the exchange: "VWRP" finds "LON:VWRP" (an exact match always wins)
    for (const tk of Object.keys(all)) { const sh = tk.includes(':') ? tk.split(':').pop() : null; if (sh && !(sh in all)) { all[sh] = all[tk]; if (cur[tk]) cur[sh] = cur[tk]; if (pcAll[tk]) pcAll[sh] = pcAll[tk]; if (tdAll[tk]) tdAll[sh] = tdAll[tk]; EXQ[sh] = tk.split(':')[0]; } }
    for (const s2 of syms) { if (pcAll[s2]) PCQ.s[s2] = pcAll[s2]; TDQ.s[s2] = tdAll[s2] || null; }
    sheetQuotes.cur = cur;
    for (const s of syms) if (all[s]) got[s] = all[s];
    sheetQuotes.count = Object.keys(all).length;
    if (!Object.keys(all).length) LASTERR.sheet = 'nenhum preço na planilha (coluna A = ticker, coluna B = preço)';
    else if (syms.length && !Object.keys(got).length) LASTERR.sheet = 'tickers não encontrados na planilha: ' + syms.join(', ');
  } catch (e) { console.warn('sheet', e); LASTERR.sheet = e.name === 'AbortError' ? 'demorou demais' : 'não consegui ler — confira se a planilha está em Compartilhar → "Qualquer pessoa com o link"'; }
  return got;
}
async function setKeyStatus(prov, ok, okMsg) {
  (DB.settings.keyStatus ||= {})[prov] = { ok, msg: ok ? okMsg : (LASTERR[prov] || 'sem resposta'), at: new Date().toISOString() };
}
let assetBusy = false;
async function refreshAssetPrices(force) {
  if (PREVIEW) return null;
  const A = DB?.assets || []; if (!A.length || assetBusy || !navigator.onLine) return null;
  if (!force && DB.prices.assetsAt && Date.now() - new Date(DB.prices.assetsAt) < 5 * 60 * 1000) return null;
  assetBusy = true;
  try {
    const keys = DB.settings.keys || {};
    const now = () => new Date().toISOString(), tk = (m) => [...new Set(A.filter((a) => a.market === m).map((a) => a.ticker))];
    const usDue = !DB.prices.usAt || Date.now() - new Date(DB.prices.usAt) > 60 * 1000, b3Due = !DB.prices.b3At || Date.now() - new Date(DB.prices.b3At) > (force ? 5 : 30) * 60 * 1000;
    const euDue = force || !DB.prices.euAt || Date.now() - new Date(DB.prices.euAt) > 20 * 3600 * 1000;   // saves the small daily allowance
    const gsDue = force || !DB.prices.gsAt || Date.now() - new Date(DB.prices.gsAt) > 15 * 60 * 1000;
    // 1) Google Sheet first (no monthly limit): its own tickers + the B3 shares
    const gs = gsDue ? [...new Set([...tk('GS'), ...(keys.sheet ? tk('B3') : [])])] : [];
    if (gs.length) DB.prices.gsAt = now();
    const pg = gs.length ? await sheetQuotes(gs, keys.sheet) : {};
    if (gs.length && keys.sheet) { const own = tk('GS'), n = own.filter((t) => pg[t]).length; DB.prices.sheetHas = tk('B3').filter((t) => pg[t] && !(A.find((a) => a.ticker === t && a.market === 'B3' && suspectPx(a, pg[t], PCQ.s[t]))));
      await setKeyStatus('sheet', Object.keys(pg).length > 0, `${n}/${own.length} preços${DB.prices.sheetHas.length ? ` + ${DB.prices.sheetHas.length} da B3` : ''}`); }
    const inSheet = new Set(keys.sheet ? DB.prices.sheetHas || [] : []);
    // 2) brapi only for B3 shares the sheet doesn't have
    const b3 = b3Due ? tk('B3').filter((t) => !inSheet.has(t)) : [], us = usDue ? tk('US') : [], eu = euDue ? tk('EU') : [];
    if (b3.length) DB.prices.b3At = now(); if (us.length) DB.prices.usAt = now();
    const [pb, pu, pe] = await Promise.all([b3.length ? brapiQuotes(b3, keys.brapi) : {}, us.length ? finnhubQuotes(us, keys.finnhub) : {}, eu.length ? alphaQuotes(eu, keys.alpha) : {}]);
    if (b3.length) await setKeyStatus('brapi', Object.keys(pb).length > 0, `${Object.keys(pb).length}/${b3.length} preços`);
    else if (keys.brapi && tk('B3').length && inSheet.size === tk('B3').length) (DB.settings.keyStatus ||= {}).brapi = { ok: true, msg: 'em espera — todas as ações vêm da planilha', at: now() };
    if (us.length && keys.finnhub) await setKeyStatus('finnhub', Object.keys(pu).length > 0, `${Object.keys(pu).length}/${us.length} preços`);
    if (eu.length && keys.alpha) { await setKeyStatus('alpha', Object.keys(pe).length > 0, `${Object.keys(pe).length}/${eu.length} preços`); DB.prices.euAt = now(); }
    let ok = 0, fail = []; const bad = new Set();
    for (const a of A) {
      if (a.market === 'MANUAL') continue;
      const viaSheet = a.market === 'GS' || (a.market === 'B3' && inSheet.has(a.ticker));
      const due = viaSheet ? gsDue : a.market === 'B3' ? b3Due : a.market === 'US' ? usDue : euDue;
      if (!due) { if (a.priceAt && !a.priceErr) ok++; else if (!a.price) fail.push(a.ticker); continue; }   // fetched moments ago — still fresh
      let [Q, PC, TD] = viaSheet ? [pg, PCQ.s, TDQ.s] : a.market === 'B3' ? [pb, PCQ.b, TDQ.b] : a.market === 'US' ? [pu, PCQ.f, TDQ.f] : [pe, {}, {}];
      if (!Q[a.ticker] && a.market === 'B3' && pg[a.ticker]) [Q, PC, TD] = [pg, PCQ.s, TDQ.s];
      let px = Q[a.ticker]; const pc = PC[a.ticker];
      if (px && suspectPx(a, px, pc)) {   // e.g. 2580 for a R$ 16 share: keep the last good price, try brapi next time
        a.suspect = a.suspect && Math.abs(a.suspect.px / px - 1) < 0.05 ? a.suspect : { px, since: now() };
        if (Date.now() - new Date(a.suspect.since) < 24 * 3600 * 1000) { a.priceErr = `preço suspeito na fonte (${fmtN(px, 2)})`; fail.push(a.ticker); if (viaSheet && a.market === 'B3') bad.add(a.ticker); continue; }
      }
      if (px && !a.name && NMQ[a.ticker]) a.name = tidyName(NMQ[a.ticker]);
      if (px) { delete a.suspect; a.price = px; a.priceAt = now(); a.priceErr = null; ok++; if (pc > 0) { a.pc = pc; a.pcAt = today(); }
        a.tradeD = TD[a.ticker] || null; a.exch = Q === pg ? EXQ[a.ticker] || (a.market === 'B3' || curOf(a) === 'BRL' ? 'BVMF' : null) : a.market === 'US' ? 'US' : a.market === 'B3' ? 'BVMF' : null; if (a.market === 'GS' && sheetQuotes.cur?.[a.ticker]) a.currency = sheetQuotes.cur[a.ticker]; }
      else { a.priceErr = 'não atualizou'; fail.push(a.ticker); }   // keeps the last good price
    }
    if (bad.size) DB.prices.sheetHas = (DB.prices.sheetHas || []).filter((t) => !bad.has(t));   // brapi takes over that ticker next round
    DB.prices.assetsAt = new Date().toISOString(); await save();
    return { ok, fail };
  } finally { assetBusy = false; }
}

let ATV = { seg: 'acoes', open: null, q: '', sort: 'val' };
const AV_COL = ['#1D4ED8', '#0F766E', '#A16207', '#7C3AED', '#BE185D', '#15803D', '#C2410C', '#0369A1', '#4338CA', '#B91C1C'];
const avatar = (t) => { const k = String(t || '').replace(/^[A-Z]+:/, '').replace(/[^A-Z]/gi, '').toUpperCase(), h = [...k].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return `<span class="av" style="background:${AV_COL[h % AV_COL.length]}">${esc(k.slice(0, 2) || '?')}</span>`; };
function segBar(active) {
  return `<div class="seg hy cw-seg">${ACLS.map((c) => `<button class="${active === c.k ? 'on' : ''}" data-seg="${c.k}">${c.n}</button>`).join('')}<button class="${active === 'cripto' ? 'on' : ''}" data-seg="cripto">Cripto</button></div>`;
}
function wireSeg() {
  $$('#view [data-seg]').forEach((b) => (b.onclick = () => { if (b.dataset.seg === 'cripto') location.hash = '#cripto'; else { ATV.seg = b.dataset.seg; if (route() !== 'ativos') location.hash = '#ativos'; else render(); } }));
}
function vAtivos() {
  const cls = ATV.seg, info = ACLS.find((c) => c.k === cls), rows = assetRows(cls), keys = DB.settings.keys || {};
  const total = rows.reduce((s, r) => s + r.value, 0), auto = !!DB.settings.auto?.[cls];
  const cost = rows.filter((r) => r.cost !== null).reduce((s, r) => s + r.cost, 0), withCost = rows.filter((r) => r.cost !== null);
  const pl = withCost.reduce((s, r) => s + r.pl, 0);
  // one currency everywhere: the one picked with ⇄ on the Painel
  const gbp = num(DB.prices.gbpbrl), inGBP = cls === 'stocks' && gbp > 0;
  const M = (v) => CM(v, 2), M0 = (v) => CM(v, 2);
  const needGS = rows.some((r) => r.a.market === 'GS') && !keys.sheet, needB3 = rows.some((r) => r.a.market === 'B3') && !keys.brapi, needUS = rows.some((r) => r.a.market === 'US') && !keys.finnhub, needEU = rows.some((r) => r.a.market === 'EU') && !keys.alpha;
  const manualTotal = cls === 'stocks' ? (num(DB.balances.pieStocks) + num(DB.balances.pieReits) + num(DB.balances.pieEtfs)) * num(DB.prices.gbpbrl) : num(DB.balances[cls]);
  $('#view').innerHTML = `<div class="gwrap cw">${segBar(cls)}
  
   
    <div class="gl cw-hero"><div class="lab">${info.n}</div><div class="val money">${M(total)}</div>
      ${withCost.length ? `<div class="sub cw-pl">${plLine(pl, cost ? pl / cost : 0)}</div>` : ''}
      ${(() => { const al = portfolio().alloc.find((x) => x.k === cls); return al ? `<div class="cw-al"><div><small>Alocação atual · sem caixa</small><b>${pct(al.cur)}</b></div><div><small>Meta</small><b>${pct(al.tgt)}</b></div></div>` : ''; })()}</div>
    ${!auto || needGS || needB3 || needUS || needEU ? `<div class="gl">
      <div class="small muted" style="margin-top:8px">Preços: ${DB.prices.assetsAt ? fmtDate(DB.prices.assetsAt) : 'ainda não buscados'} · atualizam sozinhos a cada 5 min</div>
      ${needGS ? '<div class="banner" style="margin:10px 0 0">Para preços de FIIs, cole o link da sua planilha do Google em ⚙︎ Ajustes → Chaves de preço → Google Sheets.</div>' : ''}
      ${needB3 ? '<div class="banner" style="margin:10px 0 0">Para preços da B3, crie a chave grátis em <b>brapi.dev</b> e cole em ⚙︎ Ajustes → Chaves de preço.</div>' : ''}
      ${needUS ? '<div class="banner" style="margin:10px 0 0">Para preços dos EUA, crie a chave grátis em <b>finnhub.io</b> e cole em ⚙︎ Ajustes → Chaves de preço.</div>' : ''}
      ${needEU ? '<div class="banner" style="margin:10px 0 0">Para Londres/Europa, crie a chave grátis em <b>alphavantage.co</b> e cole em ⚙︎ Ajustes → Chaves de preço.</div>' : ''}
    </div>` : ''}
   <div class="gl"><div class="ahd"><h2 style="margin:0">Ativos</h2><a id="at-add" class="aadd" title="Comprar ou vender: Registrar → Novo registro">Comprar / vender ›</a></div>
     <div class="cw-tools"><input id="at-q" type="search" placeholder="Buscar ativo" value="${esc(ATV.q || '')}" autocomplete="off"><select id="at-sort">${[['val', 'Maior posição'], ['gain', 'Maior lucro'], ['loss', 'Maior queda'], ['az', 'A–Z']].map(([k, l]) => `<option value="${k}" ${ATV.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
     ${(() => {
        const itemHtml = (r) => { const op = ATV.open === r.a.id, stale = r.stale ? ` <span class="neg">⚠</span>` : '';
          const hoje = (() => { const a = r.a; if (a.market === 'MANUAL') return null; if (!tradedToday(a)) return 0; return a.pc > 0 && a.pcAt === today() ? priceOf(a) / a.pc - 1 : null; })();
          return `<div class="arow click${op ? ' open' : ''}" data-ar="${r.a.id}">${avatar(r.a.ticker)}<div class="al"><div class="t">${esc(r.a.ticker)}${stale}</div><div class="s">${esc(r.a.name || '')}${r.a.name ? ' · ' : ''}${pct(total ? r.value / total : 0)}</div></div>
          <div class="ar"><div class="t money">${M0(r.value)}</div><div class="s">${r.pl !== null ? plLine(r.pl, r.plPct) : 'sem preço médio'}</div></div><span class="ach">${op ? '▾' : '›'}</span></div>
          ${op ? `<div class="adet">
            <div><span>Quantidade</span><b>${r.a.qty.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b></div>
            <div><span>Preço</span><b>${fmtPx(r.cur, r.pr)}${r.a.market === 'MANUAL' ? ' · manual' : ''}</b></div>
            <div><span>Preço médio</span><b>${num(r.a.avg) ? (r.a.cls === 'stocks' && r.a.avgCur !== 'ASSET' ? '£ ' + nf2.format(r.a.avg) : fmtPx(r.cur, r.a.avg)) : '—'}</b></div>
            <div><span>Lucro</span><b class="money ${r.pl === null ? '' : r.pl < 0 ? 'neg' : 'pos'}">${r.pl === null ? '—' : signed(M0, r.pl)}</b></div>
            <div><span>Hoje</span><b class="${hoje ? (hoje < 0 ? 'neg' : 'pos') : ''}">${hoje === null ? '—' : signed(pct, hoje)}</b></div>
            <div><span>Peso</span><b>${pct(total ? r.value / total : 0)}</b></div>
            ${r.stale ? `<div style="grid-column:span 2"><span class="neg">⚠ ${r.a.priceAt ? 'preço de ' + new Date(r.a.priceAt).toLocaleDateString('pt-BR') + ' — não atualizou' : 'sem preço'}</span></div>` : ''}
            <div style="grid-column:span 2"><a class="aedit" data-ed="${r.a.id}">Editar ativo ›</a></div></div>` : ''}`; };
        const itemHtmlOld = (r) => `<div class="item click" data-id="${r.a.id}">
        <div class="av-row">${avatar(r.a.ticker)}<div><div class="t">${esc(r.a.ticker)} ${r.a.kind ? `<span class="small muted">${esc(r.a.kind)}</span>` : ''}</div>
        <div class="s">${r.a.qty.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} × ${fmtPx(r.cur, r.pr)}${r.a.market === 'MANUAL' ? ' · manual' : ''}${!num(r.a.avg) ? ' · <span class="warn">sem preço médio</span>' : ''}${r.stale ? ` · <span class="neg">⚠ ${r.a.priceAt ? 'preço de ' + new Date(r.a.priceAt).toLocaleDateString('pt-BR') : 'sem preço'}</span>` : ''}</div></div></div>
        <div class="r"><div class="t">${M(r.value)}</div>${r.pl !== null ? `<div class="s ${r.pl < 0 ? 'neg' : 'pos'}">${signed(M0, r.pl)} · ${signed(pct, r.plPct)}</div>` : ''}</div></div>`;
        const q = (ATV.q || '').trim().toLowerCase(), SO = { val: (x, y) => y.value - x.value, gain: (x, y) => (y.plPct ?? -1e9) - (x.plPct ?? -1e9), loss: (x, y) => (x.plPct ?? 1e9) - (y.plPct ?? 1e9), az: (x, y) => x.a.ticker.localeCompare(y.a.ticker) };
        const sorted = rows.filter((r) => !q || (r.a.ticker + ' ' + (r.a.name || '')).toLowerCase().includes(q)).sort(SO[ATV.sort] || SO.val);
        if (!rows.length) return '<p class="muted">Nenhum ativo ainda. Use Registrar → Comprar.</p>';
        if (!sorted.length) return '<p class="muted" style="padding:6px 0">Nenhum ativo com esse nome.</p>';
        if (cls !== 'stocks' || q) return sorted.map(itemHtml).join('');
        // Exterior: one "pie" per type, like Trading 212 (Stocks, REITs, ETFs)
        let openP = []; try { openP = JSON.parse(localStorage.getItem('rumo.pies') || '[]'); } catch {}
        return ['Stock', 'REIT', 'ETF'].map((k) => {
          const g = sorted.filter((r) => (r.a.kind || 'Stock') === k); if (!g.length) return '';
          const v = g.reduce((a, r) => a + r.value, 0), wc = g.filter((r) => r.cost !== null), c = wc.reduce((a, r) => a + r.cost, 0), gp = wc.reduce((a, r) => a + r.pl, 0);
          const op = openP.includes(k);
          return `<div class="pie-h click" data-pie="${k}"><div><b><span class="chev2">${op ? '▾' : '▸'}</span> ${k === 'Stock' ? 'Stocks' : k + 's'}</b><span class="small muted"> · ${g.length} ${g.length === 1 ? 'ativo' : 'ativos'} · ${pct(total ? v / total : 0)}</span></div>
            <div class="r"><b class="money">${M(v)}</b>${c ? `<div class="small">${plLine(gp, gp / c)}</div>` : ''}</div></div>` + (op ? g.map(itemHtml).join('') : '');
        }).join('');
      })()}
     ${rows.some((r) => r.stale) ? '<div class="small muted" style="margin-top:8px">⚠ = o preço não atualizou; o app continua usando o último preço bom.</div>' : ''}
   </div>
   <a class="gl cw-more click" id="at-more"><span>Mais classes: Renda fixa · Caixa</span><span class="gch">›</span></a>
  </div>`;
  wireSeg();
  $('#at-add').onclick = () => { location.hash = '#atualizar'; setTimeout(() => whatHappened(), 350); };
  $('#at-more') && ($('#at-more').onclick = () => { ATU.fold = true; location.hash = '#atualizar'; });
  $('#at-sort') && ($('#at-sort').onchange = (e) => { ATV.sort = e.target.value; render(); });
  $('#at-q') && ($('#at-q').oninput = (e) => { ATV.q = e.target.value; const p = e.target.selectionStart; render(); const n = $('#at-q'); if (n) { n.focus(); try { n.setSelectionRange(p, p); } catch {} } });
  $$('#view .item').forEach((el) => (el.onclick = () => editAsset(el.dataset.id)));
  $$('#view [data-ar]').forEach((el) => (el.onclick = () => { ATV.open = ATV.open === el.dataset.ar ? null : el.dataset.ar; const y = window.scrollY; render(); window.scrollTo(0, y); }));
  $$('#view [data-ed]').forEach((el) => (el.onclick = (e) => { e.stopPropagation(); editAsset(el.dataset.ed); }));
  // tap a pie to open/close its shares (remembered on this phone)
  $$('#view .pie-h').forEach((el) => (el.onclick = () => { let o = []; try { o = JSON.parse(localStorage.getItem('rumo.pies') || '[]'); } catch {}
    const k = el.dataset.pie; o = o.includes(k) ? o.filter((x) => x !== k) : [...o, k]; try { localStorage.setItem('rumo.pies', JSON.stringify(o)); } catch {} render(); }));
}
function editAsset(id, cls) {
  const a = id ? DB.assets.find((x) => x.id === id) : { id: uid(), cls, ticker: '', kind: cls === 'stocks' ? 'Stock' : '', market: ACLS.find((c) => c.k === cls).market, currency: 'BRL', avgCur: cls === 'stocks' ? 'GBP' : 'ASSET', qty: 0, avg: null, manualPrice: null, price: null, priceAt: null };
  const inp = (id2, v, ph = '') => `<input id="${id2}" class="pt" inputmode="decimal" value="${v === null || v === undefined || v === 0 ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 8 })}" placeholder="${ph || '0'}">`;
  openSheet(`<h3>${id ? esc(a.ticker) : 'Novo ativo — ' + ACLS.find((c) => c.k === a.cls).n}</h3>
    <div class="field"><label>Ticker<small>${a.cls === 'stocks' ? 'ex.: AAPL, O, VOO' : 'ex.: PETR4, HGLG11'}</small></label><input id="ea-t" value="${esc(a.ticker)}" autocapitalize="characters" style="text-align:left"></div>
    <div class="field"><label>Nome<small>opcional — aparece embaixo do ticker</small></label><input id="ea-name" value="${esc(a.name || '')}" placeholder="${a.cls === 'stocks' ? 'ex.: Realty Income' : 'ex.: BB Seguridade'}" style="text-align:left"></div>
    ${a.cls === 'stocks' ? `<div class="field"><label>Tipo</label><select id="ea-kind">${['Stock', 'REIT', 'ETF'].map((k) => `<option ${a.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>Preço vem de</label><select id="ea-m">
      ${[['GS', 'Google Sheets (qualquer bolsa)'], ['B3', 'brapi (B3 ações)'], ['US', 'Finnhub (EUA)'], ['EU', 'Alpha Vantage (Londres/Europa)'], ['MANUAL', 'Manual (eu digito)']].map(([v, l]) => `<option value="${v}" ${a.market === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="small muted hidden" id="ea-eu-hint" style="margin:-6px 0 10px">Use o sufixo da bolsa: <b>.LON</b> Londres (preço em pence), <b>.DEX</b> Alemanha, <b>.PAR</b> Paris, <b>.AMS</b> Amsterdã. Ex.: VUSA.LON. Preço de fechamento, atualiza 1× por dia.</div>
    <div class="small muted hidden" id="ea-gs-hint" style="margin:-6px 0 10px">B3: só o ticker (HGLG11). Outras bolsas: na planilha escreva <b>BOLSA:TICKER</b> (ex.: LON:VWRP); aqui basta <b>VWRP</b>. A moeda vem da coluna D da planilha.</div>
    <div class="field" id="ea-cur-row"><label>Moeda do preço</label><select id="ea-cur">${[['BRL', 'R$'], ['USD', 'US$'], ['GBP', '£'], ['GBX', 'pence (p)'], ['EUR', '€']].map(([v, l]) => `<option value="${v}" ${a.currency === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${id ? `<div class="field"><label>Quantidade<small>para mudar: Registrar → Novo registro</small></label><b class="ea-ro">${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b></div>` : ''}
    ${a.cls === 'stocks' ? `<div class="field"><label>Preço médio em<small>no Trading 212 é o valor em £ entre parênteses</small></label><select id="ea-avgcur"><option value="GBP" ${a.avgCur !== 'ASSET' ? 'selected' : ''}>£ libras</option><option value="ASSET" ${a.avgCur === 'ASSET' ? 'selected' : ''}>moeda do ativo</option></select></div>` : ''}
    ${id ? `<div class="field"><label>Preço médio pago<small id="ea-avg-h">opcional — mostra lucro/prejuízo</small></label><b class="ea-ro">${a.avg ? (a.cls === 'stocks' && a.avgCur !== 'ASSET' ? '£ ' + nf2.format(a.avg) : fmtPx(curOf(a), a.avg)) : '—'}</b></div>` : '<small id="ea-avg-h" class="hidden"></small>'}
    <div class="field"><label>Preço manual<small>usado se for "Manual" ou se o automático falhar</small></label>${inp('ea-man', a.manualPrice)}</div>
    ${id ? `<div class="small muted">Último preço automático: ${a.price ? fmtPx(curOf(a), a.price) + ' em ' + fmtDate(a.priceAt) : '–'}${a.priceErr ? ' · ⚠ ' + esc(a.priceErr) : ''}</div>` : ''}
    <button class="btn primary block" id="ea-save">Salvar</button>
    ${id ? '<button class="btn block hidden" id="ea-buy"><svg style="vertical-align:-4px" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Comprei mais</button><button class="btn danger block" id="ea-del">Apagar</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    const curRow = (changed) => {
      const m = $('#ea-m', el).value; $('#ea-cur-row', el).classList.toggle('hidden', m !== 'MANUAL' && m !== 'EU' && m !== 'GS'); $('#ea-eu-hint', el).classList.toggle('hidden', m !== 'EU'); $('#ea-gs-hint', el).classList.toggle('hidden', m !== 'GS');
      const t = $('#ea-t', el).value.toUpperCase();
      if (changed && m === 'EU') $('#ea-cur', el).value = t.endsWith('.LON') ? 'GBX' : 'EUR';
      if (changed && m === 'GS') $('#ea-cur', el).value = !t.includes(':') ? (a.cls === 'stocks' ? 'GBP' : 'BRL') : t.startsWith('LON:') ? 'GBP' : /^(NYSE|NASDAQ|NYSEARCA|BATS):/.test(t) ? 'USD' : 'EUR';
    };
    const avgHint = () => { const ac = $('#ea-avgcur', el)?.value, c = $('#ea-cur', el).value, m = $('#ea-m', el).value;
      const cc = m === 'US' ? 'USD' : m === 'B3' ? 'BRL' : c; $('#ea-avg-h', el).innerHTML = ac === 'GBP' && cc !== 'GBP' ? '<b style="color:var(--amber)">em £</b> — no Trading 212 é o valor <b>entre parênteses</b> em "Average price", ex.: $99,94 <b>(£74,60)</b>'
        : 'por unidade, em ' + (ac === 'GBP' ? '£' : cc === 'GBX' ? 'pence' : curSym(cc)) + ' — mostra lucro/prejuízo'; };
    ['#ea-avgcur', '#ea-cur', '#ea-m'].forEach((k) => $(k, el)?.addEventListener('change', avgHint)); setTimeout(avgHint, 0);
    $('#ea-m', el).onchange = () => curRow(true); $('#ea-t', el).addEventListener('change', () => curRow(true)); curRow(false);
    $('#ea-save', el).onclick = async () => {
      const t = tickOk($('#ea-t', el).value); if (!t) return toast('Digite o ticker');
      const o = { ...a, name: ($('#ea-name', el).value || '').trim() || undefined, ticker: t, kind: $('#ea-kind', el)?.value || a.kind, market: $('#ea-m', el).value, currency: $('#ea-cur', el).value,
        qty: a.qty, avg: a.avg, avgCur: $('#ea-avgcur', el)?.value || a.avgCur || 'ASSET', manualPrice: parsePT($('#ea-man', el).value) };
      if (o.ticker !== a.ticker || o.market !== a.market) { o.price = null; o.priceAt = null; }
      if (o.market === 'MANUAL' && !o.manualPrice) return toast('Digite o preço manual');
      // safety check: an average in £ that matches the price in $/€ (not in £) was probably typed in the wrong currency
      { const cur = curOf(o), px = o.price || a.price || o.manualPrice;
        if (o.avg && px && o.avgCur === 'GBP' && cur !== 'GBP' && cur !== 'BRL') {
          const pxGBP = px * FXOF(cur) / FXOF('GBP'), off = o.avg / pxGBP, near = Math.abs(o.avg / px - 1) < 0.25;
          if ((off > 1.2 || off < 0.8) && near && !(await ask(`O preço médio ${nf2.format(o.avg)} parece estar em ${cur === 'GBX' ? 'pence' : curSym(cur)}, não em £.\n\nHoje ${o.ticker} vale ${fmtPx(cur, px)} ≈ £ ${nf2.format(pxGBP)}. No Trading 212 use o valor em £ entre parênteses.\n\nSalvar assim mesmo?`, { yes: 'Salvar assim', no: 'Corrigir' }))) return;
        } }
      if (!DB.assets.find((x) => x.id === o.id) && DB.assets.find((x) => x.ticker === o.ticker && x.cls === o.cls)) return toast(o.ticker + ' já está na lista — edite ele');
      const i = DB.assets.findIndex((x) => x.id === o.id); if (i > -1) DB.assets[i] = o; else DB.assets.push(o);
      await save(); closeSheet(); render();
      if (o.market !== 'MANUAL' && !o.price) { const r = await refreshAssetPrices(true); render(); if (r?.fail.includes(o.ticker)) toast(`Não achei preço para ${o.ticker} — confira o ticker ou a chave`, 4500); }
    };
    if (id) {
      $('#ea-buy', el).onclick = () => openSheet(`<h3>${esc(a.ticker)} — comprei mais</h3>
        <div class="field"><label>Quantidade comprada</label><input id="b-q" class="pt" inputmode="decimal"></div>
        <div class="field"><label>Preço pago por unidade<small>opcional, em ${a.avgCur === 'GBP' ? '£' : curOf(a) === 'GBX' ? 'pence' : curSym(curOf(a))} — atualiza o preço médio</small></label><input id="b-p" class="pt" inputmode="decimal"></div>
        <button class="btn primary block" id="b-go">Adicionar</button><button class="btn block" onclick="closeSheet()">Cancelar</button>`, (e2) => {
        $$('input.pt', e2).forEach(liveFormat);
        $('#b-go', e2).onclick = async () => {
          const q = parsePT($('#b-q', e2).value), p = parsePT($('#b-p', e2).value); if (!(q > 0) || num(p) < 0) return toast('Digite a quantidade');
          if (p && (a.avg || !a.qty)) a.avg = (num(a.qty) * num(a.avg) + q * p) / (num(a.qty) + q);
          a.qty = num(a.qty) + q; await save(); closeSheet(); render(); doneTick(); toast(`✓ ${a.ticker}: agora ${a.qty.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}`);
        };
      });
      $('#ea-del', el).onclick = async () => { if (num(a.qty) > 0) return toast(`Você ainda tem ${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${a.ticker}. Registre a venda (ou corrija para 0) em Novo registro.`, 5000); if (!(await ask('Apagar ' + a.ticker + '?', { yes: 'Sim, apagar', danger: true }))) return; DB.assets = DB.assets.filter((x) => x.id !== id); await save(); closeSheet(); render(); };
    }
  });
}

/* ---------------- rendering ---------------- */
const TITLES = { painel: 'Painel', atualizar: 'Registrar', historico: 'Histórico', dividendos: 'Dividendos', cripto: 'Cripto', ativos: 'Carteira', ajustes: 'Ajustes' };
function route() { return (location.hash || '#painel').slice(1); }
// Painel fills the screen: the Patrimônio chart takes whatever space is left above the bottom bar (34–170 px), so the boxes end just above it on any phone. Design only.
const FITK = () => `${screen.width}x${screen.height}/${innerWidth}`;
let FITC = null; try { FITC = JSON.parse(localStorage.getItem('rumo.fit') || 'null'); } catch (e) {}
function fitApply() {   // the sizes worked out last time on this screen, applied before the Painel is shown
  const c = FITC, v = $('#view'); if (!c || c.k !== FITK() || !v) return false;
  const sv = v.querySelector('#gpg [data-k="pat"] .gspark .spark'), rows = [...v.querySelectorAll('.gdon-leg > div')], dn = v.querySelector('.gdon > svg');
  if (sv && c.h) sv.style.height = c.h; if (rows.length === (c.rows || []).length) rows.forEach((r, i) => (r.style.minHeight = c.rows[i])); if (dn && c.z) { dn.setAttribute('width', c.z); dn.setAttribute('height', c.z); }
  return true;
}
const fitBottom = (el) => { let y = el.offsetHeight; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y - window.scrollY; };   // ignores the page's slide-in animation
function fitPainel() {   // the spare space is shared: half makes the Alocação rows taller (and the donut bigger), the rest makes the chart taller
  if (route() !== 'painel') return; const sv = document.querySelector('#gpg [data-k="pat"] .gspark .spark'), v = $('#view'), nav = document.querySelector('nav.tabs');
  if (!sv || !v || !nav || window.scrollY > 2) return;
  const rows = [...v.querySelectorAll('.gdon-leg > div')], dn = v.querySelector('.gdon > svg'), leg = v.querySelector('.gdon-leg');
  sv.style.height = ''; rows.forEach((r) => (r.style.minHeight = '')); if (dn) { dn.setAttribute('width', 104); dn.setAttribute('height', 104); }
  const last = [...v.querySelectorAll(':scope > *')].filter((e) => e.offsetHeight).pop(); if (!last) return;
  let room = Math.floor(nav.getBoundingClientRect().top - 12 - fitBottom(last)); if (room < 2) return;   // no spare space (smaller phones): sizes stay as they are
  const per = rows.length ? Math.min(14, Math.floor(room / 2 / rows.length)) : 0;
  if (per > 0) { const hs = rows.map((r) => r.getBoundingClientRect().height); rows.forEach((r, i) => (r.style.minHeight = hs[i] + per + 'px')); room -= per * rows.length; }
  if (per > 0 && dn && leg) { const z = Math.max(104, Math.min(150, Math.floor(leg.getBoundingClientRect().height), Math.floor(v.querySelector('.gdon').clientWidth * 0.38))); dn.setAttribute('width', z); dn.setAttribute('height', z); }
  // the chart takes what is left; the three cards share one height, so a few passes settle it exactly (and never past the bar)
  const chartFill = () => { let h = sv.getBoundingClientRect().height; for (let i = 0; i < 6; i++) { const gap = Math.floor(nav.getBoundingClientRect().top - 12 - fitBottom(last)); if (Math.abs(gap) < 1 && i) break;
    const nh = Math.max(34, Math.min(170, h + gap)); if (nh === h && gap >= 0) break; h = nh; sv.style.height = h + 'px'; } };
  chartFill();
  if (fitBottom(last) > nav.getBoundingClientRect().top - 12) {   // Alocação grew too much: keep its normal size and give the space to the chart only
    sv.style.height = ''; rows.forEach((r) => (r.style.minHeight = '')); if (dn) { dn.setAttribute('width', 104); dn.setAttribute('height', 104); } chartFill(); }
  FITC = { k: FITK(), h: sv.style.height, rows: rows.map((r) => r.style.minHeight), z: dn ? dn.getAttribute('width') : null }; try { localStorage.setItem('rumo.fit', JSON.stringify(FITC)); } catch (e) {}
}
{ let ft = null; addEventListener('resize', () => { clearTimeout(ft); ft = setTimeout(() => { fitPainel(); fitReg(); }, 120); }); }
window.addEventListener('hashchange', () => { const fe = document.activeElement; if (fe && fe.blur && fe !== document.body) fe.blur();   // commit a box you were typing in before the tab changes (iPhone keeps focus)
  if (DB) render(); window.scrollTo(0, 0); });
// header line: how long ago the prices were fetched
function topSub() {
  const el = document.getElementById('top-sub'); if (!el || !DB) return; const u = DB.prices.updatedAt;
  let t = 'preços ainda não buscados';
  if (u) { const m = Math.floor((Date.now() - new Date(u)) / 60000);
    t = m < 1 ? 'atualizado agora' : m < 60 ? `atualizado há ${m} min` : m < 24 * 60 && new Date(u).toDateString() === new Date().toDateString() ? `atualizado às ${new Date(u).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'atualizado em ' + fmtDate(u); }
  el.textContent = PREVIEW ? 'prévia · valores de exemplo' : t + (navigator.onLine ? '' : ' · offline');
}
setInterval(topSub, 30 * 1000);
let RENDER_WAIT = false;
function render() {
  if (!DB) return;
  document.body.classList.toggle('study', studyOn());
  const ae = document.activeElement;
  if (ae && ae.matches && ae.matches('#view input[data-k]')) { if (!RENDER_WAIT) { RENDER_WAIT = true; ae.addEventListener('blur', () => { RENDER_WAIT = false; setTimeout(render, 0); }, { once: true }); } return; }
  setTimeout(() => $$('#view input[data-k]').forEach(liveFormat), 0);
  $('#btn-lock').classList.toggle('hidden', !!getMeta()?.open);
  charts.forEach((c) => c.destroy()); charts = [];
  const r = TITLES[route()] && route() !== 'graficos' ? route() : 'painel';
  $('#top-title').textContent = TITLES[r];
  topSub();
  $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (r === 'cripto' ? 'ativos' : r)));
  requestAnimationFrame(() => { const maxY = Math.max(0, document.documentElement.scrollHeight - innerHeight); if (scrollY > maxY) scrollTo(0, maxY); });
  document.body.classList.add('glassy');   // the whole app uses the glass style
  ({ painel: vPainel, atualizar: vAtualizar, historico: vHistorico, dividendos: vDividendos, cripto: vCripto, ativos: vAtivos, ajustes: vAjustes })[r]();
  { const w = $('#view .gwrap'); if (w) { applyOrder(w, { painel: 'painel', atualizar: 'atualizar', dividendos: 'dividendos' }[r]);
  } }
  { const ob = $('#btn-org'); if (ob) { ob.style.display = PAGE_SECS[r] ? '' : 'none'; ob.onclick = () => openLayout(r); } }   // ≡ in the top bar: Organizar esta página
  if (r !== LAST_R) { const v = $('#view'); v.classList.remove('vfade'); void v.offsetWidth; v.classList.add('vfade'); LAST_R = r; }
}
let LAST_R = null;
$('#btn-settings').onclick = () => { location.hash = '#ajustes'; };
{ let tk = false; window.addEventListener('scroll', () => { if (tk) return; tk = true; requestAnimationFrame(() => { tk = false; const h = document.querySelector('header.top'); if (!h) return; const y = window.scrollY, on = h.classList.contains('small'); if (!on && y > 44) h.classList.add('small'); else if (on && y < 14) h.classList.remove('small'); }); }, { passive: true }); }
$('#btn-lock').onclick = lockNow;
// pull down from the top of any tab to refresh all prices (same as ⟳)
(() => {
  const ind = document.createElement('div'); ind.id = 'ptr'; ind.innerHTML = '<svg viewBox="0 0 32 32" width="26" height="26"><circle cx="16" cy="16" r="12" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="2.4"/><circle class="pr" cx="16" cy="16" r="12" fill="none" stroke="#D9C7A3" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="0 76" transform="rotate(-90 16 16)"/></svg>'; document.body.appendChild(ind);
  let y0 = null, dist = 0, busy = false;
  const can = () => DB && !busy && window.scrollY <= 0 && $('#modal').classList.contains('hidden') && !$('#app').classList.contains('hidden');
  document.addEventListener('touchstart', (e) => { y0 = can() && e.touches.length === 1 ? e.touches[0].clientY : null; dist = 0; if (y0 !== null) ind.style.top = ($('header.top').getBoundingClientRect().bottom + 8) + 'px'; }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (y0 === null) return; dist = Math.max(0, (e.touches[0].clientY - y0) * 0.5);
    if (window.scrollY > 0) { y0 = null; dist = 0; }
    ind.style.transform = `translate(-50%, ${Math.min(dist, 80) - 50}px)`; ind.style.opacity = Math.min(1, dist / 50);
    { const c = ind.querySelector('.pr'); if (c) c.setAttribute('stroke-dasharray', `${(Math.min(1, dist / 70) * 75.4).toFixed(1)} 76`); }
    ind.classList.toggle('ready', dist >= 70);
  }, { passive: true });
  document.addEventListener('touchend', async () => {
    if (y0 === null) return; y0 = null;
    if (dist >= 70) {
      busy = true; ind.classList.add('spin'); ind.style.opacity = 1; ind.style.transform = 'translate(-50%, 20px)';
      try { await refreshPrices(false, true); } finally { ind.style.opacity = 0; setTimeout(() => { busy = false; ind.classList.remove('spin', 'ready'); ind.style.transform = ''; ind.querySelector('.pr')?.setAttribute('stroke-dasharray', '0 76'); }, 220); }
    } else { ind.style.opacity = 0; ind.style.transform = ''; ind.classList.remove('ready'); }
    dist = 0;
  });
})();
// 👁 hides all amounts on screen (handy in public); the choice is remembered on this phone only
const EYE_ON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" opacity=".55"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M4 20 20 4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const setPriv = (on) => { document.documentElement.classList.toggle('priv', on); try { localStorage.setItem('rumo.hide', on ? '1' : '0'); } catch {} const b = $('#btn-eye'); b.innerHTML = on ? EYE_OFF : EYE_ON; b.setAttribute('aria-label', on ? 'Mostrar valores' : 'Esconder valores'); };
$('#btn-eye').onclick = () => { const on = !document.documentElement.classList.contains('priv'); setPriv(on); toast(on ? 'Valores escondidos' : 'Valores visíveis'); };
setPriv(document.documentElement.classList.contains('priv'));
$('#btn-refresh').onclick = () => refreshPrices(false);
window.addEventListener('online', () => DB && refreshPrices(true));

let chartLoading = false;
function chart(id, cfg) {
  const el = document.getElementById(id); if (!el) return;
  if (!window.Chart) {
    el.parentElement.innerHTML = '<p class="small">Carregando gráficos… (se não aparecer, confira se o arquivo chart.umd.js está no GitHub)</p>';
    if (!chartLoading) { chartLoading = true;   // loaded only when a chart is needed, so the app opens faster
      loadScript('chart.umd.js').catch(() => loadScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js')).then(() => render(), () => { chartLoading = false; }); }
    return;
  }
  Chart.defaults.font.family = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
  Chart.defaults.color = cssVar('--muted');
  charts.push(new Chart(el, cfg));
}
const kTicks = { callback: (v) => (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k' : nf0.format(v)) };
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const gridOpts = () => ({ color: cssVar('--line') });

/* each month = (end − start − aportes) / (start + aportes weighted by the days they were invested) (Modified Dietz), months compounded */
function returnsData() {
  const H = histLive(), months = [];
  for (let i = 1; i < H.length; i++) {
    const a = H[i - 1], b = H[i];
    if (typeof a.pat !== 'number' || typeof b.pat !== 'number' || ymDiff(a.month, b.month) !== 1) continue;
    const pa = BASE() === 'GBP' ? (a.fx ? a.pat / a.fx : null) : a.pat, pb = BASE() === 'GBP' ? (b.fx ? b.pat / b.fx : null) : b.pat;
    if (pa === null || pb === null) continue;   // £ base: a month with no rate can't be measured
    if (b.live) {   // this month so far: same figure as the Painel
      if (b.aporteGBP === null || b.aporteGBP === undefined) continue;
      const C = apMonthB(b.month, b.fx, b.aporteGBP), W = apWeightB(b.month, b.fx, b.aporteGBP), ll = liveLocal(portfolio()), den = pa + W;   // % and value from the same two numbers (end of last month → now)
      if (den > 0) months.push({ month: b.month, gain: pb - pa - C, r: (pb - pa - C) / den, aporte: C, w: W, rl: ll ? ll.r : null, live: true, start: pa, end: pb, method: 'Dietz modificado (mês atual, até agora)' }); continue;
    }
    const lm = localMonth(b.month), rl = lm ? lm.r : null;
    const dm = b.month < ym() ? dailyMonth(b.month) : null; if (dm) { months.push({ ...dm, rl }); continue; }   // daily data covers it → exact
    const apG = b.aporteGBP === null || b.aporteGBP === undefined ? apOf(b.month) : b.aporteGBP;
    if (apG === null) continue; // aporte unknown → month can't be measured
    const fx = b.fx || (num(apG) === 0 ? 1 : null); if (!fx) continue;   // rate is fetched in the background for old months
    const C = apMonthB(b.month, fx, apG), W = apWeightB(b.month, fx, apG), den = pa + W;
    if (den <= 0) continue;
    months.push({ month: b.month, gain: pb - pa - C, r: (pb - pa - C) / den, aporte: C, w: W, rl, start: pa, end: pb, method: 'Dietz modificado (valores de fim de mês)' });
  }
  const years = {};
  for (const m of months) {
    const y = m.month.slice(0, 4); const Y = (years[y] ||= { year: y, f: 1, gain: 0, aporte: 0, n: 0, fl: 1, nl: 0 });
    Y.f *= 1 + m.r; Y.gain += m.gain; Y.aporte += m.aporte; Y.n++; if (m.rl !== null && m.rl !== undefined) { Y.fl *= 1 + m.rl; Y.nl++; }
  }
  const list = Object.values(years).map((Y) => ({ ...Y, r: Y.f - 1, rl: Y.nl ? Y.fl - 1 : null, full: Y.nl === Y.n })).sort((a, b) => a.year.localeCompare(b.year));
  const total = months.reduce((f, m) => f * (1 + m.r), 1) - 1;
  return { months, years: list, total, since: months[0]?.month || null };
}

// tap the "hoje" chip: what moved your money today, by category (no exchange-rate effect); tap a category to see its assets
// today's market move: each asset vs its previous close (as brokers show it), crypto over 24 h; typed balances and the exchange rate don't count
function dayMove(P) {
  const pr = DB.prices, yest = [...(DB.daily || [])].filter((x) => x.d < today() && x.a).pop() || null;
  const CATS = [['acoes', 'Ações'], ['fiis', 'FIIs'], ['Stock', 'Stocks'], ['REIT', 'REITs'], ['ETF', 'ETFs'], ['crypto', 'Cripto']];
  const G = Object.fromEntries(CATS.map(([k, n]) => [k, { n, v: 0, base: 0, items: [] }])); let snapUsed = 0, any = false;
  for (const a of DB.assets || []) {
    const pt = priceOf(a), q = num(a.qty); if (!pt || !q) continue;
    if (a.market !== 'MANUAL' && !tradedToday(a)) { const fx0 = FXOF(curOf(a)), k0 = a.cls === 'stocks' ? a.kind || 'Stock' : a.cls; if (G[k0]) { G[k0].base += q * pt * fx0; any = true; } continue; }   // its market hasn't opened today: 0
    let base = a.pc > 0 && a.pcAt === today() ? a.pc : null;
    if (!base) { const y = yest?.a?.[a.id]; if (!y || !y[0]) continue; base = y[0]; snapUsed++; }   // no previous close: last snapshot price
    const fx = FXOF(curOf(a)), v = q * (pt - base) * fx, k = a.cls === 'stocks' ? a.kind || 'Stock' : a.cls; if (!G[k]) continue;
    G[k].v += v; G[k].base += q * base * fx; any = true; if (Math.abs(v) >= 0.005) G[k].items.push({ t: a.ticker, r: pt / base - 1, v });
  }
  for (const c of P.cs.coins) {
    if (!c.units) continue; const u = num(pr.usdbrl), ch = pr[c.k + '_24h'], m0 = pr.cmid?.d === today() ? num(pr.cmid[c.k]) : 0, pt0 = num(pr[c.k]); let r, v, base;
    if (m0 > 0 && pt0 > 0 && Math.abs(pt0 / m0 - 1) < 0.5) { r = pt0 / m0 - 1; base = c.units * m0 * u; v = c.valUSD * u - base; }   // since 00:00
    else if (typeof ch === 'number') { r = ch / 100; base = (c.valUSD / (1 + r)) * u; v = c.valUSD * u - base; }
    else { const y = yest?.k?.[c.k], pt = num(pr[c.k]); if (!y || !y[0]) continue; r = pt / y[0] - 1; v = c.units * (pt - y[0]) * u; base = c.units * y[0] * u; snapUsed++; }
    G.crypto.v += v; G.crypto.base += base; any = true; if (Math.abs(v) >= 0.005) G.crypto.items.push({ t: c.k, r, v });
  }
  const list = CATS.map(([k]) => ({ k, ...G[k] })).filter((g) => g.base > 0 || g.items.length), v = list.reduce((t, g) => t + g.v, 0);
  return { any, v, r: P.total - v > 0 ? v / (P.total - v) : 0, list, snapUsed };
}
// today's real change of your money: now vs the last snapshot before today, in the base currency, new money taken out (exchange rate included)
function dayTotal(P) {
  const y = [...(DB.daily || [])].filter((x) => x.d < today() && x.v > 0).pop(); if (!y) return null;
  const yB = inB(y.v, y.g), nowB = inB(P.total, DB.prices.gbpbrl), fl = (DB.apLog || []).filter((e) => e.date > y.d && e.date <= today()).reduce((t, e) => t + apB(e), 0);
  const chB = nowB - yB - fl; return { r: yB ? chB / yB : 0, v: fromB(chB), from: y.d, closed: !!y.cl && y.cl !== 'skip' };
}
const exchOpenedLbl = () => { try { const d = new Date(); const ny = new Date(d.toLocaleString('en-US', { timeZone: 'America/New_York' })), here = new Date(d.toLocaleString('en-US')); const diff = Math.round((here - ny) / 36e5); return String(9 + diff).padStart(2, '0') + ':30'; } catch { return '14:30'; } };
function todaySheet(CV) {
  const P = portfolio(), dm = dayMove(P), dt = dayTotal(P); if (!dm.any && !dt) return toast('Sem preços de fechamento ainda — puxe para atualizar');
  const wk = [0, 6].includes(new Date().getDay());
  const amt = (v) => `<span class="money ${v < 0 ? 'neg' : v > 0 ? 'pos' : ''}">${signed(CV, v)}</span>`;
  const catRow = (g) => `<div class="tc click" data-c="${g.k}"><div class="mc-row" style="border:0"><span><span class="tc-ch">▸</span> ${g.n}</span><span style="text-align:right">${g.base ? `<span class="${g.v < 0 ? 'neg' : g.v > 0 ? 'pos' : ''}">${signed(pctS, g.v / g.base)}</span> · ` : ''}${amt(g.v)}</span></div>
      <div class="tc-items hidden">${g.items.sort((a, b) => a.v - b.v).map((m) => `<div class="tc-i"><span>${esc(m.t)}</span><span><span class="${m.r < 0 ? 'neg' : 'pos'}">${signed(pctS, m.r)}</span> · ${amt(m.v)}</span></div>`).join('') || '<div class="tc-i muted">sem variação</div>'}</div></div>`;
  const T = dt || { v: dm.v, r: dm.r }, other = dt ? dt.v - dm.v : null;
  openSheet(`<div class="mc"><div class="mc-top"><div class="small muted">${dt ? (dt.closed ? 'desde o fechamento de ' : 'desde o último registro (') + dmy(dt.from).slice(0, 5) + (dt.closed ? '' : ')') + ' · em ' + BSYM() + ', com câmbio · sem aportes' : 'só mercado · sem câmbio'}</div><h3 style="margin:2px 0 0">Hoje</h3>
      <div class="mc-big ${T.v < 0 ? 'neg' : 'pos'} money">${signed(CV, T.v)}</div><div style="font-weight:700" class="${T.r < 0 ? 'neg' : 'pos'}">${signed(pctS, T.r)}</div></div>
      ${dt && dm.any ? `<div class="ps-card" style="margin:10px 0"><div class="ps-step"><span>Mercado (preços)</span><b class="money ${dm.v < 0 ? 'neg' : 'pos'}">${signed(CV, dm.v)}</b></div><div class="ps-step"><span>Câmbio e saldos digitados</span><b class="money ${other < 0 ? 'neg' : 'pos'}">${signed(CV, other)}</b></div></div><div class="small muted" style="margin:0 0 6px">Mercado por categoria (sem câmbio):</div>` : ''}
    <div class="small muted" style="margin:10px 0 2px;font-weight:700;letter-spacing:.03em">POR CATEGORIA <span style="font-weight:500;letter-spacing:0">· toque para ver os ativos</span></div>
    ${dm.list.map(catRow).join('')}
    ${dm.snapUsed ? `<div class="small muted" style="margin-top:10px">${dm.snapUsed} ${dm.snapUsed === 1 ? 'ativo sem' : 'ativos sem'} fechamento anterior na fonte de preço — comparado com o último registro do app.</div>` : ''}
    <div class="small muted" style="margin-top:6px">Londres abre 08:00 · B3 ${new Date().getTimezoneOffset() === 0 ? '13:00' : '14:00'} · EUA ${exchOpenedLbl()} (hora daqui). Cripto: desde a meia-noite.</div>
    <div class="small muted" style="margin-top:6px">${dt ? 'O total de hoje conta tudo: preços, a variação da libra e do dólar e os saldos que você digitou. As categorias mostram só os preços.' : 'Saldos digitados (renda fixa, caixa, cash da T212) não entram: só a variação de mercado.'}</div>
    <button class="btn block" onclick="closeSheet()" style="margin-top:14px">Fechar</button></div>`, (el) => {
    $$('.tc', el).forEach((t) => (t.onclick = () => { const it = $('.tc-items', t), open = it.classList.toggle('hidden') === false; $('.tc-ch', t).textContent = open ? '▾' : '▸'; }));
  });
}
// a champagne tick draws itself in the middle of the screen when money is logged
function doneTick() {
  let el = document.getElementById('tick'); if (!el) { el = document.createElement('div'); el.id = 'tick'; document.body.appendChild(el); }
  el.innerHTML = '<div><svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="26" fill="none" stroke="var(--g-acc2, #C9B087)" stroke-width="2.6" stroke-dasharray="164" stroke-dashoffset="164"/><path d="M21 33l7.5 7.5L44 25" fill="none" stroke="var(--g-acc1, #F3EEE4)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="36" stroke-dashoffset="36"/></svg></div>';
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 1100);
}
// ---- your own order for the cards (Ajustes → Organizar páginas). Saved with your data, so it comes back with a backup
const LAYOUT = {
  painel_top: { t: 'Painel · cartões que deslizam', it: [['pat', 'Patrimônio'], ['rumo', 'Rumo a R$ 1 milhão'], ['cripto', 'Cripto']] },
  painel: { t: 'Painel · abaixo dos cartões', it: [['div', 'Dividendos e retorno'], ['onde', 'Alocação']] },
  atualizar: { t: 'Registrar', it: [['mes', 'Resumo do mês'], ['act', 'Registrar'], ['saldos', 'Movimentações e saldos']] },
  dividendos: { t: 'Dividendos', it: [['vida', 'Recebidos desde o início'], ['doze', 'Últimos 12 meses'], ['tabela', 'Renda mensal'], ['quem', 'Quem mais paga'], ['ultimos', 'Últimos pagamentos']] },
};
const PAGE_SECS = { painel: ['painel_top', 'painel'], atualizar: ['atualizar'], dividendos: ['dividendos'] };
function layoutOf(key) { const def = LAYOUT[key].it.map((x) => x[0]), saved = (DB.settings.layout || {})[key] || []; return [...saved.filter((k) => def.includes(k)), ...def.filter((k) => !saved.includes(k))]; }
function applyOrder(box, key) {
  if (!box || !key || !LAYOUT[key]) return; const ord = layoutOf(key), kids = [...box.querySelectorAll(':scope > [data-k]')]; if (kids.length < 2) return;
  const slots = kids.map((k) => { const c = document.createComment(''); k.replaceWith(c); return c; });
  const sorted = [...kids].sort((a, b) => ord.indexOf(a.dataset.k) - ord.indexOf(b.dataset.k)); sorted.forEach((k, i) => slots[i].replaceWith(k));
}
function openLayout(only) {
  const secs = only ? PAGE_SECS[only] || [] : Object.keys(LAYOUT);
  const draw = () => `<h3>Organizar ${only ? 'esta página' : 'páginas'}</h3><p class="small muted" style="margin:-4px 0 12px">Use as setas para mudar a ordem. Muda na hora.</p>
    ${secs.map((key) => { const ord = layoutOf(key), names = Object.fromEntries(LAYOUT[key].it);
      return `<div class="lo-sec"><div class="lo-h"><span>${LAYOUT[key].t}</span>${(DB.settings.layout || {})[key] ? `<a class="lo-reset" data-r="${key}">Padrão</a>` : ''}</div><div class="lo-list">
        ${ord.map((k, i) => `<div class="lo-row"><span class="lo-n">${i + 1}</span><span class="lo-t">${names[k]}</span>
          <button class="lo-b" data-key="${key}" data-k="${k}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button>
          <button class="lo-b" data-key="${key}" data-k="${k}" data-d="1" ${i === ord.length - 1 ? 'disabled' : ''} aria-label="Descer"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button></div>`).join('')}</div></div>`; }).join('')}
    <button class="btn block" onclick="closeSheet()" style="margin-top:14px">Pronto</button>`;
  const wire = (el) => {
    $$('.lo-b', el).forEach((b) => (b.onclick = async () => { const key = b.dataset.key, ord = layoutOf(key), i = ord.indexOf(b.dataset.k), j = i + Number(b.dataset.d); if (j < 0 || j >= ord.length) return;
      [ord[i], ord[j]] = [ord[j], ord[i]]; (DB.settings.layout ||= {})[key] = ord; await save(); $('#sheet').innerHTML = $('#sheet .sh-top')?.outerHTML + draw(); wire($('#sheet')); render(); }));
    $$('.lo-reset', el).forEach((a) => (a.onclick = async () => { delete (DB.settings.layout || {})[a.dataset.r]; await save(); $('#sheet').innerHTML = $('#sheet .sh-top')?.outerHTML + draw(); wire($('#sheet')); render(); }));
  };
  openSheet(draw(), wire);
}
let PG_I = 0;   // top card shown: kept while the app is open, back to Patrimônio after reopening or unlocking
let COUNTED = false;   // the patrimônio counts up once each time the app opens
let SHOWN = null;   // last patrimônio shown, so a refresh glides from the old value to the new one
function countUp(el, v, fmt, cur) {
  if (!el || !(v > 0)) return; let reduce = false; try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch {}
  const prev = SHOWN; SHOWN = { v, cur };
  const from = !COUNTED ? 0 : prev && prev.cur === cur && Math.abs(prev.v - v) > 0.5 ? prev.v : null;
  if (!COUNTED) { COUNTED = true; document.querySelector('.gwrap')?.classList.add('first'); }
  if (prev && prev.cur !== cur && !reduce) { el.classList.remove('nswap'); void el.offsetWidth; el.classList.add('nswap'); }
  if (from === null || reduce) return;
  const t0 = performance.now(), D = from === 0 ? 700 : 600, step = (t) => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(from + (v - from) * e); if (k < 1) requestAnimationFrame(step); else el.textContent = fmt(v); };
  requestAnimationFrame(step);
}
function vPainel() {
  const P = portfolio(), st = historyStats(), pr = projections(P.total), ms = milestones(), s = DB.settings, cs = P.cs;
  const meta = num(s.meta), prog = meta ? Math.min(1, P.total / meta) : 0;
  const backupOld = !s.lastBackup || Date.now() - new Date(s.lastBackup) > 30 * 864e5;
  const R = returnsData();
  // ⇄ on the Patrimônio card: R$ → £ → US$ (remembered on this phone)
  const HM = { BRL: (v) => brl(v), GBP: (v) => gbp(v / (DB.prices.gbpbrl || 1)), USD: (v) => usd(v / (DB.prices.usdbrl || 1)) };
  let heroCur = 'BRL'; try { heroCur = HM[localStorage.getItem('rumo.cur')] ? localStorage.getItem('rumo.cur') : 'BRL'; } catch {}
  const heroOpen = () => { try { return localStorage.getItem('rumo.hero') === '1'; } catch { return false; } };
  const CV = (v) => HM[heroCur](v);
  const divNow = (() => { const m = ym(), h = DB.draft.month === m ? DB.draft : DB.history.find((x) => x.month === m) || {}; return divTotal({ ...h, month: m, fx: h.fx || DB.prices.gbpbrl }); })();   // every amount on the Painel follows the ⇄ currency
  // "Este mês": live patrimônio vs the last month saved before this calendar month
  const prevM = DB.history.filter((h) => typeof h.pat === 'number' && h.month < ym()).slice(-1)[0] || null, mChg = prevM ? P.total - prevM.pat : 0;
  // real growth this month (aportes taken out): exact daily chain when possible, otherwise vs last saved month
  const apNowGBP = (() => { const a = apSum(ym()); if (a !== null) return a; const dv = DB.draft.month === ym() ? DB.draft.aporteGBP : null; if (dv !== null && dv !== undefined) return dv; const h = DB.history.find((x) => x.month === ym()); if (h && h.aporteGBP !== null && h.aporteGBP !== undefined) return h.aporteGBP; if (apOf(ym()) === 0) return 0; return h && h.aporteGBP !== undefined ? h.aporteGBP : null; })();
  const prevB = prevM ? inB(prevM.pat, prevM.fx) : null, nowB = inB(P.total, DB.prices.gbpbrl);   // in the base currency, each at its own rate
  const mRealV = prevM && apNowGBP !== null && apNowGBP !== undefined ? nowB - prevB - apMonthB(ym(), DB.prices.gbpbrl, apNowGBP) : null;   // in base
  const mReal = (() => { if (!prevM || !prevB || mRealV === null) return null;   // same method as Histórico: (now − start − aportes) ÷ (start + aportes weighted by their days)
    const den = prevB + apWeightB(ym(), DB.prices.gbpbrl, apNowGBP); return den > 0 ? mRealV / den : null; })();
  // crypto 24h move, weighted by what you hold of each coin
  const c24 = (() => { let now = 0, before = 0, any = false; for (const x of cs.coins) { const ch = DB.prices[x.k + '_24h']; if (typeof ch !== 'number' || !x.valUSD) continue; any = true; now += x.valUSD; before += x.valUSD / (1 + ch / 100); } return any && before ? now / before - 1 : null; })();
  const aportesYearGBP = DB.history.filter((h) => h.month.startsWith(st.year) && h.aporteGBP).reduce((a, h) => a + h.aporteGBP, 0);
  const aportesYear = DB.history.filter((h) => h.month.startsWith(st.year) && h.aporteGBP && h.fx).reduce((a, h) => a + apMonthBRL(h.month, h.fx, h.aporteGBP), 0);

  // ---- extras for the new layout
  const mLoc = prevM ? liveLocal(P) : null;
  // the year on the Painel = saved months of this year (except the current one) × the current month LIVE, same as the month figure
  const Ry = (() => {
    const yNow = String(new Date().getFullYear()), M = R.months.filter((m) => m.month.startsWith(yNow) && m.month !== ym());
    let f = 1, fl = 1, gain = 0, n = 0, nl = 0;
    for (const m of M) { f *= 1 + m.r; gain += m.gain; n++; if (m.rl !== null && m.rl !== undefined) { fl *= 1 + m.rl; nl++; } }
    if (prevM && mReal !== null) { f *= 1 + mReal; gain += mRealV ?? 0; n++; if (mLoc) { fl *= 1 + mLoc.r; nl++; } }
    return n ? { year: yNow, r: f - 1, gain, n, rl: nl ? fl - 1 : null, nl, full: nl === n } : null;
  })();
  // "hoje": investments only — each block in its own currency vs yesterday's snapshot, aportes of today taken out (no exchange-rate effect)
  const dmv = dayMove(P), dTot = dayTotal(P), dLoc = dTot ? { r: dTot.r, gainR: dTot.v } : dmv.any ? { r: dmv.r, gainR: dmv.v } : null;   // real change today (with câmbio); market-only if there is no snapshot from before today
  const dChg = dLoc ? dLoc.gainR : null;
  let PRNG = '30'; try { PRNG = localStorage.getItem('rumo.prng') || '30'; } catch {}
  const spark = (() => {   // patrimônio over the chosen window: saved month-ends before the daily record, then one point a day, then now
    const D = (DB.daily || []).filter((x) => x.d < today()), d0 = D.length ? D[0].d : '9999';
    let pts = [...DB.history.filter((h) => typeof h.pat === 'number' && h.month + '-28' < d0).map((h) => ({ t: new Date(h.month + '-28T12:00'), v: h.pat })), ...D.map((x) => ({ t: new Date(x.d + 'T12:00'), v: x.v })), { t: new Date(), v: P.total }];
    const days = { 7: 7, 30: 30, 90: 90, 365: 365 }[PRNG]; if (days) pts = pts.filter((x) => x.t >= Date.now() - days * 864e5);
    if (pts.length < 2) return '<div class="spark-e">ainda sem dados para este período</div>';
    const vs = pts.map((x) => x.v), mn = Math.min(...vs), mx = Math.max(...vs), W = 300, H = 64, t0 = +pts[0].t, t1 = +pts[pts.length - 1].t || t0 + 1;
    const X = (t) => (((+t - t0) / (t1 - t0 || 1)) * W).toFixed(1), Y = (v) => (mx === mn ? H / 2 : H - 4 - ((v - mn) / (mx - mn)) * (H - 10)).toFixed(1);
    const dd = pts.map((x, k) => `${k ? 'L' : 'M'}${X(x.t)} ${Y(x.v)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--g-acc2)" stop-opacity=".22"/><stop offset="1" stop-color="var(--g-acc2)" stop-opacity="0"/></linearGradient></defs>
      <path d="${dd} L${W} ${H} L0 ${H} Z" fill="url(#sg)"/><path d="${dd}" fill="none" stroke="var(--g-acc2)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  })();
  const sparkR = `<div class="prng" id="prng">${[['7', '7D'], ['30', '30D'], ['90', '90D'], ['365', '1A'], ['all', 'Tudo']].map(([k, l]) => `<button data-r="${k}" class="${k === PRNG ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const bars = (() => {   // last 12 months of real growth; current month live (lighter)
    const byM = Object.fromEntries(R.months.map((m) => [m.month, m.r])), L = [];   // bars: return in the base currency (exchange rate included)
    for (let k = 11; k >= 0; k--) { const m = ymAdd(ym(), -k); L.push({ m, r: m === ym() ? mReal : byM[m] ?? null, live: m === ym() }); }
    const mx = Math.max(0.005, ...L.filter((x) => x.r !== null).map((x) => Math.abs(x.r)));
    const first = L.findIndex((x) => x.r !== null), F = first > 0 ? L.slice(first) : null;
    void F;
    const INI = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
    return `<div class="pb3">${L.map((x) => { const h = x.r === null ? 0 : Math.max(4, (Math.abs(x.r) / mx) * 30), c = x.r < 0 ? 'neg' : 'pos';
      return `<div class="c${x.live ? ' cur' : ''}" data-bm="${x.m}" data-br="${x.r ?? ''}"><div class="up">${x.r !== null && x.r >= 0 ? `<i class="${c}" style="height:${h}px"></i>` : ''}</div><div class="dn">${x.r < 0 ? `<i class="${c}" style="height:${h}px"></i>` : ''}</div><div class="m">${INI[Number(x.m.slice(5)) - 1]}</div></div>`; }).join('')}</div>`;
  })();
  const nLogM = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === ym()), lastD = nLogM.length ? [...nLogM].sort((a, b) => b.date.localeCompare(a.date))[0] : null;
  const nextDiv = (Math.floor(st.divLife / 10000) + 1) * 10000, divProg = (st.divLife % 10000) / 10000;
  const nextMs = ms.find((m) => !m.hit), etaMs = nextMs && st.cresc12 > 0 ? ymAdd(ym(), Math.ceil(Math.max(0, nextMs.v - P.total) / st.cresc12)) : null;
  const TI = { coin: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/></svg>', trophy: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8"/></svg>', btc: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h5a3 3 0 0 1 0 6H9zM9 12h6a3 3 0 0 1 0 6H9zM9 6v12M11 4v2M11 18v2M8 6h1M8 18h1"/></svg>', down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11M8 10l4 4 4-4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>' };
  const tile = (ico, bg, lab, val, sub, go, extra = '') => { const [ic, fg] = ico.split('|'); return `<div class="card kpi t2 click" onclick="location.hash='${go}'"><span class="ico" style="background:${bg};color:${fg}">${TI[ic] || ic}</span><div class="lab">${lab}</div><div class="val">${val}</div><div class="sub">${sub}</div>${extra}</div>`; };
  // ---- glass layout
  const GC = { fiis: 'var(--g-c1)', crypto: 'var(--g-c2)', rf: 'var(--g-c3)', acoes: 'var(--g-c4)', stocks: 'var(--g-c5)', caixa: 'var(--g-c6)' };
  const GO = { acoes: "ATV.seg='acoes';location.hash='#ativos'", fiis: "ATV.seg='fiis';location.hash='#ativos'", stocks: "ATV.seg='stocks';location.hash='#ativos'", crypto: "location.hash='#cripto'", rf: "location.hash='#atualizar'", caixa: "location.hash='#atualizar'" };
  const cats = [...P.alloc.map((a) => ({ k: a.k, n: a.k === 'crypto' ? 'Cripto' : a.n, v: a.v, cur: a.cur, tgt: a.tgt })), { k: 'caixa', n: 'Caixa', v: num(DB.balances.caixa), cur: null, tgt: null }].sort((x, y) => y.v - x.v);
  const nx = P.alloc.find((a) => a.n === P.next.n);
  const alocRows = () => `     ${cats.map((c) => `<div class="grow click" onclick="closeSheet();${GO[c.k]}"><div class="grl"><span class="gdot" style="background:${GC[c.k]}"></span><span class="gn">${c.n}</span><span class="gvs money">${CV(c.v)}</span><span class="gpb">${pct1(P.total ? c.v / P.total : 0)}</span><span class="gch">›</span></div>
       ${c.cur !== null ? `<div class="gbl"><div class="gtrk"><i style="width:${Math.min(100, (c.cur / 0.5) * 100).toFixed(1)}%;background:${GC[c.k]}"></i><span style="left:${Math.min(100, (c.tgt / 0.5) * 100).toFixed(1)}%"></span></div><span class="gtl1 ${c.cur < c.tgt ? 'gbelow' : ''}">${c.cur < c.tgt ? `faltam <span class="money">${CV(c.tgt * (P.total - num(DB.balances.caixa)) - c.v)}</span>` : 'acima da meta'}</span></div>` : '<div class="gbl"><span class="gtl1">fora das metas</span></div>'}</div>`).join('')}
`;
  const msL = (v) => (v >= 1e6 ? (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' mi' : nf0.format(v / 1000) + ' mil');
  const R0 = 44, C0 = 2 * Math.PI * R0;
  const DO = '1';
  const divM = `<div class="gll">${lastD ? `${nLogM.length} ${nLogM.length === 1 ? 'pagamento' : 'pagamentos'} · último ${dmy(lastD.date)}` : 'nenhum ainda'}</div>`;
  const yCov = (() => { const yNow = String(new Date().getFullYear()), M = R.months.filter((m) => m.month.startsWith(yNow) && m.month !== ym()).map((m) => m.month); if (prevM && mReal !== null) M.push(ym()); return M.length ? (M.length === 1 ? MON3[Number(M[0].slice(5)) - 1].toLowerCase() : MON3[Number(M[0].slice(5)) - 1].toLowerCase() + '–' + MON3[Number(M[M.length - 1].slice(5)) - 1].toLowerCase()) : ''; })();
  const divCard = `<div data-k="div" class="gtwo2">
     <div class="gl click gt2" onclick="location.hash='#dividendos'"><div class="gll">Dividendos · ${MON3[new Date().getMonth()].toLowerCase()}</div><div class="gt2v money">${CV(divNow)}</div><div class="gt2l">Ver dividendos ›</div></div>
     <div class="gl click gt2" onclick="location.hash='#historico'"><div class="gll">Retorno · ${st.year}</div>${Ry ? `<div class="gt2v ${Ry.r < 0 ? 'neg' : 'pos'}">${signed(pct, Ry.r)}</div><div class="gt2s">${yCov ? yCov + ' · ' : ''}sem aportes</div>` : '<div class="gt2v">–</div><div class="gt2s">começa com os aportes</div>'}</div>
   </div>`;
  const divLine = `<a class="gdline click" onclick="location.hash='#dividendos'"><span class="money">${CV(divNow)}</span> em dividendos em ${MONTHS[new Date().getMonth()].toLowerCase()} ›</a>`;
  const divTiles = `<div class="gtwo">
     <div class="gl click" onclick="location.hash='#dividendos'"><div class="gll">Dividendos ${MONTHS[new Date().getMonth()].toLowerCase()}</div><div class="gk money">${CV(divNow)}</div><div class="gll">${lastD ? `${nLogM.length} ${nLogM.length === 1 ? 'pagamento' : 'pagamentos'}` : 'nenhum ainda'}</div></div>
     <div class="gl click" onclick="location.hash='#dividendos'"><div class="gll">Dividendos na vida</div><div class="gk money">${CV(st.divLife)}</div><div class="gbar"><i style="width:${(divProg * 100).toFixed(1)}%"></i></div><div class="gll" style="margin-top:5px">faltam ${brl(nextDiv - st.divLife)} p/ ${nf0.format(nextDiv / 1000)} mil</div></div></div>`;
  const divTry = '';
  $('#view').innerHTML = `
  ${SAVE_ERR ? `<div class="banner" style="border-color:var(--red)" onclick="location.hash='#ajustes'">⚠ As últimas mudanças não foram salvas no aparelho (${esc(SAVE_ERR)}). Faça um backup agora — toque aqui.</div>` : ''}
  ${(() => { const u = storeUse(); return u.p >= 0.7 ? `<div class="banner" onclick="location.hash='#ajustes'">O espaço do app no iPhone está ${Math.round(u.p * 100)}% cheio (${mbTxt(u.b)} de 5 MB). Faça um backup e peça a mudança para o armazenamento maior — toque aqui.</div>` : ''; })()}
  ${backupOld ? `<div class="banner" onclick="location.hash='#ajustes'">Faça um backup — ${s.lastBackup ? 'o último foi há mais de 30 dias' : 'você ainda não fez nenhum'}. Toque aqui.</div>` : ''}
  <div class="gwrap">${divTry}
   <div class="gpg" id="gpg">
    <div data-k="pat" class="gpage">
   <div class="gl">
     <div class="glh"><span class="gll">Patrimônio <button class="geye" id="p-eye" aria-label="Esconder valores"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></span><button class="gswap" id="cur-swap" aria-label="Trocar moeda"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg> ${heroCur === 'BRL' ? 'R$' : heroCur === 'GBP' ? '£' : 'US$'}</button></div>
     <div class="gtot money">${HM[heroCur](P.total)}</div>
     <div class="chips2">${dLoc ? `<span class="dchip ${dChg < 0 ? 'neg' : 'pos'}">${dChg < 0 ? '▼' : '▲'} ${pctS(Math.abs(dLoc.r))} <small>hoje · <span class="money">${CV(Math.abs(dChg))}</span></small></span>` : ''}${prevM ? (() => { // the month's real result: aportes and withdrawals taken out, in the base currency, exchange rate included (same as Desempenho)
       const real = mRealV !== null && mReal !== null, v = real ? fromB(mRealV) : mChg;
       return `<span class="mchip ${v < 0 ? 'neg' : 'pos'}" id="mchip">${v < 0 ? '▼' : '▲'} ${real ? pctS(Math.abs(mReal)) + ' <small>no mês · ' : '<small>no mês · '}<span class="money">${CV(Math.abs(v))}</span></small></span>`; })() : ''}</div>
     ${DO === '2' || DO === '3' ? divLine : ''}
     <div id="spark-tap" class="gspark">${spark}</div>${sparkR}
     ${(() => { // lifetime profit/loss of what you hold: every asset and coin with an average price, against what it cost
       const { cost, pl } = lifePL(cs);
       if (!cost) return '';
       return `<div class="glife2"><span>Resultado da carteira</span><b class="${pl < 0 ? 'neg' : 'pos'}">${signed(pct, pl / cost)}</b><span class="money">· ${signed(CV, pl)}</span><a class="sim-lk" id="p-sim">E se…?</a></div>`; })()}
   </div>

    </div>
    <div data-k="rumo" class="gpage">
   <div class="gl">
     <div class="gmeta">
       <svg width="104" height="104" viewBox="0 0 110 110" aria-hidden="true"><circle cx="55" cy="55" r="${R0}" fill="none" stroke="var(--g-track)" stroke-width="9"/>
         <circle cx="55" cy="55" r="${R0}" fill="none" class="garc" stroke="url(#gmg)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(C0 * prog).toFixed(1)} ${C0.toFixed(1)}" transform="rotate(-90 55 55)"/>
         <defs><linearGradient id="gmg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--g-acc1)"/><stop offset="1" stop-color="var(--g-acc2)"/></linearGradient></defs>
         <text x="55" y="60" text-anchor="middle" class="gring">${(prog * 100).toFixed(1).replace('.', ',')}%</text></svg>
       <div style="min-width:0;flex:1"><div class="gll">Rumo a ${brl(meta)}</div><div class="gfalta">faltam <span class="money">${CV(pr.falta)}</span></div>
       <div class="gpred">${pr.ritmo ? `<div><b>${ymLabel(pr.ritmo)}</b><span>no ritmo atual</span></div>` : ''}${pr.cenario ? `<div><b>${ymLabel(pr.cenario)}</b><span>no plano<em class="money">${gbp(s.aportePlanGBP)} por mês</em></span></div>` : ''}${!pr.ritmo && !pr.cenario ? '<div><b>—</b><span>precisa de 12 meses salvos</span></div>' : ''}</div></div>
     </div>
     <div class="gms scr" id="mrow"><div class="gmt">${ms.map((m) => `<div class="${m.hit ? 'ok' : m === nextMs ? 'nx' : ''}${m.goal ? ' goal' : ''}"><b></b>${msL(m.v)}<small>${m.hit ? ymLabel(m.hit) : m === nextMs && etaMs ? ymLabel(etaMs) : m.goal ? 'meta' : '&nbsp;'}</small></div>`).join('')}</div></div>
   </div>


    </div>
    <div data-k="cripto" class="gpage">
   <div class="gl click gcpage" onclick="location.hash='#cripto'">
     <div class="glh"><span class="gll">Cripto</span>${typeof c24 === 'number' ? `<span class="gc24 ${c24 < 0 ? 'neg' : 'pos'}">${c24 < 0 ? '▼' : '▲'} ${pct(Math.abs(c24))} <small>24h</small></span>` : ''}</div>
     <div class="gtot money gctot">${CV(cs.totalBRL)}</div>
     <div class="gcrows">${cs.coins.filter((x) => x.units > 1e-8).sort((a, b) => b.valUSD - a.valUSD).slice(0, 4).map((x) => { const ch = DB.prices[x.k + '_24h']; return `<div><span class="gcn">${x.k}</span><span class="money gcv">${CV(x.valUSD * num(DB.prices.usdbrl))}</span><b>${usd(DB.prices[x.k], DB.prices[x.k] < 100 ? 2 : 0)}</b>${typeof ch === 'number' ? `<span class="${ch < 0 ? 'neg' : 'pos'}">${ch < 0 ? '▼' : '▲'}${pct(Math.abs(ch) / 100)}</span>` : '<span></span>'}</div>`; }).join('')}</div>
   </div>
    </div>
   </div>
   <div data-k="onde" class="gl">
     <div class="glh"><span class="gll">Alocação</span><a class="gm-add" id="p-aloc">Ver detalhes ›</a></div>
     ${(() => { const T = P.total || 1; let acc = 0; const RR = 38, CC = 2 * Math.PI * RR;
       const arcs = cats.filter((c) => c.v > 0).map((c) => { const f = c.v / T, seg = `<circle cx="50" cy="50" r="${RR}" fill="none" stroke="${GC[c.k]}" stroke-width="13" stroke-dasharray="${Math.max(0, f * CC - 1.5).toFixed(2)} ${CC.toFixed(2)}" stroke-dashoffset="${(-acc * CC).toFixed(2)}" transform="rotate(-90 50 50)"/>`; acc += f; return seg; }).join('');
       return `<div class="gdon"><svg viewBox="0 0 100 100" width="104" height="104" aria-hidden="true"><circle cx="50" cy="50" r="${RR}" fill="none" stroke="var(--g-track)" stroke-width="13"/>${arcs}<text x="50" y="49" text-anchor="middle" class="gdon-n">${cats.filter((c) => c.v > 0).length}</text><text x="50" y="62" text-anchor="middle" class="gdon-l">classes</text></svg>
         <div class="gdon-leg">${cats.map((c) => `<div class="click" onclick="${GO[c.k]}"><span class="gdot" style="background:${GC[c.k]}"></span><span class="gn">${c.n}</span><small>${c.tgt !== null ? 'meta ' + Math.round(c.tgt * 100) + '%' : ''}</small><b>${pct1(P.total ? c.v / P.total : 0)}</b></div>`).join('')}</div></div>`; })()}
   </div>

   ${divCard}

  </div>`;
  requestAnimationFrame(() => { const r = $('#mrow'), nx = r?.querySelector('.nx'); if (nx) r.scrollLeft = nx.offsetLeft - nx.parentElement.firstElementChild.offsetLeft - nx.offsetWidth * 2; });   // after the cards are put in your order (moving a card resets its scroll)   // last 2 reached + the next one; swipe left for older ones
  $$('[data-do]').forEach((b) => (b.onclick = () => { try { localStorage.setItem('rumo.divopt', b.dataset.do); } catch {} render(); }));
  $('#cur-swap').onclick = (e) => { e.stopPropagation(); const nx = { BRL: 'GBP', GBP: 'USD', USD: 'BRL' }[heroCur]; try { localStorage.setItem('rumo.cur', nx); } catch {} render(); };
  $('#p-eye') && ($('#p-eye').onclick = (e) => { e.stopPropagation(); $('#btn-eye').click(); });
  countUp($('#gpg [data-k="pat"] .gtot'), P.total, HM[heroCur], heroCur);
  { const g = $('#gpg'), dots = $$('#gdots i'); if (g) {
    // endless: a copy of the last card sits before the first and a copy of the first after the last; landing on a copy jumps to the real card
    applyOrder(g, 'painel_top');
    { const LB = { pat: 'Patrimônio', rumo: 'Meta', cripto: 'Cripto' }; [...g.children].forEach((pg, i) => { if (dots[i]) dots[i].textContent = LB[pg.dataset.k] || ''; }); }
    const N = g.children.length, W = () => g.clientWidth + 12, mark = (k) => dots.forEach((d, n) => d.classList.toggle('on', n === k));
    const at = () => Math.max(0, Math.min(N - 1, Math.round(g.scrollLeft / W())));
    if (PG_I >= N) PG_I = 0;
    const place = () => { g.style.scrollSnapType = 'none'; g.scrollLeft = PG_I * W(); g.offsetWidth; g.style.scrollSnapType = ''; };
    place(); mark(PG_I); requestAnimationFrame(place);
    if (!fitApply()) requestAnimationFrame(fitPainel); document.fonts && document.fonts.ready.then(fitPainel); setTimeout(fitPainel, 700);   // once more after the number font has settled
    g.addEventListener('scroll', () => { PG_I = at(); mark(PG_I); }, { passive: true });
    if (window.ResizeObserver) { let lw = g.clientWidth; new ResizeObserver(() => { if (g.clientWidth !== lw) { lw = g.clientWidth; place(); } }).observe(g); }
    // the dots scroll natively (smooth); if a swipe that started on them spills over to the cards, the cards are put straight back
    let hold = null, ht = 0;
    g.addEventListener('touchstart', (e) => { clearTimeout(ht); hold = e.target.closest('.gms.scr') ? g.scrollLeft : null; }, { passive: true, capture: true });
    g.addEventListener('touchend', () => { clearTimeout(ht); ht = setTimeout(() => { hold = null; }, 900); }, { passive: true, capture: true });
    g.addEventListener('scroll', () => { if (hold !== null && Math.abs(g.scrollLeft - hold) > 0.5) g.scrollLeft = hold; }, { passive: true });
    dots.forEach((d) => (d.onclick = () => g.scrollTo({ left: Number(d.dataset.i) * W(), behavior: 'smooth' }))); } }
  $('#spark-tap') && ($('#spark-tap').onclick = (e) => { e.stopPropagation(); patSheet(); });
  $$('#prng button').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); try { localStorage.setItem('rumo.prng', b.dataset.r); } catch {} render(); }));
  $$('#p-sim').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); simSheet('btc'); }));
  $('#p-aloc') && ($('#p-aloc').onclick = (e) => { e.preventDefault(); e.stopPropagation(); openSheet(`<h3>Onde está</h3><div class="gwrap aloc-sh">${alocRows()}</div><button class="btn block" id="sh-onde" style="margin-top:12px">Onde colocar o próximo aporte</button><button class="btn block ghost" onclick="closeSheet()" style="margin-top:8px">Fechar</button>`); $('#sh-onde').onclick = () => { closeSheet(); setTimeout(() => { simSheet('inv'); setTimeout(() => $('#sim-inv')?.focus(), 300); }, 250); }; });
  $('#p-onde') && ($('#p-onde').onclick = (e) => { e.preventDefault(); e.stopPropagation(); simSheet('inv'); setTimeout(() => $('#sim-inv')?.focus(), 300); });
  $('.dchip') && ($('.dchip').onclick = (e) => { e.stopPropagation(); todaySheet(CV); });
  { const sel = $('#pb3sel'), cs = $$('.pb3 .c'), show = (c) => { cs.forEach((x) => x.classList.toggle('sel', x === c)); const r = c.dataset.br; sel.innerHTML = `${ymLong(c.dataset.bm)}${c.dataset.bm === ym() ? ' · em andamento' : ''} <b class="${r === '' ? '' : Number(r) < 0 ? 'neg' : 'pos'}">${r === '' ? 'sem dados' : signed(pct, Number(r))}</b>`; };
    cs.forEach((c) => (c.onclick = (e) => { e.stopPropagation(); show(c); })); cs.length && show(cs[cs.length - 1]); }
  $('#k-hist') && ($('#k-hist').onclick = (e) => { e.preventDefault(); e.stopPropagation(); location.hash = '#historico'; });
  $('#mchip') && ($('#mchip').onclick = (e) => { e.stopPropagation();   // the month so far, as a small sheet: result of the investments first, then how it adds up
    // everything in your base currency, each value at its own rate, so the rows always add up: result = change − new money
    const L = (DB.apLog || []).filter((x) => x.date.slice(0, 7) === ym()), mN = MONTHS[new Date().getMonth()], pN = MONTHS[(new Date().getMonth() + 11) % 12].toLowerCase();
    const FB = (v) => (BASE() === 'GBP' ? gbp(v, 0) : brl(v, 0)), apB = prevM && apNowGBP !== null && apNowGBP !== undefined ? apMonthB(ym(), DB.prices.gbpbrl, apNowGBP) : 0;
    const chgB = prevM ? nowB - prevB : 0, res = mRealV, cl = (v) => (Math.abs(v) < 0.5 ? '' : v < 0 ? 'neg' : 'pos');
    const row = (lab, val, cls = '', sub = '') => `<div class="sim-row"><span class="gll">${lab}${sub ? `<small>${sub}</small>` : ''}</span><b class="money ${cls}">${val}</b><span></span></div>`;
    openSheet(`<div class="sim"><div class="sim-h"><h3 style="margin:0">${mN}</h3><span class="gll">desde o fim de ${pN}${BASE() === 'GBP' ? ' · em £' : ''}</span></div>
      ${res !== null ? `<div class="sim-hero"><span class="gll">Resultado dos investimentos</span><b class="money ${cl(res)}">${signed(FB, res)}</b><span class="sim-d ${cl(res)}">${mReal !== null ? signed(pctS, mReal) : ''}</span></div>` : ''}
      <div class="sim-out">
        ${row(`Patrimônio no fim de ${pN}`, prevM ? FB(prevB) : '—')}
        ${row('Patrimônio agora', FB(nowB))}
        ${row('Variação no mês', signed(FB, chgB), cl(chgB))}
        ${row(apB < 0 ? 'Retiradas no mês' : 'Dinheiro novo (aportes)', FB(Math.abs(apB)), '', L.length ? `${L.length} ${L.length === 1 ? 'registro' : 'registros'}` : '')}
      </div>
      ${res !== null ? `<p class="small muted" style="margin:10px 0 0">Resultado = variação no mês ${apB < 0 ? '+ retiradas' : '− dinheiro novo'}: o quanto os seus investimentos ganharam ou perderam sozinhos, já com o câmbio.</p>` : ''}
      <button class="btn block" style="margin-top:14px" onclick="closeSheet()">Fechar</button></div>`);
  });
  $('#k-perf') && ($('#k-perf').onclick = () => {
    if (!prevM) return;
    const from = { v: prevM.pat, c: prevM.cat || null }, D = DB.daily || [], base = [...D].filter((x) => x.d < ym() + '-01').pop();
    const fromB = base && base.c && (new Date(ym() + '-01') - new Date(base.d)) / 864e5 <= 7 ? { v: base.v, c: base.c } : from;
    const B = growthBreak(fromB, { v: P.total, c: catNow(P) }, num(apNowGBP) * num(DB.prices.gbpbrl), divNow, mLoc, mReal);
    openSheet(breakHtml(B, MONTHS[new Date().getMonth()] + ' até agora', 'desde ' + ymLong(prevM.month) + ' · ao vivo').replace('<button class="btn block" onclick="closeSheet()"', yearTable() + '<button class="btn block" onclick="closeSheet()"'));
  });
}

let patChart = null;
async function patSheet() {
  const hp = DB.history.filter((h) => typeof h.pat === 'number'), D = DB.daily || [], first = D[0]?.d, ts = (d) => new Date(d + 'T12:00').getTime(), pr = DB.prices;
  const cur = (() => { try { return localStorage.getItem('rumo.cur') || 'BRL'; } catch { return 'BRL'; } })();
  const conv = (v, g, u) => (cur === 'GBP' ? v / (g || pr.gbpbrl || 1) : cur === 'USD' ? v / (u || pr.usdbrl || 1) : v), fmt = cur === 'GBP' ? gbp : cur === 'USD' ? usd : brl;
  const all = [...hp.filter((h) => !first || h.month < first.slice(0, 7)).map((h) => { const [y, m] = h.month.split('-').map(Number); return { x: new Date(y, m, 0, 12).getTime(), y: conv(h.pat, h.fx) }; }),
    ...D.map((x) => ({ x: ts(x.d), y: conv(x.v, x.g, x.u) }))];
  const build = (rg) => { const pts = rg === 'all' ? all : all.filter((q) => q.x >= Date.now() - Number(rg) * 864e5); const span = pts.length > 1 ? pts[pts.length - 1].x - pts[0].x : 0;
    return { pts, dl: (v) => { const d = new Date(v); return span > 200 * 864e5 ? MON3[d.getMonth()] + '/' + String(d.getFullYear()).slice(2) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }); } }; };
  const stats = (pts) => { if (!pts.length) return ''; const mx = pts.reduce((a, q) => (q.y > a.y ? q : a), pts[0]), d = (x) => { const t = new Date(x); return MON3[t.getMonth()] + '/' + t.getFullYear(); };   // Jan/2020
    return [['início', pts[0]], ['agora', pts[pts.length - 1]], ['máximo', mx]].map(([l, q]) => `<div><span class="small muted">${l}</span><b class="money">${fmt(q.y)}</b><span class="small muted">${d(q.x)}</span></div>`).join(''); };
  const rg0 = patRange(), b0 = build(rg0);
  openSheet(`<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 style="margin:0">Patrimônio</h3>
      <div class="seg mini">${[['30', '30d'], ['90', '90d'], ['365', '1a'], ['all', 'Tudo']].map(([k, l]) => `<button class="${rg0 === k ? 'on' : ''}" data-rg="${k}">${l}</button>`).join('')}</div></div>
    <div class="pstats" id="ps">${stats(b0.pts)}</div><div class="chart-box" style="height:280px"><canvas id="ch-pat2"></canvas></div>
    <div class="small muted" style="margin:6px 0 12px">Antes do registro diário, os meses do Histórico. Toque na linha para ver cada ponto.</div>
    <button class="btn block" onclick="closeSheet()">Fechar</button>`, async (el) => {
    if (!window.Chart) { try { await loadScript('chart.umd.js'); } catch { try { await loadScript('https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js'); } catch { return; } } }
    Chart.defaults.font.family = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif'; Chart.defaults.color = cssVar('--muted');
    patChart?.destroy();
    const gv = (n) => getComputedStyle(document.body).getPropertyValue(n).trim(), acc = gv('--g-acc1') || '#E9DFC9', acc2 = gv('--g-acc2') || '#C9B087';
    Chart.defaults.color = gv('--g-mut') || cssVar('--muted');
    const fillG = (ctx) => { const { chart } = ctx, a = chart.chartArea; if (!a) return 'transparent'; const g = chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, acc2 + '55'); g.addColorStop(1, acc2 + '00'); return g; };
    patChart = new Chart($('#ch-pat2', el), { type: 'line', data: { datasets: [{ data: b0.pts, borderColor: acc, backgroundColor: fillG, fill: true, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: acc, tension: .25, borderWidth: 2 }] },
      options: { maintainAspectRatio: false, parsing: false, animation: { duration: 350 }, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { callbacks: { title: (c) => new Date(c[0].raw.x).toLocaleDateString('pt-BR'), label: (c) => fmt(c.raw.y) } } },
        scales: { x: { type: 'linear', min: b0.pts[0]?.x, max: b0.pts[b0.pts.length - 1]?.x, grid: { display: false }, ticks: { maxTicksLimit: 5, callback: b0.dl } }, y: { grid: { color: gv('--g-bd') || cssVar('--line') }, border: { display: false }, ticks: kTicks } } } });
    $$('[data-rg]', el).forEach((b) => (b.onclick = () => { const rg = b.dataset.rg; try { localStorage.setItem('rumo.range', rg); } catch {}
      $$('[data-rg]', el).forEach((x) => x.classList.toggle('on', x === b)); const n = build(rg), ds = patChart.data.datasets[0];
      ds.data = n.pts; Object.assign(patChart.options.scales.x, { min: n.pts[0]?.x, max: n.pts[n.pts.length - 1]?.x }); patChart.options.scales.x.ticks.callback = n.dl; patChart.update('none'); /* redraw straight away: animating between ranges of different lengths made the line jump */ $('#ps', el).innerHTML = stats(n.pts); }));
  });
}
const patRange = () => { try { return localStorage.getItem('rumo.range') || 'all'; } catch { return 'all'; } };
function yearsList() {
  const H = DB.history; if (!H.length) return [String(new Date().getFullYear())];
  const a = Number(H[0].month.slice(0, 4)), b = Math.max(Number(H[H.length - 1].month.slice(0, 4)), new Date().getFullYear());
  return Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
}

/* ----- Atualizar ----- */
// calendar-style month picker: a year with ‹ › and 12 month tiles; saved months get a green dot
function pickMonth(sel, onPick) {
  const max = ymAdd(ym(), 1), min = DB.history[0]?.month || ymAdd(ym(), -12);
  let year = Number(sel.slice(0, 4));
  const draw = (el) => {
    const yMin = Number(min.slice(0, 4)), yMax = Number(max.slice(0, 4));
    el.innerHTML = `<h3 style="margin-bottom:4px">Mês de referência</h3>
      <div class="mp-head"><button class="icon-btn" data-y="-1" ${year <= yMin ? 'disabled' : ''}>‹</button><b>${year}</b><button class="icon-btn" data-y="1" ${year >= yMax ? 'disabled' : ''}>›</button></div>
      <div class="mp-grid">${MONTHS.map((n, i) => { const m = year + '-' + String(i + 1).padStart(2, '0'), off = m > max || m < min, saved = DB.history.some((h) => h.month === m);
        return `<button class="mp-m ${m === sel ? 'on' : ''} ${m === ym() ? 'now' : ''}" data-m="${m}" ${off ? 'disabled' : ''}>${n.slice(0, 3)}${saved ? '<i></i>' : ''}</button>`; }).join('')}</div>
      <div class="small muted" style="margin:10px 0"><span style="color:var(--green)">●</span> já salvo no Histórico · borda azul = mês atual</div>
      <button class="btn block" id="mp-cancel">Cancelar</button>`;
    $$('[data-y]', el).forEach((b) => (b.onclick = () => { year += Number(b.dataset.y); draw(el); }));
    $$('[data-m]', el).forEach((b) => (b.onclick = () => { closeSheet(); if (b.dataset.m !== sel) onPick(b.dataset.m); }));
    $('#mp-cancel', el).onclick = closeSheet;
  };
  openSheet('<div id="mp"></div>', (el) => draw($('#mp', el)));
}
function monthOptions(sel, onlyMissing) {
  const first = DB.history[0]?.month || ymAdd(ym(), -12), out = [];
  let last = ymAdd(ym(), 1); if (sel && sel > last) last = sel;
  for (let m = last; m >= first; m = ymAdd(m, -1)) {
    if (onlyMissing && DB.history.find((h) => h.month === m)) continue;
    out.push(`<option value="${m}" ${m === sel ? 'selected' : ''}>${ymLong(m)}</option>`);
  }
  return out.join('');
}
const DECS = { 'p.gbpbrl': 4, 'p.usdbrl': 4, 'p.XRP': 4 };
const showNum = (key, v) => (v === null || v === undefined || v === '' ? '' :
  Number(v).toLocaleString('pt-BR', { useGrouping: true, maximumFractionDigits: DECS[key] ?? (key.startsWith('pre.') || key.startsWith('fee.') ? 8 : 2) }));
// pt-BR numbers: "." = thousands, "," = decimals. The keypad's "." or "," both start the decimals.
function fmtN(v, d) { return v === null || v === undefined || v === '' || !isFinite(v) || Number(v) === 0 ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: d }); }
function parsePT(s) {
  s = String(s ?? '').replace(/\s|R\$|£|US\$/g, ''); if (!s) return null;
  const v = Number(s.replace(/\./g, '').replace(',', '.')); return isFinite(v) ? v : null;
}
// Pasted numbers come from apps in English (0.1234567, 1,234.56) or Portuguese (1.234,56): read them right either way.
function pastedNum(t) {
  t = String(t).replace(/[^\d.,-]/g, ''); if (!t) return '';
  const neg = t.startsWith('-'); t = t.replace(/-/g, '');
  const lc = t.lastIndexOf(','), ld = t.lastIndexOf('.'); let int = t, dec = '';
  if (lc >= 0 && ld >= 0) { const k = Math.max(lc, ld); int = t.slice(0, k); dec = t.slice(k + 1); }              // both: the last one is the decimal point
  else { const sep = lc >= 0 ? ',' : ld >= 0 ? '.' : null;
    if (sep) { const grp = new RegExp('^\\d{1,3}(\\' + sep + '\\d{3}){2,}$'); if (!grp.test(t)) { const k = t.lastIndexOf(sep); int = t.slice(0, k); dec = t.slice(k + 1); } } }   // 1.234.567 = thousands; 0.1234 or 12.5 = decimal
  int = int.replace(/\D/g, '') || '0'; dec = dec.replace(/\D/g, '');
  return (neg ? '-' : '') + int + (dec ? ',' + dec : '');
}
function liveFormat(inp) {
  inp.addEventListener('paste', (e) => { const t = (e.clipboardData || window.clipboardData)?.getData('text'); if (!t) return;
    e.preventDefault(); inp.value = pastedNum(t); inp.dispatchEvent(new Event('input', { bubbles: true })); });
  inp.addEventListener('input', (e) => {
    let v = inp.value;
    if (e.data === '.' || e.data === ',') { const pos = inp.selectionStart; v = v.slice(0, pos - 1).replace(/,/g, '') + ',' + v.slice(pos).replace(/,/g, ''); }
    const neg = v.trim().startsWith('-'), parts = v.split(',');
    let int = parts[0].replace(/\D/g, '').replace(/^0+(?=\d)/, ''); const dec = parts.slice(1).join('').replace(/\D/g, '');
    if (!int && parts.length > 1) int = '0';
    inp.value = (neg ? '-' : '') + int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (parts.length > 1 ? ',' + dec : '');
  });
}
function fieldRow(label, key, val, hint, calc) {
  return `<div class="field"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label>
    <div><input inputmode="decimal" data-k="${key}" value="${showNum(key, val)}">${calc ? `<div class="small calc" data-calc="${key}">${calc}</div>` : ''}</div></div>`;
}
function calcRow(label, cls) {
  return `<div class="field click" onclick="ATV.seg='${cls}';location.hash='#ativos'"><label>${label} <small>calculado em Ativos (preços ao vivo) ›</small></label><div class="calc">${brl(classTotal(cls))}</div></div>`;
}
let FXEDIT = false;   // exchange rates / coin prices are locked unless you tap ✎ Corrigir à mão
const ATU = { open: undefined };   // which checklist step is open (this session)
function vAtualizar() {
  const b = DB.balances, p = DB.prices, d = DB.draft, P = portfolio(), au = DB.settings.auto || {};
  const exists = DB.history.find((h) => h.month === d.month);
  const balAt = (DB.settings.balAt ||= {}), mStart = d.month + '-01';
  const fresh = (k) => balAt[k] && balAt[k].slice(0, 10) >= mStart;   // updated (or confirmed) in/after the month being closed
  const last = (k) => (balAt[k] ? new Date(balAt[k]).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : 'nunca');
  const mName = MONTHS[Number(d.month.slice(5)) - 1].toLowerCase();
  const balRow = (lab, key, val, conv) => fieldRow(lab, 'b.' + key, val, fresh(key) ? `<span class="okt">✓ conferido em ${last(key)}</span>`
    : `<span class="warn">conferir para ${mName}${balAt[key] ? ' · último em ' + last(key) : ''}</span>`, conv);
  // ---- step states
  const apN = (DB.apLog || []).filter((e) => e.date.slice(0, 7) === d.month).length;
  const s1 = apN > 0 || (d.aporteGBP !== null && d.aporteGBP !== undefined);
  const dvN = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === d.month).length;
  const dvTot = num(d.divFII) + num(d.divAcoes) + num(d.divStocks) * num(p.gbpbrl);
  const s2 = dvN > 0 || d.divOk || ['divFII', 'divAcoes', 'divStocks'].some((f) => d[f] !== null && d[f] !== undefined);
  const manual = ['t212cash', 'rfBrasil', 'caixa'], s3 = manual.every(fresh);
  const nonAuto = [!au.acoes && 'acoes', !au.fiis && 'fiis', ...(!au.stocks ? ['pieStocks', 'pieReits', 'pieEtfs'] : [])].filter(Boolean);
  const s4 = nonAuto.every(fresh);
  const pxAge = p.updatedAt ? Date.now() - new Date(p.updatedAt) : Infinity, s5 = pxAge < 6 * 3600e3;
  const need = [s1, s2, s3, ...(nonAuto.length ? [s4] : [])], nNeed = need.length, nDone = need.filter(Boolean).length;
  if (ATU.open === undefined) ATU.open = 0;   // 2. every step starts closed
  const stepH = (k, ok, auto, title, sub, body) => `<div class="cs ${ATU.open === k ? 'open' : ''}">
      <div class="cs-h" data-step="${k}"><div class="ck ${ok ? (auto ? 'auto' : 'ok') : 'todo'}">${ok ? (auto ? 'AUTO' : '✓') : k}</div><div class="cs-t"><b>${title}</b><span>${sub}</span></div><span class="cs-c">${ATU.open === k ? '⌄' : '›'}</span></div>
      ${ATU.open === k ? `<div class="cs-b">${body}</div>` : ''}</div>`;
  const ae = lastAp(), de = lastDiv();
  const autoVal = (au.acoes ? P.v.acoes : 0) + (au.fiis ? P.v.fiis : 0) + (au.stocks ? P.v.stocks : 0);
  const mN = MONTHS[Number(d.month.slice(5)) - 1], isNow = d.month === ym();
  const apL = (DB.apLog || []).filter((e) => e.date.slice(0, 7) === d.month), apSum = apL.reduce((t, e) => t + num(e.gbp), 0);
  const bal = (lab, key, cur) => `<div class="au-bal"><div class="au-bl"><b>${lab}</b><small>${balAt[key] ? 'atualizado ' + last(key) : 'ainda não atualizado'}</small></div>
      <div class="au-in"><div class="au-f"><span>${cur === 'GBP' ? '£' : 'R$'}</span><input inputmode="decimal" data-k="b.${key}" value="${showNum('b.' + key, b[key])}"></div>${cur === 'GBP' ? `<small data-calc="b.${key}">${brl(num(b[key]) * num(p.gbpbrl))}</small>` : ''}</div></div>`;
  const dvL = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === d.month), dvR = dvL.length ? dvL.reduce((t, e) => t + num(e.amount) * (e.cur === 'GBP' ? num(e.g || p.gbpbrl) : e.cur === 'USD' ? num(e.u || p.usdbrl) : 1), 0) : dvTot;
  const autoRow = (lab, cls) => `<div class="au-row click" onclick="ATV.seg='${cls}';location.hash='#ativos'"><span>${lab}</span><b>${brl(classTotal(cls))}</b><span class="gch">›</span></div>`;
  const endD = (() => { const n = ymAdd(d.month, 1); return '1º de ' + MONTHS[Number(n.slice(5)) - 1].toLowerCase(); })();
  let rc = 'BRL'; try { rc = { BRL: 1, GBP: 1, USD: 1 }[localStorage.getItem('rumo.cur')] ? localStorage.getItem('rumo.cur') : 'BRL'; } catch {}
  const RC = (vBRL) => (rc === 'GBP' ? gbp(vBRL / num(p.gbpbrl || 1), 0) : rc === 'USD' ? usd(vBRL / num(p.usdbrl || 1), 0) : brl(vBRL, 0));   // a R$ figure in the ⇄ currency, at today's rate (as the Histórico does for this month)
  const apShow = (gTot) => (rc === 'GBP' ? gbp(Math.abs(gTot), 0) : RC(Math.abs(apMonthBRL(d.month, p.gbpbrl, gTot))));   // aportes: £ as typed, or each deposit at its own rate
  $('#view').innerHTML = `
  <div class="gwrap au">
   <div data-k="mes" class="gl au-sum">
     <button class="au-s click" id="f-ap-all"><small>Aportes ${mN.toLowerCase().slice(0, 3)}</small><b>${apL.length ? `${apSum < 0 ? '−' : ''}${apShow(apSum)}` : apOf(d.month, d.aporteGBP ?? null) === 0 ? 'nenhum' : '—'}</b>${!apL.length && apOf(d.month, d.aporteGBP ?? null) !== 0 ? '<a href="#" id="f-ap0">não houve</a>' : ''}</button>
     <button class="au-s click" onclick="location.hash='#dividendos'"><small>Dividendos</small><b class="money">${dvN || dvR ? RC(dvR) : '—'}</b></button>
     <div class="au-s"><small>Juros</small><b class="money">${(() => { const J = (DB.evLog || []).filter((e) => e.kind === 'int' && (e.date || '').slice(0, 7) === d.month); if (!J.length) return '—';
       const t = J.reduce((t, e) => t + (e.bal || []).reduce((u, x) => u + num(x.d) * (ACC[x.p]?.cur === 'GBP' ? num(p.gbpbrl) : 1), 0), 0); return (t < 0 ? '−' : '') + RC(Math.abs(t)); })()}</b></div>
   </div>

   <div data-k="act">${evTiles()}</div>


   <div data-k="saldos"><div class="au-two2">
     ${(() => { const all = DB.evLog || [], td = today(), nT = all.filter((e) => e.date === td).length; return `<button class="au-mini" id="f-evall2"><span class="au-mt">${EV_I('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>')}<span>Movimentações</span><span class="gch">›</span></span><small>${nT ? nT + ' hoje · ver todas' : all.length ? all.length + (all.length === 1 ? ' registro' : ' registros') : 'nenhuma ainda'}</small></button>`; })()}
     <button class="au-mini${ATU.fold ? ' on' : ''}" id="f-fold"><span class="au-mt">${EV_I('<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>')}<span>Saldos e preços</span><span class="gch au-fc">${ATU.fold ? '⌃' : '›'}</span></span><small>${s5 ? 'atualizado ' + (fmtDate(p.updatedAt).split(' ')[1] || '') : '<span class="au-due">preços antigos</span>'}</small></button>
   </div>
   ${ATU.fold ? `<div class="gl au-fold open"><div class="au-fh2"><b>Saldos que você digita</b></div><div>
     ${bal('Trading 212 · caixa', 't212cash', 'GBP')}${bal('Renda fixa Brasil', 'rfBrasil', 'BRL')}${bal('Caixa', 'caixa', 'BRL')}
     ${!au.acoes ? bal('Ações', 'acoes', 'BRL') : ''}${!au.fiis ? bal('FIIs', 'fiis', 'BRL') : ''}${!au.stocks ? bal('Pie Stocks', 'pieStocks', 'GBP') + bal('Pie REITs', 'pieReits', 'GBP') + bal("Pie ETF's", 'pieEtfs', 'GBP') : ''}
   </div>

   <div class="au-auto">
     <div class="glh"><span class="gll">Automático</span><span class="gll">${s5 ? 'atualizado ' + (fmtDate(p.updatedAt).split(' ')[1] || '') : '<span class="au-due">preços antigos</span>'}</span></div>
     ${au.acoes ? autoRow('Ações', 'acoes') : ''}${au.fiis ? autoRow('FIIs', 'fiis') : ''}${au.stocks ? autoRow('Stocks', 'stocks') : ''}
     <div class="au-row"><span>Libra <small class="gll">£1</small></span><b>R$ ${nf2.format(p.gbpbrl || 0)}</b><span class="gsp"></span></div>
     <div class="au-row"><span>Dólar <small class="gll">US$1</small></span><b>R$ ${nf2.format(p.usdbrl || 0)}</b><span class="gsp"></span></div>
     <div class="au-row click" onclick="location.hash='#cripto'"><span>Cripto</span><b class="money">${brl(P.v.crypto)}</b><span class="gch">›</span></div>
     <div id="fx-box" class="${FXEDIT ? 'au-fx' : 'hidden'}">${fieldRow('Libra → Real', 'p.gbpbrl', p.gbpbrl)}${fieldRow('Dólar → Real', 'p.usdbrl', p.usdbrl)}${COINS.map((c) => fieldRow(c.k + ' (US$)', 'p.' + c.k, p[c.k])).join('')}</div>
     <div class="au-two" style="grid-template-columns:1fr"><button class="gbtn2" id="f-fxedit">${FXEDIT ? '✓ Pronto' : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg> Corrigir à mão'}</button></div>
   </div></div>` : ''}
   </div>

   ${isNow ? '' : `<button class="gbtn2 au-save" id="f-save">Salvar ${mN.toLowerCase()}</button>
   <div class="gll" style="text-align:center;margin-top:-4px">O app não conseguiu fechar ${mN.toLowerCase()} sozinho (não foi aberto nos últimos dias do mês). Salve agora.</div>`}
  </div>`;

  const stamp = async (keys) => { const t = new Date().toISOString(); for (const k of keys) balAt[k] = t; await save(); };
  $('#f-ev') && ($('#f-ev').onclick = () => whatHappened());
  evWire($('#view'));
  $$('#view .au-ult [data-evd]').forEach((x) => (x.onclick = () => evDetail(x.dataset.evd)));
  $('#f-evall') && ($('#f-evall').onclick = (e) => { e.preventDefault(); evAll(closeSheet); });
  $('#f-evall2') && ($('#f-evall2').onclick = () => evAll(closeSheet));
  fitRegApply() || requestAnimationFrame(fitReg); document.fonts && document.fonts.ready.then(fitReg); setTimeout(fitReg, 700);
  $('#f-fold') && ($('#f-fold').onclick = () => { ATU.fold = !ATU.fold; render(); });
  $('#f-ap-all') && ($('#f-ap-all').onclick = (e) => { e.preventDefault(); openApList(); });
  $('#f-ap0') && ($('#f-ap0').onclick = async (e) => { e.preventDefault(); e.stopPropagation(); d.aporteGBP = 0; ATU.open = 0; await save(); render(); });
  // live: every key typed updates the value, the totals on this page and is saved a moment later
  let saveT = null;
  const liveTotals = () => { const P3 = portfolio(); $('#f-total') && ($('#f-total').textContent = brl(P3.total));
    $('#f-cats') && ($('#f-cats').textContent = P3.alloc.map((a) => a.n + ' ' + brl(a.v)).join(' · ') + ' · Caixa ' + brl(num(DB.balances.caixa)));
    const gb = (k) => num(DB.balances[k]) * num(DB.prices.gbpbrl);
    for (const k of ['t212cash', 'pieStocks', 'pieReits', 'pieEtfs']) { const c = $(`[data-calc="b.${k}"]`); if (c) c.textContent = brl(gb(k)); } };
  $$('#view input[data-k]').forEach((inp) => inp.addEventListener('input', () => {
    const [grp, key] = inp.dataset.k.split('.'); if (grp !== 'b') return; const v = parsePT(inp.value);
    DB.balances[key] = v ?? 0; balAt[key] = new Date().toISOString(); liveTotals();
    clearTimeout(saveT); saveT = setTimeout(() => save(), 700);
  }));
  $$('#view input[data-k]').forEach((inp) => inp.addEventListener('change', async () => {
    const [grp, key] = inp.dataset.k.split('.'); const v = parsePT(inp.value);
    const target = grp === 'p' ? DB.prices : grp === 'b' ? DB.balances : DB.draft;
    target[key] = grp === 'd' ? v : (v ?? 0);
    if (grp === 'b') { balAt[key] = new Date().toISOString(); inp.value = showNum(inp.dataset.k, target[key]);   // no full redraw: a tap on a button right after typing still works
      const st = inp.closest('.au-bal')?.querySelector('.au-bl small'); if (st) { st.textContent = 'atualizado ' + last(key); st.classList.remove('au-due'); }
      await save(); return; }
    await save(); render();
  }));
  $('#f-fxedit') && ($('#f-fxedit').onclick = () => { FXEDIT = !FXEDIT; render(); if (FXEDIT) setTimeout(() => $('#fx-box input')?.focus(), 50); });
  $('#f-save') && ($('#f-save').onclick = async () => {
    const P2 = portfolio(), d2 = DB.draft;
    if (d2.aporteGBP === null || d2.aporteGBP === undefined) {
      if (!(await ask('Você não preencheu o aporte. Salvar como £0 (nenhum dinheiro novo este mês)?'))) return;
      d2.aporteGBP = 0;
    }
    const entry = { month: d2.month, pat: Math.round(P2.total * 100) / 100, aporteGBP: d2.aporteGBP, divFII: d2.divFII, divAcoes: d2.divAcoes, divStocks: d2.divStocks, fx: DB.prices.gbpbrl || null, usd: DB.prices.usdbrl || null, cat: catNow(P2), nat: natNow(P2), savedAt: new Date().toISOString() };
    const i = DB.history.findIndex((h) => h.month === d2.month);
    if (i > -1) { if (!(await ask(`${ymLong(d2.month)} já existe. Substituir?`))) return; entry.note = DB.history[i].note; DB.history[i] = entry; }
    else DB.history.push(entry);
    DB.history.sort((a, b2) => a.month.localeCompare(b2.month));
    const nextM = ymAdd(d2.month, 1);
    await save(); doneTick(); toast(`✓ ${ymLong(d2.month)} salvo`);
    if (await ask(`Começar ${ymLong(nextM)} agora? (os campos de dividendos e aporte ficam vazios)`)) {
      DB.draft = { month: nextM, divFII: null, divAcoes: null, divStocks: null, aporteGBP: null }; applyDivLog(nextM); applyApLog(nextM); ATU.open = undefined; await save();
    }
    render();
  });
}

/* ----- Histórico ----- */
function vHistorico() {
  const H = histLive(), R = returnsData(), rByM = Object.fromEntries(R.months.map((m) => [m.month, m])), rByY = Object.fromEntries(R.years.map((y) => [y.year, y]));
  const years = [...new Set(H.map((h) => h.month.slice(0, 4)))].sort().reverse();
  let sel = years[0]; try { const v = localStorage.getItem('rumo.hsel'); if (years.includes(v) || v === 'all') sel = v; } catch {}
  const ALL = sel === 'all';
  // every amount in the currency chosen with ⇄ (same as the Painel), each month at its own rates
  let hc = 'BRL'; try { hc = { BRL: 1, GBP: 1, USD: 1 }[localStorage.getItem('rumo.cur')] ? localStorage.getItem('rumo.cur') : 'BRL'; } catch {}
  const pr = DB.prices, F = hc === 'GBP' ? gbp : hc === 'USD' ? usd : brl, sym = { BRL: 'R$', GBP: '£', USD: 'US$' }[hc];
  const cv = (v, h) => (hc === 'GBP' ? v / num(h?.fx || pr.gbpbrl || 1) : hc === 'USD' ? v / num(h?.usd || pr.usdbrl || 1) : v);
  const apC = (h) => { if (h.aporteGBP === null || h.aporteGBP === undefined) return null; if (hc === 'GBP') return num(h.aporteGBP); const b = apMonthBRL(h.month, h.fx || pr.gbpbrl, h.aporteGBP); return hc === 'USD' ? b / num(h.usd || pr.usdbrl || 1) : b; };
  const pts = H.filter((h) => typeof h.pat === 'number');
  const lastP = pts[pts.length - 1], firstP = pts[0];
  const M = ALL ? H : H.filter((h) => h.month.startsWith(sel)), Y = ALL ? { r: R.total, n: R.months.length } : rByY[sel], prevEnd = [...pts].filter((h) => h.month < sel + '-01').pop(), lastM = [...M].reverse().find((h) => typeof h.pat === 'number');
  const ap = M.reduce((a, h) => a + num(apC(h)), 0), dv = M.reduce((a, h) => a + cv(divTotal(h), h), 0), ro = Y ? Y.r : null;
  const chg = ALL ? (firstP && lastP && firstP !== lastP ? cv(lastP.pat, lastP) - cv(firstP.pat, firstP) : null) : lastM && prevEnd ? cv(lastM.pat, lastM) - cv(prevEnd.pat, prevEnd) : null;
  const mx = Math.max(0.01, ...M.map((h) => { const r = rByM[h.month]; return r ? Math.abs(r.r) : 0; }));
  const yRows = () => { const yr = years.map((y) => { const Yy = rByY[y], r = Yy ? Yy.r : null, lm = [...H].reverse().find((h) => h.month.startsWith(y) && typeof h.pat === 'number'), n = H.filter((h) => h.month.startsWith(y)).length; return { y, r, lm, n }; }), m2 = Math.max(0.01, ...yr.map((x) => Math.abs(x.r || 0)));
    return yr.map(({ y, r, lm, n }) => `<div class="hm click" data-y="${y}"><div class="hm-l"><b>${y}</b><small>${n} ${n === 1 ? 'mês' : 'meses'}</small></div>
      <b class="money hm-v">${lm ? F(cv(lm.pat, lm)) : '–'}</b><b class="hm-p ${r === null ? '' : r < 0 ? 'neg' : 'pos'}">${r !== null ? signed(pct, r) : '—'}</b><span class="gch">›</span></div>`).join(''); };
  const rows = ALL ? yRows() : [...M].reverse().map((h) => { const rm = rByM[h.month], r = rm ? rm.r : null, w = r === null ? 0 : Math.max(4, (Math.abs(r) / mx) * 100);
    return `<div class="hm click" data-m="${h.month}"><div class="hm-l"><b>${MONTHS[Number(h.month.slice(5)) - 1]}</b>${h.live ? '<small><span class="hlive">até hoje</span></small>' : ''}</div>
      <b class="money hm-v">${typeof h.pat === 'number' ? F(cv(h.pat, h)) : '–'}</b><b class="hm-p ${r === null ? '' : r < 0 ? 'neg' : 'pos'}">${r !== null ? signed(pct, r) : '—'}</b><span class="gch">›</span></div>`; }).join('');
  $('#view').innerHTML = `<div class="gwrap hi">
   ${years.length ? `<div class="hy"><button data-y="all" class="hall ${ALL ? 'on' : ''}">Tudo</button>${years.map((y) => `<button data-y="${y}" class="${y === sel ? 'on' : ''}">${y}</button>`).join('')}</div>
   <div class="gl">
     <div class="glh hsum-h"><span class="gll">${ALL ? (firstP ? 'Desde ' + ymLabel(firstP.month) : 'Tudo') : sel}</span><button class="gswap" id="h-swap" aria-label="Trocar moeda"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg> ${sym}</button></div>
     ${(() => {   // design only: three views of the same saved months — Patrimônio, Retorno (investment result), Aportes
       let hm = 'ret'; try { hm = localStorage.getItem('rumo.hmode') || 'ret'; } catch {}
       const cols = ALL ? [...years].reverse().map((y) => { const lm = [...H].reverse().find((h) => h.month.startsWith(y) && typeof h.pat === 'number'), ms = H.filter((h) => h.month.startsWith(y));
           return { k: y, l: "'" + y.slice(2), r: rByY[y] ? rByY[y].r : null, pat: lm ? cv(lm.pat, lm) : null, ap: ms.reduce((t, h) => t + num(apC(h)), 0), y: true }; })
         : MONTHS.map((n, i) => { const m = sel + '-' + String(i + 1).padStart(2, '0'), rm = rByM[m], h = H.find((x) => x.month === m); return { k: m, l: n[0], r: rm ? rm.r : null, pat: h && typeof h.pat === 'number' ? cv(h.pat, h) : null, ap: h ? apC(h) : null, live: !!h?.live, has: !!h }; });
       const meas = cols.filter((c) => c.r !== null), cov = !ALL && meas.length && meas.length < cols.filter((c) => c.has).length ? (meas.length === 1 ? MON3[Number(meas[0].k.slice(5)) - 1] : MON3[Number(meas[0].k.slice(5)) - 1] + '–' + MON3[Number(meas[meas.length - 1].k.slice(5)) - 1]).toLowerCase() : '';
       const at = (c) => (c.y ? `data-y="${c.k}"` : c.has ? `data-m="${c.k}"` : 'disabled');
       let head = '', chart = '';
       if (hm === 'pat') {
         head = `<div class="gll">${ALL || (lastM && lastM.live) ? 'Patrimônio atual' : 'Patrimônio no fim de ' + sel}</div><b class="hh-v money">${lastM ? F(cv(lastM.pat, lastM)) : '—'}</b>${chg !== null ? `<small class="hh-s">${chg < 0 ? '−' : '+'}<span class="money">${F(Math.abs(chg))}</span> ${ALL ? 'desde ' + ymLabel(firstP.month) : 'no ano'}, contando os aportes</small>` : ''}`;
         const P2 = cols.map((c, i) => ({ i, v: c.pat })).filter((x) => x.v !== null), mn = Math.min(...P2.map((x) => x.v)), mx2 = Math.max(...P2.map((x) => x.v)), W = 300, Hh = 80, n = cols.length;
         const X = (i) => ((i + 0.5) / n) * W, Yv = (v) => (mx2 === mn ? Hh / 2 : Hh - 6 - ((v - mn) / (mx2 - mn)) * (Hh - 14));
         chart = P2.length ? `<div class="hpl"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" aria-hidden="true"><path d="${P2.map((x, k) => (k ? 'L' : 'M') + X(x.i).toFixed(1) + ' ' + Yv(x.v).toFixed(1)).join(' ')}" fill="none" stroke="var(--g-acc2)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
           <div class="hpl-dots" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${cols.map((c) => `<button ${at(c)} aria-label="${c.k}">${c.pat !== null ? `<i style="top:${((Yv(c.pat) / Hh) * 100).toFixed(1)}%"></i>` : ''}</button>`).join('')}</div></div>` : '';
       } else if (hm === 'ap') {
         head = `<div class="gll">Aportes${ALL ? '' : ' ' + sel}</div><b class="hh-v money">${F(ap)}</b><small class="hh-s">dinheiro novo, menos retiradas</small>`;
         const mxa = Math.max(1, ...cols.map((c) => Math.abs(num(c.ap))));
         chart = `<div class="hbars" style="grid-template-columns:repeat(${cols.length},minmax(0,1fr))">${cols.map((c) => `<button class="hbw${c.live ? ' live' : ''}" ${at(c)} aria-label="${c.k}"><span class="hbu">${num(c.ap) > 0 ? `<i class="pos" style="height:${Math.max(4, (c.ap / mxa) * 100).toFixed(0)}%"></i>` : ''}</span><span class="hbd">${num(c.ap) < 0 ? `<i class="neg" style="height:${Math.max(4, (-c.ap / mxa) * 100).toFixed(0)}%"></i>` : ''}</span><small>${c.l}</small></button>`).join('')}</div>`;
       } else {
         head = `<div class="click" id="h-rend"><div class="gll">Retorno${ALL ? '' : ' · ' + (cov || sel)} <svg class="hinfo" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.6v.1"/></svg></div><b class="hh-v ${ro === null ? '' : ro < 0 ? 'neg' : 'pos'}">${ro !== null ? signed(pct, ro) : '—'}</b><small class="hh-s">só os investimentos, sem aportes${Y && Y.n ? ` · ${Y.n} ${Y.n === 1 ? 'mês calculado' : 'meses calculados'}` : ''}</small></div>`;
         const mxb = Math.max(0.001, ...cols.map((c) => Math.abs(c.r || 0)));
         chart = `<div class="hbars" style="grid-template-columns:repeat(${cols.length},minmax(0,1fr))">${cols.map((c) => `<button class="hbw${c.live ? ' live' : ''}" ${at(c)} aria-label="${c.k}"><span class="hbu">${c.r > 0 ? `<i class="pos" style="height:${Math.max(4, (c.r / mxb) * 100).toFixed(0)}%"></i>` : ''}</span><span class="hbd">${c.r < 0 ? `<i class="neg" style="height:${Math.max(4, (-c.r / mxb) * 100).toFixed(0)}%"></i>` : ''}</span><small>${c.l}</small></button>`).join('')}</div>`;
       }
       const lbl = hm === 'pat' ? `<div class="hpl-l" style="grid-template-columns:repeat(${cols.length},minmax(0,1fr))">${cols.map((c) => `<span>${c.l}</span>`).join('')}</div>` : '';
       return `<div class="hmode" id="hmode">${[['pat', 'Patrimônio'], ['ret', 'Retorno'], ['ap', 'Aportes']].map(([k, l]) => `<button data-hm="${k}" class="${k === hm ? 'on' : ''}">${l}</button>`).join('')}</div>
         <div class="hh">${head}</div>${chart}${lbl}`; })()}
     <div class="hpop" id="h-pop" hidden>Rendimento = só o resultado dos investimentos, sem aportes, medido em ${BSYM()} (com o câmbio).${chg !== null ? `<br>O patrimônio total ${chg < 0 ? 'caiu' : 'subiu'} <span class="money">${F(Math.abs(chg))}</span> ${ALL ? 'desde ' + ymLabel(firstP.month) : 'no ano'}, contando os aportes.` : ''}</div>
   </div>
   <div class="gtwo2"><div class="gl gt2"><div class="gll">Aportes${ALL ? '' : ' ' + sel}</div><div class="gt2v money">${F(ap)}</div></div><div class="gl gt2 click" onclick="location.hash='#dividendos'"><div class="gll">Dividendos${ALL ? '' : ' ' + sel}</div><div class="gt2v money">${F(dv)}</div></div></div>
   <div class="ev-g" style="margin:14px 4px 6px">${ALL ? 'Resumo anual' : 'Resumo mensal'}</div>
   <div class="gl hlist">${rows}</div>` : '<div class="gl"><div class="gll">Nenhum mês salvo ainda. O app salva cada mês sozinho no dia 1º.</div></div>'}
  </div>`;
  { const on = $('#view .hy .on'), bar = $('#view .hy'); if (on && bar) bar.scrollLeft = on.offsetLeft - bar.clientWidth / 2 + on.offsetWidth / 2; }   // keep the chosen year in view
  $$('#view .hy button').forEach((b) => (b.onclick = () => { try { localStorage.setItem('rumo.hsel', b.dataset.y); } catch {} render(); }));
  $$('#hmode button').forEach((b) => (b.onclick = () => { try { localStorage.setItem('rumo.hmode', b.dataset.hm); } catch {} render(); }));
  $$('#view .hpl-dots [data-m], #view .hpl-dots [data-y]').forEach((el) => (el.onclick = () => { if (el.dataset.y) { try { localStorage.setItem('rumo.hsel', el.dataset.y); } catch {} render(); } else monthCard(el.dataset.m); }));
  $$('#view .hbw[data-m], #view .hbw[data-y]').forEach((el) => (el.onclick = () => { if (el.dataset.y) { try { localStorage.setItem('rumo.hsel', el.dataset.y); } catch {} render(); window.scrollTo(0, 0); } else monthCard(el.dataset.m); }));
  $$('#view .hm').forEach((el) => (el.onclick = () => { if (el.dataset.y) { try { localStorage.setItem('rumo.hsel', el.dataset.y); } catch {} render(); window.scrollTo(0, 0); } else monthCard(el.dataset.m); }));
  { const pop = $('#h-pop'), t = $('#h-rend'); if (pop && t) { t.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; }; pop.onclick = () => { pop.hidden = true; }; } }
  $('#h-swap') && ($('#h-swap').onclick = () => { const nx = { BRL: 'GBP', GBP: 'USD', USD: 'BRL' }[hc]; try { localStorage.setItem('rumo.cur', nx); } catch {} render(); });
}
// tap a month in Histórico → summary card; tap outside to close, "Editar mês" for the form
function monthCard(m) {
  const HL = histLive(), i = HL.findIndex((h) => h.month === m), h = HL[i], prev = HL[i - 1]; if (!h) return;
  const varP = prev && typeof prev.pat === 'number' && typeof h.pat === 'number' && ymDiff(prev.month, h.month) === 1 ? h.pat - prev.pat : null;
  const ap = h.aporteGBP !== null && h.aporteGBP !== undefined && h.fx ? apMonthBRL(h.month, h.fx, h.aporteGBP) : null, rend = varP !== null && ap !== null ? varP - ap : null;
  const rm = returnsData().months.find((x) => x.month === m), nLog = (DB.divLog || []).filter((e) => e.date.slice(0, 7) === m).length;
  const row = (l, v, cls = '') => `<div class="mc-row"><span>${l}</span><b class="${cls}">${v}</b></div>`;
  const r = rm ? rm.r : null, rendC = rm ? fromB(rm.gain) : rend, rl = rm && rm.rl !== null && rm.rl !== undefined ? rm.rl : null, st = (l, v, cls = '') => `<div class="ps-step"><span>${l}</span><b class="${cls}">${v}</b></div>`;
  openSheet(`<div class="ps">
    <div class="ps-top"><div class="ps-sub">${prev ? 'vs ' + ymLong(prev.month) : 'primeiro mês'}</div><h3>${ymLong(m)}</h3>
      <div class="ps-big">${typeof h.pat === 'number' ? brl(h.pat) : '–'}</div>
      ${varP !== null ? `<div class="ps-sub">patrimônio ${varP < 0 ? 'caiu' : 'subiu'} <b class="${varP < 0 ? 'neg' : 'pos'}">${brl(Math.abs(varP))}</b> no mês</div>` : ''}</div>
    <div class="ps-card">
      ${st('Rendimento <small>em ' + BSYM() + '</small>', r !== null ? `${signed(pct, r)}${rendC !== null ? ' · ' + signed(brl, rendC) : ''}` : '<span class="muted">informe o aporte</span>', r === null ? '' : r < 0 ? 'neg' : 'pos')}
      ${rl !== null ? st('Sem câmbio <small>se a libra e o dólar não mudassem</small>', signed(pct, rl), rl < 0 ? 'neg' : 'pos') : ''}
      ${st(h.aporteGBP < 0 ? 'Retirada' : 'Aporte', h.aporteGBP === null || h.aporteGBP === undefined ? '—' : `${gbp(Math.abs(h.aporteGBP))}${ap ? ' <small>' + brl(Math.abs(ap)) + '</small>' : ''}`)}
      ${st('Dividendos', brl(divTotal(h), 2) + (nLog ? ` <small>${nLog}×</small>` : ''))}
      ${st('Câmbio', h.fx ? '£1 = R$ ' + nf2.format(h.fx) : '—')}
      ${h.auto && h.savedAt && h.savedAt.slice(0, 10) < m + '-' + String(daysInM(m)).padStart(2, '0') ? st('Fechado com <small>último dia em que o app foi aberto no mês</small>', 'valores de ' + dmy(h.savedAt.slice(0, 10))) : ''}
      ${h.note ? st('Nota', esc(h.note)) : ''}
    </div>
    ${prev && typeof prev.pat === 'number' && typeof h.pat === 'number' && ap !== null ? '<button class="btn block" id="mc-why" style="margin-top:14px">Por que subiu ou caiu?</button>' : ''}
    ${DB.history.some((x) => x.month === m) ? '<div class="ask-b" style="margin-top:8px"><button class="btn" onclick="closeSheet()">Fechar</button><button class="btn primary" id="mc-edit">Editar mês</button></div>'
      : `<p class="small muted" style="margin:12px 2px 0">Este mês está ao vivo e fecha sozinho no dia 1º. Aportes e dividendos você lança em Registrar.</p><button class="btn block" onclick="closeSheet()" style="margin-top:8px">Fechar</button>`}</div>`, (el) => { $('#mc-edit', el) && ($('#mc-edit', el).onclick = () => { closeSheet(); editMonth(m); });
    $('#mc-why', el) && ($('#mc-why', el).onclick = () => openSheet(breakHtml(growthBreak({ v: prev.pat, c: prev.cat }, { v: h.pat, c: h.cat }, ap, divTotal(h), h.live ? liveLocal(portfolio()) : localMonth(m), r), ymLong(m), 'vs ' + ymLong(prev.month)))); });
}
function editMonth(m) {
  if (m && !DB.history.some((x) => x.month === m)) return;   // the live month isn't saved yet: nothing to edit
  const h = m ? DB.history.find((x) => x.month === m) : { month: ym(), pat: null, aporteGBP: null, divFII: null, divAcoes: null, divStocks: null, fx: null, note: '' };
  const f = (label, k, v) => `<div class="field"><label>${label}</label><input data-e="${k}" inputmode="decimal" value="${v ?? ''}"></div>`;
  openSheet(`<h3>${m ? ymLong(m) : 'Novo mês'}</h3>
    ${m ? '' : `<div class="field"><label>Mês</label><select id="e-month">${monthOptions(h.month, true)}</select></div>`}
    ${f('Patrimônio (R$)', 'pat', h.pat)}${f('Aporte (£)', 'aporteGBP', h.aporteGBP)}${f('Div FIIs (R$)', 'divFII', h.divFII)}
    ${f('Div Ações (R$)', 'divAcoes', h.divAcoes)}${f('Div Stocks (£)', 'divStocks', h.divStocks)}${f('GBP/BRL do mês', 'fx', h.fx)}
    <div class="field"><label>Observação</label><input data-e="note" value="${esc(h.note || '')}" style="text-align:left"></div>
    <div class="small">Os dividendos dos Stocks só entram no total quando o mês tem o câmbio GBP/BRL.</div>
    <button class="btn primary block" id="e-save">Salvar</button>
    ${m ? '<button class="btn danger block" id="e-del">Apagar este mês</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $('#e-save', el).onclick = async () => {
      const out = { ...h };
      $$('[data-e]', el).forEach((i) => { out[i.dataset.e] = i.dataset.e === 'note' ? i.value : parseNum(i.value); });
      if (!m) {
        out.month = $('#e-month', el).value; if (!out.month) return toast('Escolha o mês');
        if (DB.history.find((x) => x.month === out.month)) return toast('Esse mês já existe — edite ele na lista');
        DB.history.push(out);
      } else DB.history[DB.history.indexOf(h)] = out;
      DB.history.sort((a, b) => a.month.localeCompare(b.month)); await save(); closeSheet(); render();
    };
    if (m) $('#e-del', el).onclick = async () => { if (!(await ask('Apagar ' + ymLong(m) + '?', { yes: 'Sim, apagar', danger: true }))) return; DB.history.splice(DB.history.indexOf(h), 1); await save(); closeSheet(); render(); };
  });
}

/* ----- Dividendos ----- */
function vDividendos() {
  const yrs = yearsList(), H = DB.history, thisY = String(new Date().getFullYear()), lastY = String(Number(thisY) - 1);
  const monthDiv = (m) => { const h = H.find((x) => x.month === m); if (h) return divTotal(h);
    if (DB.draft.month === m) return divTotal({ ...DB.draft, month: m, fx: DB.prices.gbpbrl }); return 0; };
  const cell = (y, mi) => monthDiv(`${y}-${String(mi + 1).padStart(2, '0')}`);
  const st = historyStats(), life = st.divLife, step = 10000;
  const mile = marcos().div;
  const last12 = Array.from({ length: 12 }, (_, i) => monthDiv(ymAdd(ym(), -i))).reduce((a, b) => a + b, 0);
  // this year vs the same months of last year
  const ty = Array.from({ length: 12 }, (_, i) => cell(thisY, i)), ly = Array.from({ length: 12 }, (_, i) => cell(lastY, i));
  const upTo = Math.max(0, ...ty.map((v, i) => (v > 0 ? i + 1 : 0))), tySum = ty.slice(0, upTo).reduce((a, b) => a + b, 0);
  // vs last year and the average: finished months only, so a few days of this month never face a whole month of last year
  const cmpTo = Math.min(upTo, new Date().getMonth()), tyC = ty.slice(0, cmpTo).reduce((a, b) => a + b, 0), lySum = ly.slice(0, cmpTo).reduce((a, b) => a + b, 0);
  const vs = cmpTo && lySum ? tyC / lySum - 1 : null, best = ty.reduce((b2, v, i) => (v > ty[b2] ? i : b2), 0), bMax = Math.max(1, ...ty, ...ly);
  // ranking by ticker
  let rk = 'mes'; try { rk = localStorage.getItem('rumo.rk') || 'mes'; } catch {}
  const from = rk === 'mes' ? ym() + '-01' : rk === '12m' ? ymAdd(ym(), -11) + '-01' : '0000';
  const byT = {}; for (const e of DB.divLog || []) { if (e.date < from) continue; const t = e.ticker || '(sem ticker)'; byT[t] = (byT[t] || 0) + divInField(e, 'divFII'); }
  const rank = Object.entries(byT).sort((a, b) => b[1] - a[1]), rMax = rank[0]?.[1] || 1;
  const rankRow = ([t, v], n) => `<div class="rk"><em>${n + 1}</em><b>${esc(t)}</b><div class="rkb"><i style="width:${(v / rMax) * 100}%"></i></div><span class="money">${brl(v, 2)}</span></div>`;
  const ld = lastDiv();
  const tblOpen = true;   // Por ano is the main card now: always open
  const nextV = (Math.floor(life / step) + 1) * step, mWin = [...mile.map((x) => ({ v: x.v, d: ymLabel(x.m), ok: true })), { v: nextV, d: 'faltam ' + nf0.format(Math.ceil(nextV - life)), ok: false }];
  $('#view').innerHTML = `<div class="gwrap dv">
   <div data-k="vida" class="gl">
     <div class="glh"><span class="gll">Recebidos desde o início</span></div>
     <div class="gk money" style="font-size:30px">${brl(life)}</div>
     <div class="dv-next"><span>Próxima meta: <b class="money">${brl(nextV, 0)}</b></span><span>faltam <b class="money">${brl(Math.ceil(nextV - life), 0)}</b></span></div>
     <div class="gtrk" style="margin:10px 0 0"><i style="width:${(((life % step) / step) * 100).toFixed(1)}%;background:linear-gradient(90deg,var(--g-acc2),var(--g-acc1))"></i></div>
     <div class="gms scr s4" id="dmrow" style="margin-top:12px"><div class="gmt">${mWin.map((m) => `<div class="${m.ok ? 'ok' : 'nx'}"><b></b>${nf0.format(m.v / 1000)} mil<small>${m.d}</small></div>`).join('')}</div></div>
   </div>

   <div data-k="doze" class="gtwo2"><div class="gl gt2"><div class="gll">Últimos 12 meses</div><div class="gt2v money">${brl(last12, 0)}</div><div class="gt2s">este mês incluído</div></div>
     <div class="gl gt2"><div class="gll">Média mensal · 12M</div><div class="gt2v money">${brl(last12 / 12, 0)}</div><div class="gt2s">12 meses ÷ 12</div></div></div>

   <div data-k="quem" class="gl">
     <div class="au-row click" id="dv-quem" style="border:0;padding:2px 0"><span>Quem mais paga</span><span class="gll">${rank[0] ? esc(rank[0][0]) : ''}</span><span class="gch">›</span></div>
   </div>

   <div data-k="ultimos" class="gl">
     <div class="au-row click" id="dv-all" style="border:0;padding:2px 0"><span>Últimos pagamentos</span><span class="gll">${(DB.divLog || []).length || ''}</span><span class="gch">›</span></div>
   </div>

   <div data-k="tabela" class="gl">
     <div class="au-row" style="border:0;padding:2px 0"><span>Renda mensal</span></div>
     ${tblOpen ? (() => {   // one year at a time: a bar per month, with a tick at the same month of the year before
       const y = yrs.includes(DYEAR) ? DYEAR : yrs[yrs.length - 1], yi = yrs.indexOf(y), py = yi > 0 ? yrs[yi - 1] : null;
       const val = (yy, i) => (`${yy}-${String(i + 1).padStart(2, '0')}` > ym() ? null : cell(yy, i));
       const vs = MONTHS.map((_, i) => val(y, i)), ps = MONTHS.map((_, i) => (py ? cell(py, i) : 0)), done = y === thisY ? new Date().getMonth() : vs.filter((v) => v !== null).length;   // this year: finished months only
       const t = vs.reduce((a, b) => a + (b || 0), 0), tc = vs.slice(0, done).reduce((a, b) => a + (b || 0), 0), pt = ps.slice(0, done).reduce((a, b) => a + b, 0), n = vs.filter((v) => v > 0).length, nc = vs.slice(0, done).filter((v) => v > 0).length;
       const g = py && pt && done ? tc / pt - 1 : null, mx = Math.max(1, ...vs.map((v) => v || 0), ...ps), bi = vs.reduce((b2, v, i) => ((v || 0) > (vs[b2] || 0) ? i : b2), 0);
       return `<div class="hy dv-rk dyc" style="margin-top:10px">${[...yrs].reverse().map((x) => `<button class="${x === y ? 'on' : ''}" data-dy="${x}">${x}</button>`).join('')}</div>
       <div class="dyt"><span class="money">${brl(t)}</span>${g !== null ? `<small class="${g < 0 ? 'neg' : 'pos'}">${g < 0 ? '▼' : '▲'} ${pct(Math.abs(g))} vs ${py}${done < 12 ? ` (jan–${MON3[done - 1].toLowerCase()})` : ''}</small>` : ''}</div>
       <div class="dys"><span><b class="money">${nc ? brl(tc / nc) : n ? brl(t / n) : '—'}</b>média/mês</span><span><b>${t ? MON3[bi] : '—'}</b>melhor mês</span><span><b>${n}</b>${n === 1 ? 'mês com dividendo' : 'meses com dividendo'}</span></div>
       <div class="dvb">${MONTHS.map((_, i) => { const cur = y === thisY && i === new Date().getMonth();
         return `<button class="dvc${cur ? ' cur' : ''}" data-dvi="${i}"><span class="dvt">${ps[i] ? `<s style="height:${((ps[i] / mx) * 100).toFixed(1)}%"></s>` : ''}${vs[i] ? `<i style="height:${Math.max(3, (vs[i] / mx) * 100).toFixed(1)}%"></i>` : ''}</span><small>${MON3[i][0]}</small></button>`; }).join('')}</div>
       <div class="dv-selv" id="dv-selv" data-v='${JSON.stringify(MONTHS.map((_, i) => [MONTHS[i], vs[i] === null ? null : vs[i], ps[i]]))}'>${y === thisY ? MONTHS[new Date().getMonth()] + ' ainda em andamento · toque num mês' : 'Toque num mês para ver o valor'}</div>
       ${py ? `<div class="dyl"><span><i></i>${y}</span><span><s></s>${py}</span></div>` : ''}`; })() : ''}
   </div>
  </div>`;
  { const sv = $('#dv-selv'); if (sv) { const V = JSON.parse(sv.dataset.v), py = (() => { const y = yrs.includes(DYEAR) ? DYEAR : yrs[yrs.length - 1], yi = yrs.indexOf(y); return yi > 0 ? yrs[yi - 1] : null; })();
    $$('#view .dvc').forEach((b) => (b.onclick = () => { $$('#view .dvc').forEach((x) => x.classList.toggle('sel', x === b)); const [n, v, pv] = V[Number(b.dataset.dvi)]; sv.innerHTML = `${n}: <b>${v === null ? '—' : brl(v)}</b>${py ? ` · ${py}: ${brl(pv)}` : ''}`; })); } }
  $$('#view [data-dy]').forEach((b) => (b.onclick = () => { DYEAR = b.dataset.dy; DYSX = $('#view .dyc')?.scrollLeft || 0; const y0 = scrollY; render(); scrollTo(0, y0); }));
  requestAnimationFrame(() => { const r = $('#view .dyc'), on = r && r.querySelector('.on'); if (r) {   // year chips keep their side-scroll after a tap, and the chosen year is always in view (after the cards are put in order)
      r.scrollLeft = DYSX; if (on) { const a = r.getBoundingClientRect(), c = on.getBoundingClientRect(); if (c.left < a.left || c.right > a.right - 24) r.scrollLeft += c.left - a.left - 8; }
      r.addEventListener('scroll', () => { DYSX = r.scrollLeft; }, { passive: true }); } });
  requestAnimationFrame(() => { const dm = $('#dmrow'); if (dm) dm.scrollLeft = dm.scrollWidth; });   // newest at the right; swipe for older ones
  wireDivList();
  const quemSheet = () => openSheet(`<h3>Quem mais paga</h3><div class="hy dv-rk">${[['mes', 'Este mês'], ['12m', '12 meses'], ['all', 'Sempre']].map(([v, l]) => `<button class="${rk === v ? 'on' : ''}" data-rk="${v}">${l}</button>`).join('')}</div>
    ${rank.length ? rank.map(rankRow).join('') : '<div class="gll" style="padding:8px 0">Nenhum dividendo neste período.</div>'}<button class="btn block" onclick="closeSheet()" style="margin-top:12px">Fechar</button>`, (el) =>
    $$('[data-rk]', el).forEach((b) => (b.onclick = () => { try { localStorage.setItem('rumo.rk', b.dataset.rk); } catch {} closeSheet(); render(); setTimeout(() => $('#dv-quem')?.click(), 260); })));
  $('#dv-quem') && ($('#dv-quem').onclick = quemSheet);
  $('#rk-all') && ($('#rk-all').onclick = () => openSheet(`<h3>Quem mais paga</h3>${rank.map(rankRow).join('')}<button class="btn block" onclick="closeSheet()" style="margin-top:10px">Fechar</button>`));
  $('#dv-all') && ($('#dv-all').onclick = () => openSheet(`<h3>Últimos pagamentos</h3>${(DB.divLog || []).length ? divLogList(100000) : '<p class="small muted">Nenhum pagamento registrado ainda. Use Registrar → Dividendo.</p>'}<button class="btn block" onclick="closeSheet()" style="margin-top:10px">Fechar</button>`, (el) => $$('[data-div]', el).forEach((x) => (x.onclick = () => editDiv(x.dataset.div)))));
}

/* ----- Cripto ----- */
const COINMETA = { BTC: ['Bitcoin', '₿', '#F7931A'], ETH: ['Ethereum', 'Ξ', '#627EEA'], XRP: ['XRP', '✕', '#23292F'], SOL: ['Solana', '◎', 'linear-gradient(135deg,#9945FF,#14F195)'] };
// biggest coin as a large card (price, 24h, what you hold, share of your crypto); the rest as compact rows
function coinCards(cs, p) {
  const L = cs.coins.filter((x) => Math.abs(x.units) >= 1e-8).map((x) => ({ ...x, us: p.usdbrl ? x.valBRL / p.usdbrl : x.units * num(p[x.k]) })).sort((a, b) => b.us - a.us);
  if (!L.length) return '<p class="muted">Nenhuma moeda.</p>';
  const tot = L.reduce((t, x) => t + x.us, 0) || 1, px = (x) => usd(p[x.k], p[x.k] < 100 ? 2 : 0);
  const ch = (x, word) => { const c = p[x.k + '_24h']; return typeof c === 'number' ? `<span class="cchip ${c < 0 ? 'dn' : 'up'}">${c < 0 ? '▼' : '▲'} ${pct(Math.abs(c) / 100)}${word ? ' 24h' : ''}</span>` : ''; };
  const ic = (x, sm) => { const m = COINMETA[x.k] || [x.k, x.k[0], '#334155']; return `<span class="cic${sm ? ' sm' : ''}" style="background:${m[2]}">${m[1]}</span>`; };
  const qty = (x) => x.units.toLocaleString('pt-BR', { maximumFractionDigits: x.dec });
  // every coin gets the same card: icon · name · quantity | price · 24h, then what you hold and its share
  return L.map((b) => `<div class="ctile click" data-coin="${b.k}"><div class="ctop">${ic(b)}<div><div class="cn">${(COINMETA[b.k] || [b.k])[0]}</div><div class="small">${qty(b)} ${b.k}</div></div>
      <div class="cr"><div class="small">preço</div><div class="cpx">${px(b)}</div>${b.pl ? `<span class="cchip ${b.pl.pl < 0 ? 'dn' : 'up'}">${b.pl.pl < 0 ? '▼' : '▲'} ${pct(Math.abs(b.pl.plPct))}</span>` : '<span class="small cdef">definir preço médio</span>'}</div></div>
    <div class="chave"><span class="small">Você tem</span><b class="money">${CM(b.valBRL, 2)}</b></div></div>`).join('');
}
// tapping a coin: everything about it in one place
function coinSheet(k) {
  const cs = cryptoSummary(), b = cs.coins.find((x) => x.k === k), p = DB.prices, name = (COINMETA[k] || [k])[0], u = num(p.usdbrl);
  if (!b) return; const ch = p[k + '_24h'], tot = cs.totalBRL || 1, row = (l, v, cls = '') => `<div class="ps-step"><span>${l}</span><b class="${cls}">${v}</b></div>`;
  const per = k === 'BTC' && DB.crypto.people.length > 1 ? DB.crypto.people.map((w) => { const x = cs.btcPLby[w]; return x.qty ? row(`${esc(w)} <small>médio ${usd(x.avg)}</small>`, `${signed(pct, x.plPct)} · <span class="money">${signed((v) => CM(v), x.pl * u)}</span>`, x.pl < 0 ? 'neg' : 'pos') : ''; }).join('') : '';
  openSheet(`<div class="ps"><div class="ps-top"><div class="ps-sub">${b.units.toLocaleString('pt-BR', { maximumFractionDigits: b.dec })} ${k}</div><h3>${esc(name)}</h3>
      <div class="ps-big money">${CM(b.valBRL, 2)}</div>${b.pl ? `<div class="ps-sub">${plLine(b.pl.pl * u, b.pl.plPct)} desde a compra</div>` : ''}</div>
    <div class="ps-card">
      ${row('Preço agora', usd(p[k], p[k] < 100 ? 2 : 0))}
      ${typeof ch === 'number' ? row('Últimas 24h', signed(pct, ch / 100), ch < 0 ? 'neg' : 'pos') : ''}
      ${b.pl ? row('Preço médio <a class="cs-ed" data-ed-avg>Editar</a>', usd(b.pl.avg, b.pl.avg < 100 ? 2 : 0)) + row('Total pago', `<span class="money">${usd(b.pl.cost)}</span>`) + (b.pl.rec ? row('Recebidos (sem custo)', `${b.pl.rec.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${k}`) : '') : row('Preço médio <a class="cs-ed" data-ed-avg>Definir</a>', '<span class="cdef">não definido</span>')}
      ${row('Parte da sua cripto', pct(b.valBRL / tot))}
    </div>
    ${per ? `<div class="ps-h">Por pessoa (compras do registro)</div><div class="ps-card">${per}</div>` : ''}
    <button class="btn block" id="cs-avg" style="margin-top:14px">${b.pl ? 'Editar preço médio' : 'Definir preço médio'}</button>
    <button class="btn block" onclick="closeSheet()">Fechar</button></div>`, (el) => { $$('#cs-avg, [data-ed-avg]', el).forEach((x) => (x.onclick = () => editBasis(k))); });
}
function vCripto() {
  const cs = cryptoSummary(), P = portfolio(), c = DB.crypto, p = DB.prices;
  const log = [...c.log].reverse();
  $('#view').innerHTML = `<div class="gwrap cw">${segBar('cripto')}
  
  
   <div class="gl cw-hero"><div class="lab">Cripto</div><div class="val money">${CM(cs.totalBRL, 2)}</div>
     ${cs.plTot ? `<div class="sub cw-pl">${plLine(cs.plTot.pl * num(p.usdbrl), cs.plTot.plPct)}</div>` : ''}
     <button class="sim-go" id="c-sim">E se…? <span>simular preços</span></button></div>
   <div class="gl"><h2>Por moeda</h2>${coinCards(cs, p)}</div>
   <div class="gl"><h2>Bitcoin por pessoa</h2>
     ${c.people.map((w) => { const u = cs.coins[0].net[w]; return `<div class="row"><span class="l">${esc(w)} <span class="small">${u.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} BTC</span></span><span class="r money">${CM(u * p.BTC * p.usdbrl, 2)}</span></div>`; }).join('')}
     ${cs.coins[0].fee ? `<div class="row"><span class="l small">Taxas de transferência</span><span class="r small">−${cs.coins[0].fee.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} BTC</span></div>` : ''}</div>
  <div class="gl"><div class="ahd"><h2 style="margin:0">Registro de operações</h2><a id="c-add" class="aadd" title="Compras, vendas, recompensas e correções: Registrar → Novo registro">Comprar / vender ›</a></div>
    ${log.slice(0, CLOG_ALL ? log.length : 10).map((x) => { const imp = x.op === 'Buy' && x.qty && x.price ? x.value / (x.qty * x.price) - 1 : null; const bad = imp !== null && (imp < -0.005 || imp > 0.06);
      return `<div class="item click" data-id="${x.id}"><div><div class="t">${x.op === 'Buy' ? 'Compra' : x.op === 'Sold' ? 'Venda' : 'Recebido'} · ${x.coin}</div><div class="s">${esc(x.name)} · ${x.date ? new Date(x.date + 'T12:00').toLocaleDateString('pt-BR') : ''}${bad ? ' · <span class="neg">⚠ confira os valores</span>' : ''}</div></div>
      <div class="r"><div class="t">${usd(x.value, 2)}</div><div class="s">${num(x.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} @ ${usd(x.price)}</div></div></div>`; }).join('') || '<p class="muted">Nenhuma operação.</p>'}
    ${!CLOG_ALL && log.length > 10 ? `<button class="gbtn2" id="c-all">Ver todos (${log.length})</button>` : ''}
  </div></div>`;
  wireSeg();
  $('#c-sim') && ($('#c-sim').onclick = () => simSheet('btc'));
  $('#c-all') && ($('#c-all').onclick = () => { CLOG_ALL = true; const y = scrollY; render(); scrollTo(0, y); });
  $$('#view [data-coin]').forEach((el) => (el.onclick = () => coinSheet(el.dataset.coin)));
  $('#c-add').onclick = (e) => { e.preventDefault(); location.hash = '#atualizar'; setTimeout(() => whatHappened(), 350); };
  $$('#view .item').forEach((el) => (el.onclick = () => editOp(el.dataset.id, true)));   // view only; changes go through Novo registro
}
let DYSX = 0;   // Renda mensal: how far the year chips are scrolled sideways
let DYEAR = null;   // Dividendos → Por ano: the year being shown (this session)
let CLOG_ALL = false;   // crypto log: last 10 until you tap Ver todos (this session)
// Lucro na carteira (was "Lucro total"): every asset and coin with an average price, against what it cost (the line under the Painel chart)
function lifePL(cs = cryptoSummary()) {
  let cost = 0, pl = 0; for (const k of ['acoes', 'fiis', 'stocks']) for (const r of assetRows(k)) if (r.cost !== null) { cost += r.cost; pl += r.pl; }
  const u = num(DB.prices.usdbrl); if (cs.plTot) { cost += cs.plTot.cost * u; pl += cs.plTot.pl * u; }
  return { cost, pl };
}
// "E se…?": move whole classes by a % (and the dollar/pound) without saving anything. The real prices and assets are
// swapped for copies for one calculation and put straight back (no await in between, nothing written), so the rest
// of the app never sees the simulated numbers.
function simCalc(o) {
  const realP = DB.prices, realA = DB.assets, f = (k) => 1 + (num(o[k]) || 0) / 100;
  try {
    DB.prices = { ...realP }; for (const c of COINS) if (num(DB.prices[c.k])) DB.prices[c.k] = num(DB.prices[c.k]) * f('crypto');
    if (num(o.BTC) > 0) DB.prices.BTC = num(o.BTC);   // a Bitcoin price you typed wins over the Cripto %
    if (num(o.usdbrl) > 0) DB.prices.usdbrl = num(o.usdbrl); if (num(o.gbpbrl) > 0) DB.prices.gbpbrl = num(o.gbpbrl);
    DB.assets = realA.map((a) => (o[a.cls] ? { ...a, price: typeof a.price === 'number' ? a.price * f(a.cls) : a.price, manualPrice: a.manualPrice ? num(a.manualPrice) * f(a.cls) : a.manualPrice } : a));
    const P = portfolio(), L = lifePL(P.cs), btc = P.cs.coins.find((c) => c.k === 'BTC');
    return { total: P.total, v: { ...P.v }, btc: btc ? btc.units * num(DB.prices.BTC) * num(DB.prices.usdbrl) : 0, btcUnits: btc ? btc.units : 0, pl: L.pl, plPct: L.cost ? L.pl / L.cost : null, meta: num(DB.settings.meta) ? P.total / num(DB.settings.meta) : null };
  } finally { DB.prices = realP; DB.assets = realA; }
}
// "Onde investir": split new money so the classes get as close to the Alocação alvo as they can, without selling anything.
// v = today's value of each class in R$ (Caixa left out, like the Painel), x = new money in R$. Classes that would still be
// above their target get nothing; the rest end up at their targets relative to each other. The parts add up to x exactly.
function splitNew(v, t, x) {
  let S = CLASSES.map((c) => c.k).filter((k) => num(t[k]) > 0), out = {};
  for (;;) {
    const N = S.reduce((a, k) => a + num(v[k]), 0) + x, T = S.reduce((a, k) => a + num(t[k]), 0);
    out = {}; for (const k of S) out[k] = (num(t[k]) / T) * N - num(v[k]);
    const neg = S.filter((k) => out[k] < 0); if (!neg.length || !S.length) break;
    S = S.filter((k) => out[k] >= 0);
  }
  return CLASSES.reduce((o, c) => ((o[c.k] = out[c.k] > 0 ? out[c.k] : 0), o), {});
}
let SIMTAB = 'btc';   // "E se…?": the tab last used (this session)
function simSheet(tab) {   // two tools, one at a time: Bitcoin price (what if) and Onde investir (split new money). Nothing is saved.
  if (tab) SIMTAB = tab;
  const p = DB.prices, base = simCalc({});
  openSheet(`<div class="sim"><div class="sim-h"><h3 style="margin:0">E se…?</h3><span class="sim-tag">simulação · nada é salvo</span></div>
    <div class="sim-tabs" id="sim-tabs"><button data-t="btc">Bitcoin</button><button data-t="inv">Onde investir</button></div>
    <div id="tab-btc"><div class="field sim-btc"><label>Preço do Bitcoin (US$)<small>hoje ${usd(p.BTC, 0)}</small></label><input id="sim-btc" class="pt" inputmode="decimal" placeholder="${fmtN(p.BTC, 0)}"></div>
      <div class="sim-out" id="sim-out"></div></div>
    <div id="tab-inv"><div class="field sim-btc"><label>Quanto vou investir<span class="sim-cur sim-cur-s" id="inv-cur"></span></label><input id="sim-inv" class="pt" inputmode="decimal" placeholder="0"></div>
      <div id="sim-split"></div></div>
    <div class="ps-acts" style="margin-top:12px"><button class="btn" id="sim-reset"></button><button class="btn primary" id="sim-close">Fechar</button></div></div>`);
  const el = $('#sheet'), bi = $('#sim-btc', el); liveFormat(bi);
  let cur = viewCur();   // shown in R$, £ or US$ at today's live rates (same as the Painel ⇄)
  const M = (v, d = 0) => (cur === 'GBP' ? gbp(v / (num(p.gbpbrl) || 1), d) : cur === 'USD' ? usd(v / (num(p.usdbrl) || 1), d) : brl(v, d));
  const row = (lab, v, b, sub = '', sg = false) => { const d = v - b, same = Math.abs(d) < 0.5;
    return `<div class="sim-row"><span class="gll">${lab}${sub ? `<small>${sub}</small>` : ''}</span><b class="money ${sg ? (v < 0 ? 'neg' : 'pos') : ''}">${sg ? signed((x) => M(x), v) : M(v)}</b><span class="sim-d ${same ? '' : d < 0 ? 'neg' : 'pos'}">${same ? '—' : signed((x) => M(x), d)}</span></div>`; };
  const draw = () => {
    const v = parsePT(bi.value), r = simCalc(v > 0 ? { BTC: v } : {});
    const d = r.total - base.total;
    $('#sim-out', el).innerHTML = `<div class="sim-hero"><div class="sim-hh"><span class="gll">Patrimônio</span><span class="sim-cur">${[['BRL', 'R$'], ['GBP', '£'], ['USD', 'US$']].map(([k, l]) => `<button data-cur="${k}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('')}</span></div><b class="money">${M(r.total)}</b>
      <span class="sim-d ${Math.abs(d) < 0.5 ? '' : d < 0 ? 'neg' : 'pos'}">${Math.abs(d) < 0.5 ? 'igual a hoje' : signed((x) => M(x), d)}${r.meta !== null ? ` <span class="gll">· ${pct(r.meta)} da meta</span>` : ''}</span></div>`
      + row('Seu Bitcoin', r.btc, base.btc)
      + (r.plPct !== null ? row('Lucro na carteira', r.pl, base.pl, signed(pct, r.plPct), true) : '');
    $$('#sim-out .sim-cur button', el).forEach((b) => (b.onclick = () => { cur = b.dataset.cur; draw(); }));
  };
  // Onde investir: today's real values and the saved Alocação alvo (splitNew); only shows numbers
  const ii = $('#sim-inv', el), t = DB.settings.targets, tsum = CLASSES.reduce((a, c) => a + num(t[c.k]), 0); liveFormat(ii);
  const DOT = { fiis: 'var(--g-c1)', crypto: 'var(--g-c2)', rf: 'var(--g-c3)', acoes: 'var(--g-c4)', stocks: 'var(--g-c5)' };
  let icur = 'GBP';
  const rate = (c) => (c === 'GBP' ? num(p.gbpbrl) : 1) || 1, IM = (vBRL) => (icur === 'GBP' ? gbp(vBRL / rate('GBP'), 0) : brl(vBRL, 0));
  const p1 = (x) => (x * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
  const drawSplit = () => {
    $('#inv-cur', el).innerHTML = [['GBP', '£'], ['BRL', 'R$']].map(([k, l]) => `<button data-c="${k}" class="${k === icur ? 'on' : ''}">${l}</button>`).join('');
    $$('#inv-cur button', el).forEach((b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const x = parsePT(ii.value); if (x > 0 && b.dataset.c !== icur) ii.value = fmtN((x * rate(icur)) / rate(b.dataset.c), 0); icur = b.dataset.c; drawSplit(); }));
    const x = (parsePT(ii.value) || 0) * rate(icur), inv = CLASSES.reduce((a, c) => a + num(base.v[c.k]), 0), sp = splitNew(base.v, t, x);
    const allSame = CLASSES.every((c) => Math.abs(num(t[c.k]) - num(t[CLASSES[0].k])) < 1e-9);
    const alvo = `sua Alocação alvo${allSame ? ` (${(num(t[CLASSES[0].k]) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% cada)` : ''}`;
    const note = Math.abs(tsum - 1) > 1e-6 ? '<div class="sim-note neg">Sua Alocação alvo não soma 100%. Ajuste em Ajustes.</div>'
      : `<div class="sim-note">O dinheiro vai primeiro para o que está mais longe da ${alvo}. Nada é vendido.</div>`;
    if (!(x > 0)) { $('#sim-split', el).innerHTML = note; return; }
    const get = CLASSES.filter((c) => sp[c.k] > 0.5), none = CLASSES.filter((c) => !(sp[c.k] > 0.5));
    $('#sim-split', el).innerHTML = `<div class="sim-ih">Coloque em</div>`
      + get.map((c) => `<div class="sim-sp"><span class="gdot" style="background:${DOT[c.k]}"></span><span class="sim-spn">${c.n}<small>${p1(num(base.v[c.k]) / (inv || 1))} → ${p1((num(base.v[c.k]) + sp[c.k]) / (inv + x))}</small></span><b class="money">${IM(sp[c.k])}</b></div>`).join('')
      + (none.length ? `<div class="sim-none">Nada desta vez: ${none.map((c) => c.n).join(', ')}</div>` : '') + note;
  };
  const show = () => { $$('#sim-tabs button', el).forEach((b) => b.classList.toggle('on', b.dataset.t === SIMTAB));
    $('#tab-btc', el).hidden = SIMTAB !== 'btc'; $('#tab-inv', el).hidden = SIMTAB !== 'inv'; $('#sim-reset', el).textContent = SIMTAB === 'btc' ? 'Voltar a hoje' : 'Limpar'; };
  $$('#sim-tabs button', el).forEach((b) => (b.onclick = () => { SIMTAB = b.dataset.t; show(); }));
  ii.addEventListener('input', drawSplit);
  bi.addEventListener('input', draw);
  $('#sim-reset', el).onclick = () => { if (SIMTAB === 'btc') { bi.value = ''; draw(); } else { ii.value = ''; drawSplit(); } };
  $('#sim-close', el).onclick = closeSheet;
  show(); draw(); drawSplit();
}
function viewCur() { try { const c = localStorage.getItem('rumo.cur'); return c === 'GBP' || c === 'USD' ? c : 'BRL'; } catch { return 'BRL'; } }
function CM(vBRL, dec = 2) { const c = viewCur(); return c === 'GBP' ? gbp(vBRL / (DB.prices.gbpbrl || 1), dec) : c === 'USD' ? usd(vBRL / (DB.prices.usdbrl || 1), dec) : brl(vBRL, dec); }
// profit/loss: the % in a tinted pill, the value beside it in quiet text, so the two never read as one number
const plLine = (pl, pctV) => `<span class="plx"><span class="plp ${pl < 0 ? 'dn' : 'up'}">${pl < 0 ? '▼' : '▲'} ${pct(Math.abs(pctV))}</span><span class="plv money">${signed((v) => CM(v), pl)}</span></span>`;
function editBasis(k) {
  const c = DB.crypto, st = (c.basis || {})[k], cs = cryptoSummary(), co = cs.coins.find((x) => x.k === k), name = (COINMETA[k] || [k])[0];
  // coins held at the end of a day = today's total minus what was logged after that day
  const qtyAt = (d) => (co ? co.units : 0) - c.log.filter((x) => x.coin === k && (x.date || '') > d).reduce((t, x) => t + (x.op === 'Sold' ? -1 : 1) * num(x.qty), 0);
  const fromLog = k === 'BTC' && !st && co?.pl;
  openSheet(`<h3>Preço médio · ${esc(name)}</h3>
    <p class="small muted" style="margin:-4px 0 10px">${fromLog ? `Hoje o preço médio do Bitcoin vem das suas compras no registro: <b>${usd(co.pl.avg)}</b>. Só preencha aqui se quiser trocar pelo preço da corretora.<br><br>` : ''}Copie o <b>preço médio</b> da corretora (Coinbase → ${k} → Average cost) e <b>quantas moedas você tinha</b> nesse dia. O que você lançar depois (compras, vendas, recebidos) entra na conta sozinho.</p>
    <div class="field"><label>Preço médio (US$)</label><input id="b-avg" class="pt" inputmode="decimal" value="${st ? fmtN(st.avg, 2) : ''}"></div>
    <div class="field"><label>Data</label><input type="date" id="b-d" value="${st ? st.d : today()}"></div>
    <div class="field"><label>Moedas nesse dia<small>${k} · no fim do dia</small></label><input id="b-q" class="pt" inputmode="decimal" value="${fmtN(st ? st.qty : qtyAt(today()), 8)}"></div>
    <button class="btn primary block" id="b-save">Salvar</button>
    ${st ? '<button class="btn danger block" id="b-del">Remover preço médio</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    let typed = !!st; $('#b-q', el).addEventListener('input', () => (typed = true));
    $('#b-d', el).onchange = () => { if (!typed) $('#b-q', el).value = fmtN(qtyAt($('#b-d', el).value || today()), 8); };
    $('#b-save', el).onclick = async () => { const avg = parsePT($('#b-avg', el).value), q = parsePT($('#b-q', el).value), d = $('#b-d', el).value || today();
      if (!(avg > 0) || !(q > 0)) return toast('Digite o preço médio e a quantidade');
      (c.basis ||= {})[k] = { avg, qty: q, d, ids: c.log.filter((x) => x.coin === k && x.date === d).map((x) => x.id) }; await save(); closeSheet(); render(); doneTick(); };
    $('#b-del', el) && ($('#b-del', el).onclick = async () => { delete c.basis[k]; await save(); closeSheet(); render(); });
  });
}
function editOp(id, ro) {   // ro: view only (Cripto tab) — changes go through Novo registro
  editOpForm(id);
  if (!ro) return; const sh = $('#sheet'); if (!sh) return;
  $('h3', sh).textContent = 'Operação';
  $$('input, select', sh).forEach((i) => (i.disabled = true)); ['#o-save', '#o-del'].forEach((k) => $(k, sh)?.classList.add('hidden'));
  const n = document.createElement('div'); n.innerHTML = `<p class="small muted" style="margin:6px 0 10px">Para mudar ou apagar: <b>Registrar → Novo registro</b> → Desfazer (últimos 7 dias) ou <b>Corrigir um ativo</b>.</p><button class="btn block" id="o-fix">Corrigir esta operação</button>`;
  const cancel = [...$$('button', sh)].find((b) => /Cancelar|Fechar/.test(b.textContent)); sh.insertBefore(n, cancel || null);
  $('#o-fix', sh).onclick = () => editOpForm(id);
}
function editOpForm(id) {
  const c = DB.crypto, x = id ? c.log.find((o) => o.id === id) : { id: uid(), name: c.people[0], op: 'Buy', date: new Date().toISOString().slice(0, 10), coin: 'BTC', qty: null, value: null, price: DB.prices.BTC || null };
  openSheet(`<h3>${id ? 'Editar operação' : 'Nova operação'}</h3>
    <div class="field"><label>Quem</label><select id="o-name">${c.people.map((w) => `<option ${w === x.name ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></div>
    <div class="field"><label>Operação</label><select id="o-op">${[['Buy', 'Compra'], ['Sold', 'Venda'], ['Received', 'Recebido']].map(([v, l]) => `<option value="${v}" ${v === x.op ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Data</label><input type="date" id="o-date" value="${x.date || ''}"></div>
    <div class="field"><label>Cripto</label><select id="o-coin">${COINS.map((co) => `<option ${co.k === x.coin ? 'selected' : ''}>${co.k}</option>`).join('')}</select></div>
    <div class="field"><label>Quantidade<small id="o-have"></small></label><input id="o-qty" class="pt" inputmode="decimal" value="${fmtN(x.qty, 8)}"></div>
    <button class="btn block hidden" id="o-all" style="margin:-4px 0 10px">Vender tudo</button>
    <div class="field o-paid"><label id="o-val-l">Valor pago (US$)<small>com taxas</small></label><input id="o-val" class="pt" inputmode="decimal" value="${fmtN(x.value, 2)}"></div>
    <div class="field o-paid"><label>Preço da moeda (US$)</label><input id="o-price" class="pt" inputmode="decimal" value="${fmtN(x.price, 2)}"></div>
    <p class="small muted hidden" id="o-rec-note" style="margin:2px 0 12px">Recebido (staking, recompensa, presente) entra sem custo: aumenta suas moedas, não muda o preço médio e conta como lucro.</p>
    <button class="btn primary block" id="o-save">Salvar</button>
    ${id ? '<button class="btn danger block" id="o-del">Apagar</button>' : ''}
    <button class="btn block" onclick="closeSheet()">Cancelar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    // how much this person holds of the coin right now (ignoring the operation being edited)
    const holding = () => {
      const who = $('#o-name', el).value, coin = $('#o-coin', el).value;
      const saved = c.log; c.log = saved.filter((q) => q.id !== x.id);
      try { return Math.max(0, cryptoSummary().coins.find((q) => q.k === coin).net[who] || 0); } finally { c.log = saved; }
    };
    const sync = () => {
      const sell = $('#o-op', el).value === 'Sold', rec = $('#o-op', el).value === 'Received', h = holding(), coin = $('#o-coin', el).value;
      $$('.o-paid', el).forEach((f) => f.classList.toggle('hidden', rec)); $('#o-rec-note', el).classList.toggle('hidden', !rec);
      $('#o-all', el).classList.toggle('hidden', !sell || h <= 0);
      $('#o-have', el).textContent = sell ? `você tem ${fmtN(h, 8) || '0'} ${coin}` : '';
      $('#o-val-l', el).firstChild.textContent = sell ? 'Valor recebido (US$)' : 'Valor pago (US$)';
      $('#o-price', el).value = $('#o-price', el).value || fmtN(DB.prices[coin], 2);
    };
    const autoVal = () => { const q = parsePT($('#o-qty', el).value), pr = parsePT($('#o-price', el).value); if (q && pr && !$('#o-val', el).dataset.typed) $('#o-val', el).value = fmtN(q * pr, 2); };
    $('#o-val', el).addEventListener('input', () => ($('#o-val', el).dataset.typed = '1'));
    if (x.value) $('#o-val', el).dataset.typed = '1';
    ['#o-op', '#o-name'].forEach((k) => ($(k, el).onchange = sync));
    $('#o-coin', el).onchange = () => { $('#o-price', el).value = fmtN(DB.prices[$('#o-coin', el).value], 2); sync(); autoVal(); };
    $('#o-qty', el).addEventListener('input', autoVal); $('#o-price', el).addEventListener('input', autoVal);
    $('#o-all', el).onclick = () => { $('#o-qty', el).value = fmtN(holding(), 8); autoVal(); };
    sync();
    $('#o-save', el).onclick = async () => {
      const o = { id: x.id, name: $('#o-name', el).value, op: $('#o-op', el).value, date: $('#o-date', el).value, coin: $('#o-coin', el).value,
        qty: parsePT($('#o-qty', el).value), value: parsePT($('#o-val', el).value), price: parsePT($('#o-price', el).value) };
      if (o.op === 'Sold' && $('#o-qty', el).value === fmtN(holding(), 8)) o.qty = holding(); // "Vender tudo": use the exact amount, not the rounded one shown
      if (o.op === 'Sold' && o.qty > holding() * 1.000001 + 1e-12) return toast(`Você só tem ${fmtN(holding(), 8)} ${o.coin}`);
      if (!(o.qty > 0)) return toast('Informe a quantidade (maior que zero)'); if (num(o.value) < 0 || num(o.price) < 0) return toast('Valor e preço não podem ser negativos');
      if (o.op === 'Received') { o.value = 0; o.price = num(DB.prices[o.coin]) || null; }   // no cost; price kept only as a note of the day
      const i = c.log.findIndex((q) => q.id === o.id); if (i > -1) c.log[i] = o; else c.log.push(o);
      c.log.sort((a, b) => (a.date || '').localeCompare(b.date || '')); await save(); closeSheet(); render();
    };
    if (id) $('#o-del', el).onclick = async () => {
      // a purchase made through Mover / Aporte / "O que aconteceu?" also moved money: delete the whole thing, so the account gets its money back
      const mv = (DB.mvLog || []).find((e) => e.opId === id), ap = (DB.apLog || []).find((e) => e.opId === id), ev = (DB.evLog || []).find((e) => e.opId === id);
      if (mv || ap || ev) {
        const what = mv ? `a movimentação ${mvTxt(mv)}` : ap ? `o aporte de ${apTxt(ap)}` : `"${ev.text}"`;   // plain text: ask() shows it as text
        if (!(await ask(`Esta compra foi registrada junto com ${what}.\n\nApagar tudo? O dinheiro volta para a conta de onde saiu.`, { yes: 'Sim, apagar tudo', danger: true }))) return;
        if (mv) { mvApply(mv, -1); DB.mvLog = DB.mvLog.filter((e) => e.id !== mv.id); }
        if (ap) dropAp(ap.id);
        if (ev) undoEvent(ev.id);
        c.log = c.log.filter((q) => q.id !== id); await save(); closeSheet(); render(); toast('Apagado — saldos de volta ao que eram'); return;
      }
      if (!(await ask('Apagar esta operação?', { yes: 'Sim, apagar', danger: true }))) return; c.log = c.log.filter((q) => q.id !== id); await save(); closeSheet(); render(); };
  });
}

/* ----- Ajustes ----- */
function keyBadge(prov) {
  const st = DB.settings.keyStatus?.[prov], has = !!DB.settings.keys?.[prov];
  if (!has) return '<div class="kst none">— sem chave</div>';
  if (!st) return '<div class="kst none">• ainda não testada</div>';
  return `<div class="kst ${st.ok ? 'ok' : 'bad'}">${st.ok ? '✓ Funcionando' : '✗ Não funcionou'} · ${esc(st.msg)} · ${fmtDate(st.at)}</div>`;
}
const ICO = {   // small line icons for the settings rows
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>', plus: '<path d="M12 5v14M5 12h14"/>', trend: '<path d="M4 18 10 12l4 4 6-8"/>',
  pie: '<path d="M12 3v9l7 4"/><circle cx="12" cy="12" r="9"/>', down: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>', up: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 4v16"/>', plug: '<path d="M7 7h10v10H7z"/><path d="M3 12h4M17 12h4M12 3v4M12 17v4"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M9.5 8h3.5a2 2 0 0 1 0 4H9.5zm0 4h4a2 2 0 0 1 0 4h-4zM9.5 6v12"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  face: '<path d="M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M8 20H6a2 2 0 0 1-2-2v-2M16 20h2a2 2 0 0 0 2-2v-2M9 10v1M15 10v1M10 15c1 .7 3 .7 4 0"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2"/>', pin: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>', sync: '<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6z"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
};
// space this app uses on the phone. Safari allows about 5 MB; counted as 2 bytes per character to stay on the safe side
const STORE_LIMIT = 5 * 1024 * 1024;
function storeUse() { let c = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('rumo')) c += k.length + (localStorage.getItem(k) || '').length; } } catch {} const b = c * 2; return { b, p: b / STORE_LIMIT }; }
const mbTxt = (b) => { const m = b / 1048576, d = m < 1 ? 2 : 1; return m.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' MB'; };
// price of one asset over the days the app kept its detail (about 60), from the daily records
function assetSpark(id, now) {
  const pts = (DB.daily || []).filter((x) => x.a && x.a[id] && x.a[id][0] > 0).map((x) => ({ d: x.d, v: x.a[id][0] }));
  if (now > 0) pts.push({ d: today(), v: now }); if (pts.length < 3) return '';
  const W = 300, H = 56, vs = pts.map((p) => p.v), mn = Math.min(...vs), mx = Math.max(...vs), sp = mx - mn || 1;
  const d = 'M' + pts.map((p, i) => `${((i / (pts.length - 1)) * W).toFixed(1)} ${(H - 4 - ((p.v - mn) / sp) * (H - 8)).toFixed(1)}`).join(' L'), ch = vs[vs.length - 1] / vs[0] - 1;
  return `<div class="aspark"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d} L${W} ${H} L0 ${H} Z" fill="url(#asg)"/><path d="${d}" fill="none" stroke="var(--g-acc1)" stroke-width="1.8" vector-effect="non-scaling-stroke"/><defs><linearGradient id="asg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--g-acc2)" stop-opacity=".35"/><stop offset="1" stop-color="var(--g-acc2)" stop-opacity="0"/></linearGradient></defs></svg>
    <div class="asl"><span>${dmy(pts[0].d).slice(0, 5)}</span><span class="${ch < 0 ? 'neg' : 'pos'}">${signed(pct, ch)} em ${pts.length} dias</span><span>hoje</span></div></div>`;
}
const srow = (id, ico, bg, title, sub, right = '', cls = '') => `<div class="srow click ${cls}" id="${id}"><span class="sic" style="background:${bg}"><svg viewBox="0 0 24 24">${ICO[ico]}</svg></span>
  <span class="srt"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span>${right}<span class="schev">›</span></div>`;
const stog = (id, ico, bg, title, on, sub = '') => `<div class="srow click" id="${id}"><span class="sic" style="background:${bg}"><svg viewBox="0 0 24 24">${ICO[ico]}</svg></span>
  <span class="srt"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span><span class="stog ${on ? 'on' : ''}"></span></div>`;
function bindSettingInputs(root, after) {   // numbers typed in a settings sheet
  const c = DB.crypto;
  $$('input[data-k]', root).forEach((inp) => { liveFormat(inp); let last = inp.value, tm = 0;
    const commit = async () => { clearTimeout(tm); if (inp.value === last) return; last = inp.value;
    const parts = inp.dataset.k.split('.'); const v = parsePT(inp.value) ?? 0;
    if (parts[0] === 's') DB.settings[parts[1]] = parts[1] === 'retornoAnual' ? v / 100 : v;
    else if (parts[0] === 't') DB.settings.targets[parts[1]] = v / 100;
    else if (parts[0] === 'pre') { (c.pre[parts[1]] ||= {})[parts.slice(2).join('.')] = v; }
    else if (parts[0] === 'fee') c.fees[parts[1]] = v;
    await save(); after && after(); };
    inp.addEventListener('change', commit); inp.addEventListener('blur', commit);
    inp.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(commit, 600); });   // also saves while you type, so nothing is lost
  });
}
function keysSheet() {
  const s = DB.settings;
  openSheet(`<h3>Fontes de preço</h3><div class="small muted" style="margin-bottom:8px">Grátis. Ficam guardadas criptografadas neste aparelho e entram no backup.</div>
     <div class="field"><label>Google Sheets<small>link da sua planilha (Compartilhar → qualquer pessoa com o link)</small></label><input id="k-sheet" value="${esc(s.keys?.sheet || '')}" autocomplete="off" style="text-align:left" placeholder="https://docs.google.com/…"></div>
     ${keyBadge('sheet')}
     <div class="field"><label>brapi.dev (B3 ações)<small>brapi.dev → criar conta → copiar token</small></label><input id="k-brapi" value="${esc(s.keys?.brapi || '')}" autocomplete="off" style="text-align:left"></div>
     ${keyBadge('brapi')}
     ${(() => { const u = s.brapiUse; return u && u.m === ym() ? `<div class="small muted" style="margin:-4px 0 10px">Uso este mês: <b>${nf0.format(u.n)}</b> de 15.000 · hoje ${nf0.format(u.d === today() ? u.dn : 0)}</div>` : ''; })()}
     <div class="field"><label>Finnhub (EUA)<small>finnhub.io → Get free API key</small></label><input id="k-finn" value="${esc(s.keys?.finnhub || '')}" autocomplete="off" style="text-align:left"></div>
     ${keyBadge('finnhub')}
     ${s.keys?.alpha || (DB.assets || []).some((a) => a.market === 'EU') ? `<div class="field"><label>Alpha Vantage (opcional)<small>alphavantage.co → Get free API key</small></label><input id="k-alpha" value="${esc(s.keys?.alpha || '')}" autocomplete="off" style="text-align:left"></div>
     ${keyBadge('alpha')}` : ''}
     <div class="small muted" style="margin:6px 0 10px">Planilha: coluna E com <b>GOOGLEFINANCE(…; "closeyest")</b> dá o fechamento anterior para o "hoje".</div>
     <button class="btn primary block" id="k-test">Testar chaves</button>
     <button class="btn block" onclick="closeSheet()">Fechar</button>`, (el) => {
    const set = (id, k) => ($(id, el).onchange = async (e) => { DB.settings.keys[k] = e.target.value.trim(); delete DB.settings.keyStatus[k]; await save(); });
    set('#k-sheet', 'sheet'); set('#k-brapi', 'brapi'); set('#k-finn', 'finnhub'); $('#k-alpha', el) && set('#k-alpha', 'alpha');
    $('#k-test', el).onclick = async () => {
      const K = DB.settings.keys; K.brapi = $('#k-brapi', el).value.trim(); K.finnhub = $('#k-finn', el).value.trim(); if ($('#k-alpha', el)) K.alpha = $('#k-alpha', el).value.trim(); K.sheet = $('#k-sheet', el).value.trim();
      toast('Testando…'); for (const k in LASTERR) delete LASTERR[k];
      const sh = K.sheet ? await sheetQuotes(['HGLG11'], K.sheet) : null;
      if (sh) await setKeyStatus('sheet', (sheetQuotes.count || 0) > 0, `${sheetQuotes.count} tickers com preço${sh.HGLG11 ? ' · HGLG11 R$ ' + nf2.format(sh.HGLG11) : ''}`);
      const [b, f, a] = await Promise.all([K.brapi ? brapiQuotes(['PETR4'], K.brapi) : null, K.finnhub ? finnhubQuotes(['AAPL'], K.finnhub) : null, K.alpha ? alphaQuotes(['TSCO.LON'], K.alpha) : null]);
      if (b) await setKeyStatus('brapi', !!b.PETR4, 'PETR4 R$ ' + nf2.format(b.PETR4 || 0));
      if (f) await setKeyStatus('finnhub', !!f.AAPL, 'AAPL US$ ' + nf2.format(f.AAPL || 0));
      if (a) await setKeyStatus('alpha', !!a['TSCO.LON'], 'TSCO.LON ' + nf2.format(a['TSCO.LON'] || 0) + 'p');
      await save(); render(); keysSheet(); toast('Teste concluído');
    };
  });
}
function vAjustes() {
  const s = DB.settings, c = DB.crypto, meta = getMeta();
  const tsum = CLASSES.reduce((a, k) => a + num(s.targets[k.k]), 0);
  const allT = CLASSES.every((k) => Math.abs(num(s.targets[k.k]) - num(s.targets[CLASSES[0].k])) < 1e-9);
  const bOld = !s.lastBackup || Date.now() - new Date(s.lastBackup) > 30 * 864e5;
  const ks = ['sheet', 'brapi', 'finnhub', 'alpha'].filter((k) => s.keys?.[k]), kOk = ks.filter((k) => s.keyStatus?.[k]?.ok).length, kBad = ks.filter((k) => s.keyStatus?.[k] && !s.keyStatus[k].ok).length;
  const thN = { auto: 'Automático', light: 'Claro', dark: 'Escuro' }[getTheme()] || 'Automático';
  $('#view').innerHTML = `<div class="sets">
   <div class="ssec">Metas</div><div class="sgrp">
     ${srow('a-meta', 'target', '#2563EB', 'Meta de patrimônio', '', `<span class="srv">${brl(s.meta)}</span>`)}
     ${srow('a-plan', 'plus', '#0EA5A4', 'Aporte planejado', '', `<span class="srv">${gbp(s.aportePlanGBP)}/mês</span>`)}
     ${srow('a-ret', 'trend', '#8B5CF6', 'Retorno esperado', '', `<span class="srv">${pct(s.retornoAnual)} a.a.</span>`)}
     ${srow('a-base', 'trend', '#0F766E', 'Moeda base', 'rendimentos e resultados são medidos nela', `<span class="srv">${BASE() === 'GBP' ? '£ Libra' : 'R$ Real'}</span>`)}
     ${srow('a-tgt', 'pie', '#F59E0B', 'Alocação alvo', allT ? pct(num(s.targets[CLASSES[0].k])) + ' em cada classe' : CLASSES.map((k) => k.n + ' ' + pct(num(s.targets[k.k]))).join(' · '), Math.abs(tsum - 1) > 1e-6 ? '<span class="sbad w">soma ≠ 100%</span>' : '')}
   </div>
   <div class="ssec">Seus dados</div><div class="sgrp">
     ${srow('a-export', 'down', '#16A34A', 'Fazer backup', s.lastBackup ? 'último: ' + fmtDate(s.lastBackup) : 'arquivo criptografado', bOld ? `<span class="sbad w">${s.lastBackup ? 'há +30 dias' : 'nunca feito'}</span>` : '<span class="sbad ok">em dia</span>')}
     ${srow('a-import', 'up', '#475569', 'Importar backup', 'substitui os dados deste aparelho')}
     ${srow('a-excel', 'grid', '#15803D', 'Exportar Excel', 'cópia legível, não criptografada')}
     ${srow('a-layout', 'grid', '#475569', 'Organizar páginas', 'mudar a ordem dos cartões')}
     ${(() => { const u = storeUse(); return srow('a-space', 'pie', '#475569', 'Espaço usado', `${mbTxt(u.b)} de 5 MB<span class="spbar"><i class="${u.p >= 0.7 ? 'hi' : ''}" style="width:${Math.max(1, Math.min(100, u.p * 100)).toFixed(1)}%"></i></span>`, `<span class="srv">${Math.round(u.p * 100)}%</span>`); })()}
   </div>
   <div class="ssec">Preços</div><div class="sgrp">
     ${srow('a-keys', 'plug', '#0284C7', 'Fontes de preço', ks.length ? ks.map((k) => ({ sheet: 'Google Sheets', brapi: 'brapi', finnhub: 'Finnhub', alpha: 'Alpha Vantage' })[k]).join(' · ') : 'nenhuma configurada', ks.length ? `<span class="sbad ${kBad ? 'w' : 'ok'}">${kBad ? kBad + ' com erro' : kOk + ' ✓'}</span>` : '')}
     ${srow('a-crypto', 'coin', '#F97316', 'Cripto', 'pessoas e saldos de antes do registro')}
   </div>
   <div class="ssec">Segurança</div><div class="sgrp">
     ${stog('a-pinT', 'lock', '#334155', 'Pedir PIN ao abrir', !meta?.open, meta?.open ? 'desligado — qualquer pessoa com o iPhone desbloqueado vê o app' : 'trava sozinho após 2 min fora da tela')}
     ${!meta?.open ? stog('a-face', 'face', '#334155', 'Face ID', !!meta?.face) + srow('a-pin', 'pin', '#334155', 'Trocar PIN', '') : ''}
     ${srow('a-rec', 'key', '#334155', 'Código de recuperação', 'gerar um novo (se esquecer o PIN)')}
   </div>
   <div class="ssec">App</div><div class="sgrp">
     ${srow('a-theme', 'moon', '#4F46E5', 'Tema', '', `<span class="srv">${thN}</span>`)}
     ${srow('a-study', 'trend', '#B8860B', 'Explicar cálculos', 'toque em qualquer % sublinhado para ver a conta', `<span class="srv">${studyOn() ? 'Ligado' : 'Desligado'}</span>`)}
     ${srow('a-update', 'sync', '#2563EB', 'Buscar atualização', 'versão ' + APP_VERSION)}
     ${srow('a-priv', 'shield', '#475569', 'Privacidade', 'seus dados nunca saem do iPhone')}
   </div>
   <div class="sgrp" style="margin-top:14px">${srow('a-wipe', 'trash', '#B91C1C', 'Apagar todos os dados', '', '', 'sdanger')}</div>
  </div>`;
  const one = (title, key, val, note) => openSheet(`<h3>${title}</h3>${fieldRow(title, key, val, note)}<button class="btn primary block" onclick="closeSheet()" style="margin-top:12px">Pronto</button>`, (el) => { bindSettingInputs(el, render); setTimeout(() => $('input', el)?.focus(), 250); });
  $('#a-meta').onclick = () => one('Meta de patrimônio (R$)', 's.meta', s.meta);
  $('#a-plan').onclick = () => one('Aporte mensal planejado (£)', 's.aportePlanGBP', s.aportePlanGBP, 'usado nas projeções da meta');
  $('#a-ret').onclick = () => one('Retorno anual esperado (%)', 's.retornoAnual', Math.round(s.retornoAnual * 1000) / 10, 'usado no cenário da meta');
  $('#a-tgt').onclick = () => { const draw = () => openSheet(`<h3>Alocação alvo (%)</h3>${CLASSES.map((k) => fieldRow(k.n, 't.' + k.k, Math.round(num(DB.settings.targets[k.k]) * 1000) / 10)).join('')}
      <div class="small" id="t-sum" style="margin:8px 0"></div><button class="btn primary block" onclick="closeSheet()">Pronto</button>`, (el) => { const upd = () => { const t = CLASSES.reduce((a, k) => a + num(DB.settings.targets[k.k]), 0); $('#t-sum', el).innerHTML = `<span class="${Math.abs(t - 1) > 1e-6 ? 'neg' : 'pos'}">Soma: ${pct(t)} ${Math.abs(t - 1) > 1e-6 ? '— precisa somar 100%' : '✓'}</span>`; }; upd(); bindSettingInputs(el, () => { upd(); render(); }); }); draw(); };
  $('#a-keys').onclick = keysSheet;
  $('#a-crypto').onclick = () => openSheet(`<h3>Cripto — saldos de antes do registro</h3>
      <div class="field"><label>Pessoas<small>separe por vírgula</small></label><input id="a-people" value="${esc(c.people.join(', '))}" style="text-align:left"></div>
      ${COINS.map((co) => c.people.map((w) => fieldRow(`${co.k} — ${esc(w)}`, `pre.${co.k}.${w}`, c.pre?.[co.k]?.[w] ?? 0)).join('') + fieldRow(`${co.k} — taxas de transferência`, `fee.${co.k}`, c.fees?.[co.k] ?? 0)).join('')}
      <button class="btn primary block" onclick="closeSheet()" style="margin-top:10px">Pronto</button>`, (el) => {
      bindSettingInputs(el, render);
      $('#a-people', el).onchange = async (e) => { const ps = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); if (ps.length) { c.people = ps; await save(); render(); $('#a-crypto').click(); } };
    });
  $('#a-export').onclick = exportBackup;
  $('#a-excel').onclick = exportExcel;
  $('#a-layout') && ($('#a-layout').onclick = () => openLayout());
  $('#a-space').onclick = () => { const u = storeUse(); toast(`${mbTxt(u.b)} de cerca de 5 MB que o iPhone libera para o app (${Math.round(u.p * 100)}%). Cresce uns 0,4 MB por ano — o app avisa no Painel ao chegar em 70%.`, 7000); };
  $('#a-import').onclick = () => pickImport(false);
  $('#a-update').onclick = forceUpdate;
  $('#a-study').onclick = async () => { DB.settings.study = !studyOn(); await save(); render(); toast(studyOn() ? 'Toque em qualquer % sublinhado para ver como é calculado' : 'Explicações desligadas', 4000); };
  $('#a-base').onclick = () => openSheet(`<h3>Moeda base</h3><p class="small muted" style="margin:-4px 0 12px">Escolha a moeda em que você vai gastar esse dinheiro. Todos os rendimentos, resultados do mês e do ano são calculados nela, contando a variação do câmbio. Seus valores não mudam — só a forma de medir. Dá para trocar quando quiser.</p>${[['BRL', 'R$ Real (vida no Brasil)'], ['GBP', '£ Libra (vida no Reino Unido)']].map(([v, l]) => `<button class="btn block ${BASE() === v ? 'primary' : ''}" data-base="${v}">${l}</button>`).join('')}<button class="btn block" onclick="closeSheet()">Fechar</button>`, (el) => $$('[data-base]', el).forEach((b) => (b.onclick = async () => { DB.settings.base = b.dataset.base; await save(); closeSheet(); render(); doneTick(); })));
  $('#a-theme').onclick = () => openSheet(`<h3>Tema</h3>${[['auto', 'Automático (igual ao iPhone)'], ['light', 'Claro'], ['dark', 'Escuro']].map(([v, l]) => `<button class="btn block ${getTheme() === v ? 'primary' : ''}" data-th="${v}">${l}</button>`).join('')}`, (el) => $$('[data-th]', el).forEach((b) => (b.onclick = () => { try { localStorage.setItem('rumo.theme', b.dataset.th); } catch {} applyTheme(); closeSheet(); render(); })));
  $('#a-priv').onclick = () => openSheet(`<h3>Privacidade</h3><div class="small" style="line-height:1.6">
     • Nenhum dado seu sai do aparelho. Ficam guardados criptografados (AES-256) com o seu PIN.<br>
     • A internet só é usada para buscar preços: CoinGecko (cripto), AwesomeAPI, Coinbase, Frankfurter/BCE e open.er-api (câmbio), Google Sheets, brapi, Finnhub e Alpha Vantage (ações e FIIs). Eles recebem apenas os tickers, nunca quantidades ou valores.<br>
     • ${getMeta()?.open ? 'O app está sem PIN (abre direto).' : 'O app trava sozinho após 2 minutos fora da tela.'}<br>
     • Face ID usa uma chave de acesso (passkey) do iPhone.<br>
     • O backup é um arquivo criptografado com senha. O Excel NÃO é criptografado.</div><button class="btn block" onclick="closeSheet()" style="margin-top:12px">Fechar</button>`);
  $('#a-pinT').onclick = async () => {
    if (getMeta()?.open) return showLock('setup');
    if (!(await ask('Abrir o app sem PIN?\n\nQualquer pessoa com o seu iPhone desbloqueado poderá ver seus investimentos. Você pode voltar a pedir PIN aqui quando quiser.'))) return;
    const m = getMeta(); m.open = b64(DKRAW); m.face = null; setMeta(m); render(); toast('🔓 O app agora abre sem PIN');
  };
  $('#a-pin') && ($('#a-pin').onclick = () => showLock('setup'));
  $('#a-face') && ($('#a-face').onclick = async () => {
    const m = getMeta();
    if (m.face) { if (!(await ask('Desativar o Face ID? O app volta a pedir só o PIN.'))) return; m.face = null; setMeta(m); render(); return toast('Face ID desativado'); }
    try { await enableFaceID(); render(); toast('✓ Face ID ativado — o PIN continua valendo como reserva'); }
    catch (e) {
      console.warn(e);
      if (e.name === 'NotAllowedError') return toast('Cancelado');
      toast(e.message === 'noprf' || e.message === 'unsupported' ? 'Este aparelho/navegador não suporta Face ID para apps web (precisa iOS 18 ou mais novo)' : 'Não foi possível ativar o Face ID', 4500);
    }
  });
  $('#a-rec').onclick = async () => {
    if (!(await ask('Gerar um novo código? O código antigo deixa de funcionar.'))) return;
    const code = newRecoveryCode(), m = getMeta(); m.rec = await wrapWithSecret(code.replace(/-/g, '')); setMeta(m); showRecovery(code);
  };
  $('#a-wipe').onclick = async () => {
    if (!(await ask('Isso apaga TODOS os dados deste aparelho. Você tem um backup?', { yes: 'Sim, apagar', danger: true }))) return;
    if (!(await ask('Tem certeza? Não dá para desfazer.', { yes: 'Sim, apagar', danger: true }))) return;
    localStorage.removeItem(K_DATA); localStorage.removeItem(K_META); DB = null; KEY = null; location.hash = ''; location.reload();
  };
}

/* ---------------- theme ---------------- */
function getTheme() { try { return localStorage.getItem('rumo.theme') || 'auto'; } catch { return 'auto'; } }
function applyTheme() {
  const t = getTheme(), dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#0B1F3A');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { applyTheme(); if (DB) render(); });

/* ---------------- Excel export (readable copy, NOT encrypted) ---------------- */
function loadScript(src) { return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = bad; document.head.appendChild(s); }); }
async function exportExcel() {
  if (!(await ask('O arquivo Excel NÃO é criptografado — qualquer pessoa com o arquivo consegue ler. Continuar?'))) return;
  try { if (!window.XLSX) await loadScript('xlsx.mini.min.js'); } catch { return toast('Não consegui carregar o gerador de Excel — tente com internet'); }
  const X = window.XLSX, wb = X.utils.book_new(), H = histLive(), R = returnsData(), P = portfolio(), cs = P.cs;
  const md = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, 1)); };
  const rByM = Object.fromEntries(R.months.map((m) => [m.month, m]));
  const add = (name, rows, widths, fmts = {}) => {
    const ws = X.utils.aoa_to_sheet(rows, { cellDates: true });
    ws['!cols'] = widths.map((w) => ({ wch: w }));
    const rg = X.utils.decode_range(ws['!ref']);
    for (let r = 1; r <= rg.e.r; r++) for (const [c, z] of Object.entries(fmts)) { const ref = X.utils.encode_cell({ r, c: Number(c) }); if (ws[ref]) ws[ref].z = z; }
    X.utils.book_append_sheet(wb, ws, name);
  };
  const BR = '"R$" #,##0.00', GB = '"£" #,##0.00', PC = '0.00%';
  if ((DB.apLog || []).length) add('Aportes', [['Data', 'Aporte (£)', 'GBP/BRL', 'Aporte (R$)', 'Nota'], ...[...DB.apLog].sort((a, b) => a.date.localeCompare(b.date)).map((e) => [new Date(e.date + 'T12:00:00Z'), e.gbp, e.g, Math.round(apBRL(e) * 100) / 100, e.note || ''])], [12, 12, 9, 13, 20], { 0: 'dd/mm/yyyy', 1: GB, 3: BR });
  if ((DB.divLog || []).length) add('Lançamentos div', [['Data', 'Tipo', 'Ticker', 'Valor', 'Moeda', 'Em R$'], ...[...DB.divLog].sort((a, b) => a.date.localeCompare(b.date)).map((e) => [new Date(e.date + 'T12:00:00Z'), DTYPES[e.type].n, e.ticker || '', e.amount, e.cur, Math.round(divInField(e, 'divFII') * 100) / 100])], [12, 10, 10, 12, 7, 12], { 0: 'dd/mm/yyyy', 5: BR });
  if ((DB.daily || []).length) add('Diário', [['Data', 'Patrimônio (R$)', 'GBP/BRL', 'USD/BRL'], ...DB.daily.map((x) => [new Date(x.d + 'T12:00:00Z'), x.v, x.g, x.u])], [12, 18, 10, 10], { 0: 'dd/mm/yyyy', 1: BR });
  add('Histórico', [['Mês', 'Patrimônio (R$)', 'Aporte (£)', 'GBP/BRL', 'Aporte (R$)', 'Div FIIs (R$)', 'Div Ações (R$)', 'Div Stocks (£)', 'Div total (R$)', 'Variação (R$)', `Rendimento sem aporte (${BSYM()})`, `Retorno do mês (em ${BSYM()})`, 'Observação'],
    ...H.map((h, i) => { const prev = H[i - 1], v = prev && typeof prev.pat === 'number' && typeof h.pat === 'number' && ymDiff(prev.month, h.month) === 1 ? h.pat - prev.pat : null, rm = rByM[h.month];
      return [md(h.month), h.pat ?? null, h.aporteGBP ?? null, h.fx ?? null, h.aporteGBP != null && h.fx ? apMonthBRL(h.month, h.fx, h.aporteGBP) : null, h.divFII ?? null, h.divAcoes ?? null, h.divStocks ?? null, divTotal(h), v, rm ? rm.gain : null, rm ? rm.r : null, h.note || null]; })],
    [10, 16, 11, 9, 13, 13, 13, 12, 13, 14, 18, 12, 30], { 0: 'mmm/yyyy', 1: BR, 2: GB, 3: '0.0000', 4: BR, 5: BR, 6: BR, 7: GB, 8: BR, 9: BR, 10: BR, 11: PC });
  const yrs = yearsList(), cell = (y, i) => { const h = H.find((x) => x.month === `${y}-${String(i + 1).padStart(2, '0')}`); return h ? divTotal(h) : null; };
  const dRows = [['Mês', ...yrs.map(Number)], ...MONTHS.map((m, i) => [m, ...yrs.map((y) => cell(y, i))]), ['Total', ...yrs.map((y) => MONTHS.reduce((a, _, i) => a + (cell(y, i) || 0), 0))]];
  add('Dividendos', dRows, [12, ...yrs.map(() => 11)], Object.fromEntries(yrs.map((_, i) => [i + 1, '#,##0.00'])));
  { const BF = BASE() === 'GBP' ? GB : BR;   // how every month was measured, to double-check in a spreadsheet
    add('Cálculos', [['Mês', 'Método', `Início (${BSYM()})`, `Fim (${BSYM()})`, `Aportes − retiradas (${BSYM()})`, `Aportes ponderados pelos dias (${BSYM()})`, `Ganho (${BSYM()})`, 'Resultado', 'Sem câmbio', 'Fórmula'],
      ...R.months.map((m) => [md(m.month), m.method || '', m.start ?? null, m.end ?? null, m.aporte, m.w ?? null, m.gain, m.r, m.rl ?? null, m.daily ? 'Π(1 + (diaᵢ − diaᵢ₋₁ − aportesᵢ) ÷ diaᵢ₋₁) − 1' : '(fim − início − aportes) ÷ (início + aportes ponderados)'])],
      [10, 34, 14, 14, 18, 20, 14, 11, 11, 44], { 0: 'mmm/yyyy', 2: BF, 3: BF, 4: BF, 5: BF, 6: BF, 7: PC, 8: PC }); }
  add('Rentabilidade', [['Ano', 'Meses medidos', `Aportes (${BSYM()})`, `Ganho sem aportes (${BSYM()})`, `Retorno em ${BSYM()} (com câmbio)`], ...R.years.map((y) => [Number(y.year), y.n, y.aporte, y.gain, y.r])], [8, 14, 14, 22, 22], { 2: BASE() === 'GBP' ? GB : BR, 3: BASE() === 'GBP' ? GB : BR, 4: PC });
  add('Carteira hoje', [['Classe', 'Valor (R$)', '% atual', 'Meta %'], ...P.alloc.map((a) => [a.n, a.v, a.cur, a.tgt]), ['Caixa', DB.balances.caixa, null, null], ['Total', P.total, null, null], [],
    ['Preços usados', 'Valor'], ['GBP/BRL', DB.prices.gbpbrl], ['USD/BRL', DB.prices.usdbrl], ...COINS.map((c) => [c.k + ' (US$)', DB.prices[c.k]]), ['Atualizados em', DB.prices.updatedAt ? new Date(DB.prices.updatedAt) : null]],
    [16, 16, 10, 10], { 1: '#,##0.00', 2: PC, 3: PC });
  add('Cripto', [['Data', 'Nome', 'Operação', 'Cripto', 'Quantidade', 'Valor (US$)', 'Preço (US$)'], ...DB.crypto.log.map((x) => [x.date ? new Date(x.date + 'T12:00:00Z') : null, x.name, x.op, x.coin, x.qty, x.value, x.price]), [],
    ['Saldo atual', '', '', 'Moeda', 'Quantidade', 'Valor (US$)', 'Valor (R$)'], ...cs.coins.map((c) => ['', '', '', c.k, c.units, c.valUSD, c.valBRL])],
    [11, 10, 10, 8, 14, 13, 13], { 0: 'dd/mm/yyyy', 4: '0.00000000', 5: '#,##0.00', 6: '#,##0.00' });
  if ((DB.assets || []).length) add('Ativos', [['Classe', 'Ticker', 'Tipo', 'Fonte do preço', 'Moeda', 'Quantidade', 'Preço', 'Preço médio', 'Valor (R$)', 'Lucro (R$)'],
    ...ACLS.flatMap((c) => assetRows(c.k).map((r) => [c.n, r.a.ticker, r.a.kind || '', r.a.market, r.cur, r.a.qty, r.pr, r.a.avg ?? null, r.value, r.pl]))],
    [10, 10, 8, 12, 7, 14, 12, 12, 14, 14], { 5: '0.########', 6: '#,##0.00', 7: '#,##0.00', 8: BR, 9: BR });
  const out = X.write(wb, { bookType: 'xlsx', type: 'array' });
  const name = `rumo-ao-milhao-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const f = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: name });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    toast('Excel criado');
  } catch (e) { if (e.name !== 'AbortError') toast('Não foi possível salvar o arquivo'); }
}

/* ---------------- boot ---------------- */
applyTheme();
if (!PREVIEW && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && !DB) { reloaded = true; location.reload(); } });
}
async function forceUpdate() {
  if (!(await ask('Baixar a versão mais nova do app? Seus dados não são afetados.'))) return;
  try {
    for (const k of await caches.keys()) await caches.delete(k);
    for (const r of (await navigator.serviceWorker?.getRegistrations()) || []) await r.unregister();
  } catch {}
  location.replace(location.pathname + '?u=' + Date.now());
}
if (localStorage.getItem(K_META) && localStorage.getItem(K_DATA)) {
  const m0 = getMeta();
  if (m0?.v === 2 && m0.open) openWithRaw(unb64(m0.open)).then(enterApp).catch(() => showLock('unlock'));
  else showLock('unlock');
}
else { localStorage.removeItem(K_META); showLock('setup'); }

/* ---------------- "O que aconteceu?" — log real-life events; the app works out aporte / retirada / move behind the scenes ---------------- */
const ACC = { t212cash: { n: 'T212 caixa', cur: 'GBP' }, caixa: { n: 'Caixa', cur: 'BRL' }, rfBrasil: { n: 'Renda fixa Brasil', cur: 'BRL' } };
const accOpts = (sel, extra = []) => [...extra, ...Object.entries(ACC).map(([k, v]) => [k, v.n])].map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${n}</option>`).join('');
const money = (cur, v) => (cur === 'GBP' ? gbp(v, 2) : cur === 'USD' ? usd(v, 2) : brl(v, 2));
const symC = (cur) => (cur === 'GBP' ? '£' : cur === 'USD' ? 'US$' : 'R$');
const conv = (v, from, to) => (from === to ? v : (v * FXOF(from)) / (FXOF(to) || 1));   // at today's rates
const KINDS = [['acoes', 'Ação (B3)'], ['fiis', 'FII'], ['stocks', 'Stocks (T212)'], ['cripto', 'Cripto']];
const payCur = (k) => (k === 'stocks' ? 'GBP' : k === 'cripto' ? 'USD' : 'BRL');   // the currency you pay in for each kind

// new money in / out (an aporte or a retirada), same record the Aporte form makes
function addAp({ amt, cur, to, date, note, out }) {
  const g0 = num(DB.prices.gbpbrl) || 1, sv = out ? -amt : amt, inBRL = cur === 'BRL';
  const o = { id: uid(), gbp: inBRL ? Math.round((sv / g0) * 100) / 100 : Math.round(sv * 100) / 100, brl: inBRL ? sv : undefined, gFixed: false, date, dest: inBRL ? 'brl' : 'gbp', note: note || '', at: new Date().toISOString(), g: DB.prices.gbpbrl, u: DB.prices.usdbrl };
  if (to) { o.to = to; o.toAmt = toPlace(sv, cur, to, { g: o.g }); }
  const m = date.slice(0, 7), first = !(DB.apLog || []).some((e) => e.date.slice(0, 7) === m), typed = DB.draft.month === m ? DB.draft.aporteGBP : DB.history.find((h) => h.month === m)?.aporteGBP;
  if (first && typed) DB.apLog.push({ id: uid(), gbp: typed, date: m + '-01', note: 'digitado antes', at: new Date(0).toISOString(), g: DB.history.find((h) => h.month === m)?.fx || DB.prices.gbpbrl });
  placeApply(o, 1); DB.apLog.push(o); applyApLog(m); return o.id;
}
function dropAp(id) {   // silent delete, used by "Desfazer"
  const x = DB.apLog.find((e) => e.id === id); if (!x) return; const m = x.date.slice(0, 7);
  placeApply(x, -1); DB.apLog = DB.apLog.filter((e) => e.id !== id);
  if (apSum(m) === null) { if (DB.draft.month === m) DB.draft.aporteGBP = 0; const h = DB.history.find((q) => q.month === m); if (h) h.aporteGBP = 0; } else applyApLog(m);
}
const balAdd = (p, d) => { DB.balances[p] = Math.round((num(DB.balances[p]) + d) * 100) / 100; (DB.settings.balAt ||= {})[p] = new Date().toISOString(); };

function undoEvent(id) {
  const e = (DB.evLog || []).find((x) => x.id === id); if (!e) return;
  if (e.apId) dropAp(e.apId);
  if (e.opId) DB.crypto.log = DB.crypto.log.filter((o) => o.id !== e.opId);
  for (const b of e.bal || []) balAdd(b.p, -b.d);
  if (e.asset) { const a = DB.assets.find((x) => x.id === e.asset.id);
    if (a) { if (e.asset.created) DB.assets = DB.assets.filter((x) => x.id !== a.id); else { a.qty = Math.round((num(a.qty) - e.asset.dq) * 1e8) / 1e8; a.avg = e.asset.prevAvg; } } }
  DB.evLog = DB.evLog.filter((x) => x.id !== id);
}
async function finishEvent(ev, msg) { const id = uid(); (DB.evLog ||= []).push({ id, at: new Date().toISOString(), ...ev }); await save(); closeSheet(); render(); doneTick();
  toast('✓ ' + msg, 8000, { label: 'Desfazer', fn: async () => { if (!(DB.evLog || []).some((x) => x.id === id)) return; undoEvent(id); await save(); render(); toast('Desfeito'); } }); }

// a small live line under each form: exactly what will happen when you tap Salvar
const sumBox = (id) => `<div class="ev-sum" id="${id}"></div>`;
const sumSet = (el, lines) => { $('#ev-sum', el).innerHTML = lines.filter(Boolean).map((l) => `<div>${l}</div>`).join(''); };

const EV_UNDO_MS = 7 * 864e5;   // "Desfazer" only for the last 7 days: older entries may have been built on since
const evRecent = (e) => Date.now() - new Date(e.at).getTime() < EV_UNDO_MS;
const evRow2 = (e) => { const k = { new: 'new', spend: 'spend', int: 'int', gift: 'gift', fix: 'fix', buy: 'buy', sell: 'sell', move: 'move' }[e.kind] || 'fix';
  const v = evView(e), d = new Date(e.date + 'T12:00'), dt = `${d.getDate()} ${MON3[d.getMonth()].toLowerCase()}`;
  return `<button class="ev-r2" data-evd="${e.id}"><span class="ev-ic ${v.cls}">${EV_I(EV_IC[k])}</span><span class="ev-t"><b>${esc(v.t)}</b><small>${v.s ? esc(v.s) + ' · ' : ''}${dt}</small></span>${v.a ? `<span class="ev-amt ${v.cls}">${esc(v.a)}</span>` : ''}</button>`; };
// how a saved entry is shown: title, account and amount, read from its saved text (display only; nothing saved changes, old entries included)
function evView(e) { const t = e.text || '', m = (re) => t.match(re); let x;
  if (e.kind === 'new' && (x = m(/^Dinheiro novo (.+) → (.+)$/))) return { t: 'Depósito', s: x[2], a: '+' + x[1], cls: 'pos' };
  if (e.kind === 'spend' && (x = m(/^Gasto (.+) de (.+)$/))) return { t: 'Retirada', s: x[2], a: '−' + x[1], cls: 'neg' };
  if (e.kind === 'int' && (x = m(/^Juros ([+−])(.+) em (.+)$/))) return { t: x[1] === '−' ? 'Juros negativos' : 'Juros recebidos', s: x[3], a: x[1] + x[2], cls: x[1] === '−' ? 'neg' : 'pos' };
  if ((e.kind === 'buy' || e.kind === 'sell') && (x = m(/^(Comprei|Vendi) ([\d.,]+) (.+?) · (.+?)(?: [←→] (.+)| · (.+))?$/))) return { t: `${x[1] === 'Vendi' ? 'Venda' : 'Compra'} · ${x[3]}`, s: `${x[2]} ${Number(x[2].replace(/\./g, '').replace(',', '.')) === 1 ? 'unidade' : 'unidades'}${x[5] ? ' · ' + x[5] : ''}`, a: x[4], cls: '' };
  if (e.kind === 'gift' && (x = m(/^Recebi ([\d.,]+) (\S+) grátis$/))) return { t: 'Cripto grátis', s: x[2], a: '+' + x[1] + ' ' + x[2], cls: 'pos' };
  if (e.kind === 'fix' && (x = m(/^Correção (.+)$/))) return { t: 'Correção', s: x[1], a: '', cls: '' };
  return { t, s: '', a: '', cls: '' }; }
function evDetail(id, back) { const e = (DB.evLog || []).find((x) => x.id === id); if (!e) return;
  openSheet(`<h3>Registro</h3><div class="ps-card" style="padding:14px"><div>${esc(e.text)}</div><div class="small muted" style="margin-top:4px">${dmy(e.date)} · lançado em ${dmy(e.at.slice(0, 10))}</div></div>
    ${evRecent(e) ? '' : '<p class="small muted" style="margin:10px 2px 0">Registros com mais de 7 dias não podem ser desfeitos aqui: outros podem ter sido feitos em cima deles. Para mudar, edite o ativo, o aporte ou a operação.</p>'}
    <div class="ps-acts" style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:12px"><button class="btn" id="evd-x">Fechar</button>${evRecent(e) ? '<button class="btn danger" id="evd-u">Desfazer</button>' : ''}</div>`, (el) => {
    $('#evd-x', el).onclick = () => (back ? back() : closeSheet()); $('#evd-u', el) && ($('#evd-u', el).onclick = () => evUndoClick(e.id, back || closeSheet)); });
}
const evRow = (e) => `<div class="ps-step ev-row"><span>${esc(e.text)}<br><small class="muted">${dmy(e.date)}</small></span>${evRecent(e) ? `<button class="btn ev-undo" data-undo="${e.id}">Desfazer</button>` : ''}</div>`;
async function evUndoClick(id, back) { const e = DB.evLog.find((x) => x.id === id);
  if (!(await ask(`Desfazer "${e.text}"? Saldos, ativos e aportes voltam ao que eram antes.`, { yes: 'Sim, desfazer', danger: true }))) return; undoEvent(e.id); await save(); render(); back(); toast('Desfeito'); }
function evAll(back = whatHappened) {
  const L = [...(DB.evLog || [])].sort((a, b) => b.at.localeCompare(a.at));
  openSheet(`<h3>Todas as movimentações</h3><p class="small muted" style="margin:-4px 0 10px">Toque em uma para ver os detalhes. As dos últimos 7 dias podem ser desfeitas.</p>
    <div class="ps-card au-ult">${L.length ? L.map(evRow2).join('') : '<div class="small muted" style="padding:10px">Nada registrado ainda.</div>'}</div>
    <button class="btn block" id="ev-back" style="margin-top:12px">Voltar</button>`, (el) => { $('#ev-back', el).onclick = () => (back === closeSheet ? closeSheet() : back()); $$('[data-evd]', el).forEach((b) => (b.onclick = () => evDetail(b.dataset.evd, () => evAll(back)))); });
}
// the nine "O que aconteceu?" options as tiles (used by the menu and by the Registrar tab); each opens the same form as always
const EV_I = (p) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const EV_IC = {
    buy: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M3 4h2l2.4 11h11.2L21 7H6.2"/>',
    sell: '<path d="M3 12V4h8l9 9-8 8z"/><circle cx="7.5" cy="8" r="1.3"/>',
    div: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.6-.8-1.6-1.2-2.6-1.2-1.4 0-2.5.8-2.5 1.9 0 2.6 5.3 1.4 5.3 4.1 0 1.1-1.2 2-2.7 2-1.1 0-2.1-.5-2.7-1.3M12 6.5V8M12 16v1.5"/>',
    gift: '<rect x="3.5" y="8" width="17" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8C10.5 5 7 4.5 7 6.8 7 8 9 8 12 8c3 0 5 0 5-1.2C17 4.5 13.5 5 12 8"/>',
    new: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    int: '<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/>',
    move: '<path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5"/>',
    spend: '<path d="M7 17 17 7M9 7h8v8"/>',
    fix: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>' };
const FITRK = () => `${screen.width}x${screen.height}/${innerWidth}/${document.querySelector('#view [data-k="mes"]') ? 1 : 0}`;
let FITR = null; try { FITR = JSON.parse(localStorage.getItem('rumo.fitr') || 'null'); } catch (e) {}
function fitRegApply() { const w = document.querySelector('#view .au'), T = [...document.querySelectorAll('#view .au .ev-tile')]; if (!FITR || FITR.k !== FITRK() || ATU.fold || !T.length || !w) return false;
  w.classList.toggle('tall', !!FITR.tall); T.forEach((t) => (t.style.minHeight = FITR.h)); return true; }
function fitReg() {   // the 8 buttons grow to fill the screen; with room to spare they show the icon on top (only when everything fits — with Saldos open the page scrolls as before)
  if (route() !== 'atualizar' || window.scrollY > 2) return; const v = $('#view'), w = v.querySelector('.au'), nav = document.querySelector('nav.tabs'), T = [...v.querySelectorAll('.au .ev-tile')]; if (!T.length || !nav || !w) return;
  w.classList.remove('tall'); T.forEach((t) => (t.style.minHeight = '')); if (ATU.fold) return;
  const last = [...v.querySelectorAll('.au > *')].filter((e) => e.offsetHeight).pop(); if (!last) return;
  const top = () => nav.getBoundingClientRect().top - 12, grow = () => { const room = Math.floor(top() - fitBottom(last)); if (room < 4) return; const h = Math.round(T[0].getBoundingClientRect().height + Math.min(60, Math.floor(room / 4))) + 'px'; T.forEach((t) => (t.style.minHeight = h)); };
  if ((top() - fitBottom(last)) / 4 >= 28) { w.classList.add('tall'); if (fitBottom(last) > top()) w.classList.remove('tall'); }
  grow(); if (fitBottom(last) > top()) T.forEach((t) => (t.style.minHeight = ''));
  FITR = { k: FITRK(), tall: w.classList.contains('tall'), h: T[0].style.minHeight }; try { localStorage.setItem('rumo.fitr', JSON.stringify(FITR)); } catch (e) {}
}
function evTiles() {
  const I = EV_I, IC = EV_IC;
  const it = (k, t, wide) => `<button class="ev-tile${wide ? ' wide' : ''}" data-ev="${k}">${I(IC[k])}<span>${t}</span></button>`;
  return `<div class="ev-g">Investimentos</div>
    <div class="ev-grid">${it('buy', 'Comprar')}${it('sell', 'Vender')}${it('div', 'Dividendo')}${it('gift', 'Cripto grátis')}</div>
    <div class="ev-g">Movimentações</div>
    <div class="ev-grid">${it('new', 'Depositar')}${it('int', 'Registrar juros')}${it('move', 'Transferir')}${it('spend', 'Retirar')}</div>
    <button class="ev-fixrow" data-ev="fix">${I(IC.fix)}<span>Corrigir um ativo</span><span class="gch">›</span></button>`;
}
function evWire(el) {
  const go = { new: evNew, buy: evBuy, sell: evSell, gift: evGift, div: () => editDiv(null), int: evInterest, spend: evSpend, move: () => editMove(null), fix: evFix };
  $$('[data-ev]', el).forEach((b) => (b.onclick = () => go[b.dataset.ev]()));
}
function whatHappened() {
  const all = DB.evLog || [], L = [...all].filter(evRecent).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
  openSheet(`<h3>O que aconteceu?</h3>
    ${evTiles()}
    ${L.length ? `<div class="ps-h">Últimos registros</div><div class="ps-card">${L.map(evRow).join('')}</div>` : ''}
    ${all.length ? `<div class="ev-alt" style="margin:10px 0 0"><a href="#" id="ev-all">Ver todos os registros (${all.length})</a></div>` : ''}
    <button class="btn block" onclick="closeSheet()" style="margin-top:12px">Fechar</button>`, (el) => {
    evWire(el);
    $$('[data-undo]', el).forEach((b) => (b.onclick = () => evUndoClick(b.dataset.undo, whatHappened)));
    $('#ev-all', el) && ($('#ev-all', el).onclick = (e) => { e.preventDefault(); evAll(); });
  });
}

function evNew() {
  openSheet(`<h3>Recebi dinheiro novo</h3><p class="small muted" style="margin:-4px 0 10px">Dinheiro que veio de fora (salário, economias). Conta como aporte — não é lucro.</p>
    <div class="field"><label>Caiu em</label><select id="ev-to">${accOpts((DB.settings.lastTo || {}).ev || 't212cash')}</select></div>
    <div class="field"><label id="ev-v-l">Valor</label><input id="ev-v" class="pt" inputmode="decimal"></div>
    <div class="field"><label>Data</label><input type="date" id="ev-d" value="${today()}"></div>
    <div class="field"><label>Nota<small>opcional</small></label><input id="ev-n" style="text-align:left" placeholder="ex.: salário"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="ev-save">Salvar</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    const sync = () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value); $('#ev-v-l', el).textContent = `Valor (${symC(c)})`;
      sumSet(el, v ? [`${ACC[t].n} <b class="pos">+${money(c, v)}</b>`, `Aporte de ${money(c, v)} este mês`] : ['Digite o valor']); };
    $('#ev-to', el).onchange = sync; $('#ev-v', el).addEventListener('input', sync); sync();
    $('#ev-save', el).onclick = async () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value), d = $('#ev-d', el).value || today(); if (!(v > 0)) return toast('Digite o valor');
      (DB.settings.lastTo ||= {}).ev = t; const apId = addAp({ amt: v, cur: c, to: t, date: d, note: $('#ev-n', el).value.trim() });
      finishEvent({ kind: 'new', date: d, apId, text: `Dinheiro novo ${money(c, v)} → ${ACC[t].n}` }, `Aporte de ${money(c, v)} em ${ACC[t].n}`); };
  });
}

function evSpend() {
  openSheet(`<h3>Gastei / tirei dinheiro</h3><p class="small muted" style="margin:-4px 0 10px">Dinheiro que saiu do patrimônio para ser gasto. Conta como retirada — não é prejuízo.<br>Só mudou de conta? Use <a href="#" id="ev-mv">Passei dinheiro entre contas</a>.</p>
    <div class="field"><label>Saiu de</label><select id="ev-to">${accOpts('caixa')}</select></div>
    <div class="field"><label id="ev-v-l">Valor</label><input id="ev-v" class="pt" inputmode="decimal"></div>
    <div class="field"><label>Data</label><input type="date" id="ev-d" value="${today()}"></div>
    <div class="field"><label>Nota<small>opcional</small></label><input id="ev-n" style="text-align:left" placeholder="ex.: conta de luz"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="ev-save">Salvar</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat); $('#ev-mv', el).onclick = (e) => { e.preventDefault(); editMove(null); };
    const sync = () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value); $('#ev-v-l', el).textContent = `Valor (${symC(c)})`;
      sumSet(el, v ? [`${ACC[t].n} <b class="neg">−${money(c, v)}</b>`, `Retirada de ${money(c, v)} este mês`] : ['Digite o valor']); };
    $('#ev-to', el).onchange = sync; $('#ev-v', el).addEventListener('input', sync); sync();
    $('#ev-save', el).onclick = async () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value), d = $('#ev-d', el).value || today(); if (!(v > 0)) return toast('Digite o valor');
      const apId = addAp({ amt: v, cur: c, to: t, date: d, note: $('#ev-n', el).value.trim(), out: true });
      finishEvent({ kind: 'spend', date: d, apId, text: `Gasto ${money(c, v)} de ${ACC[t].n}` }, `Retirada de ${money(c, v)} de ${ACC[t].n}`); };
  });
}

function evInterest() {
  openSheet(`<h3>Rendeu juros</h3><p class="small muted" style="margin:-4px 0 10px">A conta cresceu sozinha (juros, rendimento). Digite o saldo novo que o banco mostra — a diferença conta como lucro.</p>
    <div class="field"><label>Conta</label><select id="ev-to">${accOpts('rfBrasil')}</select></div>
    <div class="field"><label id="ev-v-l">Saldo novo</label><input id="ev-v" class="pt" inputmode="decimal"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="ev-save">Salvar</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    const fill = () => { const t = $('#ev-to', el).value; $('#ev-v', el).value = fmtN(num(DB.balances[t]), 2); sync(); };
    const sync = () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value), old = num(DB.balances[t]), d = v - old; $('#ev-v-l', el).textContent = `Saldo novo (${symC(c)})`;
      sumSet(el, [`${ACC[t].n}: ${money(c, old)} → <b>${money(c, v || 0)}</b>`, d ? `<b class="${d < 0 ? 'neg' : 'pos'}">${d < 0 ? '−' : '+'}${money(c, Math.abs(d))}</b> conta como ${d < 0 ? 'prejuízo' : 'lucro'}` : 'Sem mudança']); };
    $('#ev-to', el).onchange = fill; $('#ev-v', el).addEventListener('input', sync); fill();
    $('#ev-save', el).onclick = async () => { const t = $('#ev-to', el).value, c = ACC[t].cur, v = parsePT($('#ev-v', el).value), d = Math.round((v - num(DB.balances[t])) * 100) / 100; if (v === null || !(v >= 0)) return toast('Digite o saldo novo'); if (!d) return closeSheet();
      balAdd(t, d); finishEvent({ kind: 'int', date: today(), bal: [{ p: t, d }], text: `Juros ${d < 0 ? '−' : '+'}${money(c, Math.abs(d))} em ${ACC[t].n}` }, `${ACC[t].n} atualizado`); };
  });
}

// buy or sell: one form, the app updates the asset (quantity + average), the account, and logs an aporte only for new money
function evTrade(sell, pre) {
  const kinds = KINDS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  const people = DB.crypto.people || [];
  openSheet(`<h3>${sell ? 'Vendi um investimento' : 'Comprei um investimento'}</h3>
    <div class="field"><label>O quê</label><select id="tr-k">${kinds}</select></div>
    <div class="field"><label>Ativo</label><select id="tr-a"></select></div>
    <div class="field hidden" id="tr-new-f"><label>Ticker novo</label><input id="tr-new" autocapitalize="characters" style="text-align:left" placeholder="ex.: VUAG"></div>
    ${people.length > 1 ? `<div class="field hidden" id="tr-who-f"><label>Quem</label><select id="tr-who">${people.map((w) => `<option>${esc(w)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>${sell ? 'Quantidade vendida' : 'Quantidade comprada'}</label><input id="tr-q" class="pt" inputmode="decimal"></div>
    <div class="field"><label id="tr-v-l">Valor</label><input id="tr-v" class="pt" inputmode="decimal"></div>
    <div class="field"><label>${sell ? 'O dinheiro foi para' : 'Pago com'}</label><select id="tr-p">${sell ? accOpts('t212cash', [['spent', 'Gastei — saiu do patrimônio']]) : accOpts('t212cash', [['new', 'Dinheiro novo (de fora)']])}</select></div>
    <div class="field hidden" id="tr-x-f"><label id="tr-x-l">Saiu da conta</label><input id="tr-x" class="pt" inputmode="decimal"></div>
    <div class="field"><label>Data</label><input type="date" id="tr-d" value="${today()}"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="tr-save">Salvar</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    let typedX = false; $('#tr-x', el).addEventListener('input', () => (typedX = true));
    const coins = () => cryptoSummary().coins.map((c) => c.k);
    const fillA = () => { const k = $('#tr-k', el).value;
      const opts = k === 'cripto' ? (sell ? coins() : COINS.map((c) => c.k)).map((c) => [c, c]) : DB.assets.filter((a) => a.cls === k).sort((a, b) => a.ticker.localeCompare(b.ticker)).map((a) => [a.id, a.ticker]);
      $('#tr-a', el).innerHTML = opts.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('') + (!sell ? (k !== 'cripto' ? '<option value="__new">+ Ativo novo…</option>' : '<option value="__coin">+ Moeda nova…</option>') : '');
      $('#tr-who-f', el)?.classList.toggle('hidden', k !== 'cripto'); sync(); };
    const S = () => { const k = $('#tr-k', el).value, aid = $('#tr-a', el).value, isNew = aid === '__new', a = k !== 'cripto' && !isNew ? DB.assets.find((x) => x.id === aid) : null;
      const q = parsePT($('#tr-q', el).value), v = parsePT($('#tr-v', el).value), p = $('#tr-p', el).value, vc = payCur(k), pc = ACC[p]?.cur || vc;
      return { k, aid, isNew, a, q, v, p, vc, pc, x: ACC[p] && pc !== vc ? parsePT($('#tr-x', el).value) || conv(v, vc, pc) : v, name: isNew ? ($('#tr-new', el).value || '').trim().toUpperCase() : k === 'cripto' ? aid : a?.ticker };
    };
    const sync = () => { const s = S();
      $('#tr-new-f', el).classList.toggle('hidden', !s.isNew);
      $('#tr-v-l', el).textContent = `${sell ? 'Valor recebido' : 'Valor pago'} (${symC(s.vc)})${s.k === 'stocks' ? ' — como a T212 mostra' : ''}`;
      const cross = !!ACC[s.p] && s.pc !== s.vc; $('#tr-x-f', el).classList.toggle('hidden', !cross);
      if (cross) { $('#tr-x-l', el).textContent = `${sell ? 'Chegou na conta' : 'Saiu da conta'} (${symC(s.pc)})`; if (!typedX && s.v) $('#tr-x', el).value = fmtN(conv(s.v, s.vc, s.pc), 2); }
      if (!s.q || !s.v || !s.name) return sumSet(el, ['Preencha ativo, quantidade e valor']);
      const lines = [`${esc(s.name)} <b class="${sell ? 'neg' : 'pos'}">${sell ? '−' : '+'}${s.q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b>`];
      if (ACC[s.p]) lines.push(`${ACC[s.p].n} <b class="${sell ? 'pos' : 'neg'}">${sell ? '+' : '−'}${money(s.pc, s.x)}</b>`);
      lines.push(s.p === 'new' ? `Aporte de ${money(s.vc === 'USD' ? 'GBP' : s.vc, s.vc === 'USD' ? conv(s.v, 'USD', 'GBP') : s.v)} este mês` : s.p === 'spent' ? `Retirada de ${money(s.vc === 'USD' ? 'GBP' : s.vc, s.vc === 'USD' ? conv(s.v, 'USD', 'GBP') : s.v)} este mês` : 'Não é aporte nem retirada — seu resultado não muda');
      if (!sell && s.a && num(s.a.qty) > 0 && s.a.avg) { const na = newAvg(s.a, s.q, s.v); if (na) lines.push(`Preço médio ${fmtAvg(s.a, s.a.avg)} → <b>${fmtAvg(s.a, na)}</b>`); }
      sumSet(el, lines);
    };
    $('#tr-k', el).onchange = fillA; $('#tr-p', el).onchange = sync;
    $('#tr-a', el).onchange = () => { if ($('#tr-a', el).value === '__coin') return addCoin((k) => evTrade(false, { coin: k })); sync(); }; ['#tr-q', '#tr-v', '#tr-x', '#tr-new'].forEach((k) => $(k, el).addEventListener('input', sync)); fillA();
    if (pre?.coin) { $('#tr-k', el).value = 'cripto'; fillA(); $('#tr-a', el).value = pre.coin; sync(); }
    $('#tr-save', el).onclick = async () => { const s = S(), d = $('#tr-d', el).value || today();
      if (!s.name) return toast('Escolha o ativo'); if (!(s.q > 0) || !(s.v > 0)) return toast('Digite quantidade e valor (maiores que zero)');
      const ev = { kind: sell ? 'sell' : 'buy', date: d, bal: [] };
      if (s.k === 'cripto') {
        if (sell) { const have = cryptoSummary().coins.find((c) => c.k === s.aid)?.units || 0; if (s.q > have + 1e-9) return toast(`Você tem ${have.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${s.aid}`); }
        const id = uid(); DB.crypto.log.push({ id, date: d, name: $('#tr-who', el)?.value || DB.crypto.people[0], op: sell ? 'Sold' : 'Buy', coin: s.aid, qty: s.q, value: s.v, price: s.v / s.q }); DB.crypto.log.sort((a, b) => (a.date || '').localeCompare(b.date || '')); ev.opId = id;
      } else if (s.isNew) {
        const cls = s.k, na = { id: uid(), cls, ticker: tickOk(s.name), kind: cls === 'stocks' ? 'Stock' : '', market: ACLS.find((c) => c.k === cls).market, currency: cls === 'stocks' ? 'USD' : 'BRL', avgCur: cls === 'stocks' ? 'GBP' : 'ASSET', qty: s.q, avg: s.v / s.q, manualPrice: null, priceAt: new Date().toISOString() };
        na.price = conv(s.v / s.q, cls === 'stocks' ? 'GBP' : 'BRL', na.currency);   // worth what you paid until its first real price arrives
        DB.assets.push(na); ev.asset = { id: na.id, dq: s.q, prevAvg: null, created: true };
      } else {
        const a = s.a; if (sell && s.q > num(a.qty) + 1e-9) return toast(`Você tem ${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${a.ticker}`);
        ev.asset = { id: a.id, dq: sell ? -s.q : s.q, prevAvg: a.avg ?? null, created: false };
        if (!sell) a.avg = num(a.qty) > 0 ? (a.avg ? newAvg(a, s.q, s.v) : null) : avgFromPaid(a, s.q, s.v);
        a.qty = Math.round((num(a.qty) + ev.asset.dq) * 1e8) / 1e8;
      }
      if (ACC[s.p]) { const dlt = sell ? s.x : -s.x; balAdd(s.p, dlt); ev.bal.push({ p: s.p, d: dlt }); }
      else { const cur = s.vc === 'USD' ? 'GBP' : s.vc, amt = s.vc === 'USD' ? conv(s.v, 'USD', 'GBP') : s.v; ev.apId = addAp({ amt, cur, to: '', date: d, note: `${sell ? 'venda' : 'compra'} ${s.name}`, out: sell }); }
      ev.text = `${sell ? 'Vendi' : 'Comprei'} ${s.q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${s.name} · ${money(s.vc, s.v)}${ACC[s.p] ? (sell ? ' → ' : ' ← ') + ACC[s.p].n : s.p === 'new' ? ' · dinheiro novo' : ' · gasto'}`;
      await finishEvent(ev, ev.text);
      if (ev.asset?.created) setTimeout(() => { toast('Confira de onde vem o preço do ativo novo', 4000); editAsset(ev.asset.id); }, 600);
    };
  });
}
const evBuy = () => evTrade(false), evSell = () => evTrade(true);

// a coin the app doesn't have yet: search CoinGecko (where all crypto prices come from) and add it
function addCoin(done) {
  openSheet(`<h3>Moeda nova</h3><p class="small muted" style="margin:-4px 0 10px">Digite o nome ou a sigla (ex.: Cardano, ADA, DOGE). O preço vem do CoinGecko, como as outras moedas.</p>
    <div class="field"><label>Buscar</label><input id="nc-q" autocapitalize="characters" style="text-align:left" placeholder="ex.: ADA"></div>
    <button class="btn primary block" id="nc-go">Buscar</button><div id="nc-res" style="margin-top:10px"></div>
    <button class="btn block" onclick="evBuy()" style="margin-top:6px">Voltar</button>`, (el) => {
    const go = async () => { const q = $('#nc-q', el).value.trim(); if (!q) return; $('#nc-res', el).innerHTML = '<p class="small muted">Buscando…</p>';
      let L = []; try { const j = await fetchJSON('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(q)); L = (j.coins || []).slice(0, 6); } catch { $('#nc-res', el).innerHTML = '<p class="small muted">Sem conexão com o CoinGecko. Tente de novo em instantes.</p>'; return; }
      if (!L.length) { $('#nc-res', el).innerHTML = '<p class="small muted">Nada encontrado.</p>'; return; }
      $('#nc-res', el).innerHTML = L.map((c) => `<button class="ev-btn" data-cid="${esc(c.id)}" data-sym="${esc(String(c.symbol || '').toUpperCase())}" data-nm="${esc(c.name || '')}" style="margin-bottom:8px"><b>${esc(c.name)} · ${esc(String(c.symbol || '').toUpperCase())}</b><small>${c.market_cap_rank ? 'nº ' + c.market_cap_rank + ' em valor de mercado' : 'sem ranking'}</small></button>`).join('');
      $$('[data-cid]', el).forEach((b) => (b.onclick = async () => { const k = b.dataset.sym, id = b.dataset.cid;
        const same = COINS.find((x) => x.k === k); if (same && same.id !== id) return toast(`Já existe uma moeda ${k} no app (${same.id}).`, 4000);
        if (!same) { (DB.settings.coins ||= []).push({ k, id, dec: 6, name: b.dataset.nm }); COINS.push({ k, id, dec: 6 }); COINMETA[k] ||= [b.dataset.nm || k, k[0], '#334155']; await save(); refreshPrices(true); }
        toast(`${b.dataset.nm} adicionada — o preço chega em alguns segundos`, 4000); done(k); })); };
    $('#nc-go', el).onclick = go; $('#nc-q', el).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

function evGift() {
  const people = DB.crypto.people || [];
  openSheet(`<h3>Recebi cripto grátis</h3><p class="small muted" style="margin:-4px 0 10px">Staking, recompensas, presentes. Entram sem custo: o preço médio não muda e o valor conta como lucro.</p>
    <div class="field"><label>Moeda</label><select id="gf-c">${COINS.map((c) => `<option>${c.k}</option>`).join('')}</select></div>
    ${people.length > 1 ? `<div class="field"><label>Quem</label><select id="gf-w">${people.map((w) => `<option>${esc(w)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>Quantidade</label><input id="gf-q" class="pt" inputmode="decimal"></div>
    <div class="field"><label>Data</label><input type="date" id="gf-d" value="${today()}"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="gf-save">Salvar</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    $$('input.pt', el).forEach(liveFormat);
    const sync = () => { const c = $('#gf-c', el).value, q = parsePT($('#gf-q', el).value); sumSet(el, q ? [`${c} <b class="pos">+${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b> sem custo`, `≈ ${usd(q * num(DB.prices[c]), 2)} hoje · conta como lucro`] : ['Digite a quantidade']); };
    $('#gf-c', el).onchange = sync; $('#gf-q', el).addEventListener('input', sync); sync();
    $('#gf-save', el).onclick = async () => { const c = $('#gf-c', el).value, q = parsePT($('#gf-q', el).value), d = $('#gf-d', el).value || today(); if (!(q > 0)) return toast('Digite a quantidade');
      const id = uid(); DB.crypto.log.push({ id, date: d, name: $('#gf-w', el)?.value || DB.crypto.people[0], op: 'Received', coin: c, qty: q, value: 0, price: num(DB.prices[c]) || null }); DB.crypto.log.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      finishEvent({ kind: 'gift', date: d, opId: id, text: `Recebi ${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} ${c} grátis` }, `${c} +${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} sem custo`); };
  });
}

// make the app match your broker. Not new money: a different quantity or average changes your profit/loss, so the screen says so.
function evFix() {
  openSheet(`<h3>Corrigir um ativo</h3><p class="small muted" style="margin:-4px 0 10px">Para quando a quantidade ou o preço médio no app não bate com a corretora. Não é aporte nem retirada.</p>
    <div class="field"><label>O quê</label><select id="fx-k">${KINDS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
    <div class="field"><label>Ativo</label><select id="fx-a"></select></div>
    <div id="fx-body"></div>
    ${sumBox('ev-sum')}<button class="btn primary block" id="fx-save">Salvar correção</button><button class="btn block" onclick="whatHappened()">Voltar</button>`, (el) => {
    const fillA = () => { const k = $('#fx-k', el).value;
      $('#fx-a', el).innerHTML = (k === 'cripto' ? cryptoSummary().coins.map((c) => [c.k, c.k]) : DB.assets.filter((a) => a.cls === k).sort((a, b) => a.ticker.localeCompare(b.ticker)).map((a) => [a.id, a.ticker])).map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join(''); body(); };
    const body = () => { const k = $('#fx-k', el).value, v = $('#fx-a', el).value; if (!v) { $('#fx-body', el).innerHTML = '<p class="small muted">Nenhum ativo aqui.</p>'; return sumSet(el, ['']); }
      if (k === 'cripto') { const co = cryptoSummary().coins.find((c) => c.k === v), u = co ? co.units : 0;
        $('#fx-body', el).innerHTML = `<div class="field"><label>Quantidade certa (total)<small>no app: ${u.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</small></label><input id="fx-q" class="pt" inputmode="decimal" value="${fmtN(u, 8)}"></div>
          <div class="small muted" style="margin:0 0 10px">Preço médio: toque na moeda em Carteira → Cripto → <b>Editar</b>. Operação lançada errada? <a href="#" id="fx-ops">Corrigir uma operação</a></div>`;
        $('#fx-ops', el).onclick = (e) => { e.preventDefault(); fixOps(v); };
      } else { const a = DB.assets.find((x) => x.id === v);
        $('#fx-body', el).innerHTML = `<div class="field"><label>Quantidade certa<small>no app: ${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</small></label><input id="fx-q" class="pt" inputmode="decimal" value="${fmtN(num(a.qty), 8)}"></div>
          <div class="field"><label>Preço médio certo (${avgCurOf(a) === 'GBP' ? '£' : curSym(avgCurOf(a))})<small>no app: ${a.avg ? fmtAvg(a, a.avg) : '—'}</small></label><input id="fx-v" class="pt" inputmode="decimal" value="${a.avg ? fmtN(a.avg, 4) : ''}"></div>`; }
      $$('#fx-body input.pt', el).forEach(liveFormat); $$('#fx-body input', el).forEach((i) => i.addEventListener('input', sync)); sync(); };
    const sync = () => { const k = $('#fx-k', el).value, v = $('#fx-a', el).value, q = parsePT($('#fx-q', el)?.value || '');
      if (!v || q === null || q === undefined || isNaN(q)) return sumSet(el, ['Digite a quantidade certa']);
      if (k === 'cripto') { const u = cryptoSummary().coins.find((c) => c.k === v)?.units || 0, d = q - u;
        return sumSet(el, [Math.abs(d) < 1e-10 ? 'Sem mudança' : `${v} ${u.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} → <b>${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b>`, d > 1e-10 ? 'A diferença entra como moedas sem custo (conta como lucro)' : d < -1e-10 ? 'A diferença sai ao preço médio (sem mudar o preço médio)' : '']); }
      const a = DB.assets.find((x) => x.id === v), av = parsePT($('#fx-v', el)?.value || '');
      sumSet(el, [`${a.ticker}: ${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} → <b>${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</b>`, av && av !== a.avg ? `Preço médio ${a.avg ? fmtAvg(a, a.avg) : '—'} → <b>${fmtAvg(a, av)}</b>` : '', 'Correção: não é aporte. Seu lucro/prejuízo pode mudar.']); };
    $('#fx-k', el).onchange = fillA; $('#fx-a', el).onchange = body; fillA();
    $('#fx-save', el).onclick = async () => { const k = $('#fx-k', el).value, v = $('#fx-a', el).value, q = parsePT($('#fx-q', el)?.value || ''); if (!v || q === null || q === undefined || isNaN(q) || q < 0) return toast('Digite a quantidade certa');
      if (k === 'cripto') { const u = cryptoSummary().coins.find((c) => c.k === v)?.units || 0, d = Math.round((q - u) * 1e8) / 1e8; if (!d) return closeSheet();
        const id = uid(); DB.crypto.log.push({ id, date: today(), name: DB.crypto.people[0], op: d > 0 ? 'Received' : 'Sold', coin: v, qty: Math.abs(d), value: 0, price: null, note: 'correção' }); DB.crypto.log.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        return finishEvent({ kind: 'fix', date: today(), opId: id, text: `Correção ${v}: ${u.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} → ${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}` }, `${v} corrigido`); }
      const a = DB.assets.find((x) => x.id === v), av = parsePT($('#fx-v', el)?.value || ''), dq = Math.round((q - num(a.qty)) * 1e8) / 1e8, newA = av || a.avg || null;
      if (!dq && newA === a.avg) return closeSheet();
      const ev = { kind: 'fix', date: today(), asset: { id: a.id, dq, prevAvg: a.avg ?? null, created: false }, text: `Correção ${a.ticker}: ${num(a.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })} → ${q.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}${newA !== a.avg ? ' · médio ' + fmtAvg(a, newA) : ''}` };
      a.qty = q; a.avg = newA; finishEvent(ev, `${a.ticker} corrigido`); };
  });
}
// an operation logged wrong (before Novo registro existed): open it to fix it
function fixOps(coin) {
  const L = DB.crypto.log.filter((o) => o.coin === coin).slice().reverse();
  openSheet(`<h3>Corrigir uma operação · ${coin}</h3><p class="small muted" style="margin:-4px 0 10px">Toque na operação lançada errada para editar ou apagar.</p>
    ${L.map((x) => `<div class="item click" data-op="${x.id}"><div><div class="t">${x.op === 'Buy' ? 'Compra' : x.op === 'Sold' ? 'Venda' : 'Recebido'}</div><div class="s">${esc(x.name || '')} · ${dmy(x.date)}</div></div><div class="r"><div class="t">${num(x.qty).toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</div><div class="s">${x.value ? usd(x.value, 2) : ''}</div></div></div>`).join('') || '<p class="muted">Nenhuma operação.</p>'}
    <button class="btn block" onclick="evFix()" style="margin-top:10px">Voltar</button>`, (el) => $$('[data-op]', el).forEach((r) => (r.onclick = () => editOpForm(r.dataset.op))));
}
// the average price after a purchase, in the currency the average is kept in (B3: R$ · Trading 212: £ unless set to the asset's own currency)
const avgCurOf = (a) => (a.cls === 'stocks' && a.avgCur !== 'ASSET' ? 'GBP' : curOf(a));
const paidIn = (a, v) => conv(v, a.cls === 'stocks' ? 'GBP' : 'BRL', avgCurOf(a));
const newAvg = (a, q, v) => (num(a.qty) * num(a.avg) + paidIn(a, v)) / (num(a.qty) + q);
const avgFromPaid = (a, q, v) => paidIn(a, v) / q;
const fmtAvg = (a, v) => (avgCurOf(a) === 'GBP' ? '£ ' + nf2.format(v) : fmtPx(avgCurOf(a), v));

/* ---------------- study mode (Ajustes → Explicar cálculos): tap any underlined % to see how it is calculated ---------------- */
const studyOn = () => !!DB && (DB.settings.study ?? PREVIEW);
(function () {
  const R2 = (v) => brl(v, 2), P2 = (v) => pct(v), S = (f, v) => signed(f, v);
  const B$ = (v) => (BASE() === 'GBP' ? gbp(v, 2) : brl(v, 2));       // an amount in the base currency
  const box = (t) => `<div class="xp-f">${t}</div>`;
  const step = (l, v) => `<div class="ps-step"><span>${l}</span><b>${v}</b></div>`;
  const sheet = (title, what, how, nums, note) => openSheet(`<div class="ps xp">
      <div class="ps-sub">How it's calculated</div><h3>${title}</h3>
      <p class="xp-p">${what}</p>
      <div class="ps-h">Formula</div>${how}
      ${nums ? `<div class="ps-h">With the numbers on this screen</div><div class="ps-card">${nums}</div>` : ''}
      ${note ? `<p class="xp-n">${note}</p>` : ''}
      <button class="btn block" onclick="closeSheet()" style="margin-top:14px">Got it</button></div>`);

  // ---- shared pieces of the Painel maths, recomputed the same way the app does it
  const month = () => {
    const P = portfolio(), prevM = DB.history.filter((h) => typeof h.pat === 'number' && h.month < ym()).slice(-1)[0] || null;
    const apG = apOf(ym(), DB.draft.month === ym() ? DB.draft.aporteGBP : null);
    if (!prevM || apG === null || apG === undefined) return { P, prevM };
    const prevB = inB(prevM.pat, prevM.fx), nowB = inB(P.total, DB.prices.gbpbrl), C = apMonthB(ym(), DB.prices.gbpbrl, apG), gain = nowB - prevB - C;
    const W = apWeightB(ym(), DB.prices.gbpbrl, apG); return { P, prevM, prevB, nowB, C, W, gain, r: gain / (prevB + W) };
  };

  const X = {
    hoje() {
      const P = portfolio(), dt = dayTotal(P), dm = dayMove(P);
      const y = [...(DB.daily || [])].filter((x) => x.d < today() && x.v > 0).pop();
      sheet('Hoje (today)',
        'What your whole patrimônio did since the app\'s last snapshot before today, with new money taken out. Exchange-rate moves are included, because they change what your money is worth.',
        box(`today = (value now − value at last snapshot − aportes since) ÷ value at last snapshot`) + box(`all values in your base currency (${BSYM()}), each at its own day's rate`),
        dt && y ? step('Last snapshot (' + dmy(y.d) + ')', B$(inB(y.v, y.g))) + step('Value now', B$(inB(P.total, DB.prices.gbpbrl))) + step('Aportes since', B$((DB.apLog || []).filter((e) => e.date > y.d && e.date <= today()).reduce((t, e) => t + apB(e), 0))) + step('Result', `${S(B$, dt.v / (BASE() === 'GBP' ? num(DB.prices.gbpbrl) : 1))} · ${S(P2, dt.r)}`) + (dm.any ? step('…of which market prices', S(R2, dm.v)) + step('…of which exchange rate & typed balances', S(R2, dt.v - dm.v)) : '') : '',
        'Tap the chip in the real app to see the split by category. Market prices: each share against its previous close (like your broker), crypto against its price at midnight.');
    },
    mes() {
      const m = month(); if (!m.prevM) return;
      sheet('No mês (this month)',
        'What your investments did this month, with aportes and withdrawals left out. Same number as Desempenho and the current month in Histórico.',
        box('gain = value now − value at end of last month − aportes this month') + box('% = gain ÷ (value at end of last month + Σ aporte × days invested ÷ days so far)'),
        m.gain !== undefined ? step('End of ' + ymLong(m.prevM.month).toLowerCase(), B$(m.prevB)) + step('Value now', B$(m.nowB)) + step('Total changed', S(B$, m.nowB - m.prevB)) + (m.C < 0 ? step('Withdrawn this month <small>(added back — you spent it, it wasn\'t lost)</small>', '+' + B$(-m.C)) : m.C > 0 ? step('Aportes this month <small>(taken out — new money isn\'t a gain)</small>', '−' + B$(m.C)) : step('Aportes this month', B$(0))) + step('Gain', S(B$, m.gain)) + step('Aportes, weighted by their days', B$(m.W)) + step('Result', S(P2, m.r)) : step('Aportes this month', 'not filled in — shown as the plain change'),
        'Each aporte counts at the exchange rate of its own day, and for the days it was invested (one on the 24th of a 30-day month counts 6/30). Money moved between your own accounts (Mover) is not an aporte, so it never shows up here.');
    },
    life() {
      let cost = 0, pl = 0; const rows = [];
      for (const [k, n] of [['acoes', 'Ações'], ['fiis', 'FIIs'], ['stocks', 'Stocks']]) { let c = 0, p = 0; for (const r of assetRows(k)) if (r.cost !== null) { c += r.cost; p += r.pl; } cost += c; pl += p; if (c) rows.push(step(n, `${S(R2, p)} <small>of ${R2(c)} paid</small>`)); }
      const cs = cryptoSummary(), u = num(DB.prices.usdbrl); if (cs.plTot) { cost += cs.plTot.cost * u; pl += cs.plTot.pl * u; rows.push(step('Cripto', `${S(R2, cs.plTot.pl * u)} <small>of ${R2(cs.plTot.cost * u)} paid</small>`)); }
      sheet('Resultado da carteira',
        'Everything you hold today that has an average price, compared with what it cost you. Like the profit/loss in your broker, but for all brokers together.',
        box('per asset: (price now − average price) × quantity') + box('Resultado da carteira % = Σ profit ÷ Σ cost'),
        rows.join('') + step('Total', `${S(R2, pl)} · ${S(P2, cost ? pl / cost : 0)}`),
        'Left out: Renda fixa and Caixa (no purchase price), assets with no average price, the BTC starting balance, dividends received and gains from past sales. Price only: the cost is converted at today\'s rate.');
    },
    meta() {
      const P = portfolio(), meta = num(DB.settings.meta);
      sheet('Progress to the goal', 'How far your patrimônio is towards the goal set in Ajustes.', box('progress = patrimônio now ÷ goal'),
        step('Patrimônio now', R2(P.total)) + step('Goal', R2(meta)) + step('Progress', P2(P.total / meta)) + step('Still missing', R2(Math.max(0, meta - P.total))), 'The goal is in reais (R$ 1 milhão), whatever base currency you choose.');
    },
    alloc(el) {
      const P = portfolio(), name = el.closest('.grow')?.querySelector('.grl')?.textContent.replace(/[\d.,%\s]+$/, '').trim() || '';
      const a = P.alloc.find((x) => name.startsWith(x.n)) || null;
      sheet('Onde está (where it is)', 'Each part of your money as a share of the total. The bar\'s tick is your target from Ajustes.',
        box('share = value of the class ÷ patrimônio total') + box('"faltam" = target % × invested − value of the class   (invested = total without Caixa)'),
        a ? step(a.n, R2(a.v)) + step('Patrimônio total', R2(P.total)) + step('Share', P2(a.v / P.total)) + step('Target', P2(a.tgt) + ' of invested (' + R2(P.invested) + ')') + step(a.gap > 0 ? 'Faltam' : 'Above target by', R2(Math.abs(a.gap))) : step('Caixa', R2(num(DB.balances.caixa)) + ' · ' + P2(num(DB.balances.caixa) / P.total)),
        'Caixa is shown but has no target ("fora das metas").');
    },
    perfMonth() { X.mes(); },
    perfYear() {
      const R = returnsData(), y = String(new Date().getFullYear()), M = R.months.filter((m) => m.month.startsWith(y));
      let f = 1; const rows = M.map((m) => { f *= 1 + m.r; return step(ymLong(m.month), S(P2, m.r)); });
      sheet('Year result (' + y + ')', 'The months of this year chained together — each month\'s result compounds on the one before. Months without aportes filled in can\'t be measured and are skipped.',
        box('year = (1 + month₁) × (1 + month₂) × … − 1') + box('each month = (end − start − aportes) ÷ (start + aportes weighted by their days)'),
        rows.join('') + step('Chained', S(P2, f - 1)), `Measured in ${BSYM()} with the exchange rate included. "Sem câmbio" (smaller line) shows the same months as if the pound and dollar had not moved.`);
    },
    semcambio() {
      sheet('Sem câmbio (without exchange rate)', 'What your investments did in their own currencies — as if the pound and the dollar had stayed still. Good for judging your investment choices; not what happened to your buying power.',
        box('Brasil in R$ · Trading 212 in £ · Cripto in US$') + box('each block: (end − start − its new money) ÷ start, in its own currency') + box('result = blocks weighted by their size at the start'),
        '', 'Needs the daily snapshots the app takes when you open it (each one stores how much is in R$, £ and US$), so older months don\'t have it.');
    },
    histYear(el) {
      const y = el.closest('[data-y]')?.dataset.y || localStorage.getItem('rumo.hsel') || String(new Date().getFullYear());
      if (y === 'all') { const R = returnsData(); return sheet('Rendimento · Tudo', 'Every measured month on record, chained together.', box('(1 + m₁) × (1 + m₂) × … × (1 + mₙ) − 1'), step('Months measured', R.months.length) + step('Since', R.since ? ymLong(R.since) : '—') + step('Chained', S(P2, R.total)), ''); }
      const R = returnsData(), M = R.months.filter((m) => m.month.startsWith(y)); let f = 1;
      sheet('Rendimento ' + y, 'The measured months of ' + y + ' chained together. Aportes and withdrawals are left out, the exchange rate is included.',
        box('year = (1 + month₁) × (1 + month₂) × … − 1'),
        M.map((m) => { f *= 1 + m.r; return step(ymLong(m.month), S(P2, m.r)); }).join('') + step('Rendimento ' + y, S(P2, f - 1)),
        `"x de y meses" = how many months could be measured. A month needs its aportes filled in (or logged) to be measured.`);
    },
    histMonth(el) {
      const m = el.closest('[data-m]')?.dataset.m; if (!m) return; const HL = histLive(), i = HL.findIndex((h) => h.month === m), h = HL[i], a = HL[i - 1];
      const rm = returnsData().months.find((x) => x.month === m); if (!rm || !a) return;
      const pa = inB(a.pat, a.fx), pb = inB(h.pat, h.fx);
      sheet(ymLong(m) + (h.live ? ' (so far)' : ''), rm.daily ? 'This month is measured day by day: each day\'s change, minus that day\'s aportes, chained together (the most exact method).' : (h.live ? 'This month so far: from the end of last month to now. ' : 'Measured from the saved month-end values. ') + 'Each aporte counts for the days it was invested; a total typed by hand counts half.',
        rm.daily ? box('month = Π (1 + (dayᵢ − dayᵢ₋₁ − aportesᵢ) ÷ dayᵢ₋₁) − 1') : box('month = (end − start − aportes) ÷ (start + Σ aporte × days invested ÷ days)'),
        step('Start (end of ' + ymLong(a.month).toLowerCase() + ')', B$(pa)) + step(h.live ? 'Now' : 'End of month', B$(pb)) + step('Aportes', B$(rm.aporte)) + (rm.w !== undefined ? step('Aportes, weighted by their days', B$(rm.w)) : '') + step('Gain', S(B$, rm.gain)) + step('Result', S(P2, rm.r)) + (rm.rl !== null && rm.rl !== undefined ? step('Sem câmbio', S(P2, rm.rl)) : ''),
        'Aportes in pounds count at the rate of their own day.');
    },
    divYoY() {
      const y = String(new Date().getFullYear()), m = new Date().getMonth(), sum = (yy) => DB.history.filter((h) => h.month.startsWith(yy) && Number(h.month.slice(5)) <= m).reduce((t, h) => t + divTotal(h), 0);   // finished months only
      const a = sum(y), b = sum(String(Number(y) - 1));
      sheet('Dividends vs last year', 'This year\'s dividends in the months already finished, against the same months of last year — so a few days of this month never face a whole month of last year.', box('change = dividends Jan→last month (this year) ÷ same months last year − 1'),
        step(y + ' so far', R2(a)) + step(Number(y) - 1 + ' same months', R2(b)) + step('Change', b ? S(P2, a / b - 1) : '—'), 'Each payment keeps its value in R$ on the day it was paid (pound payments at that day\'s rate).');
    },
    cwHero(el) {
      const cls = ATV.seg; if (cls === 'cripto' || location.hash === '#cripto') return X.cryptoTot();
      const kind = el?.closest('[data-pie]')?.dataset.pie;
      const rows = assetRows(cls).filter((r) => r.cost !== null && (!kind || (r.a.kind || 'Stock') === kind)), c = rows.reduce((t, r) => t + r.cost, 0), p = rows.reduce((t, r) => t + r.pl, 0);
      sheet(kind ? (kind === 'Stock' ? 'Stocks' : kind + 's') + ' profit/loss' : 'Profit/loss of the class', 'All assets ' + (kind ? 'in this group' : 'of this class') + ' that have an average price, against what they cost.', box('profit = Σ (price now − average price) × quantity') + box('% = Σ profit ÷ Σ cost'),
        step('Assets counted', rows.length) + step('Cost', R2(c)) + step('Value now', R2(c + p)) + step('Profit', `${S(R2, p)} · ${S(P2, c ? p / c : 0)}`), 'Shown in the currency chosen with ⇄.');
    },
    asset(el) {
      const id = el.closest('[data-ar]')?.dataset.ar, r = ['acoes', 'fiis', 'stocks'].flatMap((k) => assetRows(k)).find((x) => x.a.id === id); if (!r) return;
      const gbpAvg = r.a.cls === 'stocks' && r.a.avgCur !== 'ASSET';
      sheet(r.a.ticker, 'Today\'s price against your average price — the same as your broker shows.', box('profit = (price now − average price) × quantity') + box('% = profit ÷ (average price × quantity)'),
        step('Quantity', r.a.qty.toLocaleString('pt-BR', { maximumFractionDigits: 8 })) + step('Price now', fmtPx(r.cur, r.pr)) + step('Average price', gbpAvg ? '£ ' + nf2.format(r.a.avg) : fmtPx(r.cur, r.a.avg)) + step('Profit', `${S(R2, r.pl)} · ${S(P2, r.plPct)}`),
        gbpAvg ? 'Stocks: your average is in pounds (as Trading 212 shows it), so the move of the dollar or euro against the pound is part of the result — same as in Trading 212.' : '');
    },
    coin(el) {
      const k = el.closest('[data-coin]')?.dataset.coin || el.closest('.ps')?.querySelector('h3')?.textContent; const cs = cryptoSummary(), b = cs.coins.find((x) => x.k === k || (COINMETA[x.k] || [])[0] === k); if (!b || !b.pl) return X.cryptoTot();
      sheet((COINMETA[b.k] || [b.k])[0] + ' profit/loss', 'Your coins against what they cost you, using the average-cost method (like Coinbase).',
        box('start: average price × coins on the date you set (optional)') + box('Buy → adds coins and their cost · Sold → removes coins at the average · Recebido → adds coins at zero cost') + box('profit = coins × price now − cost'),
        step('Coins counted', b.pl.qty.toLocaleString('pt-BR', { maximumFractionDigits: 8 }) + (b.pl.rec ? ` + ${b.pl.rec.toLocaleString('pt-BR', { maximumFractionDigits: 8 })} received` : '')) + step('Cost', usd(b.pl.cost, 2)) + step('Average price', usd(b.pl.avg, 2)) + step('Value now', usd(b.pl.now, 2)) + step('Profit', `${S((v) => usd(v, 2), b.pl.pl)} · ${S(P2, b.pl.plPct)}`),
        'In US$, the currency the coins were bought in. Entries on the same day as your starting point only count if you logged them after setting it.');
    },
    cryptoTot() {
      const cs = cryptoSummary(); if (!cs.plTot) return;
      sheet('Crypto profit/loss', 'Every coin with an average price, added together.', box('% = Σ value now ÷ Σ cost − 1'),
        cs.coins.filter((c) => c.pl).map((c) => step(c.k, `${S((v) => usd(v, 0), c.pl.pl)} · ${S(P2, c.pl.plPct)}`)).join('') + step('Total', `${S((v) => usd(v, 0), cs.plTot.pl)} · ${S(P2, cs.plTot.plPct)}`), 'Coins with no average price are left out until you set one.');
    },
    c24() {
      sheet('Crypto 24h', 'How much each coin moved in the last 24 hours (from the price source), and the total weighted by how much you hold of each.', box('total = Σ value now ÷ Σ (value now ÷ (1 + change₂₄ₕ)) − 1'), '', 'This one is the market only, in US$.');
    },
  };

  // which element → which explanation (most specific first)
  const MAP = [
    ['.chips2 .dchip', 'hoje'], ['.chips2 .mchip', 'mes'], ['.glife2', 'life'], ['.gmeta', 'meta'], ['.grow .gpb', 'alloc'],
    ['#k-perf .perf2 > div:first-child .gsc', 'semcambio'], ['#k-perf .perf2 > div:first-child', 'perfMonth'],
    ['#k-perf .perf2 > div:nth-child(2) .gsc', 'semcambio'], ['#k-perf .perf2 > div:nth-child(2)', 'perfYear'],
    ['#h-rend', 'histYear'], ['.hm[data-y] .hm-r small', 'histYear'], ['.hm[data-m] .hm-r small', 'histMonth'],
    ['.dv .dchip', 'divYoY'], ['.cw-hero .plx', 'cwHero'], ['.arow .plx', 'asset'], ['.pie-h .plx', 'cwHero'],
    ['.ctile .cchip', 'coin'], ['.ps-sub .plx', 'coin'], ['.gcpage .gc24', 'c24'], ['.gcrows span.pos, .gcrows span.neg', 'c24'],
  ];
  document.addEventListener('click', (e) => {
    if (!studyOn() || !document.getElementById('app') || document.getElementById('app').classList.contains('hidden')) return;
    if (e.target.closest('.sim-lk')) return;   // "E se…?" sits inside the Resultado da carteira line: it keeps its own action
    for (const [sel, k] of MAP) { const el = e.target.closest(sel); if (el && X[k]) { e.preventDefault(); e.stopPropagation(); try { X[k](el); } catch (err) { console.warn('explain', k, err); } return; } }
  }, true);

  const css = document.createElement('style');
  css.textContent = `.xp .xp-p{font-size:14px; line-height:1.45; margin:6px 0 4px; opacity:.85}
    .xp .xp-f{font-family:ui-monospace,Menlo,monospace; font-size:12.5px; line-height:1.45; padding:9px 12px; margin:6px 0; border-radius:12px; background:rgba(184,154,108,.12); color:var(--g-acct,#C9A978)}
    .xp .xp-n{font-size:12.5px; line-height:1.45; opacity:.7; margin:10px 2px 0}
    .study .chips2 .dchip,.study .chips2 .mchip,.study .glife2 b,.study .gmeta,.study .grow .gpb,.study #k-perf .pv,.study #h-rend b,.study .hm-r small,.study .dv .dchip,.study .plx .plp,.study .cchip,.study .gc24{text-decoration:underline dotted; text-underline-offset:3px; cursor:help}`;
  document.head.appendChild(css);
})();

