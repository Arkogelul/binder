/* Binder v2 — suivi de collection de cartes, hors-ligne, synchro GitHub.
   Local d'abord (IndexedDB). Synchro : collection.json dans un depot GitHub
   prive via l'API Contents + un jeton personnel. */
'use strict';

// ---------------------------------------------------------------- helpers
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CONDS = ['', 'parfait', 'bon', 'mauvais'];
const WISH  = ['—', 'basse', 'moyenne', 'haute'];
const MAXPX = 1100;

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
function fmtYen(n){ return '¥ ' + nf(n); }
function fmtEur(n){ return '€ ' + nf((+n || 0) * state.coll.rateJpyEur); }
function money(n){ return n ? `${fmtYen(n)} <span class="eur">${fmtEur(n)}</span>` : ''; }
let toastT;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
const b64enc = s => btoa(unescape(encodeURIComponent(s)));
const b64dec = s => decodeURIComponent(escape(atob(s)));
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
function loadImg(src){ return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }

// ---------------------------------------------------------------- IndexedDB
const DB = {
  _p: null,
  open(){ return this._p || (this._p = new Promise((res, rej) => {
    const r = indexedDB.open('binder', 1);
    r.onupgradeneeded = () => { const db = r.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  })); },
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

// ---------------------------------------------------------------- state
const state = {
  view: 'coll',
  checklist: { cards: [], rarities: [], set: '', setJp: '' },
  coll: { version: 2, updatedAt: 0, rateJpyEur: 0.0061, places: [], items: {} },
  settings: { owner: '', repo: '', path: 'collection.json', token: '' },
  sha: null, dirty: false, imgURL: {},
};
function item(id){ return state.coll.items[id] || {}; }
function persistColl(){ return DB.set('kv', 'collection', state.coll); }
let saveT;
function touch(){
  state.coll.updatedAt = Date.now(); state.dirty = true;
  clearTimeout(saveT); saveT = setTimeout(() => { persistColl(); scheduleSync(); }, 400);
  paintSync();
}
function setItem(id, patch){
  const cur = { owned: false, qty: 0, cond: '', wish: 0, paid: 0, where: '', notes: '', ...item(id) };
  const next = { ...cur, ...patch };
  if (next.owned && next.qty < 1) next.qty = 1;
  if (!next.owned) next.qty = 0;
  const empty = !next.owned && !next.qty && !next.cond && !next.wish && !next.paid && !next.notes && !next.where;
  if (empty) delete state.coll.items[id]; else state.coll.items[id] = next;
  touch();
}

// -------- lieux --------
function placeName(id){ const p = (state.coll.places || []).find(x => x.id === id); return p ? p.name : ''; }
function addPlace(name){
  name = (name || '').trim(); if (!name) return '';
  state.coll.places = state.coll.places || [];
  let p = state.coll.places.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!p){ p = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name }; state.coll.places.push(p); touch(); }
  return p.id;
}
function renamePlace(id, name){ const p = state.coll.places.find(x => x.id === id); if (p && name.trim()){ p.name = name.trim(); touch(); } }
function delPlace(id){
  state.coll.places = state.coll.places.filter(x => x.id !== id);
  for (const it of Object.values(state.coll.items)) if (it.where === id) it.where = '';
  touch();
}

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

// export d'un canvas -> blob jpeg borne
function exportCanvas(cv){
  const s = Math.min(1, MAXPX / Math.max(cv.width, cv.height));
  let out = cv;
  if (s < 1){ out = canvas(Math.round(cv.width * s), Math.round(cv.height * s)); out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height); }
  return new Promise(res => out.toBlob(b => res(b), 'image/jpeg', 0.85));
}

