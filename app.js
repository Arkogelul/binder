/* Binder v1 — suivi de collection de cartes, hors-ligne, synchro GitHub.
   Tout est local (IndexedDB). La synchro pousse/tire collection.json dans un
   depot GitHub prive via l'API Contents + un jeton personnel. */
'use strict';

// ---------------------------------------------------------------- helpers
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const CONDS = ['', 'NM', 'EX', 'GD', 'PL'];
const WISH  = ['—', 'basse', 'moyenne', 'haute'];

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
function fmtYen(n){ return '¥ ' + (Math.round(+n || 0)).toLocaleString('fr-FR').replace(/ /g,' '); }
function fmtEur(n){ return '€ ' + (Math.round((+n || 0) * state.coll.rateJpyEur)).toLocaleString('fr-FR').replace(/ /g,' '); }
function money(n){ return n ? `${fmtYen(n)} <span class="eur">${fmtEur(n)}</span>` : ''; }
let toastT;
function toast(msg){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
const b64enc = s => btoa(unescape(encodeURIComponent(s)));
const b64dec = s => decodeURIComponent(escape(atob(s)));

// ---------------------------------------------------------------- IndexedDB
const DB = {
  _p: null,
  open() {
    return this._p || (this._p = new Promise((res, rej) => {
      const r = indexedDB.open('binder', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  },
  async _tx(store, mode) { return (await this.open()).transaction(store, mode).objectStore(store); }, // eslint-disable-line
  get(store, key) { return this.open().then(db => new Promise((res, rej) => {
    const r = db.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  })); },
  set(store, key, val) { return this.open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(val, key);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  })); },
  del(store, key) { return this.open().then(db => new Promise((res) => {
    const t = db.transaction(store, 'readwrite'); t.objectStore(store).delete(key);
    t.oncomplete = () => res();
  })); },
};

// ---------------------------------------------------------------- state
const state = {
  view: 'coll',
  checklist: { cards: [], rarities: [], set: '', setJp: '' },
  coll: { version: 1, updatedAt: 0, rateJpyEur: 0.0061, items: {} },
  settings: { owner: '', repo: '', path: 'collection.json', token: '' },
  sha: null,
  dirty: false,
  imgURL: {},        // cache cardId:side -> objectURL
};

function item(id) { return state.coll.items[id] || {}; }
function persistColl() { return DB.set('kv', 'collection', state.coll); }
let saveT;
function touch() {
  state.coll.updatedAt = Date.now();
  state.dirty = true;
  clearTimeout(saveT);
  saveT = setTimeout(() => { persistColl(); scheduleSync(); }, 400);
  paintSync();
}
function setItem(id, patch) {
  const cur = { owned: false, qty: 0, cond: '', wish: 0, target: 0, paid: 0, acqDate: '', acqWhere: '', notes: '', ...item(id) };
  const next = { ...cur, ...patch };
  if (next.owned && next.qty < 1) next.qty = 1;
  if (!next.owned) next.qty = 0;
  // ligne vide -> on retire l'entree
  const empty = !next.owned && !next.qty && !next.cond && !next.wish && !next.target && !next.paid && !next.notes && !next.acqDate && !next.acqWhere;
  if (empty) delete state.coll.items[id]; else state.coll.items[id] = next;
  touch();
}

// ---------------------------------------------------------------- images
async function putImage(id, side, file) {
  const blob = await compress(file);
  await DB.set('images', id + ':' + side, blob);
  if (state.imgURL[id + ':' + side]) URL.revokeObjectURL(state.imgURL[id + ':' + side]);
  delete state.imgURL[id + ':' + side];
  toast('Image enregistrée');
}
async function delImage(id, side) {
  await DB.del('images', id + ':' + side);
  if (state.imgURL[id + ':' + side]) URL.revokeObjectURL(state.imgURL[id + ':' + side]);
  delete state.imgURL[id + ':' + side];
}
async function imgURL(id, side) {
  const k = id + ':' + side;
  if (state.imgURL[k] !== undefined) return state.imgURL[k];
  const blob = await DB.get('images', k);
  const u = blob ? URL.createObjectURL(blob) : null;
  state.imgURL[k] = u;
  return u;
}
function compress(file) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const max = 1000, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = el('canvas'); c.width = img.width * s; c.height = img.height * s;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => res(b || file), 'image/jpeg', 0.82);
    };
    img.onerror = () => res(file);
    img.src = URL.createObjectURL(file);
  });
}

