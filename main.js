'use strict';
/* PHILOSOPHIA — app shell: environment, data loading, routing, dialogs, time tracking */

const IN_ARTIFACT = !!(window.claude && typeof window.claude.use === 'function');
const APP = {
  env: IN_ARTIFACT ? 'artifact' : 'pwa',
  cap: { sample: null, tts: null, dl: null },
  st: { cursor: null, settings: {}, sync: { lastOut: 0, lastIn: 0 }, usage: {} },
  papers: {}, text: {}, fn: {}, mat: {}, lex: {}, gram: makeGramBook(), outline: {}, notes: {},
  view: 'library', ui: {}, loaded: false, storeNote: ''
};
const DEFAULT_SETTINGS = { theme: 'auto', fs: 1, efs: 1, anim: true, engine: 'device', cvoice: 'buttery', rate: 1, voice: {}, auto: true, revMax: 20, revMin: 15, listenRev: false, dictRev: false, teachDetail: 'auto' };
const ACT = {}, IN = {};

function saveState() { APP.st.u = now(); save('meta', 'state', { id: 'state', ...APP.st }); }
function locOf(p, s) {
  if (p?.kind !== 'html') return 'p.' + s.p;
  const h = APP.fn[p.id]?.toc?.[s.h]; if (!h) return '서두';
  const t = h.t.length > 28 ? h.t.slice(0, 27) + '…' : h.t; return '§ ' + t;
}
function setCursor(pid, sid, stage) { APP.st.cursor = { pid, sid, stage: stage || 'first', t: now() }; saveState(); }

/* ---------- toasts & dialogs (alert/confirm are blocked in the artifact frame) ---------- */
let toastT = 0;
function toast(msg) { const el = $('#toast'); if (!el) return; el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 3800); }
function sheet(html, opts = {}) {
  const w = $('#sheet'); w.innerHTML = `<div class="sheet ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="x" data-act="closeSheet" aria-label="닫기">×</button>${html}</div>`;
  w.hidden = false; document.body.classList.add('noscroll');
  setTimeout(() => { const f = w.querySelector('[autofocus]'); f && f.focus(); }, 30);
}
function closeSheet() { const w = $('#sheet'); w.hidden = true; w.innerHTML = ''; document.body.classList.remove('noscroll'); APP.ui.sheetKind = null; }
ACT.closeSheet = closeSheet;
let askRes = null;
function ask(msg, ok = '확인', cancel = '취소', danger) {
  return new Promise(res => { askRes = res; sheet(`<p class="lead">${esc(msg)}</p><div class="row end"><button class="btn line" data-act="askNo">${esc(cancel)}</button><button class="btn ${danger ? 'warn' : ''}" data-act="askYes" autofocus>${esc(ok)}</button></div>`); });
}
ACT.askYes = () => { closeSheet(); askRes && askRes(true); askRes = null; };
ACT.askNo = () => { closeSheet(); askRes && askRes(false); askRes = null; };

/* ---------- file delivery ---------- */
async function deliverFile(filename, text, mime = 'application/json') {
  if (APP.cap.dl) {
    try { await APP.cap.dl.save({ filename, data: text }); toast('파일을 저장했습니다: ' + filename); return true; }
    catch (e) {
      if (e?.code === 'declined' || e?.code === 'cancelled' || e?.code === 'viewer_declined') { toast('저장을 취소했습니다'); return false; }
      try { await APP.cap.dl.save({ filename, data: new Blob([text], { type: mime }) }); toast('파일을 저장했습니다'); return true; } catch (e2) { /* fall through */ }
    }
  }
  if (APP.env === 'pwa') {
    const file = new File([text], filename, { type: mime });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: filename }); return true; } } catch (e) { if (e?.name === 'AbortError') return false; }
    try { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return true; } catch (e) {}
  }
  sheet(`<h3>${esc(filename)}</h3><p class="mut">이 화면에서는 파일 저장이 막혀 있습니다. 아래 내용을 복사해 텍스트 파일로 저장하세요.</p><textarea class="mono" rows="10" readonly>${esc(text.length > 400000 ? text.slice(0, 400000) + '\n…(너무 길어 일부만 표시)' : text)}</textarea><div class="row end"><button class="btn" data-act="copySheet">복사</button></div>`);
  return false;
}
ACT.copySheet = async () => { const t = $('#sheet textarea'); try { await navigator.clipboard.writeText(t.value); toast('복사했습니다'); } catch (e) { t.select(); toast('길게 눌러 복사하세요'); } };
function readFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(file); }); }

