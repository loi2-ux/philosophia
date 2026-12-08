'use strict';
/* PHILOSOPHIA — sentence lesson (강독). One sentence = one complete lesson.
   first attempt → diagnosis → personalised teaching (with prerequisite checks) → structure → re-interpretation
   → reference translation → optional dictation → philosophical reading → final check → review registration. */

const ONLINE_AI = () => IN_ARTIFACT && APP.cap.sample && navigator.onLine;
function LC() {
  const c = APP.st.cursor; if (!c) return null;
  const p = APP.papers[c.pid], T = APP.text[c.pid]; if (!p || !T) return null;
  let i = T.idx.get(c.sid); if (i == null) { const f = T.s.findIndex(x => !x.x); if (f < 0) return null; i = f; c.sid = T.s[f].id; }
  const s = T.s[i]; const lessons = T.s.filter(isLesson);
  let prevL = null, nextL = null; for (let j = i - 1; j >= 0; j--) if (isLesson(T.s[j])) { prevL = T.s[j]; break; } for (let j = i + 1; j < T.s.length; j++) if (isLesson(T.s[j])) { nextL = T.s[j]; break; }
  return { c, p, T, s, i, lessons, pos: lessons.indexOf(s), prevL, nextL, m: APP.mat[p.id + '_' + s.id], ses: c.ses, lang: p.lang };
}
/* where a sentence sits: page for PDFs, section for HTML; and its place among main-text or footnote sentences */
function whereOf(x) {
  if (x.s.f) { const ns = x.T.s.filter(z => z.f === x.s.f && z.fo === x.s.fo); return `각주 ${x.s.f} · ${ns.indexOf(x.s) + 1}/${ns.length}`; }
  const main = x.lessons.filter(z => !z.f); return `본문 ${main.indexOf(x.s) + 1}/${main.length}`;
}
function ensureSession(x) { if (!x.c.ses || sesEv(x.s.id, x.c.ses, 'done').length || sesEv(x.s.id, x.c.ses, 'skipS').length) { x.c.ses = uid('ses'); x.ses = x.c.ses; saveState(); } }
const sesEv = (sid, ses, ty) => (EV.bySid[sid] || []).filter(e => e.ses === ses && (!ty || e.ty === ty));
const lastEv = (sid, ses, ty) => { const a = sesEv(sid, ses, ty); return a[a.length - 1] || null; };
function E(x, ty, data = {}) { return addEvent(ty, { pid: x.p.id, sid: x.s.id, ses: x.ses, ...data }); }
const tokKey = (x, i) => x.m?.W?.tok?.[i]?.key;
const vKeysOf = x => [...new Set(Object.values(x.m?.W?.tok || {}).map(t => t.key))];
const gKeysOf = x => (x.m?.G?.gram || []).map(g => g.key);
const FUNC_POS = new Set(['det', 'prep', 'conj', 'pron', 'aux', 'part']);

/* ---------- sentence rendering ---------- */
function spanIdx(t, span) {
  if (!span) return new Set();
  const { c, out } = wordOffsets(t); let a = c.indexOf(span); if (a < 0) a = c.toLowerCase().indexOf(String(span).toLowerCase()); if (a < 0) return new Set();
  const b = a + span.length; const r = new Set(); out.forEach(([s, e], k) => { if (s < b && e > a) r.add(k); }); return r;
}
function sentHTML(x, o = {}) {
  const mk = o.marks || {}; const known = o.showKnown; const F = x.s.fmt || []; let off = 0;
  const wrap = (a, b, h) => { let out = h; for (const [p, q, tg] of F) if (p < b && q > a && tg !== 'math') { const t = { i: 'i', b: 'b', sup: 'sup', sub: 'sub', u: 'u', code: 'code' }[tg]; if (t) out = `<${t}>${out}</${t}>`; } return out; };
  const inMath = (a, b) => F.some(([p, q, tg]) => tg === 'math' && p <= a && q >= b);
  const TK = toks(x.s.t);
  const mkOf = i => ['unk', 'unsure', 'subj', 'verb', 'pick'].filter(m => mk[m]?.has(i));
  // a run of marked words (has been renamed) is drawn as one piece: the space between them takes the mark too
  const joinCls = j => { if (!/^\s+$/.test(TK[j].v)) return ''; const p = TK[j - 1], n = TK[j + 1]; if (p?.k !== 'w' || n?.k !== 'w') return ''; const c = mkOf(p.i).filter(m => mkOf(n.i).includes(m)); return c.length ? c.map(m => 'm-' + (m === 'unsure' ? 'uns' : m)).join(' ') : ''; };
  return TK.map((t, j) => {
    const a = off, b = off + (t.k === 'f' ? t.v.length + 2 : t.v.length); off = b;
    if (t.k === 'p') { const jc = joinCls(j); if (jc) return `<span class="wj ${jc}">${esc(t.v)}</span>`; return wrap(a, b, inMath(a, b) ? `<span class="math">${esc(t.v)}</span>` : esc(t.v)); }
    if (t.k === 'f') return `<sup class="fnm" data-act="fn" data-n="${esc(t.v)}" role="button" tabindex="0">${esc(t.v)}</sup>`;
    if (inMath(a, b)) return `<span class="math">${esc(t.v)}</span>`;
    const i = t.i; const c = ['w'];
    if (mk.unk?.has(i)) c.push('m-unk'); if (mk.unsure?.has(i)) c.push('m-uns'); if (mk.subj?.has(i)) c.push('m-subj'); if (mk.verb?.has(i)) c.push('m-verb'); if (mk.pick?.has(i)) c.push('m-pick');
    if (o.hl?.has(i)) c.push('sp');
    if (known) { const k = tokKey(x, i); if (k && isSolid(knowledge(k))) c.push('kn'); }
    return wrap(a, b, `<span class="${c.join(' ')}" data-act="tok" data-i="${i}" role="button" tabindex="0">${esc(t.v)}</span>`);
  }).join('');
}
function playBtns(text, lang, label = '문장 듣기', cls = '') {
  return `<span class="play ${cls}"><button class="btn sm ghost" data-act="say" data-t="${esc(text)}" data-l="${lang}" aria-label="${esc(label)}">▶ ${esc(label)}</button><button class="btn sm ghost" data-act="say" data-t="${esc(text)}" data-l="${lang}" data-r="0.6">느리게</button></span>`;
}
const mini = (t, lang) => `<button class="mini" data-act="say" data-t="${esc(t)}" data-l="${lang}" aria-label="듣기">▶</button>`;
ACT.say = el => { const lang = el.dataset.l || LC()?.lang || 'en'; speak(el.dataset.t, lang, { rate: el.dataset.r ? Number(el.dataset.r) : undefined }); };
ACT.sayw = el => speak(el.dataset.t, LC()?.lang || 'en', { rate: 0.8 });
ACT.saySent = el => {
  const x = LC(); if (!x) return; const { c, out } = wordOffsets(x.s.t);
  speak(c, x.lang, { rate: Number(el.dataset.r || APP.st.settings.rate), loop: !!APP.ui.loop, onWord: ci => { let k = out.findIndex(([a, b]) => ci >= a && ci < b); if (k < 0) k = out.findIndex(([a]) => a >= ci); $$('#sent .w.hl').forEach(n => n.classList.remove('hl')); const n = $(`#sent .w[data-i="${k}"]`); n && n.classList.add('hl'); } });
};
ACT.sayChunks = () => { const x = LC(); if (!x) return; const ch = chunksOf(x); speak(ch, x.lang, { gap: 700, onItem: k => { $$('.chunkbtn').forEach((b, j) => b.classList.toggle('on', j === k)); } }); };
ACT.stop = () => stopSpeech(); ACT.pause = () => pauseSpeech(); ACT.resume = () => resumeSpeech();
IN.loop = el => { APP.ui.loop = el.checked; SPEECH.loop = el.checked; };
IN.rate = el => { APP.st.settings.rate = Number(el.value); $('#ratev') && ($('#ratev').textContent = el.value); saveState(); };
function chunksOf(x) {
  const r = x.m?.G?.struct?.reading; if (r && r.includes('/')) return r.split('/').map(z => z.trim()).filter(Boolean);
  return cleanT(x.s.t).replace(/([,;:])\s+/g, '$1\u0000').split('\u0000').filter(Boolean);
}
function audioBar(x) {
  return `<div class="audiobar"><button class="btn sm ghost" data-act="saySent" aria-label="문장 듣기">▶ 듣기</button><button class="btn sm ghost" data-act="saySent" data-r="0.6">느리게</button><button class="btn sm ghost" data-act="pause">일시정지</button><button class="btn sm ghost" data-act="resume">계속</button><button class="btn sm line" data-act="stop">정지</button>
  <label class="tog"><input type="checkbox" data-in="loop" ${APP.ui.loop ? 'checked' : ''}> 반복</label>
  <label class="rate">속도 <b id="ratev">${APP.st.settings.rate}</b>×<input type="range" min="0.5" max="1.5" step="0.1" value="${APP.st.settings.rate}" data-in="rate"></label></div>`;
}