// ---------------------------------------------------------------- sync GitHub
function ghURL() {
  const s = state.settings;
  return `https://api.github.com/repos/${s.owner}/${s.repo}/contents/${s.path}`;
}
function ghHeaders() {
  return { 'Authorization': 'Bearer ' + state.settings.token,
           'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}
function syncReady() { const s = state.settings; return s.owner && s.repo && s.path && s.token; }

async function ghGet() {
  const r = await fetch(ghURL(), { headers: ghHeaders(), cache: 'no-store' });
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error('GET ' + r.status);
  const j = await r.json();
  return { data: JSON.parse(b64dec(j.content.replace(/\n/g, ''))), sha: j.sha };
}
async function ghPut(obj, sha) {
  const body = { message: 'binder ' + new Date().toISOString(), content: b64enc(JSON.stringify(obj, null, 1)) };
  if (sha) body.sha = sha;
  const r = await fetch(ghURL(), { method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) });
  if (r.status === 409 || r.status === 422) return { conflict: true };
  if (!r.ok) throw new Error('PUT ' + r.status);
  return { sha: (await r.json()).content.sha };
}
function mergeInto(remote) {
  // fusion simple : union des items, le local gagne sur collision (edits recents)
  const merged = { ...remote.items };
  for (const [k, v] of Object.entries(state.coll.items)) merged[k] = v;
  state.coll.items = merged;
  state.coll.rateJpyEur = state.coll.rateJpyEur || remote.rateJpyEur || 0.0061;
}
let syncing = false, syncT;
function scheduleSync() { clearTimeout(syncT); syncT = setTimeout(sync, 8000); }
async function sync(manual) {
  if (syncing || !syncReady()) { if (manual && !syncReady()) toast('Configure la synchro dans Réglages'); return; }
  if (!navigator.onLine) { if (manual) toast('Hors-ligne'); paintSync(); return; }
  syncing = true; paintSync('sync');
  try {
    const { data, sha } = await ghGet();
    if (data) {
      if (!state.dirty && (data.updatedAt || 0) >= (state.coll.updatedAt || 0)) {
        state.coll = data; state.sha = sha;
      } else if ((data.updatedAt || 0) > (state.coll.updatedAt || 0)) {
        mergeInto(data); state.coll.updatedAt = Date.now(); state.dirty = true; state.sha = sha;
        toast('Fusion : le distant avait changé');
      } else { state.sha = sha; }
    }
    await persistColl();
    if (state.dirty || !data) {
      let r = await ghPut(state.coll, state.sha);
      if (r.conflict) { const g = await ghGet(); mergeInto(g.data || { items: {} }); r = await ghPut(state.coll, g.sha); }
      if (r.sha) { state.sha = r.sha; state.dirty = false; }
    }
    await DB.set('kv', 'sha', state.sha);
    paintSync(); render();
  } catch (e) {
    console.warn(e); paintSync('err');
    if (manual) toast('Erreur synchro : ' + e.message);
  } finally { syncing = false; }
}
function paintSync(force) {
  const s = $('#sync');
  s.className = 'sync' + (state.dirty ? ' dirty' : '') + (force === 'err' ? ' err' : '');
  if (!syncReady()) { s.textContent = 'synchro non configurée'; return; }
  if (force === 'sync' || syncing) { s.innerHTML = '<b>synchronisation…</b>'; return; }
  if (force === 'err') { s.innerHTML = '<b>erreur</b><br>touche pour réessayer'; return; }
  if (!navigator.onLine) { s.innerHTML = 'hors-ligne' + (state.dirty ? '<br><b>modifs en attente</b>' : ''); return; }
  s.innerHTML = state.dirty ? '<b>↑ à pousser</b>' : 'synchronisé';
}

// ---------------------------------------------------------------- rendu
const nav = { coll: 'v-coll', want: 'v-want', dup: 'v-dup', sum: 'v-sum', set: 'v-set' };
function show(v) {
  state.view = v;
  for (const [k, id] of Object.entries(nav)) $('#' + id).hidden = k !== v;
  $$('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  window.scrollTo(0, 0);
  render();
}
function render() {
  if (state.view === 'coll') renderColl();
  else if (state.view === 'want') renderWant();
  else if (state.view === 'dup') renderDup();
  else if (state.view === 'sum') renderSum();
  else if (state.view === 'set') renderSet();
  paintSync();
}

function ownedCount(cards) { return cards.filter(c => item(c.id).owned).length; }

function cardRow(c, opts = {}) {
  const it = item(c.id);
  const row = el('div', { class: 'card' + (it.owned ? ' owned' : ''), onclick: e => { if (!e.target.closest('button')) openSheet(c.id); } });
  const th = el('div', { class: 'thumb', text: c.no });
  imgURL(c.id, 'front').then(u => { if (u) { th.textContent = ''; th.style.backgroundImage = `url(${u})`; } });
  const mid = el('div', { class: 'mid' },
    el('div', { class: 'nm' }, c.name, el('span', { class: 'tag ' + c.rarity, text: c.rarity === 'Regular' ? 'REG' : c.rarity === 'Prism' ? 'PRISM' : 'SP' }),
      it.wish ? el('span', { class: 'tag wish', text: 'WISH ' + it.wish }) : null),
    el('div', { class: 'sub' }, `${c.part} · n°${c.no}${c.nameJp ? ' · ' + c.nameJp : ''}${it.cond ? ' · ' + it.cond : ''}`,
      it.paid ? el('span', { class: 'price', html: '  ' + money(it.paid) }) : null));
  const right = el('div', { class: 'right' });
  if (opts.qty !== false) {
    const q = el('div', { class: 'qty' });
    q.append(
      el('button', { onclick: () => { setItem(c.id, { qty: Math.max(0, (item(c.id).qty || 0) - 1), owned: (item(c.id).qty || 0) - 1 > 0 }); renderColl(); }, text: '−' }),
      el('span', { text: it.qty || 0 }),
      el('button', { onclick: () => { setItem(c.id, { owned: true, qty: (item(c.id).qty || 0) + 1 }); renderColl(); }, text: '+' }),
    );
    right.append(q);
  }
  const have = el('button', { class: 'have' + (it.owned ? ' on' : ''), text: it.owned ? '✓' : '', title: 'J\'ai',
    onclick: () => { const o = !item(c.id).owned; setItem(c.id, { owned: o, qty: o ? Math.max(1, item(c.id).qty || 0) : 0 }); renderColl(); } });
  right.append(have);
  row.append(th, mid, right);
  return row;
}

function filtered() {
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
  }).sort((a, b) => cmp(natkey(a.part), natkey(b.part)) || cmp(natkey(a.no), natkey(b.no)) || a.rarity.localeCompare(b.rarity));
}
function cmp(a, b) { for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i] === b[i]) continue; if (a[i] === undefined) return -1; if (b[i] === undefined) return 1; return a[i] < b[i] ? -1 : 1; } return 0; }

