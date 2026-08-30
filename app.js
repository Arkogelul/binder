/* Binder v3 — suivi de collections de cartes, hors-ligne, synchro GitHub auto.
   Plusieurs collections, chacune avec ses parties, ses raretes, ses cartes
   (editables) et l'etat de possession. Local d'abord (IndexedDB) ; le fichier
   collection.json est pousse dans un depot GitHub prive a chaque changement. */
'use strict';

const APP_VERSION = '3.1.4';        // <- garder aligne avec CACHE dans sw.js

// ---------------------------------------------------------------- helpers
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CONDS = ['', 'parfait', 'bon', 'mauvais'];
const WISH  = ['—', 'basse', 'moyenne', 'haute'];
const SCALES = [[0.9, 'Petit'], [1, 'Normal'], [1.12, 'Grand'], [1.28, 'Très grand'], [1.45, 'Maxi']];
const MAXPX = 1100;
let SEED = null;

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(c));
  return n;
}
const natkey = s => String(s ?? '').split(/(\d+)/).map(t => (/^\d+$/.test(t) ? +t : t));
function cmp(a, b){ for (let i = 0; i < Math.max(a.length, b.length); i++){ if (a[i] === b[i]) continue; if (a[i] === undefined) return -1; if (b[i] === undefined) return 1; return a[i] < b[i] ? -1 : 1; } return 0; }
const nf = n => (Math.round(+n || 0)).toLocaleString('fr-FR');
const fmtYen = n => '¥ ' + nf(n);
const fmtEur = n => '€ ' + nf((+n || 0) * (D().rateJpyEur || 0.0061));
const money = n => (n ? `${fmtYen(n)} <span class="eur">${fmtEur(n)}</span>` : '');
let toastT;
function toast(m){ const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
const b64enc = s => btoa(unescape(encodeURIComponent(s)));
const b64dec = s => decodeURIComponent(escape(atob(s)));
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const rid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

// ---------------------------------------------------------------- IndexedDB
const DB = {
  _p: null,
  open(){ return this._p || (this._p = new Promise((res, rej) => {
    const r = indexedDB.open('binder', 1);
    r.onupgradeneeded = () => { const db = r.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  get(store, key){ return this.open().then(db => new Promise((res, rej) => {
    const r = db.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  set(store, key, val){ return this.open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite'); t.objectStore(store).put(val, key);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error); })); },
  del(store, key){ return this.open().then(db => new Promise((res) => {
    const t = db.transaction(store, 'readwrite'); t.objectStore(store).delete(key);
    t.oncomplete = () => res(); })); },
};

// ---------------------------------------------------------------- state / modele
const state = { view: 'coll', data: null, settings: { owner: '', repo: '', path: 'collection.json', token: '', detectOn: false }, sha: null, dirty: false, imgURL: {} };
const D  = () => state.data;
const CC = () => D().collections[D().activeCollection] || { name: '?', parts: [], rarities: [], cards: [], items: {} };
const cards = () => CC().cards;
const item = id => CC().items[id] || {};

function blankData(){ return { version: 3, updatedAt: 0, rateJpyEur: 0.0061, uiScale: 1, places: [], activeCollection: '', collections: {} }; }
function newCollection(name){ return { name: name || 'Sans nom', parts: [], rarities: ['Standard'], cards: [], items: {}, cardW: 63, cardH: 88 }; }
function seedCollection(){
  const s = SEED || { set: 'Collection', rarities: ['Standard'], cards: [] };
  return { name: s.set || 'Collection', rarities: s.rarities || [...new Set(s.cards.map(c => c.rarity))],
           parts: s.parts || [...new Set(s.cards.map(c => c.part))],
           cards: s.cards.map(c => ({ ...c })), items: {}, cardW: 52.5, cardH: 79 };
}

let saveT;
function touch(){
  D().updatedAt = Date.now(); state.dirty = true;
  clearTimeout(saveT); saveT = setTimeout(() => { DB.set('kv', 'collection', D()); scheduleSync(); }, 400);
  paintSync();
}
function setItem(id, patch){
  const cur = { owned: false, qty: 0, cond: '', wish: 0, paid: 0, where: '', notes: '', ...item(id) };
  const next = { ...cur, ...patch };
  if (next.owned && next.qty < 1) next.qty = 1;
  if (!next.owned) next.qty = 0;
  const empty = !next.owned && !next.qty && !next.cond && !next.wish && !next.paid && !next.notes && !next.where;
  if (empty) delete CC().items[id]; else CC().items[id] = next;
  touch();
}

// -------- collections --------
function addCollection(name){ const id = rid('c'); D().collections[id] = newCollection(name); D().activeCollection = id; touch(); return id; }
function delCollection(id){
  const ids = Object.keys(D().collections);
  if (ids.length <= 1){ toast('Il faut au moins une collection'); return; }
  delete D().collections[id];
  if (D().activeCollection === id) D().activeCollection = Object.keys(D().collections)[0];
  touch();
}
function importSuperBattle(){
  let id = Object.entries(D().collections).find(([, c]) => /super\s*battle/i.test(c.name))?.[0];
  const fresh = seedCollection();
  if (id){ const keep = D().collections[id].items; D().collections[id] = { ...fresh, items: keep }; }
  else { id = rid('c'); D().collections[id] = fresh; }
  D().activeCollection = id; touch();
  toast('Modèle Super Battle importé');
}

// -------- parties / raretes --------
function addPart(name){ name = (name || '').trim(); if (name && !CC().parts.includes(name)){ CC().parts.push(name); touch(); } }
function renamePart(oldN, newN){ newN = (newN || '').trim(); if (!newN) return;
  CC().parts = CC().parts.map(p => p === oldN ? newN : p);
  CC().cards.forEach(c => { if (c.part === oldN) c.part = newN; }); touch(); }
function delPart(name){ CC().parts = CC().parts.filter(p => p !== name);
  CC().cards.forEach(c => { if (c.part === name) c.part = ''; }); touch(); }
function addRarity(name){ name = (name || '').trim(); if (name && !CC().rarities.includes(name)){ CC().rarities.push(name); touch(); } }
function renameRarity(o, n){ n = (n || '').trim(); if (!n) return;
  CC().rarities = CC().rarities.map(r => r === o ? n : r);
  CC().cards.forEach(c => { if (c.rarity === o) c.rarity = n; }); touch(); }
function delRarity(name){ CC().rarities = CC().rarities.filter(r => r !== name);
  CC().cards.forEach(c => { if (c.rarity === name) c.rarity = ''; }); touch(); }
const isRare = r => r && !/^(regular|standard|normal|reg|base)$/i.test(r);

// -------- cartes --------
function addCard(o){ const c = { id: rid('k'), part: o.part || '', no: o.no || '', name: o.name || 'Sans nom', nameJp: o.nameJp || '', rarity: o.rarity || (CC().rarities[0] || '') }; CC().cards.push(c); touch(); return c.id; }
function editCard(id, patch){ const c = CC().cards.find(x => x.id === id); if (c){ Object.assign(c, patch); touch(); } }
async function delCard(id){
  CC().cards = CC().cards.filter(c => c.id !== id);
  delete CC().items[id];
  await delImage(id, 'front'); await delImage(id, 'back');
  touch();
}

// -------- lieux (globaux) --------
function placeName(id){ const p = (D().places || []).find(x => x.id === id); return p ? p.name : ''; }
function addPlace(name){ name = (name || '').trim(); if (!name) return '';
  D().places = D().places || [];
  let p = D().places.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!p){ p = { id: rid('l'), name }; D().places.push(p); touch(); }
  return p.id; }
function renamePlace(id, name){ const p = D().places.find(x => x.id === id); if (p && name.trim()){ p.name = name.trim(); touch(); } }
function delPlace(id){ D().places = D().places.filter(x => x.id !== id);
  for (const c of Object.values(D().collections)) for (const it of Object.values(c.items)) if (it.where === id) it.where = '';
  touch(); }

// ---------------------------------------------------------------- images
async function imgURL(id, side){
  const k = id + ':' + side;
  if (state.imgURL[k] !== undefined) return state.imgURL[k];
  const blob = await DB.get('images', k);
  const u = blob ? URL.createObjectURL(blob) : null;
  state.imgURL[k] = u; return u;
}
function forgetURL(k){ if (state.imgURL[k]) URL.revokeObjectURL(state.imgURL[k]); delete state.imgURL[k]; }
async function storeImage(id, side, blob){ await DB.set('images', id + ':' + side, blob); forgetURL(id + ':' + side); }
async function delImage(id, side){ await DB.del('images', id + ':' + side); forgetURL(id + ':' + side); }
function exportCanvas(cv){
  const s = Math.min(1, MAXPX / Math.max(cv.width, cv.height));
  let out = cv;
  if (s < 1){ out = canvas(Math.round(cv.width * s), Math.round(cv.height * s)); out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height); }
  return new Promise(res => out.toBlob(b => res(b), 'image/jpeg', 0.85));
}

// ---- ecran d'ajustement ----
let adjSrc = null, adjPts = [], adjResolve = null, pendingGuide = null;
const rectToQuad = r => [
  { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
function openAdjust(blob){
  return new Promise(resolve => {
    adjResolve = resolve;
    loadImg(URL.createObjectURL(blob)).then(async img => {
      adjSrc = canvas(img.naturalWidth, img.naturalHeight);
      adjSrc.getContext('2d').drawImage(img, 0, 0);
      $('#adjust').classList.add('open');
      layoutAdjust(true);
      const guide = pendingGuide; pendingGuide = null;
      if (guide) setAdjPtsFromImage(rectToQuad(guide));
      await tryAutoPlace(!!guide);
    }).catch(() => { toast('Image illisible'); resolve(null); });
  });
}
function setAdjPtsFromImage(q){
  const { s, ox, oy } = adjSrc._disp;
  adjPts = q.map(p => ({ x: ox + p.x * s, y: oy + p.y * s }));
  drawHandles();
}
function resetPts(){
  const { s, ox, oy } = adjSrc._disp, dw = adjSrc.width * s, dh = adjSrc.height * s;
  const r = cardRatio();
  let fw = dw * 0.88, fh = fw / r;
  if (fh > dh * 0.9){ fh = dh * 0.9; fw = fh * r; }
  const x0 = ox + (dw - fw) / 2, y0 = oy + (dh - fh) / 2;
  adjPts = [{ x: x0, y: y0 }, { x: x0 + fw, y: y0 }, { x: x0 + fw, y: y0 + fh }, { x: x0, y: y0 + fh }];
  drawHandles();
}
async function tryAutoPlace(haveGuide){
  const hint = $('#adj-hint');
  if (!haveGuide && (!adjPts || adjPts.length !== 4)) resetPts();
  const okMsg = haveGuide ? 'cadré sur le guide — Valider, ou ajuste les coins'
    : 'Valider, ou ajuste les coins';
  if (!state.settings.detectOn){ if (hint) hint.textContent = okMsg; return; }   // OpenCV jamais charge tout seul
  if (hint) hint.textContent = 'détection des bords…';
  let r = null;
  try { r = await Promise.race([autoDetect(adjSrc), new Promise(res => setTimeout(() => res(null), 12000))]); }
  catch (_){ r = null; }
  if (r && r.quad && (!haveGuide || (r.score || 0) >= 0.55)){
    setAdjPtsFromImage(r.quad);
    if (hint) hint.textContent = 'carte détectée — Valider, ou ajuste';
  } else if (hint) hint.textContent = okMsg;
}
async function manualDetect(){                     // bouton "Detecter" : accepte la pause de chargement
  const hint = $('#adj-hint');
  if (!cvReady()){
    if (!confirm('Charger le module OpenCV (~10 Mo) ? L\'app peut se figer quelques secondes le temps du chargement.')) return;
  }
  if (hint) hint.textContent = cvReady() ? 'détection des bords…' : 'chargement du module puis détection… (peut figer)';
  let r = null;
  try { await ensureCv(); r = cvDetectQuad(adjSrc); } catch (e){ console.warn(e); if (hint) hint.textContent = 'module OpenCV non chargé — ajuste à la main'; return; }
  if (r && r.quad){ setAdjPtsFromImage(r.quad); if (hint) hint.textContent = 'bords détectés — Valider, ou ajuste'; }
  else if (hint) hint.textContent = 'bords non trouvés — ajuste à la main';
}
function layoutAdjust(reset){
  const stage = $('#adj-stage'), im = $('#adj-img');
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const s = Math.min(sw / adjSrc.width, sh / adjSrc.height);
  const dw = adjSrc.width * s, dh = adjSrc.height * s, ox = (sw - dw) / 2, oy = (sh - dh) / 2;
  im.src = adjSrc.toDataURL('image/jpeg', 0.9);
  Object.assign(im.style, { left: ox + 'px', top: oy + 'px', width: dw + 'px', height: dh + 'px' });
  adjSrc._disp = { s, ox, oy };
  if (reset){ const mx = dw * 0.10, my = dh * 0.08;
    adjPts = [{ x: ox + mx, y: oy + my }, { x: ox + dw - mx, y: oy + my }, { x: ox + dw - mx, y: oy + dh - my }, { x: ox + mx, y: oy + dh - my }]; }
  $('#adj-svg').setAttribute('viewBox', `0 0 ${sw} ${sh}`);
  drawHandles();
}
function drawHandles(){
  const stage = $('#adj-stage');
  $$('.h', stage).forEach(h => h.remove());
  adjPts.forEach((p, i) => {
    const h = el('div', { class: 'h' });
    h.style.left = p.x + 'px'; h.style.top = p.y + 'px';
    h.addEventListener('pointerdown', e => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const move = ev => {
        const r = stage.getBoundingClientRect();
        adjPts[i] = { x: Math.max(0, Math.min(stage.clientWidth, ev.clientX - r.left)), y: Math.max(0, Math.min(stage.clientHeight, ev.clientY - r.top)) };
        h.style.left = adjPts[i].x + 'px'; h.style.top = adjPts[i].y + 'px';
        $('#adj-poly').setAttribute('points', adjPts.map(q => q.x + ',' + q.y).join(' '));
      };
      const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
    });
    stage.append(h);
  });
  $('#adj-poly').setAttribute('points', adjPts.map(q => q.x + ',' + q.y).join(' '));
}
function drawTri(ctx, src, sp, dp){
  ctx.save();
  ctx.beginPath(); ctx.moveTo(dp[0].x, dp[0].y); ctx.lineTo(dp[1].x, dp[1].y); ctx.lineTo(dp[2].x, dp[2].y); ctx.closePath(); ctx.clip();
  const sx1 = sp[1].x - sp[0].x, sy1 = sp[1].y - sp[0].y, sx2 = sp[2].x - sp[0].x, sy2 = sp[2].y - sp[0].y;
  const dx1 = dp[1].x - dp[0].x, dy1 = dp[1].y - dp[0].y, dx2 = dp[2].x - dp[0].x, dy2 = dp[2].y - dp[0].y;
  const det = sx1 * sy2 - sx2 * sy1 || 1e-6;
  const a = (dx1 * sy2 - dx2 * sy1) / det, b = (dy1 * sy2 - dy2 * sy1) / det;
  const c = (dx2 * sx1 - dx1 * sx2) / det, d = (dy2 * sx1 - dy1 * sx2) / det;
  const e = dp[0].x - a * sp[0].x - c * sp[0].y, f = dp[0].y - b * sp[0].x - d * sp[0].y;
  ctx.setTransform(a, b, c, d, e, f); ctx.drawImage(src, 0, 0); ctx.restore();
}
function adjustWarp(){
  const { s, ox, oy } = adjSrc._disp;
  const q = adjPts.map(p => ({ x: (p.x - ox) / s, y: (p.y - oy) / s }));     // coords image
  const w = Math.max(80, Math.round((dist(q[0], q[1]) + dist(q[3], q[2])) / 2));
  const h = Math.max(80, Math.round(w / cardRatio()));                       // ratio verrouille
  if (!cvReady()) return affineWarp(q, w, h);        // OpenCV pas (encore) charge -> repli immediat
  try {
    const cv = window.cv;
    const src = cv.imread(adjSrc), dst = new cv.Mat();
    const sTri = cv.matFromArray(4, 1, cv.CV_32FC2, [q[0].x, q[0].y, q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y]);
    const dTri = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
    const M = cv.getPerspectiveTransform(sTri, dTri);
    cv.warpPerspective(src, dst, M, new cv.Size(w, h));
    const out = canvas(w, h); cv.imshow(out, dst);
    src.delete(); dst.delete(); sTri.delete(); dTri.delete(); M.delete();
    return out;
  } catch (e) {
    console.warn('warpPerspective indisponible, repli affine', e);
    return affineWarp(q, w, h);
  }
}
function affineWarp(q, w, h){                        // repli : 2 triangles (ancienne methode)
  const cv2 = canvas(w, h), ctx = cv2.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  const P = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  drawTri(ctx, adjSrc, [q[0], q[1], q[2]], [P[0], P[1], P[2]]);
  drawTri(ctx, adjSrc, [q[0], q[2], q[3]], [P[0], P[2], P[3]]);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return cv2;
}
function adjustRotate(){
  const r = canvas(adjSrc.height, adjSrc.width), c = r.getContext('2d');
  c.translate(r.width, 0); c.rotate(Math.PI / 2); c.drawImage(adjSrc, 0, 0);
  adjSrc = r; layoutAdjust(true); tryAutoPlace();
}
function closeAdjust(result){ $('#adjust').classList.remove('open'); const r = adjResolve; adjResolve = null; adjSrc = null; r && r(result || null); }
async function ingestImage(id, side, blob){
  const out = await openAdjust(blob); if (!out) return;
  await storeImage(id, side, out); toast('Image enregistrée'); openSheet(id); render();
}
async function pasteImageTo(id, side){
  try {
    const items = await navigator.clipboard.read();
    for (const it of items){ const t = it.types.find(x => x.startsWith('image/')); if (t) return ingestImage(id, side, await it.getType(t)); }
    toast('Aucune image dans le presse-papier');
  } catch { toast('Collage refusé — utilise l\'appareil photo'); }
}

// ---------------------------------------------------------------- detection carte (A + C + D)
const CARD_FORMATS = [                           // largeur x hauteur en mm
  { k: 'carddass', label: 'Carddass japonais (52,5 × 79)', w: 52.5, h: 79 },
  { k: 'tcg', label: 'Standard TCG (63 × 88)', w: 63, h: 88 },
  { k: 'mini', label: 'Mini / Yu-Gi-Oh JP (59 × 86)', w: 59, h: 86 },
  { k: 'tarot', label: 'Tarot (70 × 120)', w: 70, h: 120 },
];
const DEFAULT_RATIO = 52.5 / 79;
const cardWH = () => { const c = CC(); return { w: +c.cardW || 52.5, h: +c.cardH || 79 }; };
const cardRatio = () => { const { w, h } = cardWH(); return h ? w / h : DEFAULT_RATIO; };
let _cvP = null;
const cvReady = () => !!(window.cv && window.cv.Mat);
function setCvStatus(t){ const e = $('#cv-status'); if (e) e.textContent = t; }
const CV_TIMEOUT = 45000;
function ensureCv(){
  if (cvReady()) return Promise.resolve(window.cv);
  if (_cvP) return _cvP;
  setCvStatus('téléchargement du module OpenCV (~10 Mo)…');
  _cvP = new Promise((resolve, reject) => {
    let done = false;
    const finish = (ok, v) => {
      if (done) return; done = true;
      clearInterval(poll); clearTimeout(timer);
      ok ? resolve(v) : reject(v);
    };
    const check = () => { try { if (window.cv && window.cv.Mat) finish(true, window.cv); } catch (_) {} };
    const poll = setInterval(check, 200);                       // avance quoi qu'il arrive
    const timer = setTimeout(() => finish(false, new Error('OpenCV : délai dépassé')), CV_TIMEOUT);
    const s = document.createElement('script');
    s.src = 'assets/opencv/opencv.js'; s.async = true;
    s.onerror = () => finish(false, new Error('OpenCV : téléchargement impossible'));
    s.onload = () => {
      try {
        const M = window.cv;
        if (M && typeof M === 'object' && !M.Mat) { try { M.onRuntimeInitialized = check; } catch (_) {} }
      } catch (_) {}
      check();
    };
    document.head.appendChild(s);
  }).then(m => { setCvStatus('module OpenCV prêt — gardé hors-ligne.'); return m; })
    .catch(e => { _cvP = null; setCvStatus(String((e && e.message) || e)); throw e; });
  return _cvP;
}

function orderQuad(p){                             // -> [tl, tr, br, bl]
  const bySum = [...p].sort((a, b) => (a.x + a.y) - (b.x + b.y));
  const byDif = [...p].sort((a, b) => (a.y - a.x) - (b.y - b.x));
  return [bySum[0], byDif[0], bySum[3], byDif[3]];
}
function polyArea(q){ let a = 0; for (let i = 0; i < q.length; i++){ const j = (i + 1) % q.length; a += q[i].x * q[j].y - q[j].x * q[i].y; } return Math.abs(a) / 2; }
function quadScore(q, W, H, ratio){
  if (!q || q.length !== 4 || q.some(p => !isFinite(p.x) || !isFinite(p.y))) return 0;
  const target = ratio || cardRatio();
  const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  if (w < 24 || h < 24) return 0;
  const arScore = Math.max(0, 1 - Math.abs(w / h - target) / target);
  const frac = polyArea(q) / (W * H);
  const areaScore = frac < 0.08 ? frac / 0.08 : Math.max(0, Math.min(1, (0.98 - frac) / 0.6 + 0.25));
  let ang = 0;
  for (let i = 0; i < 4; i++){
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    ang += Math.abs((v1.x * v2.x + v1.y * v2.y) / ((Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)) || 1));
  }
  const rectScore = Math.max(0, 1 - ang / 4 / 0.5);
  return 0.5 * arScore + 0.2 * areaScore + 0.3 * rectScore;
}
function _matToQuad(approx){
  const p = [];
  for (let i = 0; i < 4; i++) p.push({ x: approx.data32S[i * 2], y: approx.data32S[i * 2 + 1] });
  return orderQuad(p);
}
function _houghQuad(edges, W, H){
  const cv = window.cv, lines = new cv.Mat();
  const minLen = Math.min(W, H) * 0.35;
  cv.HoughLinesP(edges, lines, 1, Math.PI / 180, Math.round(minLen), minLen, 24);
  const hor = [], ver = [];
  for (let i = 0; i < lines.rows; i++){
    const x1 = lines.data32S[i * 4], y1 = lines.data32S[i * 4 + 1], x2 = lines.data32S[i * 4 + 2], y2 = lines.data32S[i * 4 + 3];
    const a = Math.abs(Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI);
    const seg = { x1, y1, x2, y2, mid: (y1 + y2) / 2, midx: (x1 + x2) / 2 };
    if (a < 25 || a > 155) hor.push(seg);
    else if (Math.abs(a - 90) < 25) ver.push(seg);
  }
  lines.delete();
  if (hor.length < 2 || ver.length < 2) return null;
  hor.sort((p, q) => p.mid - q.mid); ver.sort((p, q) => p.midx - q.midx);
  const inter = (A, B) => {
    const d = (A.x1 - A.x2) * (B.y1 - B.y2) - (A.y1 - A.y2) * (B.x1 - B.x2);
    if (!d) return null;
    const t = ((A.x1 - B.x1) * (B.y1 - B.y2) - (A.y1 - B.y1) * (B.x1 - B.x2)) / d;
    return { x: A.x1 + t * (A.x2 - A.x1), y: A.y1 + t * (A.y2 - A.y1) };
  };
  const T = hor[0], Bt = hor[hor.length - 1], L = ver[0], R = ver[ver.length - 1];
  const c = [inter(T, L), inter(T, R), inter(Bt, R), inter(Bt, L)];
  return c.every(Boolean) ? orderQuad(c) : null;
}
function cvDetectQuad(srcCanvas, work = 760){
  if (!cvReady()) return null;
  const cv = window.cv, ratio = cardRatio();
  const scale = Math.min(1, work / Math.max(srcCanvas.width, srcCanvas.height));
  const W = Math.round(srcCanvas.width * scale), H = Math.round(srcCanvas.height * scale);
  const small = canvas(W, H); small.getContext('2d').drawImage(srcCanvas, 0, 0, W, H);
  const src = cv.imread(small), gray = new cv.Mat(), edges = new cv.Mat();
  const contours = new cv.MatVector(), hier = new cv.Mat();
  let best = null, bestScore = 0;
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, edges, 60, 180);
    const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
    cv.dilate(edges, edges, k); k.delete();
    cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++){
      const c = contours.get(i), peri = cv.arcLength(c, true), approx = new cv.Mat();
      cv.approxPolyDP(c, approx, 0.02 * peri, true);
      if (approx.rows === 4 && cv.isContourConvex(approx)){
        const q = _matToQuad(approx), sc = quadScore(q, W, H, ratio);
        if (sc > bestScore){ bestScore = sc; best = q; }
      }
      approx.delete(); c.delete();
    }
    if (!best){                                       // Hough seulement en dernier recours (lent)
      const hq = _houghQuad(edges, W, H), sc = hq ? quadScore(hq, W, H, ratio) : 0;
      if (sc > bestScore){ bestScore = sc; best = hq; }
    }
  } catch (e){ console.warn('cvDetectQuad', e); }
  src.delete(); gray.delete(); edges.delete(); contours.delete(); hier.delete();
  if (!best) return null;
  return { quad: best.map(p => ({ x: p.x / scale, y: p.y / scale })), score: bestScore, via: 'C' };
}

// --- D : emplacement du modele ML (charpente ; le modele sera branche ici) ---
async function detectD(/* srcCanvas */){ return null; }

async function autoDetect(srcCanvas){
  if (!state.settings.detectOn) return null;
  let c = null;
  try { await ensureCv(); c = cvDetectQuad(srcCanvas); } catch (e){ console.warn(e); }
  if (c && c.score >= 0.6) return c;
  let d = null;
  try { d = await detectD(srcCanvas); } catch (e){ console.warn(e); }
  const best = [c, d].filter(Boolean).sort((a, b) => b.score - a.score)[0];
  return best && best.score >= 0.42 ? best : null;
}

// ---- capture avec cadre-guide (A) ----
// La detection tourne UNIQUEMENT sur la photo prise (dans openAdjust), jamais
// image par image : pas de boucle OpenCV sur le fil principal pendant l'apercu.
let camStream = null, camTarget = null;
async function openCamera(id, side){
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)){ toast('Caméra indisponible'); return; }
  camTarget = { id, side };
  $('#cam-frame').style.aspectRatio = String(cardRatio());
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e){ toast('Accès caméra refusé'); return; }
  const v = $('#cam-video'); v.srcObject = camStream;
  try { await v.play(); } catch {}
  $('#cam').classList.add('open');
}
function stopCam(){
  if (camStream){ camStream.getTracks().forEach(t => t.stop()); camStream = null; }
  const v = $('#cam-video'); if (v) v.srcObject = null;
  $('#cam').classList.remove('open');
}
function guideToSource(v){                            // rect du cadre-guide -> pixels source
  const view = $('#cam .view').getBoundingClientRect();
  const fr = $('#cam-frame').getBoundingClientRect();
  const sc = Math.max(view.width / v.videoWidth, view.height / v.videoHeight);  // object-fit: cover
  const dx = (view.width - v.videoWidth * sc) / 2, dy = (view.height - v.videoHeight * sc) / 2;
  const x = ((fr.left - view.left) - dx) / sc, y = ((fr.top - view.top) - dy) / sc;
  const w = fr.width / sc, h = fr.height / sc;
  const X = Math.max(0, Math.min(v.videoWidth - 4, x)), Y = Math.max(0, Math.min(v.videoHeight - 4, y));
  return { x: X, y: Y, w: Math.min(v.videoWidth - X, w), h: Math.min(v.videoHeight - Y, h) };
}
function camCapture(){
  const v = $('#cam-video'); if (!v || !v.videoWidth){ toast('Caméra pas prête'); return; }
  const c = canvas(v.videoWidth, v.videoHeight);
  c.getContext('2d').drawImage(v, 0, 0);
  try { pendingGuide = guideToSource(v); } catch (_) { pendingGuide = null; }
  const t = camTarget;
  stopCam();
  c.toBlob(b => { if (b && t) ingestImage(t.id, t.side, b); }, 'image/jpeg', 0.92);
}

// ---------------------------------------------------------------- sync GitHub
const ghURL = () => { const s = state.settings; return `https://api.github.com/repos/${s.owner}/${s.repo}/contents/${s.path}`; };
const ghHeaders = () => ({ 'Authorization': 'Bearer ' + state.settings.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
const syncReady = () => { const s = state.settings; return s.owner && s.repo && s.path && s.token; };
async function ghGet(){
  const r = await fetch(ghURL(), { headers: ghHeaders(), cache: 'no-store' });
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error('GET ' + r.status);
  const j = await r.json();
  return { data: JSON.parse(b64dec(j.content.replace(/\n/g, ''))), sha: j.sha };
}
async function ghPut(obj, sha){
  const body = { message: 'binder ' + new Date().toISOString(), content: b64enc(JSON.stringify(obj, null, 1)) };
  if (sha) body.sha = sha;
  const r = await fetch(ghURL(), { method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) });
  if (r.status === 409 || r.status === 422) return { conflict: true };
  if (!r.ok) throw new Error('PUT ' + r.status);
  return { sha: (await r.json()).content.sha };
}
function mergeInto(remote){
  remote = migrate(remote);
  for (const [cid, rc] of Object.entries(remote.collections || {})){
    const lc = D().collections[cid];
    if (!lc){ D().collections[cid] = rc; continue; }
    const items = { ...(rc.items || {}) };
    for (const [k, v] of Object.entries(lc.items || {})) items[k] = v;   // local gagne
    lc.items = items;
    const known = new Set(lc.cards.map(c => c.id));
    (rc.cards || []).forEach(c => { if (!known.has(c.id)) lc.cards.push(c); });
    lc.parts = [...new Set([...(lc.parts || []), ...(rc.parts || [])])];
    lc.rarities = [...new Set([...(lc.rarities || []), ...(rc.rarities || [])])];
    lc.cardW = lc.cardW || rc.cardW; lc.cardH = lc.cardH || rc.cardH;
  }
  const pid = new Set((D().places || []).map(p => p.id));
  (remote.places || []).forEach(p => { if (!pid.has(p.id)) D().places.push(p); });
  D().rateJpyEur = D().rateJpyEur || remote.rateJpyEur || 0.0061;
}
let syncing = false, syncT;
function scheduleSync(){ clearTimeout(syncT); syncT = setTimeout(sync, 8000); }
async function sync(manual){
  if (syncing || !syncReady()){ if (manual && !syncReady()) toast('Configure la synchro dans Réglages'); return; }
  if (!navigator.onLine){ if (manual) toast('Hors-ligne'); paintSync(); return; }
  syncing = true; paintSync('sync');
  try {
    const { data, sha } = await ghGet();
    if (data){
      if (!state.dirty && (data.updatedAt || 0) >= (D().updatedAt || 0)){ state.data = migrate(data); state.sha = sha; }
      else if ((data.updatedAt || 0) > (D().updatedAt || 0)){ mergeInto(data); D().updatedAt = Date.now(); state.dirty = true; state.sha = sha; toast('Fusion : le distant avait changé'); }
      else state.sha = sha;
    }
    await DB.set('kv', 'collection', D());
    if (state.dirty || !data){
      let r = await ghPut(D(), state.sha);
      if (r.conflict){ const g = await ghGet(); mergeInto(g.data || {}); r = await ghPut(D(), g.sha); }
      if (r.sha){ state.sha = r.sha; state.dirty = false; }
    }
    await DB.set('kv', 'sha', state.sha);
    applyScale(); paintSync(); render();
  } catch (e){ console.warn(e); paintSync('err'); if (manual) toast('Erreur : ' + e.message); }
  finally { syncing = false; }
}
function paintSync(force){
  const s = $('#sync');
  s.className = 'sync' + (state.dirty ? ' dirty' : '') + (force === 'err' ? ' err' : '');
  if (!syncReady()){ s.textContent = 'synchro non configurée'; return; }
  if (force === 'sync' || syncing){ s.innerHTML = '<b>synchronisation…</b>'; return; }
  if (force === 'err'){ s.innerHTML = '<b>erreur</b><br>touche pour réessayer'; return; }
  if (!navigator.onLine){ s.innerHTML = 'hors-ligne' + (state.dirty ? '<br><b>modifs en attente</b>' : ''); return; }
  s.innerHTML = state.dirty ? '<b>↑ à pousser</b>' : 'synchronisé';
}

// ---------------------------------------------------------------- affichage
function applyScale(){ document.documentElement.style.setProperty('--ui', D().uiScale || 1); }
const NAV = { coll: 'v-coll', want: 'v-want', dup: 'v-dup', sum: 'v-sum', set: 'v-set' };
function show(v){
  state.view = v;
  for (const [k, id] of Object.entries(NAV)) $('#' + id).hidden = k !== v;
  $$('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  window.scrollTo(0, 0); render();
}
function render(){
  ({ coll: renderColl, want: renderWant, dup: renderDup, sum: renderSum, set: renderSet }[state.view] || (() => {}))();
  paintSync();
}
const ownedCount = arr => arr.filter(c => item(c.id).owned).length;
const sortCards = (a, b) => cmp(natkey(a.part), natkey(b.part)) || cmp(natkey(a.no), natkey(b.no)) || String(a.rarity).localeCompare(b.rarity);

function cardRow(c, opts = {}){
  const it = item(c.id);
  const row = el('div', { class: 'card' + (it.owned ? ' owned' : ''), onclick: e => { if (!e.target.closest('button')) openSheet(c.id); } });
  const th = el('div', { class: 'thumb', text: c.no });
  imgURL(c.id, 'front').then(u => { if (u){ th.textContent = ''; th.style.backgroundImage = `url(${u})`; } });
  const mid = el('div', { class: 'mid' },
    el('div', { class: 'nm' }, c.name,
      c.rarity ? el('span', { class: 'tag ' + (isRare(c.rarity) ? 'rare' : 'norm'), text: c.rarity }) : null,
      it.wish ? el('span', { class: 'tag wish', text: 'WISH ' + it.wish }) : null),
    el('div', { class: 'sub' }, `${c.part || '—'} · n°${c.no}${c.nameJp ? ' · ' + c.nameJp : ''}${it.cond ? ' · ' + it.cond : ''}`,
      it.paid ? el('span', { class: 'price', html: '  ' + money(it.paid) }) : null));
  const right = el('div', { class: 'right' });
  if (opts.qty !== false){
    right.append(el('div', { class: 'qty' },
      el('button', { text: '−', onclick: () => { const n = Math.max(0, (item(c.id).qty || 0) - 1); setItem(c.id, { qty: n, owned: n > 0 }); renderColl(); } }),
      el('span', { text: it.qty || 0 }),
      el('button', { text: '+', onclick: () => { setItem(c.id, { owned: true, qty: (item(c.id).qty || 0) + 1 }); renderColl(); } })));
  }
  right.append(el('button', { class: 'have' + (it.owned ? ' on' : ''), text: it.owned ? '✓' : '', title: 'J\'ai',
    onclick: () => { const o = !item(c.id).owned; setItem(c.id, { owned: o, qty: o ? Math.max(1, item(c.id).qty || 0) : 0 }); renderColl(); } }));
  row.append(th, mid, right);
  return row;
}
function fillCollPick(){
  const sel = $('#coll-pick'); sel.innerHTML = '';
  for (const [id, c] of Object.entries(D().collections)) sel.append(el('option', { value: id, text: `${c.name} (${ownedIn(c)}/${c.cards.length})` }));
  sel.value = D().activeCollection;
}
const ownedIn = c => Object.values(c.items || {}).filter(x => x.owned).length;

function filtered(){
  const q = $('#q').value.trim().toLowerCase();
  const fp = $('#f-part').value, fr = $('#f-rar').value, fs = $('#f-stat').value;
  return cards().filter(c => {
    if (fp && c.part !== fp) return false;
    if (fr && c.rarity !== fr) return false;
    const it = item(c.id);
    if (fs === 'miss' && it.owned) return false;
    if (fs === 'own' && !it.owned) return false;
    if (fs === 'dup' && (it.qty || 0) < 2) return false;
    if (fs === 'wish' && !it.wish) return false;
    if (q && !(String(c.no).toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || (c.nameJp || '').includes(q))) return false;
    return true;
  }).sort(sortCards);
}
function renderColl(){
  fillCollPick();
  const fp = $('#f-part'), fr = $('#f-rar'), pv = fp.value, rv = fr.value;
  fp.innerHTML = '<option value="">Toutes parties</option>';
  CC().parts.forEach(p => fp.append(el('option', { value: p, text: p }))); fp.value = pv;
  fr.innerHTML = '<option value="">Toutes raretés</option>';
  CC().rarities.forEach(x => fr.append(el('option', { value: x, text: x }))); fr.value = rv;

  const all = cards(), own = ownedCount(all), tot = all.length;
  $('#prog').innerHTML =
    `<div class="lbl"><span>${CC().name}</span><span>${own} / ${tot}</span></div>
     <div class="track"><div class="fill" style="width:${tot ? own / tot * 100 : 0}%"></div></div>`;
  const list = $('#list'); list.innerHTML = '';
  const rows = filtered();
  if (!rows.length){ list.append(el('div', { class: 'vide', text: tot ? 'Aucune carte pour ce filtre.' : 'Collection vide — « Ajouter une carte » ou importe un modèle.' })); return; }
  let part = null;
  for (const c of rows){
    if (c.part !== part){
      part = c.part;
      const inPart = all.filter(x => x.part === part);
      list.append(el('div', { class: 'grp' }, part || 'Sans partie', el('span', {}, el('span', { class: 'n', text: ownedCount(inPart) }), ' / ' + inPart.length)));
    }
    list.append(cardRow(c));
  }
}
function renderWant(){
  const box = $('#wantlist'); box.innerHTML = '';
  const miss = cards().filter(c => !item(c.id).owned).sort((a, b) => (item(b.id).wish || 0) - (item(a.id).wish || 0) || sortCards(a, b));
  if (!miss.length){ box.append(el('div', { class: 'vide', text: 'Rien à chercher.' })); return; }
  let part = null;
  for (const c of miss){ if (c.part !== part){ part = c.part; box.append(el('div', { class: 'grp', text: part || 'Sans partie' })); } box.append(cardRow(c, { qty: false })); }
}
function renderDup(){
  const box = $('#duplist'); box.innerHTML = '';
  const dup = cards().filter(c => (item(c.id).qty || 0) >= 2).sort(sortCards);
  if (!dup.length){ box.append(el('div', { class: 'vide', text: 'Aucun doublon.' })); return; }
  for (const c of dup){ const r = cardRow(c, { qty: false }); r.querySelector('.right').prepend(el('span', { class: 'price', text: '×' + (item(c.id).qty - 1) + ' en trop' })); box.append(r); }
}
function renderSum(){
  const cs = cards(), own = cs.filter(c => item(c.id).owned);
  const paid = own.reduce((s, c) => s + (+item(c.id).paid || 0), 0);
  const dupes = cs.reduce((s, c) => s + Math.max(0, (item(c.id).qty || 0) - 1), 0);
  const byPart = CC().parts.map(p => { const a = cs.filter(c => c.part === p); return `<tr><td>${p}</td><td>${ownedCount(a)} / ${a.length}</td></tr>`; }).join('');
  const byRar = CC().rarities.map(r => { const a = cs.filter(c => c.rarity === r); return a.length ? `<tr><td>${r}</td><td>${ownedCount(a)} / ${a.length}</td></tr>` : ''; }).join('');
  const spend = {};
  own.forEach(c => { const w = item(c.id).where; if (w) spend[w] = (spend[w] || 0) + (+item(c.id).paid || 0); });
  const byLieu = Object.entries(spend).sort((a, b) => b[1] - a[1]).map(([id, v]) => `<tr><td>${placeName(id) || '?'}</td><td>${money(v)}</td></tr>`).join('')
    || '<tr><td colspan="2" style="color:var(--texte2)">rien pour l\'instant</td></tr>';
  $('#summary').innerHTML = `
    <div class="set"><h3>${CC().name} — avancement</h3><table>
      <tr><td><b>Total</b></td><td><b>${own.length} / ${cs.length}</b></td></tr>${byPart}${byRar}</table></div>
    <div class="set"><h3>Argent</h3><table>
      <tr><td>Investi (prix payés)</td><td>${money(paid) || '—'}</td></tr>
      <tr><td>Doublons</td><td>${dupes}</td></tr></table></div>
    <div class="set"><h3>Dépenses par lieu</h3><table>${byLieu}</table></div>`;
}

function setCardFormat(w, h){ const c = CC(); if (+w) c.cardW = +w; if (+h) c.cardH = +h; touch(); renderSet(); }
function cardFormatBox(){
  const { w, h } = cardWH();
  const box = el('div');
  const sel = el('select');
  CARD_FORMATS.forEach(f => sel.append(el('option', { value: f.k, text: f.label })));
  sel.append(el('option', { value: 'custom', text: 'Perso…' }));
  const hit = CARD_FORMATS.find(f => Math.abs(f.w - w) < 0.05 && Math.abs(f.h - h) < 0.05);
  sel.value = hit ? hit.k : 'custom';
  sel.onchange = () => { const f = CARD_FORMATS.find(x => x.k === sel.value); if (f) setCardFormat(f.w, f.h); else renderSet(); };
  const wi = el('input', { type: 'number', step: '0.5', min: '10', placeholder: 'larg.' }); wi.value = w;
  const hi = el('input', { type: 'number', step: '0.5', min: '10', placeholder: 'haut.' }); hi.value = h;
  wi.onchange = () => setCardFormat(wi.value, hi.value);
  hi.onchange = () => setCardFormat(wi.value, hi.value);
  box.append(sel, el('div', { class: 'lieu', style: 'margin-top:8px' },
    wi, el('span', { text: '× mm', style: 'flex:none;color:var(--texte2)' }), hi));
  return box;
}
function editableList(arr, onRename, onDel, onAdd, ph){
  const wrap = el('div');
  arr.forEach(v => {
    const row = el('div', { class: 'lieu' });
    const inp = el('input'); inp.value = v; inp.onchange = () => onRename(v, inp.value);
    row.append(inp, el('button', { text: '✕', onclick: () => { if (confirm('Supprimer « ' + v + ' » ?')){ onDel(v); render(); } } }));
    wrap.append(row);
  });
  const add = el('div', { class: 'lieu' });
  const ai = el('input', { placeholder: ph });
  add.append(ai, el('button', { text: 'Ajouter', onclick: () => { if (ai.value.trim()){ onAdd(ai.value); ai.value = ''; render(); } } }));
  wrap.append(add);
  return wrap;
}
function renderSet(){
  const d = D(), s = state.settings;
  // taille
  const sc = $('#ui-scale'); sc.innerHTML = '';
  SCALES.forEach(([v, lbl]) => sc.append(el('button', { class: (Math.abs((d.uiScale || 1) - v) < 0.001 ? 'sel' : ''), text: lbl,
    onclick: () => { d.uiScale = v; applyScale(); touch(); renderSet(); } })));
  // collections
  const cbox = $('#collections'); cbox.innerHTML = '';
  for (const [id, c] of Object.entries(d.collections)){
    const row = el('div', { class: 'lieu' });
    const inp = el('input'); inp.value = c.name; inp.onchange = () => { c.name = inp.value.trim() || c.name; touch(); };
    row.append(
      el('button', { class: id === d.activeCollection ? 'primary' : '', text: id === d.activeCollection ? '● active' : 'activer',
        style: 'flex:none;width:auto;padding:9px 10px', onclick: () => { d.activeCollection = id; touch(); render(); } }),
      inp,
      el('button', { text: '✕', onclick: () => { if (confirm('Supprimer la collection « ' + c.name + ' » et toutes ses cartes ?')){ delCollection(id); render(); } } }));
    cbox.append(row);
  }
  // detail collection active
  const dt = $('#coll-detail'); dt.innerHTML = '';
  dt.append(el('h3', { text: 'Collection active : ' + CC().name }));
  dt.append(el('div', { class: 'hint', text: 'Parties' }),
    editableList(CC().parts, renamePart, delPart, addPart, 'ex. Part 1'));
  dt.append(el('div', { class: 'hint', text: 'Raretés' }),
    editableList(CC().rarities, renameRarity, delRarity, addRarity, 'ex. Prism'));
  dt.append(el('div', { class: 'hint', text: 'Format des cartes — cadre photo + redressement' }), cardFormatBox());

  // lieux
  const pb = $('#places'); pb.innerHTML = '';
  (d.places || []).forEach(p => {
    const row = el('div', { class: 'lieu' });
    const inp = el('input'); inp.value = p.name; inp.onchange = () => renamePlace(p.id, inp.value);
    row.append(inp, el('button', { text: '✕', onclick: () => { if (confirm('Supprimer « ' + p.name + ' » ?')){ delPlace(p.id); renderSet(); } } }));
    pb.append(row);
  });
  if (!(d.places || []).length) pb.append(el('div', { class: 'hint', text: 'Aucun lieu.' }));

  $('#opt-autodetect').checked = !!s.detectOn;
  if (cvReady()) setCvStatus('module de détection prêt — gardé hors-ligne.');

  $('#s-owner').value = s.owner; $('#s-repo').value = s.repo; $('#s-path').value = s.path || 'collection.json';
  $('#s-token').value = s.token; $('#s-rate').value = d.rateJpyEur;
  $('#stat-local').textContent = `Binder v${APP_VERSION} · ${Object.keys(d.collections).length} collection(s) · maj ${d.updatedAt ? new Date(d.updatedAt).toLocaleString('fr-FR') : '—'}`;
  paintSwStatus();
}

// ---------------------------------------------------------------- feuilles
function openSheet(id){
  const c = cards().find(x => x.id === id); if (!c) return;
  const it = { owned: false, qty: 0, cond: '', wish: 0, paid: 0, where: '', notes: '', ...item(id) };
  const sh = $('#sheet'); sh.innerHTML = '';
  sh.append(el('button', { class: 'close', text: '×', onclick: closeSheet }),
    el('h2', { text: c.name }),
    el('div', { class: 'hint', text: `${c.part || '—'} · n°${c.no} · ${c.rarity || '—'}${c.nameJp ? ' · ' + c.nameJp : ''}` }));

  const line = el('div', { class: 'row' });
  line.append(el('button', { class: it.owned ? 'primary' : '', text: it.owned ? '✓ Je l\'ai' : 'Je ne l\'ai pas',
    onclick: () => { const o = !item(id).owned; setItem(id, { owned: o, qty: o ? Math.max(1, item(id).qty || 0) : 0 }); openSheet(id); render(); } }));
  const ql = el('label', { text: 'Exemplaires' });
  const qi = el('input', { type: 'number', min: 0, value: it.qty || 0 });
  qi.onchange = () => { setItem(id, { qty: Math.max(0, +qi.value || 0), owned: (+qi.value || 0) > 0 }); openSheet(id); render(); };
  ql.append(qi); line.append(ql); sh.append(line);

  sh.append(seg('État', CONDS.map(v => v || '—'), CONDS.indexOf(it.cond), i => { setItem(id, { cond: CONDS[i] }); render(); }));
  sh.append(seg('Priorité wishlist', WISH, it.wish || 0, i => { setItem(id, { wish: i }); render(); }));

  const row2 = el('div', { class: 'row' });
  row2.append(field('Prix d\'achat (¥)', 'number', it.paid || '', v => setItem(id, { paid: +v || 0 })));
  const wl = el('label', { text: 'Lieu d\'achat' });
  const ws = el('select');
  ws.append(el('option', { value: '', text: '—' }));
  (D().places || []).forEach(p => ws.append(el('option', { value: p.id, text: p.name })));
  ws.append(el('option', { value: '__new', text: '＋ Nouveau lieu…' }));
  ws.value = it.where || '';
  ws.onchange = () => { if (ws.value === '__new'){ const n = prompt('Nom du lieu :'); setItem(id, { where: n ? addPlace(n) : '' }); openSheet(id); render(); } else { setItem(id, { where: ws.value }); render(); } };
  wl.append(ws); row2.append(wl); sh.append(row2);

  const nl = el('label', { style: 'display:block;font-size:13.5px;color:var(--texte2);margin-top:13px', text: 'Notes' });
  const nt = el('textarea', { rows: 2 }); nt.value = it.notes || '';
  nt.onchange = () => setItem(id, { notes: nt.value });
  nl.append(nt); sh.append(nl);

  sh.append(el('div', { class: 'imgs' }, imgSlot(id, 'front', 'Recto'), imgSlot(id, 'back', 'Verso')));
  sh.append(el('div', { class: 'edit-actions' },
    el('button', { text: '✎ Modifier la fiche', onclick: () => openCardEdit(id) }),
    el('button', { class: 'danger', text: '🗑 Supprimer la carte', onclick: async () => { if (confirm('Supprimer cette carte de la checklist ?')){ await delCard(id); closeSheet(); render(); } } })));

  $('#sheet-bg').classList.add('open');
  requestAnimationFrame(() => sh.classList.add('open'));
}
function openCardEdit(id){
  const c = id ? cards().find(x => x.id === id) : { part: CC().parts[0] || '', no: '', name: '', nameJp: '', rarity: CC().rarities[0] || '' };
  const sh = $('#sheet'); sh.innerHTML = '';
  sh.append(el('button', { class: 'close', text: '×', onclick: () => (id ? openSheet(id) : closeSheet()) }),
    el('h2', { text: id ? 'Modifier la carte' : 'Nouvelle carte' }));
  const partSel = el('select'), rarSel = el('select');
  const fillSel = (sel, opts, val, addLbl) => {
    sel.innerHTML = '';
    opts.forEach(o => sel.append(el('option', { value: o, text: o })));
    sel.append(el('option', { value: '__new', text: addLbl }));
    sel.value = opts.includes(val) ? val : (opts[0] || '');
  };
  fillSel(partSel, CC().parts, c.part, '＋ Nouvelle partie…');
  fillSel(rarSel, CC().rarities, c.rarity, '＋ Nouvelle rareté…');
  partSel.onchange = () => { if (partSel.value === '__new'){ const n = prompt('Nom de la partie :'); if (n) addPart(n); fillSel(partSel, CC().parts, n || c.part, '＋ Nouvelle partie…'); } };
  rarSel.onchange = () => { if (rarSel.value === '__new'){ const n = prompt('Nom de la rareté :'); if (n) addRarity(n); fillSel(rarSel, CC().rarities, n || c.rarity, '＋ Nouvelle rareté…'); } };

  const noI = el('input', { placeholder: 'n°', value: c.no });
  const nameI = el('input', { placeholder: 'Nom', value: c.name });
  const jpI = el('input', { placeholder: 'Nom japonais (option)', value: c.nameJp });
  sh.append(
    el('div', { class: 'row' }, el('label', { text: 'Partie' }, partSel), el('label', { text: 'N°' }, noI)),
    el('div', { class: 'row' }, el('label', { text: 'Rareté' }, rarSel)),
    el('label', { style: 'display:block;font-size:13.5px;color:var(--texte2);margin-top:13px', text: 'Nom' }, nameI),
    el('label', { style: 'display:block;font-size:13.5px;color:var(--texte2);margin-top:10px', text: 'Nom japonais' }, jpI),
    el('div', { class: 'edit-actions' },
      el('button', { class: 'primary', text: 'Enregistrer', onclick: () => {
        const o = { part: partSel.value === '__new' ? '' : partSel.value, no: noI.value.trim(),
          name: nameI.value.trim() || 'Sans nom', nameJp: jpI.value.trim(), rarity: rarSel.value === '__new' ? '' : rarSel.value };
        if (id){ editCard(id, o); openSheet(id); } else { const nid = addCard(o); openSheet(nid); }
        render();
      } }),
      el('button', { text: 'Annuler', onclick: () => (id ? openSheet(id) : closeSheet()) })));
  $('#sheet-bg').classList.add('open');
  requestAnimationFrame(() => sh.classList.add('open'));
}
function closeSheet(){ $('#sheet').classList.remove('open'); $('#sheet-bg').classList.remove('open'); }
function seg(label, opts, sel, cb){
  const w = el('div', {}, el('div', { class: 'hint', text: label }));
  const s = el('div', { class: 'seg' });
  opts.forEach((o, i) => s.append(el('button', { class: i === sel ? 'sel' : '', text: o, onclick: () => { cb(i); [...s.children].forEach((b, j) => b.classList.toggle('sel', j === i)); } })));
  w.append(s); return w;
}
function field(label, type, val, cb){
  const l = el('label', { text: label });
  const i = el('input', { type }); i.value = val ?? ''; i.onchange = () => cb(i.value);
  l.append(i); return l;
}
function imgSlot(id, side, cap){
  const w = el('div', { class: 'imgslot' });
  const box = el('div', { class: 'box', text: 'ajouter' });
  const inp = el('input', { type: 'file', accept: 'image/*' });
  imgURL(id, side).then(u => { if (u){ box.textContent = ''; box.style.backgroundImage = `url(${u})`; } });
  const camOK = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  box.onclick = () => (camOK ? openCamera(id, side) : inp.click());
  inp.onchange = () => inp.files[0] && ingestImage(id, side, inp.files[0]);
  w.append(box, inp, el('div', { class: 'cap', text: cap }),
    el('div', { class: 'acts' },
      camOK ? el('button', { text: 'Fichier', onclick: () => inp.click() }) : null,
      el('button', { text: 'Coller', onclick: () => pasteImageTo(id, side) }),
      el('button', { text: 'retirer', onclick: async () => { await delImage(id, side); openSheet(id); render(); } })));
  return w;
}

// ---------------------------------------------------------------- version / mise a jour
function swCacheName(){
  const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (!ctrl) return Promise.resolve('');
  return new Promise(res => {
    const ch = new MessageChannel();
    ch.port1.onmessage = ev => res((ev.data && ev.data.swCache) || '');
    try { ctrl.postMessage('version', [ch.port2]); } catch (_) { res(''); }
    setTimeout(() => res(''), 800);
  });
}
async function paintSwStatus(){
  const e = $('#sw-status'); if (!e) return;
  if (!('serviceWorker' in navigator)){ e.textContent = ''; return; }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sw = await swCacheName();
    const want = 'binder-v' + APP_VERSION;
    if (reg && reg.waiting) e.textContent = 'Mise à jour prête — touche « Recharger la dernière version ».';
    else if (sw && sw !== want) e.textContent = `⚠ service worker ${sw} alors que l'app est en v${APP_VERSION} — recharge.`;
    else if (navigator.serviceWorker.controller) e.textContent = `hors-ligne actif · ${sw || 'sw ok'}`;
    else e.textContent = 'chargé depuis le réseau (cache hors-ligne pas encore actif).';
  } catch (_) { e.textContent = ''; }
}
async function forceUpdate(){
  toast('Rechargement propre…');
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== 'binder-opencv').map(k => caches.delete(k)));
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map(r => r.unregister().catch(() => {})));   // SW reinstalle a neuf au reload
  } catch (_) {}
  setTimeout(() => location.reload(), 250);
}

