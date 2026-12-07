'use strict';
/* PHILOSOPHIA core — shared by the online artifact and the offline iPad app.
   Storage adapters, event log (merge-safe), knowledge model, spaced repetition,
   text processing, dictation diff, speech (playback only), sync packs. */

/* ---------- utils ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Date.now();
const DAY = 864e5;
const dayStr = (t = now()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const startOfDay = (t = now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
const fmtDate = t => t ? new Date(t).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' }) : '—';
const fmtDur = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}시간 ${m}분` : `${m}분`; };
const seg = s => String(s).replace(/[^A-Za-z0-9_\-.:@+]/g, c => [...new TextEncoder().encode(c)].map(b => '~' + b.toString(16).padStart(2, '0')).join(''));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = a => a[Math.floor(Math.random() * a.length)];

const LANGS = { en: { name: '영어', bcp: 'en-US' }, fr: { name: '프랑스어', bcp: 'fr-FR' }, de: { name: '독일어', bcp: 'de-DE' } };
const IV = [0, 1, 3, 7, 14, 30, 60];
const KSTATE = { unseen: '아직 확인하지 않음', unknown: '모르는 것으로 확인됨', wrong: '잘못 알고 있음', learning: '현재 학습 중', explained: '설명을 들으면 이해', hint: '힌트를 받으면 적용', independent: '독립적으로 이해·적용', stale: '이전에 알았으나 복습 필요' };
const STAGES = [['first', '최초 독해'], ['diag', '진단'], ['teach', '개인 교육'], ['struct', '문장 구조'], ['re', '재해석'], ['ref', '기준 번역'], ['dict', '받아쓰기'], ['phil', '철학적 독해'], ['final', '최종 확인']];
const NOTE_TYPES = { sent: '문장 주석', para: '문단 주석', q: '철학적 질문', def: '개념 정의', claim: '저자의 주장', obj: '반론', cmp: '다른 철학자와 비교', own: '나의 사유', quote: '인용하고 싶은 문장', todo: '추가로 조사할 내용' };
const ROLE_TYPES = ['문제 제기', '개념 정의', '전제', '주장', '결론', '반론', '반론에 대한 답변', '예시', '보충 설명'];

/* ---------- storage adapters (same API everywhere) ---------- */
function memStore() {
  const m = new Map();
  return {
    kind: 'memory',
    async get(c, id) { return clone(m.get(c + '|' + id)) ?? null; },
    async put(c, id, o) { m.set(c + '|' + id, clone(o)); },
    async del(c, id) { m.delete(c + '|' + id); },
    async all(c) { const out = []; for (const [k, v] of m) if (k.startsWith(c + '|')) out.push(clone(v)); return out; },
    async where(c, f, v) { return (await this.all(c)).filter(o => o[f] === v); }
  };
}
function idbStore() {
  return new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open('philosophia', 1); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => { const st = r.result.createObjectStore('kv', { keyPath: 'pk' }); st.createIndex('c', 'c'); };
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const os = m => db.transaction('kv', m).objectStore('kv');
      const P = q => new Promise((a, b) => { q.onsuccess = () => a(q.result); q.onerror = () => b(q.error); });
      const S = {
        kind: 'idb',
        async get(c, id) { const v = await P(os('readonly').get(c + '|' + id)); return v ? v.d : null; },
        async put(c, id, o) { await P(os('readwrite').put({ pk: c + '|' + id, c, d: o })); },
        async del(c, id) { await P(os('readwrite').delete(c + '|' + id)); },
        async all(c) { return (await P(os('readonly').index('c').getAll(c))).map(v => v.d); },
        async where(c, f, v) { return (await S.all(c)).filter(o => o[f] === v); }
      };
      res(S);
    };
  });
}
/* the cloud database does not take arrays directly inside arrays (formatting ranges, keyword groups): wrap them */
const dbEnc = v => Array.isArray(v) ? v.map(x => Array.isArray(x) ? { __a: dbEnc(x) } : dbEnc(x)) : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dbEnc(x)])) : v;
const dbDec = v => Array.isArray(v) ? v.map(dbDec) : (v && typeof v === 'object') ? (Object.keys(v).length === 1 && Array.isArray(v.__a) ? v.__a.map(dbDec) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dbDec(x)]))) : v;
function dbStore(db, userId) {
  const base = c => db.doc(`data/users/${userId}/${c}`).collection('c');
  // pages shrink when a result is too large in bytes (long texts), then grow back
  const page = async q0 => {
    const out = []; let last = null; let lim = 200;
    for (let g = 0; g < 3000; g++) {
      let q = q0; if (last !== null) q = q.where('k', '>', last);
      let s;
      try { s = await q.orderBy('k').limit(lim).get(); }
      catch (e) { if (lim > 1 && /too large|fewer documents|size/i.test(String(e?.message || e?.code || e))) { lim = Math.max(1, Math.floor(lim / 4)); continue; } throw e; }
      s.docs.forEach(d => out.push(dbDec(clone(d.data()))));
      if (s.size < lim) break; last = s.docs[s.size - 1].data().k; if (lim < 200) lim = Math.min(200, lim * 2);
    }
    return out;
  };
  return {
    kind: 'db',
    async get(c, id) { const s = await base(c).doc(seg(id)).get(); return s.exists ? dbDec(clone(s.data())) : null; },
    put(c, id, o) { return base(c).doc(seg(id)).set({ ...dbEnc(o), k: seg(id) }); },
    del(c, id) { return base(c).doc(seg(id)).delete(); },
    all(c) { return page(base(c)); },
    where(c, f, v) { return page(base(c).where(f, '==', v)); }
  };
}