function renderColl() {
  const all = state.checklist.cards;
  const own = ownedCount(all), tot = all.length;
  $('#prog').innerHTML =
    `<div class="lbl"><span>${state.checklist.set || 'Collection'}</span><span>${own} / ${tot}</span></div>
     <div class="track"><div class="fill" style="width:${tot ? own / tot * 100 : 0}%"></div></div>`;
  const list = $('#list'); list.innerHTML = '';
  const rows = filtered();
  if (!rows.length) { list.append(el('div', { class: 'vide', text: 'Aucune carte.' })); return; }
  let part = null;
  for (const c of rows) {
    if (c.part !== part) {
      part = c.part;
      const inPart = state.checklist.cards.filter(x => x.part === part);
      list.append(el('div', { class: 'grp' }, part,
        el('span', {}, el('span', { class: 'n', text: ownedCount(inPart) }), ' / ' + inPart.length)));
    }
    list.append(cardRow(c));
  }
}

function renderWant() {
  const box = $('#wantlist'); box.innerHTML = '';
  const miss = state.checklist.cards.filter(c => !item(c.id).owned)
    .sort((a, b) => (item(b.id).wish || 0) - (item(a.id).wish || 0) || cmp(natkey(a.part), natkey(b.part)) || cmp(natkey(a.no), natkey(b.no)));
  if (!miss.length) { box.append(el('div', { class: 'vide', text: 'Collection complète — rien à chercher.' })); return; }
  let part = null;
  for (const c of miss) {
    if (c.part !== part) { part = c.part; box.append(el('div', { class: 'grp', text: part })); }
    box.append(cardRow(c, { qty: false }));
  }
}