/* ---------- data loading ---------- */
async function loadPaperData(pid) {
  if (APP.text[pid]) return APP.text[pid];
  const [chunks, fn, mats, assets] = await Promise.all([STORE.where('text', 'pid', pid), STORE.get('fn', pid), STORE.where('mat', 'pid', pid), STORE.where('asset', 'pid', pid).catch(() => [])]);
  assets.forEach(a => { (APP.assets ||= {})[a.id] = a.data; });
  const s = []; chunks.sort((a, b) => a.n - b.n).forEach(c => s.push(...(c.s || [])));
  APP.text[pid] = { s, idx: new Map(s.map((x, i) => [x.id, i])) };
  APP.fn[pid] = fn || { pid, notes: [], heads: [], refs: '' };
  const lang = APP.papers[pid]?.lang || 'en'; mats.forEach(m => { delete m.k; APP.mat[pid + '_' + m.sid] = typeof repairMat === 'function' ? repairMat(m, lang) : m; });
  return APP.text[pid];
}
function saveText(pid) {
  const s = APP.text[pid].s; const C = 120; const n = Math.ceil(s.length / C); const p = APP.papers[pid];
  APP.text[pid].idx = new Map(s.map((x, i) => [x.id, i]));
  for (let i = 0; i < n; i++) save('text', pid + '_' + i, { pid, n: i, s: s.slice(i * C, i * C + C), u: now() });
  for (let i = n; i < (p.chunks || 0); i++) remove('text', pid + '_' + i);
  p.chunks = n; p.count = s.filter(x => !x.x && !x.f).length; p.fcount = s.filter(x => !x.x && x.f).length; p.u = now(); save('papers', pid, p);
  save('fn', pid, { ...APP.fn[pid], pid, u: now() });
}
async function loadAll() {
  const [st, dev, ps, lex, gram, outl, notes, evs] = await Promise.all([
    STORE.get('meta', 'state'), STORE.get('meta', 'device'), STORE.all('papers'), STORE.all('lex'), STORE.all('gram'), STORE.all('outline'), STORE.all('notes'), STORE.all('ev')]);
  if (dev?.dev) DEV = dev.dev; else { DEV = (APP.env === 'artifact' ? 'A' : 'P') + Math.random().toString(36).slice(2, 7); save('meta', 'device', { id: 'device', dev: DEV }); }
  if (st) { delete st.k; APP.st = { ...APP.st, ...st }; }
  APP.st.settings = { ...DEFAULT_SETTINGS, ...(APP.st.settings || {}) };
  ps.forEach(p => { delete p.k; APP.papers[p.id] = p; });
  lex.forEach(x => { delete x.k; APP.lex[x.key] = x; });
  gram.forEach(x => { delete x.k; APP.gram[x.key] = x; });
  outl.forEach(x => { delete x.k; APP.outline[x.pid] = x; });
  notes.forEach(x => { delete x.k; APP.notes[x.id] = x; });
  loadEventDocs(evs);
  if (APP.st.cursor?.pid && APP.papers[APP.st.cursor.pid]) await loadPaperData(APP.st.cursor.pid);
}
async function reloadLibraries() {
  const [ps, lex, gram, outl, notes] = await Promise.all([STORE.all('papers'), STORE.all('lex'), STORE.all('gram'), STORE.all('outline'), STORE.all('notes')]);
  ps.forEach(p => { delete p.k; APP.papers[p.id] = p; }); lex.forEach(x => { delete x.k; APP.lex[x.key] = x; });
  gram.forEach(x => { delete x.k; APP.gram[x.key] = x; }); outl.forEach(x => { delete x.k; APP.outline[x.pid] = x; });
  notes.forEach(x => { delete x.k; APP.notes[x.id] = x; });
  for (const pid of Object.keys(APP.text)) { delete APP.text[pid]; }
  for (const k of Object.keys(APP.mat)) delete APP.mat[k];
  if (APP.st.cursor?.pid && APP.papers[APP.st.cursor.pid]) await loadPaperData(APP.st.cursor.pid);
}