/* write queue: coalesces, one write per doc at a time, retries once */
const WQ = { pend: new Map(), fly: new Set(), running: 0, t: 0, err: '', onChange: () => {} };
let STORE = memStore();
function save(c, id, o) { WQ.pend.set(c + '\u0001' + id, { c, id, o: clone(o) }); clearTimeout(WQ.t); WQ.t = setTimeout(flushWrites, 400); WQ.onChange(); }
function remove(c, id) { WQ.pend.set(c + '\u0001' + id, { c, id, del: true }); clearTimeout(WQ.t); WQ.t = setTimeout(flushWrites, 200); }
function flushWrites() {
  for (const [k, v] of WQ.pend) {
    if (WQ.running >= 3) break;
    if (WQ.fly.has(k)) continue;
    WQ.pend.delete(k); WQ.fly.add(k); WQ.running++;
    doWrite(v).finally(() => { WQ.fly.delete(k); WQ.running--; if (WQ.pend.size) WQ.t = setTimeout(flushWrites, 80); WQ.onChange(); });
  }
  WQ.onChange();
}
async function doWrite(v, retry) {
  try { v.del ? await STORE.del(v.c, v.id) : await STORE.put(v.c, v.id, v.o); WQ.err = ''; }
  catch (e) {
    if (!retry && (e?.code === 'unavailable' || e?.code === 'resource_exhausted')) { await sleep(800 + Math.random() * 1200); return doWrite(v, 1); }
    if (e?.code === 'quota_exceeded') WQ.full = true;
    WQ.err = e?.code === 'quota_exceeded' ? '저장 공간이 가득 찼습니다. 백업 후 오래된 논문을 정리해 주세요.' : (e?.message || '저장 실패');
    if (typeof toast === 'function') toast('저장 실패: ' + WQ.err);
  }
}
const writesPending = () => WQ.pend.size + WQ.running;

/* ---------- grammar keys that name the same concept ----------
   The AI sometimes names one grammar point with different keys (simple-past / past-simple / simple-past-en,
   subject / subject-basic-en). A key's signature drops the language tag and 'basic' and sorts the words, so all of
   these share one signature: learning records, lessons and review treat them as one concept. */
const G_DROP = new Set(['en', 'fr', 'de', 'basic']);
const gSig = k => { const m = /^g:(en|fr|de):(.+)$/.exec(String(k || '')); if (!m) return k; const t = m[2].split('-').filter(x => x && !G_DROP.has(x)).sort(); return 'g:' + m[1] + ':' + (t.join('-') || m[2]); };
const canonKey = k => String(k || '').startsWith('g:') ? gSig(k) : k;
const evOf = k => EV.byKey[canonKey(k)];
/* grammar book: looking up a key that is not stored returns the lesson stored under another key of the same signature */
function makeGramBook() {
  const sig = new Map(); let dirty = true;
  return new Proxy({}, {
    get(t, k) {
      if (typeof k !== 'string' || Object.prototype.hasOwnProperty.call(t, k) || !k.startsWith('g:')) return t[k];
      if (dirty) { sig.clear(); for (const kk of Object.keys(t).sort()) { const s = gSig(kk); if (!sig.has(s)) sig.set(s, kk); } dirty = false; }
      const a = sig.get(gSig(k)); return a ? t[a] : undefined;
    },
    set(t, k, v) { t[k] = v; dirty = true; return true; },
    deleteProperty(t, k) { delete t[k]; dirty = true; return true; }
  });
}
/* one entry per concept when listing the grammar book */
const gramKeysUnique = () => { const seen = new Set(); return Object.keys(APP.gram).sort().filter(k => { const s = gSig(k); if (seen.has(s)) return false; seen.add(s); return true; }); };

/* ---------- event log ---------- */
/* Every learning action is an immutable event with a unique id. Knowledge states,
   review schedules and progress are recomputed from events, so merging two devices
   is a union of events: nothing is overwritten or deleted, and duplicates are skipped. */