function renderDup() {
  const box = $('#duplist'); box.innerHTML = '';
  const dup = state.checklist.cards.filter(c => (item(c.id).qty || 0) >= 2);
  if (!dup.length) { box.append(el('div', { class: 'vide', text: 'Aucun doublon.' })); return; }
  for (const c of dup) {
    const it = item(c.id);
    const r = cardRow(c, { qty: false });
    r.querySelector('.right').prepend(el('span', { class: 'price', text: '×' + (it.qty - 1) + ' en trop' }));
    box.append(r);
  }
}

function renderSum() {
  const cs = state.checklist.cards;
  const own = cs.filter(c => item(c.id).owned);
  const paid = own.reduce((s, c) => s + (+item(c.id).paid || 0), 0);
  const budget = cs.filter(c => !item(c.id).owned).reduce((s, c) => s + (+item(c.id).target || 0), 0);
  const dupes = cs.reduce((s, c) => s + Math.max(0, (item(c.id).qty || 0) - 1), 0);
  const parts = [...new Set(cs.map(c => c.part))];
  const byPart = parts.map(p => { const a = cs.filter(c => c.part === p); return `<tr><td>${p}</td><td>${ownedCount(a)} / ${a.length}</td></tr>`; }).join('');
  const rars = state.checklist.rarities.map(r => { const a = cs.filter(c => c.rarity === r); return a.length ? `<tr><td>${r}</td><td>${ownedCount(a)} / ${a.length}</td></tr>` : ''; }).join('');
  $('#summary').innerHTML = `
    <div class="set"><h3>Avancement</h3>
      <table style="width:100%;font-size:13px"><tr><td><b>Total</b></td><td><b>${own.length} / ${cs.length}</b></td></tr>${byPart}${rars}</table></div>
    <div class="set"><h3>Argent</h3>
      <table style="width:100%;font-size:13px">
        <tr><td>Investi (prix payés)</td><td>${money(paid) || '—'}</td></tr>
        <tr><td>Budget restant (cibles des manquantes)</td><td>${money(budget) || '—'}</td></tr>
        <tr><td>Doublons</td><td>${dupes}</td></tr>
      </table></div>`;
}

function renderSet() {
  const s = state.settings, c = state.coll;
  $('#s-owner').value = s.owner; $('#s-repo').value = s.repo; $('#s-path').value = s.path || 'collection.json';
  $('#s-token').value = s.token; $('#s-rate').value = c.rateJpyEur;
  $('#stat-local').textContent = `${Object.keys(c.items).length} carte(s) renseignée(s) · maj ${c.updatedAt ? new Date(c.updatedAt).toLocaleString('fr-FR') : '—'}`;
  $('#stat-check').textContent = `${state.checklist.cards.length} cartes dans la checklist (${state.checklist.set || '?'})`;
}