/* ---------- routing & render ---------- */
const VIEWS = {};
function go(v, opts = {}) {
  if (APP.view !== v) { stopSpeech(); flushTime(); }
  APP.view = v; Object.assign(APP.ui, opts);
  $$('#tabs .tab').forEach(b => b.setAttribute('aria-current', b.dataset.v === v || (b.dataset.v === 'library' && v === 'edit') || (b.dataset.v === 'review' && v === 'exam') ? 'page' : 'false'));
  render(); window.scrollTo(0, 0);
}
ACT.nav = el => go(el.dataset.v);
function render() {
  const main = $('#view'); if (!main) return;
  const a = document.activeElement; const fid = a && a.id && main.contains(a) ? a.id : null; const sel = fid && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const y = window.scrollY;
  try { main.innerHTML = (VIEWS[APP.view] || VIEWS.library)(); }
  catch (e) { console.error(e); main.innerHTML = `<section class="panel"><h2>화면 오류</h2><p>${esc(e.message)}</p><button class="btn" data-act="nav" data-v="library">서재로</button></section>`; }
  if (fid) { const n = document.getElementById(fid); if (n) { n.focus({ preventScroll: true }); if (sel) try { n.setSelectionRange(sel[0], sel[1]); } catch (e) {} } }
  window.scrollTo(0, y);
  headerStatus();
  if (typeof placeCard === 'function') placeCard();
  (APP.ui.after || []).splice(0).forEach(f => { try { f(); } catch (e) {} });
}
let renderT = 0; function rerender() { clearTimeout(renderT); renderT = setTimeout(render, 30); }
function headerStatus() {
  const el = $('#status'); if (!el) return;
  const bits = [];
  bits.push(navigator.onLine ? '' : '<span class="dot off"></span>오프라인');
  if (APP.env === 'artifact' && typeof PREP !== 'undefined' && PREP.state) bits.push(esc(PREP.label()));
  bits.push(writesPending() ? '저장 중…' : WQ.err ? '<span class="warnc">저장 오류</span>' : (STORE.kind === 'memory' ? '<span class="warnc">임시 저장</span>' : '저장됨'));
  el.innerHTML = bits.filter(Boolean).join(' · ');
}
WQ.onChange = () => { clearTimeout(WQ.ht); WQ.ht = setTimeout(headerStatus, 150); };

/* ---------- theme & settings ---------- */
let initialTheme = null;
function applySettings() {
  const s = APP.st.settings; const r = document.documentElement;
  if (initialTheme === null) initialTheme = r.getAttribute('data-theme') || '';
  if (s.theme === 'auto') { if (initialTheme) r.setAttribute('data-theme', initialTheme); else r.removeAttribute('data-theme'); } else r.setAttribute('data-theme', s.theme);
  r.style.setProperty('--fs', s.fs); r.style.setProperty('--efs', s.efs);
  r.classList.toggle('noanim', !s.anim);
}