let DEV = 'X';
const EV = { list: [], ids: new Set(), docs: {}, docSize: {}, byKey: {}, bySid: {}, cache: {} };
function evDocFor(dev, day) {
  for (let n = 0; n < 99; n++) { const id = `${dev}_${day}_${n}`; if ((EV.docSize[id] || 0) < 170000) return id; }
  return `${dev}_${day}_99`;
}
function ingest(e) {
  if (!e || !e.id || EV.ids.has(e.id)) return false;
  EV.ids.add(e.id); EV.list.push(e);
  (e.keys || []).forEach(k => { const c = canonKey(k); (EV.byKey[c] ||= []).push(e); delete EV.cache[c]; });
  if (e.sid) (EV.bySid[e.sid] ||= []).push(e);
  return true;
}
function storeEvent(e) {
  const id = evDocFor(e.dev, dayStr(e.t));
  (EV.docs[id] ||= []).push(e);
  EV.docSize[id] = (EV.docSize[id] || 0) + JSON.stringify(e).length;
  save('ev', id, { id, list: EV.docs[id], u: now() });
}
function addEvent(ty, data = {}) {
  const e = { id: uid('e'), t: now(), dev: DEV, ty, ...data };
  if (ingest(e)) storeEvent(e);
  return e;
}
function loadEventDocs(docs) {
  for (const d of docs) {
    const id = d.id || decodeSeg(d.k);
    EV.docs[id] = d.list || [];
    EV.docSize[id] = JSON.stringify(d.list || []).length;
    for (const e of d.list || []) ingest(e);
  }
  EV.list.sort((a, b) => a.t - b.t);
}
function decodeSeg(s) { return String(s).replace(/(~[0-9a-f]{2})+/g, m => { try { return new TextDecoder().decode(new Uint8Array(m.split('~').filter(Boolean).map(h => parseInt(h, 16)))); } catch (e) { return m; } }); }
const sidEvents = (sid, ty) => (EV.bySid[sid] || []).filter(e => !ty || e.ty === ty);

/* ---------- knowledge model ---------- */
/* keys: v:<lang>:<lemma>:<pos>  (vocabulary)   g:<lang>:<grammar-key> (grammar)   s:<pid>:<sid> (sentence)
   dims: meaning | spelling | listening (vocab) · def | apply (grammar) */
const TEACH_CTX = new Set(['teach', 'check', 'prereq']);
function keyEvents(key, dim) {
  const all = EV.byKey[canonKey(key)] || [];
  if (!dim) return all;
  return all.filter(e => !e.dim ? (dim === 'meaning' || dim === 'apply' || dim === 'read') : e.dim === dim);
}
function knowledge(key, dim) {
  const ck = key + '|' + (dim || '');
  const ck0 = canonKey(key); const c = EV.cache[ck0]?.[ck]; if (c) return c;
  const evs = keyEvents(key, dim).slice().sort((a, b) => a.t - b.t);
  let st = 'unseen', right = 0, wrong = 0, hints = 0, teachT = 0, teachSid = null, firstBad = false, lastWrong = 0, lastT = 0;
  const errs = {};
  let srs = null;
  for (const e of evs) {
    lastT = e.t;
    if (e.ty === 'mark') { if (st !== 'independent') st = e.as === 'unknown' ? 'unknown' : (st === 'unseen' ? 'unknown' : st); firstBad = true; if (!srs) srs = { stage: 0, due: e.t, last: e.t, lapses: 0, n: 0 }; }
    else if (e.ty === 'err') {
      if (e.certain) { st = (st === 'independent' || st === 'stale') ? 'stale' : 'wrong'; wrong++; firstBad = true; lastWrong = e.t; }
      if (e.etype) errs[e.etype] = (errs[e.etype] || 0) + 1;
      if (!srs) srs = { stage: 0, due: e.t, last: e.t, lapses: 0, n: 0 };
    }
    else if (e.ty === 'teach') {
      if (['unseen', 'unknown', 'wrong', 'stale'].includes(st)) st = 'learning';
      teachT = e.t; teachSid = e.sid;
      if (!srs) srs = { stage: 0, due: e.t, last: e.t, lapses: 0, n: 0 };
    }
    else if (e.ty === 'ans' && e.ok !== null && e.ok !== undefined) {
      const inLesson = TEACH_CTX.has(e.ctx);
      if (e.ok) {
        right++; if (e.hint) hints++;
        if (e.hint) { if (st !== 'independent') st = 'hint'; }
        else if (!inLesson && (e.sid !== teachSid || e.t - teachT > 6 * 3600e3)) st = 'independent';
        else if (st !== 'independent') st = 'explained';
      } else {
        wrong++; lastWrong = e.t;
        if (e.etype) errs[e.etype] = (errs[e.etype] || 0) + 1;
        st = (st === 'independent' || st === 'stale') ? 'stale' : (e.ctx === 'diag' && !teachT) ? 'wrong' : 'learning';
      }
      if (!srs) srs = { stage: 0, due: e.t, last: e.t, lapses: 0, n: 0 };
      if (!inLesson) {
        const g = e.g ?? (e.ok ? (e.hint ? 1 : 2) : 0);
        const early = e.t < srs.due - 12 * 3600e3;
        if (g === 0) { srs.stage = 0; srs.due = e.t + 10 * 60e3; srs.lapses++; }
        else if (g === 1) { srs.due = e.t + Math.max(1, IV[srs.stage] / 2) * DAY; }
        else if (!early) { srs.stage = Math.min(IV.length - 1, srs.stage + (g === 3 ? 2 : 1)); srs.due = e.t + IV[srs.stage] * DAY; }
        srs.last = e.t; srs.n++;
      }
    }
    else if (e.ty === 'done' && srs === null && key.startsWith('s:')) { srs = { stage: 0, due: e.t, last: e.t, lapses: 0, n: 0 }; st = e.skipped?.length ? 'learning' : 'explained'; }
  }
  if (st === 'independent' && srs && now() > srs.due + Math.max(DAY, IV[srs.stage] * DAY * 0.5)) st = 'stale';
  const out = { st, right, wrong, hints, firstBad, lastWrong, lastT, errs, srs, n: evs.length };
  (EV.cache[ck0] ||= {})[ck] = out;
  return out;
}
const kLabel = st => KSTATE[st] || st;
const isSolid = k => k.st === 'independent';