// ---------------------------------------------------------------- feuille de detail
function openSheet(id) {
  const c = state.checklist.cards.find(x => x.id === id); if (!c) return;
  const it = { owned: false, qty: 0, cond: '', wish: 0, target: 0, paid: 0, acqDate: '', acqWhere: '', notes: '', ...item(id) };
  const sh = $('#sheet');
  sh.innerHTML = '';
  sh.append(
    el('button', { class: 'close', text: '×', onclick: closeSheet }),
    el('h2', { text: `${c.name}` }),
    el('div', { class: 'hint', text: `${c.part} · n°${c.no} · ${c.rarity}${c.nameJp ? ' · ' + c.nameJp : ''}` }),
  );
  // possession + qty
  const line = el('div', { class: 'row' });
  const haveB = el('button', { class: it.owned ? 'primary' : '', text: it.owned ? '✓ Je l\'ai' : 'Je ne l\'ai pas',
    onclick: () => { const o = !item(id).owned; setItem(id, { owned: o, qty: o ? Math.max(1, item(id).qty || 0) : 0 }); openSheet(id); render(); } });
  line.append(haveB);
  const qwrap = el('label', { text: 'Exemplaires' });
  const qin = el('input', { type: 'number', min: 0, value: it.qty || 0 });
  qin.onchange = () => { setItem(id, { qty: Math.max(0, +qin.value || 0), owned: (+qin.value || 0) > 0 }); openSheet(id); render(); };
  qwrap.append(qin); line.append(qwrap);
  sh.append(line);
  // condition
  sh.append(seg('État', CONDS.map(v => v || '—'), CONDS.indexOf(it.cond), i => { setItem(id, { cond: CONDS[i] }); render(); }));
  // wishlist
  sh.append(seg('Priorité wishlist', WISH, it.wish || 0, i => { setItem(id, { wish: i }); render(); }));
  // prix
  const pr = el('div', { class: 'row' },
    field('Prix cible (¥)', 'number', it.target || '', v => setItem(id, { target: +v || 0 })),
    field('Prix payé (¥)', 'number', it.paid || '', v => setItem(id, { paid: +v || 0 })));
  sh.append(pr);
  const ac = el('div', { class: 'row' },
    field('Acquise le', 'date', it.acqDate, v => setItem(id, { acqDate: v })),
    field('Où', 'text', it.acqWhere, v => setItem(id, { acqWhere: v })));
  sh.append(ac);
  // notes
  const nl = el('label', { class: '', text: 'Notes', style: 'display:block;font-size:12px;color:var(--texte2);margin-top:10px' });
  const nt = el('textarea', { rows: 2 }); nt.value = it.notes || '';
  nt.onchange = () => setItem(id, { notes: nt.value });
  nl.append(nt); sh.append(nl);
  // images
  const imgs = el('div', { class: 'imgs' });
  imgs.append(imgSlot(id, 'front', 'Recto'), imgSlot(id, 'back', 'Verso'));
  sh.append(imgs);

  $('#sheet-bg').classList.add('open');
  requestAnimationFrame(() => sh.classList.add('open'));
}
function closeSheet() { $('#sheet').classList.remove('open'); $('#sheet-bg').classList.remove('open'); }
function seg(label, opts, sel, cb) {
  const w = el('div', {}, el('div', { class: 'hint', text: label }));
  const s = el('div', { class: 'seg' });
  opts.forEach((o, i) => s.append(el('button', { class: i === sel ? 'sel' : '', text: o, onclick: () => { cb(i); [...s.children].forEach((b, j) => b.classList.toggle('sel', j === i)); } })));
  w.append(s); return w;
}
function field(label, type, val, cb) {
  const l = el('label', { text: label });
  const i = el('input', { type }); i.value = val ?? '';
  i.onchange = () => cb(i.value);
  l.append(i); return l;
}
function imgSlot(id, side, cap) {
  const w = el('div', { class: 'imgslot' });
  const box = el('div', { class: 'box', text: 'ajouter' });
  const inp = el('input', { type: 'file', accept: 'image/*', capture: 'environment' });
  imgURL(id, side).then(u => { if (u) { box.textContent = ''; box.style.backgroundImage = `url(${u})`; } });
  box.onclick = () => inp.click();
  inp.onchange = async () => { if (inp.files[0]) { await putImage(id, side, inp.files[0]); openSheet(id); render(); } };
  const del = el('button', { text: 'retirer', style: 'width:100%;margin-top:4px;font-size:11px;padding:4px',
    onclick: async () => { await delImage(id, side); openSheet(id); render(); } });
  w.append(box, inp, el('div', { class: 'cap', text: cap }), del);
  return w;
}