// ---- ecran d'ajustement : recadrage 4 coins + redressement ----
let adjSrc = null, adjPts = [], adjResolve = null;
function openAdjust(blob){
  return new Promise(async (resolve) => {
    adjResolve = resolve;
    const img = await loadImg(URL.createObjectURL(blob));
    adjSrc = canvas(img.naturalWidth, img.naturalHeight);
    adjSrc.getContext('2d').drawImage(img, 0, 0);
    $('#adjust').classList.add('open');
    layoutAdjust(true);
  });
}
function layoutAdjust(resetPts){
  const stage = $('#adj-stage'), im = $('#adj-img');
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const s = Math.min(sw / adjSrc.width, sh / adjSrc.height);
  const dw = adjSrc.width * s, dh = adjSrc.height * s;
  const ox = (sw - dw) / 2, oy = (sh - dh) / 2;
  im.src = adjSrc.toDataURL('image/jpeg', 0.9);
  im.style.left = ox + 'px'; im.style.top = oy + 'px';
  im.style.width = dw + 'px'; im.style.height = dh + 'px';
  adjSrc._disp = { s, ox, oy, dw, dh };
  if (resetPts){
    const mx = dw * 0.10, my = dh * 0.08;
    adjPts = [ { x: ox + mx, y: oy + my }, { x: ox + dw - mx, y: oy + my },
               { x: ox + dw - mx, y: oy + dh - my }, { x: ox + mx, y: oy + dh - my } ];
  }
  $('#adj-svg').setAttribute('viewBox', `0 0 ${sw} ${sh}`);
  drawHandles();
}
function drawHandles(){
  const stage = $('#adj-stage');
  $$('.h', stage).forEach(h => h.remove());
  adjPts.forEach((p, i) => {
    const h = el('div', { class: 'h', 'data-i': i });
    h.style.left = p.x + 'px'; h.style.top = p.y + 'px';
    h.addEventListener('pointerdown', e => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const move = ev => {
        const r = stage.getBoundingClientRect();
        adjPts[i] = { x: Math.max(0, Math.min(stage.clientWidth, ev.clientX - r.left)),
                      y: Math.max(0, Math.min(stage.clientHeight, ev.clientY - r.top)) };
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
  ctx.setTransform(a, b, c, d, e, f);
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}
function adjustWarp(){
  const { s, ox, oy } = adjSrc._disp;
  const q = adjPts.map(p => ({ x: (p.x - ox) / s, y: (p.y - oy) / s })); // -> px source
  let w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  let h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  w = Math.max(60, Math.round(w)); h = Math.max(60, Math.round(h));
  const cv = canvas(w, h), ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const D = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  drawTri(ctx, adjSrc, [q[0], q[1], q[2]], [D[0], D[1], D[2]]);
  drawTri(ctx, adjSrc, [q[0], q[2], q[3]], [D[0], D[2], D[3]]);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return cv;
}
function adjustRotate(){
  const r = canvas(adjSrc.height, adjSrc.width);
  const c = r.getContext('2d');
  c.translate(r.width, 0); c.rotate(Math.PI / 2);
  c.drawImage(adjSrc, 0, 0);
  adjSrc = r; layoutAdjust(true);
}
function closeAdjust(result){
  $('#adjust').classList.remove('open');
  const r = adjResolve; adjResolve = null; adjSrc = null;
  r && r(result || null);
}

// pipeline : image entrante -> ajustement -> stockage
async function ingestImage(id, side, blob){
  const adjusted = await openAdjust(blob);
  if (!adjusted) return;
  await storeImage(id, side, adjusted);
  toast('Image enregistrée');
  openSheet(id); render();
}
async function pasteImageTo(id, side){
  try {
    const items = await navigator.clipboard.read();
    for (const it of items){
      const t = it.types.find(x => x.startsWith('image/'));
      if (t){ const b = await it.getType(t); return ingestImage(id, side, b); }
    }
    toast('Aucune image dans le presse-papier');
  } catch (e){ toast('Collage refusé — utilise l\'appareil photo'); }
}

// ---------------------------------------------------------------- sync GitHub
function ghURL(){ const s = state.settings; return `https://api.github.com/repos/${s.owner}/${s.repo}/contents/${s.path}`; }
function ghHeaders(){ return { 'Authorization': 'Bearer ' + state.settings.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
function syncReady(){ const s = state.settings; return s.owner && s.repo && s.path && s.token; }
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
  const merged = { ...(remote.items || {}) };
  for (const [k, v] of Object.entries(state.coll.items)) merged[k] = v;
  state.coll.items = merged;
  const byId = new Map((state.coll.places || []).map(p => [p.id, p]));
  for (const p of (remote.places || [])) if (!byId.has(p.id)) (state.coll.places ||= []).push(p);
  state.coll.rateJpyEur = state.coll.rateJpyEur || remote.rateJpyEur || 0.0061;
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
      if (!state.dirty && (data.updatedAt || 0) >= (state.coll.updatedAt || 0)){ state.coll = migrate(data); state.sha = sha; }
      else if ((data.updatedAt || 0) > (state.coll.updatedAt || 0)){ mergeInto(migrate(data)); state.coll.updatedAt = Date.now(); state.dirty = true; state.sha = sha; toast('Fusion : le distant avait changé'); }
      else state.sha = sha;
    }
    await persistColl();
    if (state.dirty || !data){
      let r = await ghPut(state.coll, state.sha);
      if (r.conflict){ const g = await ghGet(); mergeInto(migrate(g.data || { items: {} })); r = await ghPut(state.coll, g.sha); }
      if (r.sha){ state.sha = r.sha; state.dirty = false; }
    }
    await DB.set('kv', 'sha', state.sha);
    paintSync(); render();
  } catch (e){ console.warn(e); paintSync('err'); if (manual) toast('Erreur synchro : ' + e.message); }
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

// ---------------------------------------------------------------- rendu
const nav = { coll: 'v-coll', want: 'v-want', dup: 'v-dup', sum: 'v-sum', set: 'v-set' };
function show(v){
  state.view = v;
  for (const [k, id] of Object.entries(nav)) $('#' + id).hidden = k !== v;
  $$('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  window.scrollTo(0, 0); render();
}
function render(){
  ({ coll: renderColl, want: renderWant, dup: renderDup, sum: renderSum, set: renderSet }[state.view] || (() => {}))();
  paintSync();
}
function ownedCount(cards){ return cards.filter(c => item(c.id).owned).length; }

function cardRow(c, opts = {}){
  const it = item(c.id);
  const row = el('div', { class: 'card' + (it.owned ? ' owned' : ''), onclick: e => { if (!e.target.closest('button')) openSheet(c.id); } });
  const th = el('div', { class: 'thumb', text: c.no });
  imgURL(c.id, 'front').then(u => { if (u){ th.textContent = ''; th.style.backgroundImage = `url(${u})`; } });
  const mid = el('div', { class: 'mid' },
    el('div', { class: 'nm' }, c.name,
      el('span', { class: 'tag ' + c.rarity, text: c.rarity === 'Regular' ? 'REG' : c.rarity === 'Prism' ? 'PRISM' : 'SP' }),
      it.wish ? el('span', { class: 'tag wish', text: 'WISH ' + it.wish }) : null),
    el('div', { class: 'sub' }, `${c.part} · n°${c.no}${c.nameJp ? ' · ' + c.nameJp : ''}${it.cond ? ' · ' + it.cond : ''}`,
      it.paid ? el('span', { class: 'price', html: '  ' + money(it.paid) }) : null));
  const right = el('div', { class: 'right' });
  if (opts.qty !== false){
    const q = el('div', { class: 'qty' });
    q.append(
      el('button', { text: '−', onclick: () => { const n = Math.max(0, (item(c.id).qty || 0) - 1); setItem(c.id, { qty: n, owned: n > 0 }); renderColl(); } }),
      el('span', { text: it.qty || 0 }),
      el('button', { text: '+', onclick: () => { setItem(c.id, { owned: true, qty: (item(c.id).qty || 0) + 1 }); renderColl(); } }));
    right.append(q);
  }
  right.append(el('button', { class: 'have' + (it.owned ? ' on' : ''), text: it.owned ? '✓' : '', title: 'J\'ai',
    onclick: () => { const o = !item(c.id).owned; setItem(c.id, { owned: o, qty: o ? Math.max(1, item(c.id).qty || 0) : 0 }); renderColl(); } }));
  row.append(th, mid, right);
  return row;
}
function sortCards(a, b){ return cmp(natkey(a.part), natkey(b.part)) || cmp(natkey(a.no), natkey(b.no)) || a.rarity.localeCompare(b.rarity); }

function filtered(){
  const q = $('#q').value.trim().toLowerCase();
  const fp = $('#f-part').value, fr = $('#f-rar').value, fs = $('#f-stat').value;
  return state.checklist.cards.filter(c => {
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
  const all = state.checklist.cards, own = ownedCount(all), tot = all.length;
  $('#prog').innerHTML =
    `<div class="lbl"><span>${state.checklist.set || 'Collection'}</span><span>${own} / ${tot}</span></div>
     <div class="track"><div class="fill" style="width:${tot ? own / tot * 100 : 0}%"></div></div>`;
  const list = $('#list'); list.innerHTML = '';
  const rows = filtered();
  if (!rows.length){ list.append(el('div', { class: 'vide', text: 'Aucune carte.' })); return; }
  let part = null;
  for (const c of rows){
    if (c.part !== part){
      part = c.part;
      const inPart = all.filter(x => x.part === part);
      list.append(el('div', { class: 'grp' }, part, el('span', {}, el('span', { class: 'n', text: ownedCount(inPart) }), ' / ' + inPart.length)));
    }
    list.append(cardRow(c));
  }
}
function renderWant(){
  const box = $('#wantlist'); box.innerHTML = '';
  const miss = state.checklist.cards.filter(c => !item(c.id).owned)
    .sort((a, b) => (item(b.id).wish || 0) - (item(a.id).wish || 0) || sortCards(a, b));
  if (!miss.length){ box.append(el('div', { class: 'vide', text: 'Collection complète.' })); return; }
  let part = null;
  for (const c of miss){ if (c.part !== part){ part = c.part; box.append(el('div', { class: 'grp', text: part })); } box.append(cardRow(c, { qty: false })); }
}
function renderDup(){
  const box = $('#duplist'); box.innerHTML = '';
  const dup = state.checklist.cards.filter(c => (item(c.id).qty || 0) >= 2).sort(sortCards);
  if (!dup.length){ box.append(el('div', { class: 'vide', text: 'Aucun doublon.' })); return; }
  for (const c of dup){ const r = cardRow(c, { qty: false }); r.querySelector('.right').prepend(el('span', { class: 'price', text: '×' + (item(c.id).qty - 1) + ' en trop' })); box.append(r); }
}
function renderSum(){
  const cs = state.checklist.cards, own = cs.filter(c => item(c.id).owned);
  const paid = own.reduce((s, c) => s + (+item(c.id).paid || 0), 0);
  const dupes = cs.reduce((s, c) => s + Math.max(0, (item(c.id).qty || 0) - 1), 0);
  const byPart = [...new Set(cs.map(c => c.part))].map(p => { const a = cs.filter(c => c.part === p); return `<tr><td>${p}</td><td>${ownedCount(a)} / ${a.length}</td></tr>`; }).join('');
  const byRar = (state.checklist.rarities || []).map(r => { const a = cs.filter(c => c.rarity === r); return a.length ? `<tr><td>${r}</td><td>${ownedCount(a)} / ${a.length}</td></tr>` : ''; }).join('');
  const spend = {};
  own.forEach(c => { const w = item(c.id).where; if (w) spend[w] = (spend[w] || 0) + (+item(c.id).paid || 0); });
  const byLieu = Object.entries(spend).sort((a, b) => b[1] - a[1])
    .map(([id, v]) => `<tr><td>${placeName(id) || '?'}</td><td>${money(v)}</td></tr>`).join('')
    || '<tr><td colspan="2" style="color:var(--texte2)">rien pour l\'instant</td></tr>';
  $('#summary').innerHTML = `
    <div class="set"><h3>Avancement</h3><table>
      <tr><td><b>Total</b></td><td><b>${own.length} / ${cs.length}</b></td></tr>${byPart}${byRar}</table></div>
    <div class="set"><h3>Argent</h3><table>
      <tr><td>Investi (prix payés)</td><td>${money(paid) || '—'}</td></tr>
      <tr><td>Doublons</td><td>${dupes}</td></tr></table></div>
    <div class="set"><h3>Dépenses par lieu</h3><table>${byLieu}</table></div>`;
}
function renderSet(){
  const s = state.settings, c = state.coll;
  $('#s-owner').value = s.owner; $('#s-repo').value = s.repo; $('#s-path').value = s.path || 'collection.json';
  $('#s-token').value = s.token; $('#s-rate').value = c.rateJpyEur;
  $('#stat-local').textContent = `${Object.keys(c.items).length} carte(s) renseignée(s) · maj ${c.updatedAt ? new Date(c.updatedAt).toLocaleString('fr-FR') : '—'}`;
  $('#stat-check').textContent = `${state.checklist.cards.length} cartes dans la checklist (${state.checklist.set || '?'})`;
  const box = $('#places'); box.innerHTML = '';
  (c.places || []).forEach(p => {
    const row = el('div', { class: 'lieu' });
    const inp = el('input'); inp.value = p.name;
    inp.onchange = () => renamePlace(p.id, inp.value);
    row.append(inp, el('button', { text: '✕', onclick: () => { if (confirm('Supprimer « ' + p.name + ' » ?')){ delPlace(p.id); renderSet(); } } }));
    box.append(row);
  });
  if (!(c.places || []).length) box.append(el('div', { class: 'hint', text: 'Aucun lieu.' }));
}

// ---------------------------------------------------------------- feuille de detail
function openSheet(id){
  const c = state.checklist.cards.find(x => x.id === id); if (!c) return;
  const it = { owned: false, qty: 0, cond: '', wish: 0, paid: 0, where: '', notes: '', ...item(id) };
  const sh = $('#sheet'); sh.innerHTML = '';
  sh.append(
    el('button', { class: 'close', text: '×', onclick: closeSheet }),
    el('h2', { text: c.name }),
    el('div', { class: 'hint', text: `${c.part} · n°${c.no} · ${c.rarity}${c.nameJp ? ' · ' + c.nameJp : ''}` }));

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
  (state.coll.places || []).forEach(p => ws.append(el('option', { value: p.id, text: p.name })));
  ws.append(el('option', { value: '__new', text: '＋ Nouveau lieu…' }));
  ws.value = it.where || '';
  ws.onchange = () => {
    if (ws.value === '__new'){ const n = prompt('Nom du lieu :'); const pid = n ? addPlace(n) : ''; setItem(id, { where: pid }); openSheet(id); render(); }
    else { setItem(id, { where: ws.value }); render(); }
  };
  wl.append(ws); row2.append(wl); sh.append(row2);

  const nl = el('label', { style: 'display:block;font-size:13.5px;color:var(--texte2);margin-top:13px', text: 'Notes' });
  const nt = el('textarea', { rows: 2 }); nt.value = it.notes || '';
  nt.onchange = () => setItem(id, { notes: nt.value });
  nl.append(nt); sh.append(nl);

  sh.append(el('div', { class: 'imgs' }, imgSlot(id, 'front', 'Recto'), imgSlot(id, 'back', 'Verso')));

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
  const i = el('input', { type }); i.value = val ?? '';
  i.onchange = () => cb(i.value);
  l.append(i); return l;
}
function imgSlot(id, side, cap){
  const w = el('div', { class: 'imgslot' });
  const box = el('div', { class: 'box', text: 'ajouter' });
  const inp = el('input', { type: 'file', accept: 'image/*', capture: 'environment' });
  imgURL(id, side).then(u => { if (u){ box.textContent = ''; box.style.backgroundImage = `url(${u})`; } });
  box.onclick = () => inp.click();
  inp.onchange = () => inp.files[0] && ingestImage(id, side, inp.files[0]);
  const acts = el('div', { class: 'acts' },
    el('button', { text: 'Coller', onclick: () => pasteImageTo(id, side) }),
    el('button', { text: 'retirer', onclick: async () => { await delImage(id, side); openSheet(id); render(); } }));
  w.append(box, inp, el('div', { class: 'cap', text: cap }), acts);
  return w;
}

// ---------------------------------------------------------------- export / import / share
function exportJSON(){
  const blob = new Blob([JSON.stringify(state.coll, null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `binder-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
}
function importJSON(file){
  const rd = new FileReader();
  rd.onload = () => {
    try { const d = JSON.parse(rd.result); if (!d.items) throw 0;
      state.coll = migrate({ version: 2, rateJpyEur: 0.0061, places: [], ...d, updatedAt: Date.now() });
      state.dirty = true; persistColl(); render(); toast('Importé'); scheduleSync();
    } catch { toast('Fichier invalide'); }
  };
  rd.readAsText(file);
}
async function shareWant(){
  const miss = state.checklist.cards.filter(c => !item(c.id).owned);
  const byPart = {};
  miss.forEach(c => { (byPart[c.part] ||= []).push(`  n°${c.no} ${c.name} [${c.rarity}]`); });
  let txt = `${state.checklist.set} — recherchées (${miss.length})\n\n`;
  for (const p of Object.keys(byPart)) txt += p + '\n' + byPart[p].join('\n') + '\n\n';
  try { await navigator.share({ title: 'Binder — want list', text: txt }); }
  catch { try { await navigator.clipboard.writeText(txt); toast('Liste copiée'); } catch { toast('Partage indisponible'); } }
}

// ---------------------------------------------------------------- migration
function migrate(c){
  c = c || {};
  c.version = 2; c.places = c.places || []; c.items = c.items || {};
  c.rateJpyEur = c.rateJpyEur || 0.0061;
  const map = { NM: 'parfait', EX: 'parfait', GD: 'bon', PL: 'mauvais' };
  for (const it of Object.values(c.items)){
    if (map[it.cond]) it.cond = map[it.cond];
    if (it.target != null) delete it.target;
    if (it.acqDate != null) delete it.acqDate;
    if (it.acqWhere){                     // ancien champ texte -> lieu
      let p = c.places.find(x => x.name.toLowerCase() === String(it.acqWhere).toLowerCase());
      if (!p){ p = { id: 'l' + Math.random().toString(36).slice(2, 8), name: it.acqWhere }; c.places.push(p); }
      it.where = p.id; delete it.acqWhere;
    }
  }
  return c;
}

// ---------------------------------------------------------------- boot
async function loadChecklist(){
  const r = await fetch('data/cards.json', { cache: 'reload' });
  const d = await r.json();
  state.checklist = d;
  const fp = $('#f-part'), fr = $('#f-rar');
  fp.length = 1; [...new Set(d.cards.map(c => c.part))].forEach(p => fp.append(el('option', { value: p, text: p })));
  fr.length = 1; (d.rarities || [...new Set(d.cards.map(c => c.rarity))]).forEach(x => fr.append(el('option', { value: x, text: x })));
}
async function boot(){
  const [coll, settings, sha] = await Promise.all([DB.get('kv', 'collection'), DB.get('kv', 'settings'), DB.get('kv', 'sha')]);
  if (coll) state.coll = migrate(coll);
  if (settings) state.settings = { path: 'collection.json', ...settings };
  state.sha = sha || null;
  await loadChecklist();

  $('#nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
  $('#sync').addEventListener('click', () => sync(true));
  ['q', 'f-part', 'f-rar', 'f-stat'].forEach(id => $('#' + id).addEventListener('input', renderColl));
  $('#sheet-bg').addEventListener('click', closeSheet);
  $('#share-want').addEventListener('click', shareWant);
  $('#btn-export').addEventListener('click', exportJSON);
  $('#btn-import').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', e => e.target.files[0] && importJSON(e.target.files[0]));
  $('#btn-reload-check').addEventListener('click', async () => { await loadChecklist(); render(); toast('Checklist rechargée'); });
  $('#btn-pull').addEventListener('click', () => sync(true));
  $('#btn-push').addEventListener('click', () => sync(true));
  $('#add-place').addEventListener('click', () => { const v = $('#new-place').value; if (v.trim()){ addPlace(v); $('#new-place').value = ''; renderSet(); } });
  const saveSettings = () => {
    state.settings = { owner: $('#s-owner').value.trim(), repo: $('#s-repo').value.trim(),
      path: $('#s-path').value.trim() || 'collection.json', token: $('#s-token').value.trim() };
    DB.set('kv', 'settings', state.settings); paintSync();
  };
  ['s-owner', 's-repo', 's-path', 's-token'].forEach(id => $('#' + id).addEventListener('change', saveSettings));
  $('#s-rate').addEventListener('change', () => { state.coll.rateJpyEur = +$('#s-rate').value || 0.0061; touch(); render(); });

  // ecran d'ajustement
  $('#adj-cancel').addEventListener('click', () => closeAdjust(null));
  $('#adj-skip').addEventListener('click', async () => { const b = await exportCanvas(adjSrc); closeAdjust(b); });
  $('#adj-ok').addEventListener('click', async () => { const b = await exportCanvas(adjustWarp()); closeAdjust(b); });
  $('#adj-rot').addEventListener('click', adjustRotate);
  addEventListener('resize', () => { if ($('#adjust').classList.contains('open')) layoutAdjust(false); });

  window.addEventListener('online', () => { paintSync(); sync(); });
  window.addEventListener('offline', paintSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  show('coll');
  if (syncReady() && navigator.onLine) sync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