/* ---------- study time (real, from activity only) ---------- */
const TIME = { acc: 0, lastAct: now() };
['pointerdown', 'keydown', 'input'].forEach(t => document.addEventListener(t, () => TIME.lastAct = now(), true));
setInterval(() => {
  if (!APP.loaded) return;
  if (!['read', 'review', 'exam'].includes(APP.view) || document.visibilityState !== 'visible' || now() - TIME.lastAct > 180e3) return;
  TIME.acc += 15; if (TIME.acc >= 300) flushTime();
}, 15000);
function flushTime() { if (TIME.acc > 0 && APP.loaded) { addEvent('time', { sec: TIME.acc, day: dayStr(), view: APP.view }); TIME.acc = 0; } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushTime(); stopSpeech(); flushWrites(); } });
window.addEventListener('online', () => { headerStatus(); typeof PREP !== 'undefined' && PREP.kick && PREP.kick(); });
window.addEventListener('offline', headerStatus);

/* ---------- event delegation ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  if (el.tagName === 'A' && el.getAttribute('href')?.startsWith('http')) return;
  const f = ACT[el.dataset.act]; if (!f) return;
  e.preventDefault(); try { const r = f(el, e); if (r && r.catch) r.catch(err => { console.error(err); toast(err?.message || '오류가 발생했습니다'); }); } catch (err) { console.error(err); toast(err?.message || '오류가 발생했습니다'); }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-act][role=button]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet();
});
['input', 'change'].forEach(t => document.addEventListener(t, e => { const el = e.target.closest('[data-in]'); if (!el) return; const f = IN[el.dataset.in]; if (f) try { f(el, e); } catch (err) { console.error(err); } }));
document.addEventListener('submit', e => e.preventDefault());
$('#sheet')?.addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
SPEECH.onState = on => { document.body.classList.toggle('speaking', !!on); $$('.w.hl').forEach(x => x.classList.remove('hl')); };

/* ---------- init ---------- */
async function withTimeout(p, ms, msg) { let t; return Promise.race([p, new Promise((_, rej) => t = setTimeout(() => rej({ message: msg }), ms))]).finally(() => clearTimeout(t)); }
async function init() {
  APP.st.settings = { ...DEFAULT_SETTINGS }; applySettings();
  $('#view').innerHTML = '<section class="panel"><p class="mut">불러오는 중…</p></section>';
  if (IN_ARTIFACT) {
    const use = n => window.claude.use(n).catch(() => null);
    const [db, user, sample, tts, dl] = await Promise.all(['db', 'user', 'sample', 'tts', 'downloads'].map(use));
    APP.cap = { sample, tts, dl }; SPEECH.claude = tts;
    let userId = null; try { userId = user ? await user.id() : null; } catch (e) {}
    if (db && userId) STORE = dbStore(db, userId);
    else { try { STORE = await idbStore(); APP.storeNote = '이 화면에서는 Claude 저장소를 쓸 수 없어 이 브라우저에만 저장합니다. 백업 파일을 자주 만들어 주세요.'; } catch (e) { STORE = memStore(); APP.storeNote = '저장소를 쓸 수 없어 창을 닫으면 기록이 사라집니다. 반드시 파일로 내보내 주세요.'; } }
  } else {
    try { STORE = await idbStore(); } catch (e) { STORE = memStore(); APP.storeNote = '이 브라우저에서 기기 저장소를 열 수 없어 창을 닫으면 기록이 사라집니다.'; }
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
    try { navigator.storage && navigator.storage.persisted && navigator.storage.persisted().then(p => APP.persisted = p); } catch (e) {}
  }
  try { await withTimeout(loadAll(), 15000, '저장소 응답이 늦습니다'); }
  catch (e) { APP.storeNote = (e?.message || '저장소 오류') + ' — 일부 기록이 보이지 않을 수 있습니다. 새로고침해 보세요.'; }
  applySettings(); APP.loaded = true;
  try { if (hasDeviceSpeech()) speechSynthesis.onvoiceschanged = () => { if (APP.view === 'settings') rerender(); }; } catch (e) {}
  go(APP.view);
  if (IN_ARTIFACT && typeof PREP !== 'undefined') PREP.start();
}
window.addEventListener('DOMContentLoaded', init);