// ---------------------------------------------------------------- export / import / share
function exportJSON(){
  const blob = new Blob([JSON.stringify(D(), null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `binder-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
}
function importJSON(file){
  const rd = new FileReader();
  rd.onload = () => { try { const d = JSON.parse(rd.result);
    state.data = migrate({ ...d, updatedAt: Date.now() });
    state.dirty = true; DB.set('kv', 'collection', D()); applyScale(); render(); toast('Importé'); scheduleSync();
  } catch { toast('Fichier invalide'); } };
  rd.readAsText(file);
}
async function shareWant(){
  const miss = cards().filter(c => !item(c.id).owned), byPart = {};
  miss.forEach(c => { (byPart[c.part || 'Sans partie'] ||= []).push(`  n°${c.no} ${c.name}${c.rarity ? ' [' + c.rarity + ']' : ''}`); });
  let txt = `${CC().name} — recherchées (${miss.length})\n\n`;
  for (const p of Object.keys(byPart)) txt += p + '\n' + byPart[p].join('\n') + '\n\n';
  try { await navigator.share({ title: 'Binder', text: txt }); }
  catch { try { await navigator.clipboard.writeText(txt); toast('Liste copiée'); } catch { toast('Partage indisponible'); } }
}

// ---------------------------------------------------------------- migration
function migrate(raw){
  raw = raw || {};
  if (raw.collections){ // deja v3
    const d = { ...blankData(), ...raw };
    d.version = 3; d.places = d.places || []; d.uiScale = d.uiScale || 1; d.rateJpyEur = d.rateJpyEur || 0.0061;
    for (const c of Object.values(d.collections)){
      c.parts = c.parts || []; c.rarities = c.rarities || []; c.cards = c.cards || []; c.items = c.items || {};
      if (!c.cardW || !c.cardH){ const sb = /super\s*battle/i.test(c.name || ''); c.cardW = sb ? 52.5 : 63; c.cardH = sb ? 79 : 88; }
      migrateItems(c.items, d);
    }
    if (!d.activeCollection || !d.collections[d.activeCollection]) d.activeCollection = Object.keys(d.collections)[0] || '';
    if (!d.activeCollection){ const id = rid('c'); d.collections[id] = seedCollection(); d.activeCollection = id; }
    return d;
  }
  // v1/v2 : items a plat + checklist bundlee -> une collection "Super Battle"
  const d = blankData();
  d.rateJpyEur = raw.rateJpyEur || 0.0061;
  d.places = raw.places || [];
  const c = seedCollection();
  c.items = raw.items || {};
  migrateItems(c.items, d);
  const id = rid('c'); d.collections[id] = c; d.activeCollection = id;
  return d;
}
function migrateItems(items, d){
  const map = { NM: 'parfait', EX: 'parfait', GD: 'bon', PL: 'mauvais' };
  for (const it of Object.values(items || {})){
    if (map[it.cond]) it.cond = map[it.cond];
    if (it.target != null) delete it.target;
    if (it.acqDate != null) delete it.acqDate;
    if (it.acqWhere){
      let p = (d.places ||= []).find(x => x.name.toLowerCase() === String(it.acqWhere).toLowerCase());
      if (!p){ p = { id: rid('l'), name: it.acqWhere }; d.places.push(p); }
      it.where = p.id; delete it.acqWhere;
    }
  }
}

// ---------------------------------------------------------------- boot
async function boot(){
  try { SEED = await (await fetch('data/cards.json', { cache: 'reload' })).json(); } catch { SEED = null; }
  const [saved, settings, sha] = await Promise.all([DB.get('kv', 'collection'), DB.get('kv', 'settings'), DB.get('kv', 'sha')]);
  state.data = migrate(saved || null);
  if (settings) state.settings = { path: 'collection.json', ...settings };
  state.settings.detectOn = state.settings.detectOn === true;   // OpenCV desactive par defaut (evite le gel)
  state.sha = sha || null;
  applyScale();
  $('#app-ver').textContent = 'v' + APP_VERSION;

  $('#nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
  $('#btn-refresh').addEventListener('click', forceUpdate);
  $('#sync').addEventListener('click', () => sync(true));
  $('#coll-pick').addEventListener('change', e => { D().activeCollection = e.target.value; touch(); render(); });
  ['q', 'f-part', 'f-rar', 'f-stat'].forEach(id => $('#' + id).addEventListener('input', renderColl));
  $('#btn-add-card').addEventListener('click', () => openCardEdit(null));
  $('#sheet-bg').addEventListener('click', closeSheet);
  $('#share-want').addEventListener('click', shareWant);
  $('#btn-export').addEventListener('click', exportJSON);
  $('#btn-import').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', e => e.target.files[0] && importJSON(e.target.files[0]));
  $('#add-coll').addEventListener('click', () => { const v = $('#new-coll').value.trim(); if (v){ addCollection(v); $('#new-coll').value = ''; render(); } });
  $('#seed-sb').addEventListener('click', importSuperBattle);
  $('#add-place').addEventListener('click', () => { const v = $('#new-place').value; if (v.trim()){ addPlace(v); $('#new-place').value = ''; renderSet(); } });
  const saveSettings = () => {
    state.settings = { ...state.settings, owner: $('#s-owner').value.trim(), repo: $('#s-repo').value.trim(),
      path: $('#s-path').value.trim() || 'collection.json', token: $('#s-token').value.trim() };
    DB.set('kv', 'settings', state.settings); paintSync();
  };
  ['s-owner', 's-repo', 's-path', 's-token'].forEach(id => $('#' + id).addEventListener('change', saveSettings));
  $('#s-rate').addEventListener('change', () => { D().rateJpyEur = +$('#s-rate').value || 0.0061; touch(); render(); });
  $('#opt-autodetect').addEventListener('change', e => {
    state.settings.detectOn = e.target.checked;
    DB.set('kv', 'settings', state.settings);
    if (e.target.checked){ toast('Le module OpenCV se chargera à la prochaine photo (peut figer quelques secondes).'); }
  });

  $('#adj-cancel').addEventListener('click', () => closeAdjust(null));
  $('#adj-skip').addEventListener('click', async () => closeAdjust(await exportCanvas(adjSrc)));
  $('#adj-ok').addEventListener('click', async () => closeAdjust(await exportCanvas(await adjustWarp())));
  $('#adj-rot').addEventListener('click', adjustRotate);
  $('#adj-redetect').addEventListener('click', manualDetect);
  $('#adj-full').addEventListener('click', resetPts);
  $('#cam-cancel').addEventListener('click', stopCam);
  $('#cam-shot').addEventListener('click', camCapture);
  addEventListener('resize', () => { if ($('#adjust').classList.contains('open')) layoutAdjust(false); });

  window.addEventListener('online', () => { paintSync(); sync(); });
  window.addEventListener('offline', paintSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  show('coll');
  if (syncReady() && navigator.onLine) sync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