/* ---------- text processing ---------- */
const LIG = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
const normLine = s => String(s).replace(/[ﬁﬂﬀﬃﬄﬅﬆ]/g, c => LIG[c]).replace(/­/g, '').replace(/[ -​ ]/g, ' ').replace(/\s+/g, ' ').trim();
const cleanT = t => String(t).replace(/⟦[^⟧]{1,4}⟧/g, '').replace(/\s+([,.;:!?])/g, '$1').replace(/\s+/g, ' ').trim();
const ABBR = {
  en: 'mr mrs ms dr prof st vs etc e.g i.e cf viz ibid op cit p pp vol vols no nos ch chs chap sec sect ed eds trans esp ff fig figs al jr sr co inc ltd n nn ca cp art repr rev resp approx fn fns eq eqs bk bks pt pts para paras univ dept assoc thm def prop cor lem ax ms mss fol u.s u.k ph.d b.a m.a d.phil a.d b.c fl',
  fr: 'm mm mme mlle p pp cf etc ex éd trad chap vol t art op cit ibid n° env',
  de: 'z.b d.h u.a usw vgl s ff bzw ca dr prof nr hrsg bd evtl ggf u.ä o.ä bspw sog'
};
function splitSentences(text, lang = 'en') {
  const ab = new Set((ABBR[lang] || ABBR.en).split(' ').concat(ABBR.en.split(' ')));
  const out = []; let start = 0, m;
  const re = /[.!?…]+(?:⟦[^⟧]{1,4}⟧)?["'”’»)\]]*(?:⟦[^⟧]{1,4}⟧)?(?=\s|$)/g;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const after = text.slice(end).replace(/^\s+/, '');
    if (!after) break;
    let split = true;
    if (m[0][0] === '.' && m[0].length === 1) {
      const lw = (text.slice(start, m.index).match(/([\p{L}\d.°]+)$/u) || [, ''])[1].toLowerCase();
      if (ab.has(lw) || ab.has(lw.replace(/\.$/, ''))) split = false;
      else if (/^\p{L}$/u.test(lw)) split = false;            // initials: J. S. Mill
      else if (lang === 'de' && /^\d+$/.test(lw)) split = false; // German ordinals
    }
    if (!/^[\p{Lu}"“‘'«(\[\d¿¡—–]/u.test(after)) split = false;
    if (split) { out.push([start, end]); start = end + (text.slice(end).match(/^\s*/)[0].length); }
  }
  if (text.slice(start).trim()) out.push([start, text.length]);
  return out.map(([a, b]) => ({ a, t: text.slice(a, b).trim() })).filter(x => x.t);
}
const WORD_RE = /⟦([^⟧]{1,4})⟧|[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*|\d+(?:[.,]\d+)*/gu;
function toks(t) {
  const out = []; let m, last = 0, wi = 0; WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(t))) {
    if (m.index > last) out.push({ k: 'p', v: t.slice(last, m.index) });
    if (m[1]) out.push({ k: 'f', v: m[1] }); else out.push({ k: 'w', v: m[0], i: wi++ });
    last = WORD_RE.lastIndex;
  }
  if (last < t.length) out.push({ k: 'p', v: t.slice(last) });
  return out;
}
const wordToks = t => toks(t).filter(x => x.k === 'w').map(x => x.v);
function wordOffsets(t) { const c = cleanT(t); const out = []; let m; const re = /[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*|\d+(?:[.,]\d+)*/gu; while ((m = re.exec(c))) out.push([m.index, m.index + m[0].length]); return { c, out }; }
function detectLang(t) {
  const w = (String(t).toLowerCase().match(/[\p{L}']+/gu) || []).slice(0, 5000);
  const S = { en: 'the of and to in is that it as be for with this not are which by', fr: 'le la les de des et est que une un dans pour pas qui sur au du ne se', de: 'der die das und ist nicht ein eine zu den von mit sich des auf für dem' };
  let best = 'en', bv = -1;
  for (const l in S) { const set = new Set(S[l].split(' ')); const v = w.filter(x => set.has(x)).length; if (v > bv) { bv = v; best = l; } }
  return best;
}
/* paragraphs as arrays of {t,page} → sentences with page numbers */
function buildPara(par) {
  let s = ''; const marks = [];
  for (const g of par.segs) {
    const t = g.t; if (!t) continue;
    if (!s) { marks.push([0, g.page]); s = t; continue; }
    if (/\p{L}-$/u.test(s) && /^\p{Ll}/u.test(t)) s = s.slice(0, -1); else s += ' ';
    marks.push([s.length, g.page]); s += t;
  }
  return { s, marks };
}
const pageAt = (marks, off) => { let p = marks[0]?.[1] ?? 1; for (const [o, pg] of marks) { if (o <= off) p = pg; else break; } return p; };
function parasToSentences(paras, lang, keep) {
  const out = []; const used = new Set();
  for (const par of paras) {
    const { s, marks } = buildPara(par);
    for (const sp of splitSentences(s, lang)) {
      let id = null, x = par.x ? 1 : 0;
      const prev = keep && keep.get(sp.t);
      if (prev && !used.has(prev.id)) { id = prev.id; x = prev.x ? 1 : 0; }
      if (!id) { do { id = 's' + Math.random().toString(36).slice(2, 8); } while (used.has(id)); }
      used.add(id);
      out.push({ id, t: sp.t, p: pageAt(marks, sp.a), a: par.a, ...(x ? { x: 1 } : {}) });
    }
  }
  return out;
}
function parseText(raw, pageStart = 1) {
  raw = String(raw).replace(/\r\n?/g, '\n');
  const parts = raw.split(/\[\[p\.?\s*(\d+)\]\]/i);
  let page = pageStart; const paras = []; let cur = null, pi = 0;
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) { page = Number(parts[i]); continue; }
    const blocks = parts[i].split(/\n[ \t]*\n/);
    blocks.forEach((b, bi) => {
      const lines = b.split('\n').map(x => normLine(x.replace(/^\s{0,3}(#{1,6}|>)\s?/, ''))).filter(Boolean);
      if (!lines.length) { if (bi > 0 || i > 0) cur = null; return; }
      if (bi > 0 || !cur) { cur = { a: pi++, segs: [] }; paras.push(cur); }
      lines.forEach(l => cur.segs.push({ t: l, page }));
    });
    if (/\n[ \t]*\n\s*$/.test(parts[i])) cur = null;
  }
  return paras;
}
function buildRaw(sents) {
  let out = '', lp = null, la = null;
  for (const s of sents) {
    if (la !== null && s.a !== la) out += '\n\n';
    if (s.p !== lp) { out += (out && !out.endsWith('\n') ? ' ' : '') + `[[p.${s.p}]]` + (la === null || s.a !== la ? '\n' : ' '); lp = s.p; }
    else if (la !== null && s.a === la) out += ' ';
    out += s.t; la = s.a;
  }
  return out;
}

/* ---------- dictation diff (on-device) ---------- */
function lev(a, b) { const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let p = [...Array(n + 1).keys()]; for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
function diffWords(refText, userText) {
  const W = t => (cleanT(t).match(/[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*|\d+(?:[.,]\d+)*/gu) || []);
  const R = W(refText), U = W(userText);
  const n = s => s.toLowerCase().replace(/’/g, "'");
  const dp = Array.from({ length: R.length + 1 }, () => new Array(U.length + 1).fill(0));
  for (let i = R.length - 1; i >= 0; i--) for (let j = U.length - 1; j >= 0; j--) dp[i][j] = n(R[i]) === n(U[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < R.length || j < U.length) {
    if (i < R.length && j < U.length && n(R[i]) === n(U[j])) { ops.push({ op: 'ok', r: R[i], u: U[j], ri: i, caseOnly: R[i] !== U[j] }); i++; j++; }
    else if (j < U.length && (i >= R.length || dp[i][j + 1] >= dp[i + 1][j])) { ops.push({ op: 'ins', u: U[j] }); j++; }
    else { ops.push({ op: 'del', r: R[i], ri: i }); i++; }
  }
  // order errors first: a missing word that was typed somewhere else
  const usedIns = new Set();
  for (const x of ops) if (x.op === 'del') { const y = ops.find(q => q.op === 'ins' && !usedIns.has(q) && n(q.u) === n(x.r)); if (y) { x.op = 'order'; x.u = y.u; usedIns.add(y); y.op = 'order-x'; } }
  const ops2 = ops.filter(x => x.op !== 'order-x');
  // pair adjacent del/ins → misheard / spelling / form
  const res = [];
  for (let k = 0; k < ops2.length; k++) {
    const a = ops2[k], b = ops2[k + 1];
    if (b && ((a.op === 'del' && b.op === 'ins') || (a.op === 'ins' && b.op === 'del'))) {
      const r = a.op === 'del' ? a.r : b.r, u = a.op === 'ins' ? a.u : b.u, ri = a.op === 'del' ? a.ri : b.ri;
      const d = lev(n(r), n(u));
      const stem = n(r).slice(0, 4) === n(u).slice(0, 4) && Math.min(r.length, u.length) >= 4;
      res.push({ op: d <= Math.max(1, Math.floor(r.length * 0.3)) ? 'spell' : stem ? 'form' : 'wrong', r, u, ri }); k++;
    } else res.push(a);
  }
  const final = res;
  const cnt = { miss: 0, wrong: 0, spell: 0, form: 0, order: 0, extra: 0, caseOnly: 0 };
  final.forEach(x => { if (x.op === 'del') cnt.miss++; else if (x.op === 'ins') cnt.extra++; else if (x.op === 'ok' && x.caseOnly) cnt.caseOnly++; else if (cnt[x.op] !== undefined) cnt[x.op]++; });
  const punctRef = (cleanT(refText).match(/[,.;:!?"“”'’()—-]/g) || []).join(''), punctU = (String(userText).match(/[,.;:!?"“”'’()—-]/g) || []).join('');
  cnt.punct = punctRef === punctU ? 0 : 1;
  return { ops: final, cnt, total: R.length };
}
function renderDiff(d) {
  const lab = { del: '빠짐', wrong: '잘못 들음', spell: '철자', form: '활용형', order: '어순', ins: '덧붙임' };
  return `<p class="diff">${d.ops.map(x => x.op === 'ok' ? `<span class="d-ok${x.caseOnly ? ' d-case' : ''}">${esc(x.r)}</span>` :
    x.op === 'ins' ? `<span class="d-ins" title="원문에 없음">${esc(x.u)}</span>` :
    `<span class="d-${x.op}" data-act="sayw" data-t="${esc(x.r)}" role="button" tabindex="0"><s>${esc(x.u || '')}</s><b>${esc(x.r)}</b><em>${lab[x.op]}</em></span>`).join(' ')}</p>
  <p class="mut sm">빠짐 ${d.cnt.miss} · 잘못 들음 ${d.cnt.wrong} · 철자 ${d.cnt.spell} · 활용형 ${d.cnt.form} · 어순 ${d.cnt.order} · 덧붙임 ${d.cnt.extra}${d.cnt.caseOnly || d.cnt.punct ? ` <span class="tag">대소문자·문장부호 차이는 어휘·문법 오류로 세지 않음</span>` : ''}</p>`;
}

/* ---------- speech: playback only, never automatic, no microphone ---------- */
const SPEECH = { claude: null, playing: false, loop: false, cancel: 0, onWord: null, onState: () => {} };
function devVoices(lang) { try { return (speechSynthesis.getVoices() || []).filter(v => v.lang && v.lang.toLowerCase().startsWith(lang)); } catch (e) { return []; } }
function pickVoice(lang) { const pref = APP?.st?.settings?.voice?.[lang]; const vs = devVoices(lang); return vs.find(v => v.voiceURI === pref) || vs.find(v => v.localService) || vs[0] || null; }
const hasDeviceSpeech = () => typeof speechSynthesis !== 'undefined';
function stopSpeech() {
  SPEECH.cancel++; SPEECH.loop = false; SPEECH.playing = false;
  try { if (hasDeviceSpeech()) speechSynthesis.cancel(); } catch (e) {}
  try { SPEECH.claude && SPEECH.claude.stop(); } catch (e) {}
  SPEECH.onState(false);
}
function speakOnce(text, lang, rate, onWord) {
  const set = APP?.st?.settings || {};
  const useClaude = set.engine === 'claude' && SPEECH.claude && navigator.onLine;
  if (useClaude) {
    return SPEECH.claude.speak(text, { rate: Math.max(0.7, Math.min(1.5, rate)), language: lang, voice: set.cvoice || 'buttery' }).catch(e => { if (e?.code !== 'viewer_stopped') throw e; });
  }
  return new Promise((res, rej) => {
    if (!hasDeviceSpeech()) return rej({ code: 'none', message: '이 기기에서는 음성 합성을 쓸 수 없습니다' });
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LANGS[lang]?.bcp || 'en-US'; const v = pickVoice(lang); if (v) u.voice = v;
    u.rate = Math.max(0.5, Math.min(1.5, rate));
    if (onWord) u.onboundary = e => { if (e.name === 'word' || e.charIndex != null) onWord(e.charIndex); };
    u.onend = () => res(); u.onerror = e => (e.error === 'interrupted' || e.error === 'canceled') ? res() : rej({ code: e.error, message: '음성 재생 오류: ' + e.error });
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  });
}
async function speak(text, lang, opts = {}) {
  stopSpeech(); const my = ++SPEECH.cancel; SPEECH.playing = true; SPEECH.loop = !!opts.loop; SPEECH.onState(true);
  const rate = opts.rate ?? APP?.st?.settings?.rate ?? 1;
  const items = Array.isArray(text) ? text : [text];
  try {
    do {
      for (let k = 0; k < items.length; k++) {
        if (my !== SPEECH.cancel) return;
        opts.onItem && opts.onItem(k);
        await speakOnce(cleanT(items[k]), lang, rate, opts.onWord);
        if (items.length > 1) await sleep(opts.gap ?? 650);
      }
      if (SPEECH.loop) await sleep(900);
    } while (SPEECH.loop && my === SPEECH.cancel);
  } catch (e) { if (typeof toast === 'function') toast(e?.message || '음성을 재생할 수 없습니다'); }
  finally { if (my === SPEECH.cancel) { SPEECH.playing = false; SPEECH.onState(false); opts.onItem && opts.onItem(-1); } }
}
function pauseSpeech() { try { const set = APP?.st?.settings || {}; if (set.engine === 'claude' && SPEECH.claude) SPEECH.claude.pause(); else speechSynthesis.pause(); } catch (e) {} }
function resumeSpeech() { try { const set = APP?.st?.settings || {}; if (set.engine === 'claude' && SPEECH.claude) SPEECH.claude.resume(); else speechSynthesis.resume(); } catch (e) {} }


/* ---------- footnotes the learner chose to skip (events, so they merge between devices) ---------- */
const FNSK = { n: -1, set: new Set() };
function fnSkipSet() {
  if (FNSK.n === EV.list.length) return FNSK.set;
  const m = new Map(); for (const e of EV.list) if (e.ty === 'fnskip') for (const sid of e.sids || []) m.set(sid, !!e.on);
  FNSK.set = new Set([...m].filter(([, v]) => v).map(([k]) => k)); FNSK.n = EV.list.length; return FNSK.set;
}
const isLesson = s => !s.x && !fnSkipSet().has(s.id);

/* ---------- on-device comparison of a Korean interpretation with the prepared meaning points ---------- */
const KO_TAIL = /(으로서|으로써|에게서|에서는|에서도|이라는|이라고|라는|라고|으로는|으로|에서|에게|까지|부터|처럼|보다|이라|이며|이고|하고|하는|하며|한다|된다|이다|있다|없다|와|과|은|는|이|가|을|를|에|의|도|만|로|며|고|다|함|됨|적)$/;
const KO_STOP = new Set(['것', '수', '등', '때', '중', '및', '또는', '그', '이', '저', '그것', '이것', '하다', '되다', '있다', '없다', '이다', '같다', '대한', '대해', '위한', '통해', '따라', '때문']);
const koNorm = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const koStem = w => { let x = w; for (let i = 0; i < 2 && x.length > 2; i++) { const y = x.replace(KO_TAIL, ''); if (y === x || y.length < 1) break; x = y; } return x; };
function kwGroups(point) {
  if (Array.isArray(point.kw) && point.kw.length) return point.kw.map(g => (Array.isArray(g) ? g : [g]).flatMap(x => String(x).split('|')).map(x => x.trim()).filter(Boolean)).filter(g => g.length);
  return [...new Set(koNorm(point.meaning).split(' ').map(koStem).filter(w => w.length >= 2 && !KO_STOP.has(w)))].slice(0, 5).map(w => [w]);
}
function kwHit(text, alts) {
  const flat = koNorm(text).replace(/\s+/g, '');
  const pre = w => /^[가-힣]/.test(w) ? w.slice(0, 2) : w;
  return alts.some(a => { const st = koNorm(a).split(' ').map(koStem).filter(Boolean); return st.length && st.every(w => flat.includes(pre(w))); });
}
function autoMatch(text, points = [], errors = []) {
  const hits = [], miss = [], flagged = [];
  if (!String(text || '').trim()) return { hits, miss: points.map((_, i) => i), flagged, empty: true };
  points.forEach((p, i) => { const G = kwGroups(p); if (!G.length) return; const n = G.filter(g => kwHit(text, g)).length; (n >= Math.ceil(G.length * 2 / 3) ? hits : miss).push(i); });
  errors.forEach(e => { const S = (e.sig || []).map(g => (Array.isArray(g) ? g : [g]).flatMap(x => String(x).split('|')).filter(Boolean)); if (S.length && S.every(g => kwHit(text, g))) flagged.push(e.id); });
  return { hits, miss, flagged };
}

/* ---------- sync packs: two-way, merge without overwrite or deletion ---------- */
const SYNC_COLLS = ['papers', 'text', 'fn', 'mat', 'lex', 'gram', 'outline', 'notes', 'asset'];
async function buildPack(opts = {}) {
  const since = opts.since || 0, pid = opts.pid || null;
  const data = {};
  // the phone/iPad app never sends teaching materials back: they were made online and are still there or were cleared on purpose
  const skip = APP.env !== 'artifact' && !opts.backup ? new Set(['text', 'fn', 'mat', 'outline', 'asset']) : new Set();
  for (const c of SYNC_COLLS) {
    if (skip.has(c)) { data[c] = []; continue; }
    let rows = pid && ['text', 'mat', 'asset', 'notes'].includes(c) ? await STORE.where(c, 'pid', pid) : pid && (c === 'fn' || c === 'outline') ? [await STORE.get(c, pid)].filter(Boolean) : await STORE.all(c);
    rows = rows.filter(r => (r.u || 0) > since);
    if (pid) rows = rows.filter(r => c === 'papers' ? r.id === pid : (c === 'text' || c === 'mat') ? r.pid === pid : (c === 'fn' || c === 'outline' || c === 'asset') ? r.pid === pid : c === 'notes' ? r.pid === pid : true);
    data[c] = rows.map(r => { const o = clone(r); delete o.k; return o; });
  }
  data.events = EV.list.filter(e => e.t > since || (e.imp || 0) > since).map(e => { const o = { ...e }; delete o.imp; return o; });
  if (pid) data.events = data.events.filter(e => !e.pid || e.pid === pid);
  return { app: 'PHILOSOPHIA', v: 1, made: now(), from: DEV, env: APP.env, since, pid, cursor: APP.st.cursor || null, data };
}
const docId = (c, r) => c === 'text' ? `${r.pid}_${r.n}` : c === 'mat' ? `${r.pid}_${r.sid}` : c === 'fn' || c === 'outline' ? r.pid : c === 'lex' || c === 'gram' ? r.key : r.id;
async function mergePack(pack, onp = () => {}) {
  if (!pack || pack.app !== 'PHILOSOPHIA') throw { message: 'PHILOSOPHIA 파일이 아닙니다' };
  const rep = { added: {}, updated: {}, kept: {}, events: 0, dupEvents: 0, notesConflict: 0 };
  for (const c of SYNC_COLLS) {
    const rows = pack.data?.[c] || []; let a = 0, u = 0, k = 0;
    for (const r of rows) {
      const id = docId(c, r); if (!id) continue;
      if (APP.env === 'artifact' && c === 'mat' && APP.papers[r.pid]?.purged) { k++; continue; } // cleared online on purpose
      const cur = await STORE.get(c, id);
      if (!cur) { save(c, id, r); a++; continue; }
      if (c === 'notes') {
        if ((cur.u || 0) === (r.u || 0) && cur.text === r.text) { k++; continue; }
        const newer = (r.u || 0) > (cur.u || 0) ? r : cur, older = newer === r ? cur : r;
        const hist = [...(cur.hist || []), ...(r.hist || [])];
        if (older.text !== newer.text) { hist.push({ text: older.text, u: older.u, type: older.type }); rep.notesConflict++; }
        const seen = new Set(); const h = hist.filter(x => { const kk = (x.u || 0) + '|' + x.text; if (seen.has(kk)) return false; seen.add(kk); return true; });
        save(c, id, { ...newer, hist: h }); u++; continue;
      }
      if (c === 'lex') { // keep every sense from both sides
        const senses = [...(cur.senses || [])]; let added = 0; for (const s of r.senses || []) if (!senses.some(x => x.sid === s.sid && x.m === s.m)) { senses.push(s); added++; }
        if (!added && (r.u || 0) <= (cur.u || 0)) { k++; continue; }
        const base = (r.u || 0) > (cur.u || 0) ? r : cur; save(c, id, { ...base, senses, u: Math.max(cur.u || 0, r.u || 0) }); u++; continue;
      }
      if ((r.u || 0) > (cur.u || 0)) { save(c, id, r); u++; } else k++;
    }
    rep.added[c] = a; rep.updated[c] = u; rep.kept[c] = k; onp(c);
  }
  const t = now();
  for (const e of pack.data?.events || []) { if (ingest({ ...e, imp: t })) { storeEvent(EV.list[EV.list.length - 1]); rep.events++; } else rep.dupEvents++; }
  EV.list.sort((a, b) => a.t - b.t); EV.cache = {};
  if (pack.cursor && (!APP.st.cursor || (pack.cursor.t || 0) > (APP.st.cursor.t || 0))) { APP.st.cursor = pack.cursor; saveState(); }
  return rep;
}