/* ---------- read view ---------- */
VIEWS.read = () => {
  const x = LC();
  if (!x) {
    const ps = Object.values(APP.papers).filter(p => p.status === 'ready' && !p.del);
    return `<section class="panel empty"><h2>강독</h2><p>${ps.length ? '서재에서 공부할 논문을 고르세요.' : '아직 등록된 논문이 없습니다.'}</p><button class="btn" data-act="nav" data-v="library">서재로 가기</button></section>`;
  }
  ensureSession(x);
  const st = x.c.stage || 'first';
  const ready = sentReady(x.p.id, x.s);
  const firstEv = lastEv(x.s.id, x.ses, 'interp');
  const submitted = !!sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first');
  const masked = st === 'dict' && !APP.ui.dictShow;
  const marks = st === 'first' ? marksOf(x) : APP.ui.pick ? { pick: new Set(APP.ui.pick.sel) } : (st === 'struct' && APP.ui.structShow) ? structMarks(x) : {};
  const hl = st === 'teach' ? (APP.ui.hlSpan ? spanIdx(x.s.t, APP.ui.hlSpan) : null) : null;
  const prev = x.prevL, next = x.nextL; const skipped = x.s.f && fnSkipSet().has(x.s.id);
  const solo = st === 'first' && !submitted; // first try happens entirely in the card; the stage panel appears after
  return `<div class="read ${solo ? 'solo' : ''}">
  <section class="src">
    <div class="srchead"><h3 class="ptitle">${esc(x.p.title || x.p.author || '')}</h3><span class="srcmeta">${esc(whereOf(x))}${(APP.fn[x.p.id]?.toc || []).length ? ` · <button class="lnk" data-act="tocOpen" data-p="${x.p.id}">목차</button>` : ''} · <button class="lnk" data-act="noteQuick">노트</button></span></div>
    ${x.s.f ? `<div class="fnbar ${skipped ? 'off' : ''}"><span><b>각주 ${esc(x.s.f)}</b>${skipped ? ' · 건너뜀' : ''}</span><span class="row" style="margin:0;gap:4px">${skipped ? `<button class="btn xs line" data-act="fnSkip" data-f="${esc(x.s.f)}" data-on="0">다시 포함</button>` : `<button class="btn xs line" data-act="fnSkip" data-f="${esc(x.s.f)}" data-on="1">이 각주 건너뛰기</button>`}<button class="btn xs ghost" data-act="fnBack">본문으로</button></span></div>` : ''}
    ${blocksHTML(x, 'above')}
    <div class="para flow" id="para" lang="${x.lang}">${paraSide(x, 'before', masked)}
      <div class="wcard" id="wcard">
        <div id="sent" class="sent ${masked ? 'masked' : ''} ${st === 'first' || APP.ui.pick ? 'marking' : ''}">${sentHTML(x, { marks, hl, showKnown: submitted && st !== 'first' })}</div>
        <div class="ihead"><span>해석</span><span><button class="arrow" data-act="gotoS" data-sid="${prev?.id || ''}" ${prev ? '' : 'disabled'} aria-label="이전 문장">←</button><button class="arrow" data-act="gotoS" data-sid="${next?.id || ''}" ${next ? '' : 'disabled'} aria-label="다음 문장">→</button></span></div>
        ${solo ? `<textarea id="interp1" data-in="draft" data-f="text" placeholder="나의 해석">${esc(draftOf(x).text)}</textarea>${firstTools(x)}` : `<p class="mine">${esc(firstText(x))}</p>`}
      </div>${paraSide(x, 'after', masked)}
    </div>
    ${blocksHTML(x, 'below')}
    ${audioBar(x)}
    ${!ready && x.p.purged && IN_ARTIFACT ? '<p class="note">이 항목은 휴대폰으로 보내고 온라인 교재를 비웠습니다. 휴대폰에서 공부하세요.</p>' : ''}${!ready && !(x.p.purged && IN_ARTIFACT) ? `<p class="note">${IN_ARTIFACT ? `<span id="prepline">${esc(APP.ui.preparing || '자료 준비 중')}</span>` : '이 문장은 아직 자료가 없어요'}</p>` : ''}
  </section>
  ${solo ? '' : `<section class="lesson">
    <nav class="stages scroll" aria-label="학습 단계">${STAGES.map(([k, n], j) => `<button class="stage ${k === st ? 'on' : ''} ${stageDone(x, k) ? 'ok' : ''}" data-act="stage" data-k="${k}"><b>${j + 1}</b>${n}</button>`).join('')}</nav>
    <div class="stagebody">${(STAGE_UI[st] || STAGE_UI.first)(x, firstEv)}</div>
  </section>`}</div>`;
};
/* the rest of the paragraph around the current sentence: read part dark, unread part grey */
function paraSide(x, side, masked) {
  const mine = z => (z.f || '') === (x.s.f || ''); // footnote sentences sitting between are passed over
  const out = [];
  const step = (j, d) => { for (; j >= 0 && j < x.T.s.length; j += d) { const z = x.T.s[j]; if (!mine(z)) continue; if (z.a !== x.s.a) break; if (!z.x) d < 0 ? out.unshift(z) : out.push(z); } };
  step(side === 'before' ? x.i - 1 : x.i + 1, side === 'before' ? -1 : 1);
  // order on screen: the sentence just read (one line) → the sentence to read now (always whole) → what is still to come (faded)
  const cut = side === 'before' ? out.slice(-1) : out.slice(0, 4); const more = side === 'after' && out.length > cut.length;
  const h = cut.map(z => `<span class="ps" data-act="gotoS" data-sid="${z.id}" role="button" tabindex="0">${esc(cleanT(z.t))}</span>`).join(' ');
  if (!h) return '';
  return side === 'before' ? `<span class="pb">${h}</span>` : `<span class="pa"> ${h}${more ? ' …' : ''}</span>`;
}
/* the working card floats just under the current sentence, over the faded text still to come */
function placeCard() {
  if (document.getElementById('para')?.classList.contains('flow')) return; // v1.8.3: the card sits in the text flow, always in the same place
  const p = document.getElementById('para'), c = document.getElementById('curmark'), w = document.getElementById('wcard'); if (!p || !c || !w) return;
  const lh = parseFloat(getComputedStyle(p).lineHeight) || 32; const pr = p.getBoundingClientRect(); const rects = c.getClientRects(); const last = rects[rects.length - 1] || c.getBoundingClientRect();
  let top = last.bottom - pr.top + lh * 0.45;
  // leave the first faded line visible and start the card cleanly at the next line, not through the middle of it
  const pa = p.querySelector('.pa'); if (pa) { const rs = [...pa.getClientRects()]; const l1 = rs[0]; const l2 = l1 && rs.find(r => r.top > l1.top + 4); if (l2) top = l2.top - pr.top - Math.max(0, (lh - l2.height) / 2) + 2; }
  w.style.top = top + 'px'; p.style.minHeight = (top + w.offsetHeight + lh * 0.4) + 'px';
}
window.addEventListener('resize', () => placeCard());
function firstText(x) { const f = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first'); return f ? (f.text || (f.giveup ? '(전혀 모르겠다고 답함)' : '(해석 없이 표시만 함)')) : ''; }
function stageDone(x, k) {
  const has = ty => sesEv(x.s.id, x.ses, ty).length > 0;
  return { first: sesEv(x.s.id, x.ses, 'interp').some(e => e.kind === 'first'), diag: hasPlan(x), teach: hasPlan(x) && !curTeachKey(x), struct: has('structA'), re: has('reev'), ref: has('reveal'), dict: has('dict'), phil: has('philview'), final: has('done') }[k];
}
ACT.stage = el => { const x = LC(); stopSpeech(); APP.ui.pick = null; APP.ui.structShow = false; APP.ui.structPg = 0; APP.ui.dictShow = false; x.c.stage = el.dataset.k; x.c.t = now(); saveState(); if (el.dataset.k === 'ref' && !stageDone(x, 'ref')) return revealRef(x); render(); };
function setStage(x, k) { APP.ui.pick = null; x.c.stage = k; x.c.t = now(); saveState(); render(); $('.lesson')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
ACT.gotoS = el => { const sid = el.dataset.sid; if (!sid) return; const x = LC(); stopSpeech(); flushTime(); APP.ui = { ...APP.ui, pick: null, tk: null, q: null, structShow: false, structPg: 0, dictShow: false, diagI: 0 }; setCursor(x.p.id, sid, 'first'); prepFocus(); render(); window.scrollTo(0, 0); };
function prepFocus() { if (IN_ARTIFACT && typeof PREP !== 'undefined') PREP.kick(); }
function blocksHTML(x, where) {
  if (x.s.f) return ''; const F = APP.fn[x.p.id]; if (!F?.blocks?.length) return '';
  let pm = null; for (let j = x.i - 1; j >= 0; j--) if (!x.T.s[j].f) { pm = x.T.s[j].id; break; }
  const list = F.blocks.filter(b => where === 'below' ? b.after === x.s.id : (b.after || null) === pm);
  return list.map(b => `<figure class="blk">${blockBody(x.p.id, b)}</figure>`).join('');
}
function blockBody(pid, b) {
  if (b.k === 'pre') return `<pre lang="${APP.papers[pid]?.lang || 'en'}">${esc(b.t)}</pre>`;
  if (b.k === 'table') { let h = ''; try { const tb = new DOMParser().parseFromString(b.html || '', 'text/html').querySelector('table'); h = tb ? cleanTable(tb) : ''; } catch (e) {} return `<div class="tblwrap">${h || esc(b.t)}</div>`; }
  if (b.k === 'img') { const n = hBase(b.src); const data = (APP.assets || {})[pid + '|' + n]; return data ? `<img src="${esc(data)}" alt="${esc(b.alt || '')}">${b.cap ? `<figcaption>${esc(b.cap)}</figcaption>` : ''}` : `<div class="noimg">그림 ${esc(n || '')} 없음${b.alt ? ` — ${esc(b.alt)}` : ''}${b.cap ? `<br>${esc(b.cap)}` : ''}<br><span class="mut sm">서재 ··· → 빠진 파일 추가</span></div>`; }
  return '';
}
ACT.fnSkip = el => { const x = LC(); const f = el.dataset.f; const on = el.dataset.on === '1'; const sids = x.T.s.filter(z => z.f === f).map(z => z.id); addEvent('fnskip', { pid: x.p.id, f, on, sids });
  if (on) { let n = null; for (let j = x.i + 1; j < x.T.s.length; j++) if (isLesson(x.T.s[j])) { n = x.T.s[j]; break; } toast(`각주 ${f}를 건너뜁니다. 원문 검토나 각주 표시에서 다시 포함할 수 있어요.`); if (x.s.f === f && n) { setCursor(x.p.id, n.id, 'first'); } }
  else toast(`각주 ${f}를 다시 학습 순서에 넣었습니다`);
  closeSheet(); render(); };
ACT.fnBack = () => { const x = LC(); let n = null; for (let j = x.i + 1; j < x.T.s.length; j++) if (!x.T.s[j].f && isLesson(x.T.s[j])) { n = x.T.s[j]; break; } if (!n) { toast('다음 본문 문장이 없습니다'); return; } ACT.gotoS({ dataset: { sid: n.id } }); };
ACT.fnGo = el => { closeSheet(); ACT.gotoS({ dataset: { sid: el.dataset.sid } }); };
ACT.fn = el => {
  const x0 = LC(); if (x0 && x0.p.kind === 'html') { const x = x0; const n = el.dataset.n; const ns = x.T.s.filter(z => z.f === n && !z.x); const sk = ns.length && ns.every(z => fnSkipSet().has(z.id));
    sheet(`<h3>각주 ${esc(n)}</h3>${ns.length ? `<div lang="${x.lang}" class="orig fnfull">${ns.map(z => esc(cleanT(z.t))).join(' ')}</div><p class="mut sm">${ns.length}개 문장${sk ? ' · 건너뜀' : ''}</p><div class="row">${!x.s.f || x.s.f !== n ? `<button class="btn sm" data-act="fnGo" data-sid="${ns[0].id}">이 각주 공부하기</button>` : ''}<button class="btn sm line" data-act="fnSkip" data-f="${esc(n)}" data-on="${sk ? 0 : 1}">${sk ? '다시 포함' : '건너뛰기'}</button></div>` : `<p class="mut">이 각주의 내용이 없습니다. 각주 파일이 빠졌다면 서재 ··· → 빠진 파일 추가로 넣어 주세요.</p>`}`); return; }
  return fnLegacy(el);
};
const fnLegacy = el => { const x = LC(); const n = el.dataset.n; const notes = (APP.fn[x.p.id]?.notes || []).filter(f => String(f.n) === n); const best = notes.sort((a, b) => Math.abs(a.p - x.s.p) - Math.abs(b.p - x.s.p))[0]; sheet(`<h3>각주 ${esc(n)}</h3>${best ? `<p class="lab">p.${esc(best.p)}</p><p lang="${x.lang}" class="orig">${esc(best.t)}</p>` : '<p class="mut">이 각주를 찾지 못했습니다. 서재의 원문 검토에서 각주를 확인·수정할 수 있습니다.</p>'}`); };

/* token taps: marking (first attempt), picking (diagnosis / structure), otherwise word details */
function marksOf(x) { const d = draftOf(x); return { unk: new Set(d.unk), unsure: new Set(d.unsure), subj: new Set(d.subj), verb: new Set(d.verb) }; }
function draftOf(x) { const D = APP.st.drafts || (APP.st.drafts = {}); return D[x.s.id + '|' + x.ses] || (D[x.s.id + '|' + x.ses] = { text: '', unk: [], unsure: [], subj: [], verb: [], re: '' }); }
let draftT = 0; function saveDraft() { clearTimeout(draftT); draftT = setTimeout(saveState, 800); }
/* marking by dragging across words: press on a word and slide along the line to mark (or unmark) every word passed */
const DRAG = { on: false, start: -1, add: true, moved: false, suppress: 0 };
const markMode = () => APP.ui.markMode || 'unk';
const markCls = () => APP.ui.pick ? 'm-pick' : { unk: 'm-unk', unsure: 'm-uns', subj: 'm-subj', verb: 'm-verb' }[markMode()];
function marking(x) { return x && APP.view === 'read' && (APP.ui.pick || (x.c.stage === 'first' && !sesEv(x.s.id, x.ses, 'interp').some(e => e.kind === 'first'))); }
function markSet(x, i, add) {
  if (APP.ui.pick) { const s = new Set(APP.ui.pick.sel); add ? s.add(i) : s.delete(i); APP.ui.pick.sel = [...s]; return; }
  const arr = draftOf(x)[markMode()]; const k = arr.indexOf(i); if (add && k < 0) arr.push(i); if (!add && k >= 0) arr.splice(k, 1);
}
const isMarked = (x, i) => APP.ui.pick ? APP.ui.pick.sel.includes(i) : draftOf(x)[markMode()].includes(i);
document.addEventListener('pointerdown', e => {
  DRAG.suppress = 0; // a new touch: only the click that ends a drag is swallowed
  const w = e.target.closest && e.target.closest('#sent .w'); if (!w) return; const x = LC(); if (!marking(x)) return;
  DRAG.on = true; DRAG.start = Number(w.dataset.i); DRAG.add = !isMarked(x, DRAG.start); DRAG.moved = false; DRAG.last = DRAG.start; DRAG.orig = new Map();
});
document.addEventListener('pointermove', e => {
  if (!DRAG.on) return; const el = document.elementFromPoint(e.clientX, e.clientY); const w = el && el.closest && el.closest('#sent .w'); if (!w) return;
  const i = Number(w.dataset.i); if (i === DRAG.last) return; DRAG.last = i; const x = LC();
  const [a, b] = [Math.min(DRAG.start, i), Math.max(DRAG.start, i)];
  // words between the start and the finger take the new state; words left behind go back to how they were
  for (const [k, was] of DRAG.orig) if (k < a || k > b) { markSet(x, k, was); $(`#sent .w[data-i="${k}"]`)?.classList.toggle(markCls(), was); DRAG.orig.delete(k); }
  for (let k = a; k <= b; k++) { if (!DRAG.orig.has(k)) DRAG.orig.set(k, isMarked(x, k)); markSet(x, k, DRAG.add); $(`#sent .w[data-i="${k}"]`)?.classList.toggle(markCls(), DRAG.add); }
  DRAG.moved = true;
});
document.addEventListener('pointerup', () => {
  if (!DRAG.on) return; DRAG.on = false;
  if (DRAG.moved) { const x = LC(); if (!APP.ui.pick) saveDraft(); DRAG.suppress = now(); render(); }
});
document.addEventListener('pointercancel', () => { DRAG.on = false; });
ACT.tok = el => {
  const x = LC(); const i = Number(el.dataset.i);
  if (APP.view !== 'read') return;
  if (DRAG.suppress) { DRAG.suppress = 0; return; } // the click that ends a drag
  if (APP.ui.pick) { const s = new Set(APP.ui.pick.sel); s.has(i) ? s.delete(i) : s.add(i); APP.ui.pick.sel = [...s]; render(); return; }
  if (x.c.stage === 'first') {
    const d = draftOf(x); const mode = APP.ui.markMode || 'unk'; const arr = d[mode]; const k = arr.indexOf(i);
    k >= 0 ? arr.splice(k, 1) : arr.push(i); saveDraft(); render(); return;
  }
  if (x.c.stage === 'dict' && !APP.ui.dictShow) return;
  wordSheet(x, i);
};
function wordSheet(x, i) {
  const t = x.m?.W?.tok?.[i]; const w = wordToks(x.s.t)[i];
  if (!t) { sheet(`<h3 lang="${x.lang}">${esc(w)}</h3><p class="mut">이 단어의 분석 자료가 아직 없습니다.</p>${mini(w, x.lang)}`); return; }
  sheet(lexCard(t.key, { tok: t, lang: x.lang, sid: x.s.id }), { wide: true });
}
function lexCard(key, o = {}) {
  const L = APP.lex[key] || {}; const t = o.tok || {}; const lang = o.lang || L.lang || 'en';
  const row = (l, v) => v ? `<div class="kv"><span>${l}</span><div>${typeof v === 'string' ? esc(v) : v}</div></div>` : '';
  const km = knowledge(key, 'meaning'), ks = knowledge(key, 'spelling'), kl = knowledge(key, 'listening');
  const other = (L.senses || []).filter(z => z.sid !== o.sid).slice(-4);
  return `<div class="lex"><div class="lexhead"><h3 lang="${lang}">${esc(t.form || L.lemma)}</h3>${mini(t.form || L.lemma, lang)}${L.lemma && t.form && t.form.toLowerCase() !== L.lemma.toLowerCase() ? `<span class="mut">사전형</span> <b lang="${lang}">${esc(L.lemma)}</b>${mini(L.lemma, lang)}` : ''}${L.isTerm ? '<span class="tag mg">철학 용어</span>' : ''}</div>
  ${row('품사', L.pos || t.pos)}${row('이 문장에서', t.ctx)}${row('기본 뜻', L.basic)}${row('철학 용어로서', L.term)}${row('다른 문맥', L.other)}
  ${row('활용·변화', t.infl)}${row('문장 속 역할', t.role)}
  ${row('발음', [L.ipa ? `<span class="ipa">${esc(L.ipa)}</span>` : '', esc(L.pron || '')].filter(Boolean).join(' · '))}${row('음절·강세', [L.syll, L.stress].filter(Boolean).join(' · '))}${row('형태 분석', L.morph)}
  ${row('활용형', (L.forms || []).join(', '))}${row('관련 단어', (L.rel || []).join(', '))}
  ${L.ex ? row('예문', `<span lang="${lang}">${esc(L.ex)}</span> ${mini(L.ex, lang)}<br><span class="mut">${esc(L.exko || '')}</span>`) : ''}
  ${other.length ? row('논문 속 다른 용례', other.map(z => `<span lang="${lang}">${esc(z.sent)}</span><br><span class="mut">→ ${esc(z.m)}</span>`).join('<hr>')) : ''}
  ${t.unsure ? `<p class="unc">불확실: ${esc(t.unsure)}</p>` : ''}
  <p class="states"><span class="tag">의미: ${kLabel(km.st)}</span><span class="tag">철자: ${kLabel(ks.st)}</span><span class="tag">듣기: ${kLabel(kl.st)}</span>${km.srs ? `<span class="tag">다음 복습 ${fmtDate(km.srs.due)}</span>` : ''}</p></div>`;
}

/* ---------- questions (MC / pick) ---------- */
function qHTML(id, q, st) {
  if (!q) return '';
  if (q.kind === 'pick') {
    return `<div class="q"><p class="qq">${esc(q.q)}</p>${st ? qFeedback(q, st) : `<div class="row"><button class="btn" data-act="pickOk" data-q="${id}">확인</button><button class="btn line" data-act="qDunno" data-q="${id}">모르겠어요</button></div>`}</div>`;
  }
  return `<div class="q"><p class="qq">${esc(q.q).replace(/\n/g, '<br>')}</p><div class="opts">${(q.options || []).map((o, k) => `<button class="opt ${st ? (k === Number(q.answer) ? 'right' : k === st.pick ? 'wrongo' : '') : ''}" data-act="qa" data-q="${id}" data-o="${k}" ${st ? 'disabled' : ''}>${esc(o)}</button>`).join('')}${st ? '' : `<button class="opt dunno" data-act="qDunno" data-q="${id}">모르겠어요</button>`}</div>${st ? qFeedback(q, st) : ''}</div>`;
}
function qFeedback(q, st) { return `<div class="fb ${st.ok ? 'good' : 'bad'}"><b>${st.ok ? '맞았습니다.' : st.dunno ? '괜찮습니다. 여기서부터 배웁니다.' : '아직 아닙니다.'}</b> ${esc(q.explain || q.why || '')}</div>`; }
const QH = {}; // id → handler(ok, pick)
function askQ(id, q, onDone) { QH[id] = { q, onDone }; }
ACT.qa = el => { const h = QH[el.dataset.q]; if (!h) return; const k = Number(el.dataset.o); h.onDone(k === Number(h.q.answer), k); };
ACT.qDunno = el => { const h = QH[el.dataset.q]; if (!h) return; APP.ui.pick = null; h.onDone(false, -1, true); };
ACT.pickOk = el => { const h = QH[el.dataset.q]; if (!h) return; const sel = new Set(APP.ui.pick?.sel || []); const ans = new Set((h.q.answer || []).map(Number)); const ok = sel.size > 0 && [...ans].every(a => sel.has(a)) && [...sel].every(a => ans.has(a)); APP.ui.pick = null; h.onDone(ok, [...sel]); };

/* ---------- stage UIs ---------- */
const STAGE_UI = {};

STAGE_UI.first = (x) => {
  const d = draftOf(x); const done = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first');
  const mm = APP.ui.markMode || 'unk';
  if (done) return `<h3>최초 독해</h3><div class="card"><p class="lab">내 최초 해석</p><p>${esc(done.text || (done.giveup ? '(전혀 모르겠다고 답함)' : '(해석 없이 표시만 함)'))}</p></div><div class="row"><button class="btn" data-act="stage" data-k="diag">다음</button><button class="btn line" data-act="restartFirst">처음부터 다시 시도</button></div>`;
  return `<h3>직접 해석해 보세요</h3>
  
  <div class="seg" role="group" aria-label="표시 도구">${[['unk', '모르는 단어'], ['unsure', '확신 없음'], ['subj', '주어'], ['verb', '동사']].map(([k, n]) => `<button class="${mm === k ? 'on' : ''} mk-${k}" data-act="markMode" data-k="${k}">${n} <small>${d[k].length || ''}</small></button>`).join('')}</div>
  
  <p class="mut sm">해석은 원문 아래 칸에 쓰세요. 모르는 부분은 비워 두거나 ? 로.</p>
  <div class="row"><button class="btn go" data-act="submitFirst">진단 받기</button><button class="btn line" data-act="giveUp">전혀 모르겠어요</button></div>`;
};
/* marking tools and the two buttons, inside the reading card */
function firstTools(x) {
  const d = draftOf(x); const mm = APP.ui.markMode || 'unk';
  return `<div class="ftools"><div class="seg sm" role="group" aria-label="단어 표시">${[['unk', '모르는 단어'], ['unsure', '확신 없음'], ['subj', '주어'], ['verb', '동사']].map(([k, n]) => `<button class="${mm === k ? 'on' : ''} mk-${k}" data-act="markMode" data-k="${k}">${n}${d[k].length ? ` <small>${d[k].length}</small>` : ''}</button>`).join('')}</div>
  <div class="row"><button class="btn go" data-act="submitFirst">진단 받기</button><button class="btn line" data-act="giveUp">전혀 모르겠어요</button></div></div>`;
}
ACT.markMode = el => { APP.ui.markMode = el.dataset.k; render(); };
IN.draft = el => { const x = LC(); draftOf(x)[el.dataset.f] = el.value; saveDraft(); };
ACT.restartFirst = async () => { const x = LC(); if (!await ask('이 문장을 처음부터 다시 할까요? 이전 기록은 남아요.', '새로 시작')) return; x.c.ses = uid('ses'); x.c.stage = 'first'; saveState(); render(); };
ACT.giveUp = () => submitFirst(true);
ACT.submitFirst = () => submitFirst(false);
async function submitFirst(giveup) {
  const x = LC(); const d = draftOf(x);
  if (!giveup && !d.text.trim() && !d.unk.length && !d.unsure.length && !d.subj.length && !d.verb.length) { toast('해석을 조금이라도 쓰거나, 모르는 단어를 표시하거나, "전혀 모르겠어요"를 눌러 주세요.'); return; }
  const ev = E(x, 'interp', { kind: 'first', text: d.text.trim(), unk: d.unk.slice(), unsure: d.unsure.slice(), subj: d.subj.slice(), verb: d.verb.slice(), giveup });
  if (!sentReady(x.p.id, x.s)) {
    if (ONLINE_AI()) { x.c.stage = 'diag'; saveState(); render(); const ok = await prepNow(x.p.id, x.s.id); x.m = APP.mat[x.p.id + '_' + x.s.id]; if (!ok) return; }
    else { x.c.stage = 'diag'; saveState(); render(); return; }
  }
  recordMarks(LC(), ev);
  { const z = LC(); if (!giveup && d.text.trim() && z.m?.T?.points?.length) E(z, 'auto', { of: ev.id, ...autoMatch(d.text, z.m.T.points, z.m.T.errors || []) }); }
  APP.ui.diagI = 0; APP.ui.diagRes = {}; APP.ui.autoOk = new Set();
  const y = LC(); y.c.stage = 'diag'; saveState(); render();
  if (ONLINE_AI() && (d.text.trim() || giveup)) { await runAIDiag(y, ev); }
}
function recordMarks(x, ev) {
  const add = (arr, as) => (arr || []).forEach(i => { const k = tokKey(x, i); if (k) E(x, 'mark', { keys: [k], as, of: ev.id }); });
  add(ev.unk, 'unknown'); add(ev.unsure, 'unsure');
}
async function runAIDiag(x, ev) {
  const r = await aiDiagnose(x.p, x.s, ev);
  if (!r) { toast('AI 진단을 하지 못해 기기 진단(준비된 질문)으로 진행합니다.'); return; }
  const fk = a => fixKeys(x.lang, a, x.m);
  const res = { ...r, errors: (r.errors || []).map(e => ({ ...e, keys: fk(e.keys) })), ask: (r.ask || []).map((q, k) => ({ ...q, id: 'a' + k, kind: 'mc', keys: fk(q.keys) })), plan: fk(r.plan), skip: fk(r.skip) };
  E(x, 'diag', { src: 'ai', of: ev.id, res });
  for (const e of res.errors) for (const k of e.keys) E(x, 'err', { keys: [k], etype: e.type, certain: !!e.certain, desc: e.desc });
  for (const r2 of res.right || []) { /* evidence of understanding a span is attached through keys only when the AI names them */ }
  render();
}

/* diagnosis */
function diagQuestions(x) {
  const ai = lastEv(x.s.id, x.ses, 'diag');
  const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first') || {};
  const marked = new Set([...(first.unk || []), ...(first.unsure || [])].map(i => tokKey(x, i)).filter(Boolean));
  const prepared = (x.m?.T?.diag || []).filter(q => {
    if (!q.keys?.length) return true;
    if (q.keys.some(k => marked.has(k))) return false; // already known to be unknown → teach directly
    return !q.keys.every(k => isSolid(knowledge(k))); // skip what the learner already applies independently
  }).map(q => ({ ...q, id: q.id || 'd' }));
  if (ai?.res) { const aq = ai.res.ask || []; const aiKeys = new Set(ai.res.errors.filter(e => e.certain).flatMap(e => e.keys)); return aq.concat(prepared.filter(q => !q.keys?.some(k => aiKeys.has(k))).slice(0, Math.max(0, 4 - aq.length))); }
  const A = autoOf(x);
  if (A) { // questions about what the on-device comparison found missing come first
    const rel = new Set(A.missKeys.concat(A.flagKeys)); const fl = new Set(A.flagged);
    const score = q => ((q.keys || []).some(k => rel.has(k)) ? 2 : 0) + (fl.has(q.onWrong) ? 2 : 0);
    prepared.sort((a, b) => score(b) - score(a));
  }
  return first.giveup ? prepared.slice(0, 3) : prepared.slice(0, 6);
}
/* on-device comparison of the first interpretation (kept as an event so it can be reviewed later) */
function autoOf(x) {
  const ai = lastEv(x.s.id, x.ses, 'diag'); if (ai?.res) return null;
  const a = lastEv(x.s.id, x.ses, 'auto'); const T = x.m?.T; if (!a || !T) return null;
  const ok = APP.ui.autoOk || new Set(); const pts = T.points || [];
  const miss = (a.miss || []).filter(i => !ok.has(i) && pts[i]); const hits = (a.hits || []).concat((a.miss || []).filter(i => ok.has(i)));
  const flagged = (a.flagged || []).filter(id => (T.errors || []).some(e => e.id === id));
  return { hits, miss, flagged, missKeys: miss.flatMap(i => pts[i].keys || []), flagKeys: flagged.flatMap(id => (T.errors || []).find(e => e.id === id)?.keys || []) };
}
function autoCard(x) {
  const A = autoOf(x); if (!A) return ''; const T = x.m.T; const pts = T.points || [];
  return `<div class="card"><p class="lab">해석 자동 대조 <span class="tag">기기</span></p>
  <p>${A.hits.length}/${pts.length}개 의미를 담은 것으로 보입니다.</p>
  ${A.miss.length ? `<p class="mut sm">해석에서 뜻이 잘 안 보이는 부분</p><ul>${A.miss.map(i => `<li><b lang="${x.lang}">${esc(pts[i].span)}</b>${Object.keys(APP.ui.diagRes || {}).length ? '' : ` <button class="btn xs ghost" data-act="autoOk" data-i="${i}">맞게 썼어요</button>`}</li>`).join('')}</ul>` : ''}
  ${A.flagged.length ? `<p class="mut sm">이런 실수로 보입니다</p><ul>${A.flagged.map(id => { const e = T.errors.find(z => z.id === id); return `<li>${esc(e.desc)}${e.cause ? `<br><span class="mut">원인: ${esc(e.cause)}</span>` : ''}</li>`; }).join('')}</ul>` : ''}
  <p class="mut sm">단어 비교라 정확하지 않을 수 있어요. 아래 질문으로 확인합니다.</p></div>`;
}
ACT.autoOk = el => { if (Object.keys(APP.ui.diagRes || {}).length) return; (APP.ui.autoOk ||= new Set()).add(Number(el.dataset.i)); render(); };

STAGE_UI.diag = (x) => {
  const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first');
  if (!first) return `<p class="hint">먼저 최초 독해를 해 주세요.</p><button class="btn" data-act="stage" data-k="first">최초 독해로</button>`;
  if (!sentReady(x.p.id, x.s)) return IN_ARTIFACT ? `<h3>진단</h3>${APP.ui.preparing ? `<div class="busy"><span class="spin"></span>${esc(APP.ui.preparing)}</div>` : `<p class="hint">이 문장의 자료가 아직 준비되지 않았습니다.</p><button class="btn" data-act="prepThis">지금 준비하기</button>`}` :
    `<h3>진단 보류</h3><p class="hint">온라인 앱에서 교재를 준비한 뒤 진단할 수 있어요.</p><button class="btn line" data-act="gotoNextSentence">다음 문장 보기</button>`;
  if (hasPlan(x)) return diagSummary(x, first);
  const live = liveBox('diag'); if (live) return `<h3>진단 중</h3>${live}`;
  const ai = lastEv(x.s.id, x.ses, 'diag');
  const qs = diagQuestions(x); const i = APP.ui.diagI || 0; const R = APP.ui.diagRes || (APP.ui.diagRes = {});
  let html = `<h3>진단 ${ai ? '<span class="tag">AI 진단</span>' : `<span class="tag">기기 진단 · 준비된 질문</span>`}</h3>`;
  if (ai?.res) {
    html += `${ai.res.summary ? `<p class="lead">${esc(ai.res.summary)}</p>` : ''}
    ${(ai.res.right || []).length ? `<div class="card good"><p class="lab">정확히 이해한 부분</p><ul>${ai.res.right.map(r => `<li><b lang="${x.lang}">${esc(r.span)}</b> ${esc(r.note)}</li>`).join('')}</ul></div>` : ''}
    ${(ai.res.errors || []).length ? `<div class="card"><p class="lab">발견한 문제와 원인</p><ul>${ai.res.errors.map(e => `<li><b lang="${x.lang}">${esc(e.span)}</b> ${esc(e.desc)}<br><span class="mut">원인: ${esc(e.cause)}</span> ${e.certain ? '<span class="tag">확인됨</span>' : '<span class="tag unc">추정 — 질문으로 확인</span>'}</li>`).join('')}</ul></div>` : ''}`;
  } else if (ONLINE_AI() && first.text) {
    html += `<button class="btn" data-act="aiDiagAgain">AI로 진단하기</button>`;
  } else if (first.text && !ai) html += autoCard(x);
  if (i < qs.length) {
    const q = qs[i]; const id = 'diag' + i;
    if (q.kind === 'pick' && !R[i]) APP.ui.pick = APP.ui.pick || { sel: [] };
    askQ(id, q, (ok, pick, dunno) => { R[i] = { ok, pick, dunno }; APP.ui.pick = null; E(x, 'ans', { keys: q.keys || [], ok, ctx: 'diag', qid: q.id, etype: ok ? undefined : (x.m?.T?.errors || []).find(e => e.id === q.onWrong)?.type, dunno: !!dunno }); render(); });
    html += `<p class="mut sm">질문 ${i + 1}/${qs.length}</p>${qHTML(id, q, R[i])}`;
    if (R[i]) { const e = (x.m?.T?.errors || []).find(e => e.id === q.onWrong); html += `${!R[i].ok && e ? `<p class="mut">관련된 흔한 오해: ${esc(e.desc)}</p>` : ''}<button class="btn" data-act="diagNext">다음</button>`; }
  } else {
    html += `<p>진단 질문을 마쳤습니다.</p><button class="btn go" data-act="makePlan">다음</button>`;
  }
  return html;
};
ACT.prepThis = async () => { const x = LC(); await prepNow(x.p.id, x.s.id); render(); };
ACT.aiDiagAgain = async () => { const x = LC(); const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first'); await runAIDiag(x, first); };
ACT.diagNext = () => { APP.ui.diagI = (APP.ui.diagI || 0) + 1; render(); };
ACT.gotoNextSentence = () => { const x = LC(); const n = x.nextL; if (n) ACT.gotoS({ dataset: { sid: n.id } }); };
ACT.makePlan = () => {
  const x = LC(); const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first') || {};
  const ai = lastEv(x.s.id, x.ses, 'diag'); const qs = diagQuestions(x); const R = APP.ui.diagRes || {};
  const keys = [];
  const push = k => { if (k && !keys.includes(k)) keys.push(k); };
  [...(first.unk || []), ...(first.unsure || [])].forEach(i => push(tokKey(x, i)));
  if (ai?.res) { ai.res.plan.forEach(push); ai.res.errors.filter(e => e.certain).forEach(e => e.keys.forEach(push)); }
  qs.forEach((q, i) => { if (R[i] && !R[i].ok) { (q.keys || []).forEach(push); const e = (x.m?.T?.errors || []).find(e => e.id === q.onWrong); (e?.keys || []).forEach(push); } });
  const A = autoOf(x);
  if (A) { A.flagKeys.forEach(push); const asked = new Set(qs.filter((q, i) => R[i]).flatMap(q => q.keys || [])); A.missKeys.filter(k => !asked.has(k) && !isSolid(knowledge(k))).forEach(push); }
  if (first.giveup) {
    Object.entries(x.m?.W?.tok || {}).sort((a, b) => a[0] - b[0]).forEach(([, t]) => { if (!isSolid(knowledge(t.key))) push(t.key); });
    (x.m?.G?.gram || []).slice().sort((a, b) => (a.level || 3) - (b.level || 3)).forEach(g => { if (!isSolid(knowledge(g.key))) push(g.key); });
  }
  const skip = new Set(ai?.res?.skip || []);
  let plan = keys.filter(k => !skip.has(k));
  // vocabulary before grammar, easier grammar first (prerequisites are checked inside each lesson)
  const lv = k => APP.gram[k]?.level || (x.m?.G?.gram || []).find(g => g.key === k)?.level || 3;
  plan = plan.filter(k => k.startsWith('v:')).concat(plan.filter(k => k.startsWith('g:')).sort((a, b) => lv(a) - lv(b)));
  // understood everything? nothing to teach
  E(x, 'plan', { keys: plan, src: ai ? 'ai' : 'rule' });
  if (first.text && !ai) E(x, 'aireq', { kind: 'interp', of: first.id });
  APP.ui.tk = null; setStage(x, plan.length ? 'teach' : 'struct');
};
function diagSummary(x, first) {
  const plan = planOf(x);
  return `<h3>진단 결과</h3>${first.text ? `<div class="card"><p class="lab">내 최초 해석</p><p>${esc(first.text)}</p></div>` : ''}
  <p>${plan.length ? `지금 배울 것 ${plan.length}가지를 찾았습니다.` : '이 문장에서 따로 배울 것을 찾지 못했습니다. 구조 확인과 재해석으로 넘어갑니다.'}</p>
  <ul class="plan">${plan.map(k => `<li>${keyName(k)} <span class="tag">${kLabel(knowledge(k).st)}</span></li>`).join('')}</ul>
  <div class="row"><button class="btn go" data-act="stage" data-k="${plan.length ? 'teach' : 'struct'}">다음</button><button class="btn line" data-act="rediag">진단 다시 하기</button></div>`;
}
ACT.rediag = () => { const x = LC(); APP.ui.diagI = 0; APP.ui.diagRes = {}; E(x, 'replan', {}); render(); };
function keyName(k) {
  if (k.startsWith('v:')) { const L = APP.lex[k]; return `<span class="kname" lang="${k.split(':')[1]}">${esc(L?.lemma || k.split(':')[2])}</span> <span class="mut">${esc(L?.pos || '')}</span>`; }
  const g = APP.gram[k]; return `<span class="kname">${esc(g?.name || k.split(':').slice(2).join(':'))}</span> <span class="mut">문법</span>`;
}
function planInfo(x) {
  const evs = sesEv(x.s.id, x.ses); const out = [];
  let lastReplan = -1; evs.forEach((e, i) => { if (e.ty === 'replan') lastReplan = i; });
  let exists = false;
  evs.forEach((e, i) => {
    if (i <= lastReplan || e.ty !== 'plan') return; exists = true;
    (e.keys || []).forEach(k => {
      if (e.front) { const j = out.indexOf(k); if (j >= 0) out.splice(j, 1); out.splice(Math.max(0, out.indexOf(e.before)), 0, k); }
      else if (!out.includes(k)) out.push(k);
    });
  });
  return { exists, keys: out };
}
const planOf = x => planInfo(x).keys;
const hasPlan = x => planInfo(x).exists;
function tdone(x) { const last = {}; sesEv(x.s.id, x.ses).forEach(e => { if (e.ty === 'tdone') last[e.key] = 'd'; else if (e.ty === 'tredo') last[e.key] = 'r'; }); return new Set(Object.keys(last).filter(k => last[k] === 'd')); }
function curTeachKey(x) { const d = tdone(x); return planOf(x).find(k => !d.has(k)) || null; }

/* teaching */
STAGE_UI.teach = (x) => {
  const plan = planOf(x); const d = tdone(x);
  if (!plan.length) return `<h3>개인 교육</h3><p class="hint">${hasPlan(x) ? '배울 항목이 없습니다.' : '진단을 먼저 하면 필요한 것만 배웁니다.'}</p><div class="row"><button class="btn go" data-act="stage" data-k="${hasPlan(x) ? 'struct' : 'diag'}">다음</button></div>`;
  const key = curTeachKey(x);
  const list = `<ol class="plan">${plan.map(k => `<li class="${d.has(k) ? 'done' : k === key ? 'cur' : ''}">${keyName(k)}</li>`).join('')}</ol>`;
  if (!key) return `<h3>교육 완료</h3>${list}<button class="btn go" data-act="stage" data-k="struct">다음</button>`;
  const tk = APP.ui.tk && APP.ui.tk.key === key ? APP.ui.tk : (APP.ui.tk = { key, page: 0, fails: 0, prereqDone: false, q: null });
  return `<h3>개인 교육 <span class="mut">${[...d].filter(k => plan.includes(k)).length + 1}/${plan.length}</span></h3>${list}<div class="teach">${key.startsWith('v:') ? teachVocab(x, key, tk) : teachGram(x, key, tk)}</div>
  <div class="row small"><button class="btn sm line" data-act="tSkip">이 항목 건너뛰기</button>${tk.phase !== 'check' ? `<button class="btn sm line" data-act="tKnow">이미 알아요 (확인 문제로 증명)</button>` : ''}</div>`;
};
function vocabQ(x, key, variant) {
  const X = (x?.m?.X?.vchecks || []).find(v => v.key === key);
  if (X && variant === 0) return { ...X, src: 'prep' };
  const L = APP.lex[key]; if (!L?.basic) return null;
  const others = shuffle(Object.values(APP.lex).filter(o => o.lang === L.lang && o.key !== key && o.basic && o.basic !== L.basic)).slice(0, 3).map(o => o.basic);
  if (others.length < 2) return { q: `'${L.lemma}'의 뜻을 떠올린 뒤 정답을 확인하세요.`, options: [L.basic, '잘 모르겠다'], answer: 0, explain: `${L.lemma}: ${L.basic}`, self: true };
  const opts = shuffle([L.basic, ...others]);
  const ctxSense = (L.senses || []).find(s => s.sid !== x?.s?.id);
  return { q: ctxSense ? `다음 문장에서 '${ctxSense.form}'(사전형 ${L.lemma})의 기본 뜻은?\n${ctxSense.sent}` : L.ex && variant !== 2 ? `다음 예문에서 '${L.lemma}'의 뜻은?\n${L.ex}` : `'${L.lemma}'의 기본 뜻은?`, options: opts, answer: opts.indexOf(L.basic), explain: `${L.lemma}: ${L.basic}${L.exko ? ' — 예: ' + L.exko : ''}` };
}
function teachVocab(x, key, tk) {
  const L = APP.lex[key]; const idx = Object.entries(x.m?.W?.tok || {}).filter(([, t]) => t.key === key).map(([i]) => Number(i));
  const t = x.m?.W?.tok?.[idx[0]] || {};
  APP.ui.hlSpan = null; setTimeout(() => { $$('#sent .w').forEach(n => n.classList.toggle('sp', idx.includes(Number(n.dataset.i)))); }, 0);
  if (!L) return `<p class="mut">이 단어의 자료가 아직 없습니다.</p>`;
  if (tk.phase === 'check') {
    const q = tk.q; const id = 'tv';
    askQ(id, q, (ok, pick) => {
      tk.res = { ok, pick }; E(x, 'ans', { keys: [key], ok, ctx: 'check', dim: 'meaning', self: !!q.self });
      if (!ok) tk.fails++; render();
    });
    return `<p class="lab">확인</p>${qHTML(id, q, tk.res)}${tk.res ? (tk.res.ok ? `<button class="btn go" data-act="tDone">다음 항목</button>` : tk.fails >= 2 ? `<p class="mut">이 단어는 복습에서 다시 확인합니다.</p><button class="btn" data-act="tDone" data-fail="1">다음 항목</button>` : `<div class="card"><p class="lab">다시 보기</p><p><b lang="${x.lang}">${esc(L.lemma)}</b> = ${esc(L.basic)}</p>${L.other ? `<p class="mut">다른 문맥: ${esc(L.other)}</p>` : ''}</div><button class="btn" data-act="tRetry">다른 문제로 다시</button>`) : ''}`;
  }
  const words = idx.map(i => wordToks(x.s.t)[i]).join(', ');
  const inflNote = t.infl && t.form && L.lemma && t.form.toLowerCase() !== L.lemma.toLowerCase();
  return `<div class="tcard"><p class="lab">단어</p><div class="lexhead"><h3 lang="${x.lang}">${esc(words)}</h3>${mini(words, x.lang)}${inflNote ? `<span class="mut">← 사전형</span> <b lang="${x.lang}">${esc(L.lemma)}</b>${mini(L.lemma, x.lang)}` : ''}</div>
  <p><b>이 문장에서:</b> ${esc(t.ctx || L.basic)}</p>
  <p><b>기본 뜻:</b> ${esc(L.basic || '')} <span class="mut">${esc(L.pos || '')}</span></p>
  ${L.term ? `<p><b>철학 용어로서:</b> ${esc(L.term)}</p>` : ''}
  ${inflNote ? `<p><b>모양이 바뀐 이유:</b> ${esc(t.infl)}</p>` : ''}
  ${t.role ? `<p class="mut">문장 속 역할: ${esc(t.role)}</p>` : ''}
  ${t.newSense ? `<p class="note">이미 배운 단어가 새로운 뜻으로 나왔습니다. 기존 뜻(${esc(L.basic)})과 비교해 보세요.</p>` : ''}
  <details><summary>자세히 (발음·형태·활용·예문)</summary>${lexCard(key, { tok: t, lang: x.lang, sid: x.s.id })}</details></div>
  <button class="btn go" data-act="tCheck">이해했어요 — 확인 문제</button>`;
}
ACT.tCheck = () => {
  const x = LC(); const tk = APP.ui.tk; tk.phase = 'check'; tk.res = null;
  if (!tk.taught) { E(x, 'teach', { keys: [tk.key] }); tk.taught = true; }
  tk.q = tk.key.startsWith('v:') ? vocabQ(x, tk.key, tk.fails) : tk.q; render();
};
ACT.tRetry = () => { const tk = APP.ui.tk; tk.res = null; if (tk.key.startsWith('v:')) tk.q = vocabQ(LC(), tk.key, Math.min(2, tk.fails)); else { tk.page = tk.alt ? 7 : 7; tk.useAlt = true; tk.phase = 'lesson'; } render(); };
ACT.tDone = el => { const x = LC(); const tk = APP.ui.tk; E(x, 'tdone', { key: tk.key, how: el?.dataset?.fail ? 'fail' : 'ok' }); APP.ui.tk = null; APP.ui.hlSpan = null; render(); };
ACT.tSkip = () => { const x = LC(); const tk = APP.ui.tk; E(x, 'tdone', { key: tk.key, how: 'skip' }); APP.ui.tk = null; render(); };
ACT.tKnow = () => { const x = LC(); const tk = APP.ui.tk; tk.claim = true; tk.phase = 'check'; tk.res = null; tk.q = tk.key.startsWith('v:') ? vocabQ(x, tk.key, 0) : (APP.gram[tk.key]?.check || [])[0] || (x.m?.G?.gram || []).find(g => g.key === tk.key)?.q; if (!tk.q) { toast('확인 문제가 없어 건너뜁니다.'); return ACT.tSkip(); } if (!tk.key.startsWith('v:')) tk.page = 99; render(); };

function teachGram(x, key, tk) {
  const g = APP.gram[key]; const inSent = (x.m?.G?.gram || []).find(z => z.key === key);
  APP.ui.hlSpan = inSent?.span || null;
  // prerequisite check first: never explain a grammar point with concepts the learner has not got yet
  if (!tk.prereqDone && g?.prereq?.length) {
    const chain = APP.ui.chain || []; const pend = g.prereq.filter(p => !['explained', 'hint', 'independent'].includes(knowledge(p.key).st) && !planOf(x).includes(p.key) && !chain.includes(p.key) && !(tk.prChecked || []).includes(p.key));
    if (pend.length) {
      const p = pend[0]; const pg = APP.gram[p.key]; const q = pg?.check?.[0];
      if (!q) { (tk.prChecked ||= []).push(p.key); E(x, 'plan', { keys: [p.key], front: true, before: key, why: 'prereq' }); APP.ui.tk = null; return `<p class="note">먼저 알아야 할 개념(${esc(p.name || p.key)})부터 배웁니다.</p><button class="btn" data-act="noop">계속</button>`; }
      const id = 'pre';
      askQ(id, q, (ok, pick, dunno) => { (tk.prChecked ||= []).push(p.key); E(x, 'ans', { keys: [p.key], ok, ctx: 'prereq', dunno: !!dunno }); if (!ok) { E(x, 'plan', { keys: [p.key], front: true, before: key, why: 'prereq' }); APP.ui.tk = null; toast(`먼저 '${pg.name}'부터 배웁니다.`); } render(); });
      return `<p class="lab">선행 지식 확인 — ${esc(pg?.name || p.name)}</p>${qHTML(id, q, null)}`;
    }
    tk.prereqDone = true;
  }
  if (!g) {
    if (!inSent) return `<p class="mut">이 문법의 수업 자료가 아직 없습니다.</p>`;
    return `<p class="mut sm">요약 설명${ONLINE_AI() ? ' <button class="btn xs ghost" data-act="makeLesson">전체 수업 만들기</button>' : ''}</p><div class="tcard"><h3>${esc(inSent.name)}</h3><p>${esc(inSent.here)}</p></div>${inSent.q ? (() => { askQ('gq', inSent.q, (ok) => { E(x, 'teach', { keys: [key] }); E(x, 'ans', { keys: [key], ok, ctx: 'teach' }); tk.res = { ok }; render(); }); return qHTML('gq', inSent.q, tk.res); })() : ''}${tk.res ? `<button class="btn go" data-act="tDone">다음 항목</button>` : ''}`;
  }
  if (!tk.taught) { E(x, 'teach', { keys: [key] }); tk.taught = true; }
  const pages = [
    ['무엇인가', `<p>${esc(g.def)}</p>`],
    ['왜 필요한가', `<p>${esc(g.why)}</p>`],
    ['기본 사용법', `<p>${esc(g.how)}</p>`],
    ['아주 쉬운 예문', (g.ex || []).map((e, k) => `<div class="ex"><p lang="${g.lang}"><b>${esc(e.t)}</b> ${mini(e.t, g.lang)}</p><details><summary>뜻 보기</summary><p>${esc(e.ko)}</p></details></div>`).join('')],
    ['예문의 구조', (g.ex || []).map(e => `<div class="ex"><p lang="${g.lang}"><b>${esc(e.t)}</b></p><p>${esc(e.struct || '')}</p></div>`).join('')],
    ['직접 해 보기', g.try ? `<p lang="${g.lang}" class="big">${esc(g.try.t)} ${mini(g.try.t, g.lang)}</p>` + qBlock(x, 'try', g.try, key, 'teach') : '<p class="mut">이 단계의 자료가 없습니다.</p>'],
    ['원래 문장에 적용', inSent ? `<p class="mut sm">위 문장에서 표시된 부분을 보세요.</p><p><b lang="${x.lang}">${esc(inSent.span)}</b></p><p>${esc(inSent.here)}</p>` + (inSent.q ? qBlock(x, 'app', inSent.q, key, 'teach') : '') : '<p class="mut">선행 개념이라 원문에는 나오지 않아요.</p>'],
    ['새 예문으로 확인', (() => { const qs = g.check || []; const q = tk.useAlt ? (APP.ui.altQ || qs[2] || qs[1] || qs[0]) : (qs[1] || qs[0]); return q ? qBlock(x, 'chk' + (tk.useAlt ? 'b' : 'a'), q, key, 'check', true) : '<p class="mut">확인 문제가 없습니다.</p>'; })()]
  ];
  if (tk.page === 99) { const q = tk.q; return qBlock(x, 'claim', q, key, 'diag', true); }
  const pgi = Math.min(tk.page || 0, pages.length - 1);
  const alt = tk.useAlt && (APP.ui.altEx || g.alt) ? `<div class="card alt"><p class="lab">다른 방식으로 다시 설명</p><p>${esc((APP.ui.altEx || g.alt).explain)}</p>${((APP.ui.altEx || g.alt).ex || []).map(e => `<p lang="${g.lang}"><b>${esc(e.t)}</b> ${mini(e.t, g.lang)} <span class="mut">${esc(e.ko)}</span></p>`).join('')}</div>` : '';
  return `<div class="tcard"><p class="lab">문법 · ${esc(g.name)} <span class="tag">난이도 ${esc(g.level || '?')}</span></p>
  <div class="steps8">${pages.map((p, k) => `<button class="${k === pgi ? 'on' : k < pgi ? 'ok' : ''}" data-act="tPage" data-p="${k}" aria-label="${k + 1}. ${p[0]}">${k + 1}</button>`).join('')}</div>
  <h3>${pgi + 1}. ${pages[pgi][0]}</h3>${pgi === 7 ? alt : ''}${pages[pgi][1]}
  ${(g.faq || []).length ? `<details><summary>자주 묻는 질문 (${g.faq.length})</summary>${g.faq.map(f => `<p><b>${esc(f.q)}</b><br>${esc(f.a)}</p>`).join('')}</details>` : ''}
  ${g.unsure?.length ? `<p class="unc">불확실: ${esc(g.unsure.join(' / '))}</p>` : ''}</div>
  <div class="row"><button class="btn line" data-act="tPage" data-p="${pgi - 1}" ${pgi ? '' : 'disabled'}>이전</button>${pgi < 7 ? `<button class="btn" data-act="tPage" data-p="${pgi + 1}">다음</button>` : ''}</div>`;
}
ACT.noop = () => render();
ACT.tPage = el => { const tk = APP.ui.tk; tk.page = Math.max(0, Number(el.dataset.p)); render(); };
ACT.makeLesson = async () => { const x = LC(); const tk = APP.ui.tk; const inSent = (x.m?.G?.gram || []).find(z => z.key === tk.key); AI.busy++; APP.ui.preparing = '수업 자료 만드는 중…'; render(); try { await taskL(x.lang, tk.key, inSent?.name, cleanT(x.s.t)); } catch (e) { toast(aiMsg(e)); } finally { AI.busy--; APP.ui.preparing = ''; render(); } };
function qBlock(x, id, q, key, ctx, final) {
  const tk = APP.ui.tk; const R = tk.r || (tk.r = {}); const st = R[id];
  askQ(id, q, (ok, pick, dunno) => {
    R[id] = { ok, pick, dunno }; E(x, 'ans', { keys: [key], ok, ctx, dunno: !!dunno });
    if (final && !ok) tk.fails++;
    render();
  });
  let tail = '';
  if (st && final) {
    if (st.ok) tail = `<button class="btn go" data-act="tDone">${tk.claim ? '확인 완료 — 다음 항목' : '다음 항목'}</button>`;
    else if (tk.claim) { tk.claim = false; tail = `<button class="btn" data-act="tPage" data-p="0">수업 시작</button>`; }
    else if (tk.fails >= 3) tail = `<p class="mut">복습에서 다시 확인할게요.</p><button class="btn" data-act="tDone" data-fail="1">다음 항목</button>`;
    else tail = `<div class="row"><button class="btn" data-act="tAlt">다른 설명 보기</button>${ONLINE_AI() ? '<button class="btn line" data-act="tAltAI">AI에게 더 쉬운 설명 요청</button>' : ''}</div>${liveBox('alt')}`;
  }
  return qHTML(id, q, st) + tail;
}
ACT.tAlt = () => { const tk = APP.ui.tk; tk.useAlt = true; tk.r = {}; tk.page = 7; render(); };
ACT.tAltAI = async () => { const x = LC(); const tk = APP.ui.tk; const g = APP.gram[tk.key]; const r = await aiAltExplain(x.lang, tk.key, (g?.check || [])[1]?.q); if (r) { APP.ui.altEx = { explain: r.explain, ex: r.ex }; APP.ui.altQ = r.check; g.alts = [...(g.alts || []), r]; g.u = now(); save('gram', g.key, g); tk.useAlt = true; tk.r = {}; tk.page = 7; render(); } };

/* structure */
function structMarks(x) { const S = x.m?.G?.struct || {}; return { subj: new Set((S.subj || []).map(Number)), verb: new Set((S.verb || []).map(Number)) }; }
const ROLEC = { subj: 'var(--bp)', verb: 'var(--mg)', obj: 'var(--cy)', comp: 'var(--cy)', mod: 'var(--vi)', sub: 'var(--vi2)', rel: 'var(--vi2)', prep: 'var(--vi)', conj: 'var(--mut)', adv: 'var(--vi)', other: 'var(--mut)' };
STAGE_UI.struct = (x) => {
  const S = x.m?.G?.struct; if (!S) return `<p class="hint">구조 분석 자료가 아직 없습니다.</p>`;
  const tries = sesEv(x.s.id, x.ses, 'structA');
  if (!tries.length && !APP.ui.structShow) {
    const ph = APP.ui.structPhase || 'subj';
    if (!APP.ui.pick) APP.ui.pick = { sel: [] };
    return `<h3>문장 구조</h3><p>${ph === 'subj' ? '<b>주어</b>를 누르세요' : '<b>동사</b>를 누르세요'}</p>
    <div class="row"><button class="btn" data-act="structPick">${ph === 'subj' ? '주어 확정' : '동사 확정'}</button><button class="btn line" data-act="structSkip">모르겠어요 — 구조 보기</button></div>`;
  }
  const last = tries[tries.length - 1];
  const chunks = S.chunks || [];
  const tree = chunks.map(c => `<div class="node" style="--d:${Math.min(4, Number(c.depth) || 0)};--c:${ROLEC[c.role] || 'var(--mut)'}"><div class="nh"><b>${esc(c.label)}</b>${c.head ? `<span class="mut sm"> → ${esc((chunks.find(z => z.id === c.head) || {}).label || c.head)} 수식·연결</span>` : ''}</div><p lang="${x.lang}">${esc(c.t)} ${mini(c.t, x.lang)}</p><p class="mut sm">${esc(c.ko || '')}</p></div>`).join('');
  const pages = [
    ['핵심 골격', `<p class="mut sm">주어와 동사만 남기면</p><p lang="${x.lang}" class="big">${esc(S.core)} ${mini(S.core, x.lang)}</p><p class="mut">${esc(S.coreKo || '')}</p>`],
    ['하나씩 덧붙이기', `<ol class="build">${(S.build || []).map(b => `<li><p lang="${x.lang}">${esc(b.t)} ${mini(b.t, x.lang)}</p><p class="mut sm">+ ${esc(b.add)}</p></li>`).join('')}</ol>`],
    ['끊어 읽기', `<p class="chunks">${chunksOf(x).map((c, k) => `<button class="chunkbtn" data-act="say" data-t="${esc(c)}" data-l="${x.lang}" lang="${x.lang}">${esc(c)}</button>`).join('<span class="slash">/</span>')}</p><button class="btn sm ghost" data-act="sayChunks">끊어서 이어 듣기</button>`],
    ['구성 요소와 수식 관계', `<div class="tree">${tree}</div><p class="legend">${[['subj', '주어'], ['verb', '동사'], ['obj', '목적어·보어'], ['mod', '수식어·구'], ['sub', '종속절·관계절']].map(([r, n]) => `<span style="--c:${ROLEC[r]}">${n}</span>`).join('')}</p>`]
  ];
  const pg = Math.max(0, Math.min(pages.length - 1, APP.ui.structPg || 0));
  return `<h3>문장 구조</h3>
  ${last ? `<p class="${last.ok ? 'good' : 'mut'} sm">${last.ok ? '주어와 동사를 정확히 찾았습니다.' : '위 문장에 정답 주어(파랑)와 동사(분홍)가 표시되어 있습니다.'}</p>` : ''}
  <div class="pager"><div class="pghead"><button class="arrow" data-act="structPg" data-d="-1" ${pg ? '' : 'disabled'} aria-label="이전">←</button><span><b>${pg + 1}/${pages.length}</b> ${pages[pg][0]}</span><button class="arrow" data-act="structPg" data-d="1" ${pg < pages.length - 1 ? '' : 'disabled'} aria-label="다음 쪽">→</button></div>
  <div class="pgbody" id="pgbody">${pages[pg][1]}</div><div class="dots">${pages.map((_, k) => `<i class="${k === pg ? 'on' : ''}"></i>`).join('')}</div></div>
  <div class="row"><button class="btn line" data-act="structRetry">다시 분석해 보기</button><button class="btn go" data-act="stage" data-k="re">다음</button></div>`;
};
ACT.structPg = el => { APP.ui.structPg = Math.max(0, (APP.ui.structPg || 0) + Number(el.dataset.d)); render(); const b = $('#pgbody'); if (b) b.scrollTop = 0; };
ACT.structPick = () => {
  const x = LC(); const sel = APP.ui.pick?.sel || [];
  if (!sel.length) { toast('단어를 눌러 표시하세요'); return; }
  if ((APP.ui.structPhase || 'subj') === 'subj') { APP.ui.structSubj = sel.slice(); APP.ui.structPhase = 'verb'; APP.ui.pick = { sel: [] }; render(); return; }
  const S = x.m.G.struct; const eq = (a, b) => { a = new Set(a.map(Number)); b = new Set((b || []).map(Number)); return a.size && [...b].every(z => a.has(z)) && [...a].every(z => b.has(z)); };
  const okS = eq(APP.ui.structSubj, S.subj), okV = eq(sel, S.verb);
  const kS = gramKey(x.lang, 'subject'), kV = gramKey(x.lang, 'verb');
  E(x, 'structA', { subj: APP.ui.structSubj, verb: sel, ok: okS && okV });
  E(x, 'ans', { keys: [kS], ok: okS, ctx: 'struct' }); E(x, 'ans', { keys: [kV], ok: okV, ctx: 'struct' });
  APP.ui.pick = null; APP.ui.structPhase = 'subj'; APP.ui.structShow = true; render();
};
ACT.structSkip = () => { const x = LC(); E(x, 'structA', { ok: false, skipped: true }); APP.ui.pick = null; APP.ui.structShow = true; render(); };
ACT.structRetry = () => { APP.ui.structShow = false; APP.ui.structPhase = 'subj'; APP.ui.pick = { sel: [] }; const x = LC(); E(x, 'structRetry', {}); render(); };

/* re-interpretation */
STAGE_UI.re = (x) => {
  const d = draftOf(x); const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first');
  const res = sesEv(x.s.id, x.ses, 'interp').filter(e => e.kind === 're'); const evals = sesEv(x.s.id, x.ses, 'reev');
  const hints = sesEv(x.s.id, x.ses, 'hint'); const hl = hints.length ? Math.max(...hints.map(h => h.level)) : 0;
  const H = x.m?.T?.hints || [];
  const lastEval = evals[evals.length - 1];
  let fb = '';
  if (lastEval?.src === 'ai') {
    const r = lastEval.res;
    fb = `<div class="card ${r.ok ? 'good' : ''}"><p class="lab">AI 평가 <span class="tag">AI</span></p>${r.note ? `<p>${esc(r.note)}</p>` : ''}
    ${(r.resolved || []).length ? `<p><b>해결된 오류</b></p><ul>${r.resolved.map(z => `<li>${esc(z)}</li>`).join('')}</ul>` : ''}
    ${(r.applied || []).length ? `<p><b>정확하게 적용한 것</b></p><ul>${r.applied.map(z => `<li>${esc(z.desc)}</li>`).join('')}</ul>` : ''}
    ${(r.remaining || []).length ? `<p><b>아직 남은 오류</b></p><ul>${r.remaining.map(z => `<li>${esc(z.desc)}</li>`).join('')}</ul>` : ''}
    ${(r.new || []).length ? `<p><b>새로 생긴 오류</b></p><ul>${r.new.map(z => `<li>${esc(z.desc)}</li>`).join('')}</ul>` : ''}</div>
    ${(r.remaining || []).concat(r.new || []).some(z => z.keys?.length) ? `<button class="btn" data-act="reteach">남은 부분 다시 배우기</button>` : ''}`;
  } else if (lastEval?.src === 'self') {
    fb = `<div class="card"><p class="lab">스스로 확인한 결과 <span class="tag">기기 · 자기 평가</span></p><p>${lastEval.hit.length}/${(x.m?.T?.points || []).length}개 의미를 담았다고 표시했습니다.</p>${lastEval.pending ? '' : ''}</div>
    ${(x.m?.T?.points || []).some((p, i) => !lastEval.hit.includes(i) && p.keys?.length) ? `<button class="btn" data-act="reteach">빠진 부분 다시 배우기</button>` : ''}`;
  }
  const selfCheck = APP.ui.selfCheck ? `<div class="card"><p class="lab">내 재해석에 다음 의미가 들어 있나요?</p>${APP.ui.selfAuto ? '<p class="mut sm">기기가 단어를 비교해 미리 표시했어요. 틀린 표시는 고쳐 주세요.</p>' : ''}${(x.m?.T?.points || []).map((p, i) => `<label class="chk"><input type="checkbox" data-in="pt" value="${i}" ${APP.ui.selfCheck.has(i) ? 'checked' : ''}> <span lang="${x.lang}">${esc(p.span)}</span> → ${esc(p.meaning)}</label>`).join('')}<button class="btn" data-act="selfDone">확인 완료</button></div>` : '';
  return `<h3>다시 해석하기</h3>
  ${first ? `<div class="card"><p class="lab">최초 해석</p><p>${esc(first.text || '(없음)')}</p></div>` : ''}
  ${res.map((r, k) => `<div class="card"><p class="lab">재해석 ${k + 1}</p><p>${esc(r.text)}</p></div>`).join('')}
  ${fb}${liveBox('re')}${selfCheck}
  <label class="lab" for="interp2">다시 해석</label>
  <textarea id="interp2" data-in="draft" data-f="re">${esc(d.re)}</textarea>
  <div class="row"><button class="btn go" data-act="submitRe">${ONLINE_AI() ? '제출하고 평가 받기' : '제출하고 스스로 확인'}</button>${hl < 5 ? `<button class="btn line" data-act="hint">힌트 ${hl + 1}/5 받기</button>` : ''}<button class="btn" data-act="stage" data-k="ref">다음</button></div>
  ${hints.length ? `<div class="hints">${H.slice(0, hl).map((h, i) => `<div class="card hint${i + 1}"><p class="lab">힌트 ${i + 1} · ${['핵심 구조', '단어 의미', '문법', '구문별 해석', '최종 기준 번역'][i]}</p><p>${esc(h)}</p></div>`).join('')}</div>` : ''}
  ${thoughtBox(x)}`;
};
function thoughtBox(x) {
  const d = draftOf(x); const mine = Object.values(APP.notes).filter(n => !n.del && n.th && n.sid === x.s.id && n.pid === x.p.id).sort((a, b) => a.created - b.created);
  return `<div class="thought"><label class="lab" for="thought">내 생각</label>
  ${mine.map(n => `<div class="card"><p>${esc(n.text)}</p><p class="mut sm">${fmtDate(n.u || n.created)}</p></div>`).join('')}
  <textarea id="thought" data-in="draft" data-f="th" rows="3">${esc(d.th || '')}</textarea>
  <div class="row"><button class="btn line" data-act="thoughtSave">생각 저장</button></div></div>`;
}
ACT.thoughtSave = () => { const x = LC(); const d = draftOf(x); const t = (d.th || '').trim(); if (!t) { toast('생각을 써 주세요'); return; }
  addNote({ type: 'own', th: 1, text: t, pid: x.p.id, sid: x.s.id, para: x.s.a, page: x.s.p, quote: cleanT(x.s.t), num: x.pos + 1, ...(x.s.f ? { fn: x.s.f } : {}) }); d.th = ''; saveDraft(); toast('연구 노트에 저장했습니다'); render(); };
ACT.hint = async () => { const x = LC(); const hs = sesEv(x.s.id, x.ses, 'hint'); const lv = (hs.length ? Math.max(...hs.map(h => h.level)) : 0) + 1; if (lv === 5 && !await ask('힌트 5는 기준 번역이에요. 볼까요?', '보기')) return; E(x, 'hint', { level: lv }); if (lv === 5) E(x, 'reveal', { early: true, via: 'hint' }); render(); };
IN.pt = el => { const i = Number(el.value); el.checked ? APP.ui.selfCheck.add(i) : APP.ui.selfCheck.delete(i); };
ACT.submitRe = async () => {
  const x = LC(); const d = draftOf(x); const text = d.re.trim(); if (!text) { toast('재해석을 써 주세요'); return; }
  const ev = E(x, 'interp', { kind: 're', text }); const hinted = sesEv(x.s.id, x.ses, 'hint').length > 0;
  if (ONLINE_AI() && sentReady(x.p.id, x.s)) {
    const first = sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first'); const diag = lastEv(x.s.id, x.ses, 'diag')?.res;
    const r = await aiReinterp(x.p, x.s, first, text, diag);
    if (r) {
      const fk = a => fixKeys(x.lang, a, x.m);
      r.remaining = (r.remaining || []).map(z => ({ ...z, keys: fk(z.keys) })); r.new = (r.new || []).map(z => ({ ...z, keys: fk(z.keys) })); r.applied = (r.applied || []).map(z => ({ ...z, key: fk([z.key])[0] })).filter(z => z.key);
      E(x, 'reev', { src: 'ai', of: ev.id, res: r });
      r.applied.forEach(z => z.key && E(x, 'ans', { keys: [z.key], ok: true, hint: hinted, ctx: 're' }));
      r.remaining.concat(r.new).forEach(z => z.keys.forEach(k => E(x, 'ans', { keys: [k], ok: false, ctx: 're', etype: 'reinterp' })));
      d.re = ''; saveDraft(); render(); return;
    }
  }
  APP.ui.selfCheck = new Set(autoMatch(text, x.m?.T?.points || []).hits); APP.ui.selfAuto = true; APP.ui.reOf = ev.id; render();
};
ACT.selfDone = () => {
  const x = LC(); const hit = [...APP.ui.selfCheck]; const pts = x.m?.T?.points || []; const hinted = sesEv(x.s.id, x.ses, 'hint').length > 0;
  E(x, 'reev', { src: 'self', of: APP.ui.reOf, hit, pending: true });
  pts.forEach((p, i) => (p.keys || []).forEach(k => E(x, 'ans', { keys: [k], ok: hit.includes(i), hint: hinted, ctx: 're', self: true })));
  E(x, 'aireq', { kind: 're', of: APP.ui.reOf });
  APP.ui.selfCheck = null; draftOf(x).re = ''; saveDraft(); render();
};
ACT.reteach = () => {
  const x = LC(); const ev = lastEv(x.s.id, x.ses, 'reev'); let keys = [];
  if (ev.src === 'ai') keys = (ev.res.remaining || []).concat(ev.res.new || []).flatMap(z => z.keys || []);
  else keys = (x.m?.T?.points || []).filter((p, i) => !ev.hit.includes(i)).flatMap(p => p.keys || []);
  keys = [...new Set(keys)]; if (!keys.length) { toast('다시 배울 항목을 찾지 못했습니다'); return; }
  keys.forEach(k => E(x, 'tredo', { key: k })); E(x, 'plan', { keys }); APP.ui.tk = null; setStage(x, 'teach');
};

/* reference translation */
async function revealRef(x) {
  const reTried = sesEv(x.s.id, x.ses, 'interp').some(e => e.kind === 're');
  if (!reTried && !await ask('재해석 전인데 기준 번역을 먼저 볼까요?', '먼저 보기', '돌아가기')) { x.c.stage = 're'; saveState(); render(); return; }
  E(x, 'reveal', { early: !reTried }); x.c.stage = 'ref'; saveState(); render();
}
STAGE_UI.ref = (x) => {
  if (!stageDone(x, 'ref')) { setTimeout(() => revealRef(x), 0); return '<p class="mut">확인 중…</p>'; }
  const T = x.m?.T; if (!T) return '<p class="hint">기준 번역 자료가 아직 없습니다.</p>';
  const ints = sesEv(x.s.id, x.ses, 'interp'); const first = ints.find(e => e.kind === 'first'); const fin = ints.filter(e => e.kind === 're').pop();
  const plan = planOf(x);
  return `<h3>기준 번역</h3>
  <div class="card"><p class="lab">1. 직역 — 원문 어순 보존</p><p>${esc(T.trans?.literal)}</p></div>
  <div class="card"><p class="lab">2. 자연스러운 번역</p><p>${esc(T.trans?.natural)}</p></div>
  <div class="card"><p class="lab">3. 학술적 번역</p><p>${esc(T.trans?.academic)}</p>${T.trans?.termNote ? `<p class="mut sm">용어: ${esc(T.trans.termNote)}</p>` : ''}</div>
  
  <div class="cmp"><div class="card"><p class="lab">처음 해석</p><p>${esc(first?.text || '(없음)')}</p></div><div class="card"><p class="lab">마지막 해석</p><p>${esc(fin?.text || '(재해석 없음)')}</p></div></div>
  <div class="card"><p class="lab">이번 문장에서 배운 것</p>${plan.length ? `<ul>${plan.map(k => `<li>${keyName(k)} <span class="tag">${kLabel(knowledge(k).st)}</span></li>`).join('')}</ul>` : '<p class="mut">따로 배운 항목 없음</p>'}</div>
  ${(T.faq || []).length ? `<details class="card"><summary>왜 이렇게 해석하나요? (${T.faq.length})</summary>${T.faq.map(f => `<p><b>${esc(f.q)}</b><br>${esc(f.a)}</p>`).join('')}</details>` : ''}
  ${(T.unsure || []).length ? `<p class="unc">불확실: ${esc(T.unsure.join(' / '))}</p>` : ''}
  <div class="row"><button class="btn line" data-act="stage" data-k="dict">받아쓰기 (선택)</button><button class="btn go" data-act="stage" data-k="phil">다음</button></div>`;
};

/* optional dictation */
STAGE_UI.dict = (x) => {
  const last = lastEv(x.s.id, x.ses, 'dict'); const d = draftOf(x);
  return `<h3>받아쓰기</h3><p class="hint">▶ 듣기를 누르고 들은 대로 쓰세요.</p>
  <textarea id="dictin" data-in="draft" data-f="dict" lang="${x.lang}" autocapitalize="off" autocorrect="off" spellcheck="false">${esc(d.dict || '')}</textarea>
  <div class="row"><button class="btn" data-act="dictCheck">비교하기</button><button class="btn line" data-act="dictShow">${APP.ui.dictShow ? '원문 다시 가리기' : '원문 보기'}</button><button class="btn" data-act="stage" data-k="phil">다음</button></div>
  ${last ? `<div class="card"><p class="lab">결과</p>${renderDiff(last.res)}</div>` : ''}`;
};
ACT.dictShow = () => { APP.ui.dictShow = !APP.ui.dictShow; render(); };
ACT.dictCheck = () => {
  const x = LC(); const d = draftOf(x); if (!d.dict?.trim()) { toast('들은 내용을 써 주세요'); return; }
  const res = diffWords(x.s.t, d.dict); E(x, 'dict', { text: d.dict, res });
  const ws = wordToks(cleanT(x.s.t));
  res.ops.forEach(o => { if (o.ri == null) return; const k = tokKey(x, o.ri); if (!k) return;
    if (o.op === 'ok') E(x, 'ans', { keys: [k], ok: true, ctx: 'dict', dim: 'listening' });
    else if (o.op === 'spell' || o.op === 'form') E(x, 'ans', { keys: [k], ok: false, ctx: 'dict', dim: 'spelling', etype: o.op });
    else if (o.op === 'del' || o.op === 'wrong') E(x, 'ans', { keys: [k], ok: false, ctx: 'dict', dim: 'listening', etype: o.op });
  });
  render();
};

/* philosophical reading */
STAGE_UI.phil = (x) => {
  const P = x.m?.P; const mine = lastEv(x.s.id, x.ses, 'phil'); const viewed = stageDone(x, 'phil'); const fb = lastEv(x.s.id, x.ses, 'philfb');
  const notes = Object.values(APP.notes).filter(n => n.sid === x.s.id && !n.del);
  const sec = (l, v) => v ? `<div class="kv"><span>${l}</span><div>${esc(v)}</div></div>` : '';
  return `<h3>철학적 독해</h3>
  <label class="lab" for="philin">내 설명 (선택)</label>
  <textarea id="philin" data-in="draft" data-f="phil">${esc(draftOf(x).phil || mine?.text || '')}</textarea>
  <div class="row"><button class="btn" data-act="philSave">설명 저장</button>${ONLINE_AI() && P ? `<button class="btn line" data-act="philAI">AI 피드백</button>` : ''}${!viewed ? `<button class="btn go" data-act="philView">해설 보기</button>` : ''}</div>
  ${liveBox('judge')}
  ${fb ? `<div class="card"><p class="lab">내 설명에 대한 피드백 <span class="tag">AI</span></p>${sec('잘한 점', fb.res.good)}${sec('부족한 점', fb.res.miss)}${sec('나의 해석·비판', fb.res.own)}</div>` : ''}
  ${viewed ? (P ? `<div class="philbox"><p class="lab">AI 해설 <span class="tag">사전 생성 · 저자의 말과 AI 해석을 구분</span></p>
    <div class="card author"><p class="lab">저자가 실제로 말하는 것</p><p>${esc(P.says)}</p></div>
    ${sec('논증상 역할', P.role ? P.role + (P.roleWhy ? ' — ' + P.roleWhy : '') : '')}
    ${(P.concepts || []).length ? `<div class="kv"><span>개념</span><div>${P.concepts.map(c => `<p><b lang="${x.lang}">${esc(c.term)}</b> (${esc(c.ko)}) — 일반적 의미: ${esc(c.general)} / 철학적 의미: ${esc(c.special)}</p>`).join('')}</div></div>` : ''}
    ${sec('앞 문장과의 관계', P.prev)}${sec('문단에서의 역할', P.para)}${sec('논문 전체에서', P.paper)}
    ${P.depth !== 'light' ? `${sec('철학사적 배경', P.history)}${(P.relations || []).length ? `<div class="kv"><span>다른 철학자</span><div>${P.relations.map(r => `<p><b>${esc(r.who)}</b> ${esc(r.how)}</p>`).join('')}</div></div>` : ''}${(P.critiques || []).length ? `<div class="kv"><span>가능한 비판</span><div><ul>${P.critiques.map(z => `<li>${esc(z)}</li>`).join('')}</ul></div></div>` : ''}${(P.questions || []).length ? `<div class="kv"><span>질문</span><div><ul>${P.questions.map(z => `<li>${esc(z)}</li>`).join('')}</ul></div></div>` : ''}` : ''}
    ${P.interp ? `<div class="card interp"><p class="lab">AI의 해석 — 원문에 직접 나오지 않음</p><p>${esc(P.interp)}</p></div>` : ''}
    ${(P.unsure || []).length ? `<p class="unc">불확실: ${esc(P.unsure.join(' / '))}</p>` : ''}</div>` : `<p class="note">이 문장의 철학적 해설이 아직 준비되지 않았습니다${IN_ARTIFACT ? '(논증 구조 파악 뒤 자동으로 준비됩니다)' : '(온라인 앱에서 준비됩니다)'}.</p>`) : ''}
  <div class="card mynotes"><p class="lab">노트</p>${notes.map(n => `<div class="noteitem"><span class="tag">${esc(NOTE_TYPES[n.type])}</span> ${esc(n.text)}</div>`).join('') || '<p class="mut sm">아직 없음</p>'}
  <div class="row"><select id="ntype" data-in="ntype">${Object.entries(NOTE_TYPES).map(([k, v]) => `<option value="${k}" ${APP.ui.ntype === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
  <textarea id="nnew" placeholder="질문, 반론, 비교, 나의 생각…"></textarea><button class="btn" data-act="noteAdd">노트 저장</button></div>
  <button class="btn go" data-act="stage" data-k="final">다음</button>`;
};
ACT.philSave = () => { const x = LC(); const t = (draftOf(x).phil || '').trim(); if (!t) { toast('설명을 써 주세요'); return; } E(x, 'phil', { text: t }); if (!ONLINE_AI()) E(x, 'aireq', { kind: 'phil' }); toast('저장했습니다'); render(); };
ACT.philView = () => { const x = LC(); E(x, 'philview', {}); render(); };
ACT.philAI = async () => { const x = LC(); const t = (draftOf(x).phil || '').trim(); if (!t) { toast('먼저 설명을 써 주세요'); return; } E(x, 'phil', { text: t }); const r = await aiJudge('문장의 철학적 의미 설명', cleanT(x.s.t), x.m?.P?.says, t); if (r) { E(x, 'philfb', { res: r }); render(); } };
IN.ntype = el => { APP.ui.ntype = el.value; };
ACT.noteAdd = () => { const x = LC(); const t = $('#nnew')?.value.trim(); if (!t) { toast('노트 내용을 써 주세요'); return; } addNote({ type: APP.ui.ntype || 'own', text: t, pid: x.p.id, sid: x.s.id, para: x.s.a, page: x.s.p, quote: cleanT(x.s.t), num: x.pos + 1 }); toast('노트를 저장했습니다'); render(); };
ACT.noteQuick = () => { const x = LC(); if (!x) return; sheet(`<h3>문장 노트</h3><p lang="${x.lang}" class="orig">${esc(cleanT(x.s.t))}</p><p class="mut sm">${esc(x.p.author)} · ${esc(x.p.title)} (${esc(x.p.year)}) · ${esc(locOf(x.p, x.s))} · ${esc(whereOf(x))}</p><select id="qntype">${Object.entries(NOTE_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><textarea id="qnote" autofocus></textarea><div class="row end"><button class="btn" data-act="noteQuickSave">저장</button></div>`); };
ACT.noteQuickSave = () => { const x = LC(); const t = $('#qnote').value.trim(); if (!t) return; const type = $('#qntype').value; addNote({ type, text: t, pid: x.p.id, sid: x.s.id, para: x.s.a, page: x.s.p, quote: cleanT(x.s.t), num: x.pos + 1 }); closeSheet(); toast('노트를 저장했습니다'); render(); };
function addNote(o) { const n = { id: uid('n'), created: now(), u: now(), hist: [], ...o }; APP.notes[n.id] = n; save('notes', n.id, n); return n; }

/* final check */
STAGE_UI.final = (x) => {
  const plan = planOf(x); const taught = new Set(plan);
  const ap = (x.m?.X?.apply || []).filter(a => !taught.size || (a.keys || []).some(k => taught.has(k))).slice(0, 2);
  const apps = ap.length ? ap : (x.m?.X?.apply || []).slice(0, 1);
  const R = APP.ui.fin || (APP.ui.fin = {});
  const selfQs = ['이전에 몰랐던 단어의 의미를 이해한다', '그 단어를 새로운 문맥에서도 이해할 수 있다', '부족했던 문법을 이해한다', '같은 문법을 새 문장에 적용할 수 있다', '도움 없이 원래 문장을 해석할 수 있다', '철학적 의미를 내 말로 설명할 수 있다'];
  const done = lastEv(x.s.id, x.ses, 'done');
  return `<h3>최종 확인</h3>
  ${apps.map((a, k) => { const r = R[k]; return `<div class="card"><p class="lab">새 예문 ${k + 1}</p><p lang="${x.lang}" class="big">${esc(a.t)} ${mini(a.t, x.lang)}</p>${(a.gloss || []).length ? `<p class="mut sm">도움말: ${a.gloss.map(g => `<span lang="${x.lang}">${esc(g.w)}</span>=${esc(g.m)}`).join(', ')}</p>` : ''}
    <textarea id="fin${k}" data-in="fin" data-k="${k}" placeholder="해석">${esc(r?.text || '')}</textarea>
    ${r?.shown ? `<div class="fb"><p><b>참고 번역:</b> ${esc(a.ko)}</p>${(a.points || []).length ? `<p class="mut sm">확인할 점: ${esc(a.points.join(' / '))}</p>` : ''}${r.judged == null ? `<div class="row"><button class="btn sm" data-act="finJudge" data-k="${k}" data-ok="1">맞게 해석했다</button><button class="btn sm line" data-act="finJudge" data-k="${k}" data-ok="0">틀렸다</button>${ONLINE_AI() ? `<button class="btn sm ghost" data-act="finAI" data-k="${k}">AI 평가</button>` : ''}</div>` : `<p class="tag">${r.judged ? '맞음' : '틀림'} · ${r.src === 'ai' ? 'AI 평가' : '자기 평가'}</p>`}</div>` : `<button class="btn sm" data-act="finShow" data-k="${k}">답 확인</button>`}</div>`; }).join('') || '<p class="mut">새 예문이 아직 준비되지 않았습니다.</p>'}
  ${liveBox('judge')}
  <div class="card"><p class="lab">스스로 점검</p>${selfQs.map((q, i) => `<label class="chk"><input type="checkbox" data-in="selfq" value="${i}" ${(APP.ui.selfq || new Set()).has(i) ? 'checked' : ''}> ${q}</label>`).join('')}</div>
  ${done ? `<p class="good">이 문장은 학습 완료로 기록되었습니다. 복습 일정에 등록되었습니다.</p>` : ''}
  <div class="row"><button class="btn go" data-act="finish">다음 (학습 완료)</button><button class="btn line" data-act="skipSentence">완료하지 않고 다음 문장</button></div>`;
};
IN.fin = el => { const R = APP.ui.fin || (APP.ui.fin = {}); (R[el.dataset.k] ||= {}).text = el.value; };
IN.selfq = el => { const s = APP.ui.selfq || (APP.ui.selfq = new Set()); el.checked ? s.add(Number(el.value)) : s.delete(Number(el.value)); };
ACT.finShow = el => { const R = APP.ui.fin || (APP.ui.fin = {}); const r = (R[el.dataset.k] ||= {}); if (!r.text?.trim()) { toast('먼저 해석을 써 보세요'); return; } r.shown = true; render(); };
function finApps(x) { const taught = new Set(planOf(x)); const ap = (x.m?.X?.apply || []).filter(a => !taught.size || (a.keys || []).some(k => taught.has(k))).slice(0, 2); return ap.length ? ap : (x.m?.X?.apply || []).slice(0, 1); }
ACT.finJudge = el => { const x = LC(); const k = el.dataset.k; const a = finApps(x)[k]; const r = APP.ui.fin[k]; r.judged = el.dataset.ok === '1'; r.src = 'self'; E(x, 'ans', { keys: a.keys || [], ok: r.judged, ctx: 'apply', self: true, text: r.text, item: a.t }); if (!ONLINE_AI()) E(x, 'aireq', { kind: 'apply', text: r.text, item: a.t }); render(); };
ACT.finAI = async el => { const x = LC(); const k = el.dataset.k; const a = finApps(x)[k]; const r = APP.ui.fin[k]; const j = await aiJudge('새 예문 해석', a.t, a.ko, r.text); if (!j) return; r.judged = j.ok === 'yes'; r.src = 'ai'; r.ai = j; E(x, 'ans', { keys: a.keys || [], ok: j.ok === 'yes', ctx: 'apply', src: 'ai', text: r.text, item: a.t }); toast(j.ok === 'yes' ? '맞게 해석했습니다' : (j.miss || '부족한 부분이 있습니다')); render(); };
ACT.finish = () => {
  const x = LC(); const skipped = STAGES.map(s => s[0]).filter(k => !['final', 'dict'].includes(k) && !stageDone(x, k));
  const help = { hints: sesEv(x.s.id, x.ses, 'hint').length, taught: planOf(x).length, early: sesEv(x.s.id, x.ses, 'reveal').some(e => e.early), unk: (sesEv(x.s.id, x.ses, 'interp').find(e => e.kind === 'first')?.unk || []).length };
  E(x, 'done', { keys: ['s:' + x.p.id + ':' + x.s.id], skipped, help, self: [...(APP.ui.selfq || [])] });
  APP.ui.fin = {}; APP.ui.selfq = new Set();
  const n = x.nextL;
  toast(skipped.length ? `완료로 기록했습니다. 건너뛴 단계(${skipped.map(k => STAGES.find(s => s[0] === k)[1]).join(', ')})는 습득으로 기록하지 않았습니다.` : '학습 완료 — 복습 일정에 등록했습니다.');
  if (n) { setCursor(x.p.id, n.id, 'first'); render(); window.scrollTo(0, 0); } else { go('exam', { examPid: x.p.id }); }
};
ACT.skipSentence = () => { const x = LC(); E(x, 'skipS', {}); const n = x.nextL; if (n) { setCursor(x.p.id, n.id, 'first'); render(); window.scrollTo(0, 0); } };