// ---------------------------------------------------------------- export / import / share
function exportJSON() {
  const blob = new Blob([JSON.stringify(state.coll, null, 1)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `binder-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
}
function importJSON(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const d = JSON.parse(rd.result);
      if (!d.items) throw new Error('format');
      state.coll = { version: 1, rateJpyEur: 0.0061, ...d, updatedAt: Date.now() };
      state.dirty = true; persistColl(); render(); toast('Importé');
      scheduleSync();
    } catch (e) { toast('Fichier invalide'); }
  };
  rd.readAsText(file);
}
async function shareWant() {
  const miss = state.checklist.cards.filter(c => !item(c.id).owned);
  const byPart = {};
  miss.forEach(c => { (byPart[c.part] ||= []).push(`  n°${c.no} ${c.name} [${c.rarity}]`); });
  let txt = `${state.checklist.set} — cartes recherchées (${miss.length})\n\n`;
  for (const p of Object.keys(byPart)) txt += p + '\n' + byPart[p].join('\n') + '\n\n';
  try { await navigator.share({ title: 'Binder — want list', text: txt }); }
  catch { await navigator.clipboard.writeText(txt); toast('Liste copiée'); }
}

// ---------------------------------------------------------------- boot
async function loadChecklist() {
  const r = await fetch('data/cards.json', { cache: 'reload' });
  const d = await r.json();
  state.checklist = d;
  const fp = $('#f-part'), fr = $('#f-rar');
  fp.length = 1; [...new Set(d.cards.map(c => c.part))].forEach(p => fp.append(el('option', { value: p, text: p })));
  fr.length = 1; (d.rarities || [...new Set(d.cards.map(c => c.rarity))]).forEach(x => fr.append(el('option', { value: x, text: x })));
}

async function boot() {
  // etat
  const [coll, settings, sha] = await Promise.all([
    DB.get('kv', 'collection'), DB.get('kv', 'settings'), DB.get('kv', 'sha')]);
  if (coll) state.coll = coll;
  if (settings) state.settings = { path: 'collection.json', ...settings };
  state.sha = sha || null;

  await loadChecklist();

  // nav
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
  const saveSettings = () => {
    state.settings = { owner: $('#s-owner').value.trim(), repo: $('#s-repo').value.trim(),
      path: $('#s-path').value.trim() || 'collection.json', token: $('#s-token').value.trim() };
    DB.set('kv', 'settings', state.settings); paintSync();
  };
  ['s-owner', 's-repo', 's-path', 's-token'].forEach(id => $('#' + id).addEventListener('change', saveSettings));
  $('#s-rate').addEventListener('change', () => { state.coll.rateJpyEur = +$('#s-rate').value || 0.0061; touch(); render(); });

  window.addEventListener('online', () => { paintSync(); sync(); });
  window.addEventListener('offline', paintSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

  show('coll');
  if (syncReady() && navigator.onLine) sync();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
