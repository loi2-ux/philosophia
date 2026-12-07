'use strict';
/* PHILOSOPHIA — library, text review, review system, books, exam, notes, settings, sync */

/* ---------- paper status ---------- */
const doneSids = pid => new Set(EV.list.filter(e => e.ty === 'done' && e.pid === pid).map(e => e.sid));
function paperStats(p) {
  const T = APP.text[p.id]; if (!T) return null;
  const lessons = T.s.filter(isLesson); let ready = 0, full = 0;
  lessons.forEach(s => { if (sentReady(p.id, s)) ready++; if (sentFull(p.id, s)) full++; });
  const done = doneSids(p.id); const main = lessons.filter(s => !s.f), foot = lessons.filter(s => s.f);
  const learned = lessons.filter(s => done.has(s.id)).length;
  const sk = fnSkipSet(); const fall = T.s.filter(s => s.f && !s.x);
  return { n: lessons.length, ready, full, learned, mn: main.length, ml: main.filter(s => done.has(s.id)).length, fn: foot.length, fl: foot.filter(s => done.has(s.id)).length, fskip: fall.filter(s => sk.has(s.id)).length, fall: fall.length };
}
function paperStatus(p, st) {
  if (p.status === 'noText') return ['err', '원문 확보 실패 — 텍스트를 추출하지 못함'];
  if (!st) return ['', '불러오는 중'];
  if (!st.n) return ['err', '문장 없음'];
  if (APP.env === 'pwa') return st.ready ? (st.ready === st.n ? ['ok', '전체 학습 자료 준비 완료'] : ['part', '일부 오프라인 학습 가능']) : ['wait', '학습 자료 없음 — 온라인 앱에서 준비 필요'];
  if (p.ext) return st.ready ? ['part', `ChatGPT 담당 · 준비된 문장 ${st.ready}/${st.n}`] : ['wait', 'ChatGPT 담당 — Claude 자동 준비 꺼짐'];
  if (st.full === st.n && APP.outline[p.id]?.complete) return ['ok', '전체 학습 자료 준비 완료'];
  const busy = PREP.cur && PREP.cur.pid === p.id;
  if (PREP.state === 'offline') return ['wait', '인터넷 연결 대기 중'];
  if (PREP.state === 'limited') return ['wait', '사용량 제한으로 일시 정지'];
  if (PREP.state === 'paused') return ['wait', '자동 분석 일시정지'];
  if (busy && PREP.cur.kind === 'O') return ['run', '논문 논증 구조 파악 중'];
  if (busy) return ['run', st.ready ? '문장별 분석 중 · 일부 학습 가능' : '문장별 분석 중'];
  if (Object.entries(PREP.fails).some(([k, f]) => k.includes('|' + p.id + '|') && f.n >= 3)) return ['err', '일부 오류 발생'];
  return st.ready ? ['part', '일부 학습 가능 · 준비 대기'] : ['wait', '준비 대기'];
}
const bar = (v, n, cls = '') => `<div class="bar ${cls}"><i style="width:${n ? Math.round(v / n * 100) : 0}%"></i></div>`;
function voiceOk(lang) { return devVoices(lang).length > 0; }

/* ---------- today's review ---------- */
function endOfToday() { return startOfDay() + DAY - 1; }
function upcomingKeys() {
  const c = APP.st.cursor; const out = new Map(); if (!c || !APP.text[c.pid]) return out;
  const T = APP.text[c.pid]; const i = T.idx.get(c.sid) || 0;
  for (let j = i; j < Math.min(T.s.length, i + 30); j++) { const m = APP.mat[c.pid + '_' + T.s[j].id]; if (!m) continue; Object.values(m.W?.tok || {}).forEach(t => out.set(t.key, (out.get(t.key) || 0) + 1)); (m.G?.gram || []).forEach(g => out.set(g.key, (out.get(g.key) || 0) + 1)); }
  return out;
}
function todaySuccess(key) { const t0 = startOfDay(); return (evOf(key) || []).some(e => e.ty === 'ans' && e.ok && e.t >= t0 && !TEACH_CTX.has(e.ctx)); }
function dueList() {
  const lim = endOfToday(); const up = upcomingKeys(); const curLang = APP.papers[APP.st.cursor?.pid]?.lang;
  const out = [];
  const consider = (key, type, dim) => {
    const k = knowledge(key, dim); if (!k.srs || k.srs.due > lim) return;
    if (todaySuccess(key) && type !== 's') return; // already reviewed naturally in a new sentence today
    const over = Math.min(10, Math.max(0, (now() - k.srs.due) / DAY));
    const lang = key.split(':')[1];
    const score = over * 2 + k.wrong * 1.5 + (['wrong', 'stale', 'learning', 'unknown'].includes(k.st) ? 3 : k.st === 'hint' ? 2 : 0) + Math.min(4, up.get(key) || 0) + (lang === curLang ? 2 : 0) + (type === 's' ? 1 : 0);
    out.push({ key, type, dim, score, k });
  };
  Object.keys(APP.lex).forEach(k => { if (evOf(k)) consider(k, 'v', 'meaning'); });
  if (APP.st.settings.listenRev) Object.keys(APP.lex).forEach(k => { if ((evOf(k) || []).some(e => e.dim === 'listening')) consider(k, 'v', 'listening'); });
  gramKeysUnique().forEach(k => { if (evOf(k)) consider(k, 'g'); });
  const sk = fnSkipSet(); Object.keys(EV.byKey).filter(k => k.startsWith('s:') && !sk.has(k.split(':')[2])).forEach(k => consider(k, 's'));
  return out.sort((a, b) => b.score - a.score);
}
function todayQueue() {
  const all = dueList(); const set = APP.st.settings; const sec = { v: 40, g: 90, s: 150 };
  const q = []; let t = 0;
  for (const it of all) { if (q.length >= set.revMax) break; if (t + sec[it.type] > set.revMin * 60 && q.length) break; q.push(it); t += sec[it.type]; }
  // interleave types so the session does not become a wall of vocabulary
  const by = { v: q.filter(x => x.type === 'v'), g: q.filter(x => x.type === 'g'), s: q.filter(x => x.type === 's') }; const mix = [];
  while (by.v.length || by.g.length || by.s.length) { ['v', 'v', 'g', 's'].forEach(k => by[k].length && mix.push(by[k].shift())); }
  return { items: mix, total: all.length, minutes: Math.round(t / 60) };
}

/* ---------- library ---------- */
VIEWS.library = () => {
  const byTitle = APP.st.settings.libSort === 'title';
  const ps = Object.values(APP.papers).filter(p => !p.del).sort(byTitle ? (a, b) => sortTitle(a).localeCompare(sortTitle(b), 'en', { sensitivity: 'base', numeric: true }) : (a, b) => (a.added || 0) - (b.added || 0));
  ps.forEach(p => { if (!APP.text[p.id] && p.status === 'ready' && !APP.ui['ld' + p.id]) { APP.ui['ld' + p.id] = 1; loadPaperData(p.id).then(rerender); } });
  const c = APP.st.cursor; const cp = c && APP.papers[c.pid] && !APP.papers[c.pid].del ? APP.papers[c.pid] : null;
  const tq = APP.loaded ? todayQueue() : { items: [], total: 0, minutes: 0 };
  const pos = cp && APP.text[cp.id] ? (() => { const L = APP.text[cp.id].s.filter(isLesson); return `${L.findIndex(s => s.id === c.sid) + 1}/${L.length}`; })() : '';
  const art = APP.env === 'artifact';
  return `${APP.storeNote ? `<p class="note warnbox">${esc(APP.storeNote)}</p>` : ''}
  <section class="hero"><h1>서재</h1>
    ${cp ? `<div class="today">
      <div class="trow" data-act="nav" data-v="read" role="button" tabindex="0"><span><b>${esc(cp.title)}</b><br><span class="mut sm">이어서 · 문장 ${esc(pos)}</span></span></div>
      ${tq.items.length ? `<div class="trow" data-act="startReview" role="button" tabindex="0"><span><b>오늘의 복습</b><br><span class="mut sm">${tq.items.length}개 · 약 ${tq.minutes || 1}분</span></span></div>` : ''}
    </div>
    <div class="row">${tq.items.length ? `<button class="btn" data-act="startReview">복습 시작</button><button class="btn ghost" data-act="nav" data-v="read">강독</button>` : `<button class="btn" data-act="nav" data-v="read">이어서 학습</button>`}</div>` : ''}
  </section>
  ${APP.ui.upProg ? `<div class="busy"><span class="spin"></span><span id="upprog">${esc(APP.ui.upProg)}</span></div>` : ''}
  <section class="sec"><div class="row" style="justify-content:space-between"><h2 style="margin:0">논문</h2><span class="row" style="margin:0;gap:4px">${ps.length > 1 ? `<button class="btn sm ghost" data-act="libSort">${byTitle ? '제목순' : '추가순'}</button>` : ''}${art ? `<button class="btn sm ghost" data-act="addPaper">+ 추가</button>` : `<label class="btn sm ghost file">가져오기<input type="file" accept=".json,application/json" data-in="syncIn" hidden></label>`}</span></div>
    <div class="plist">${ps.length ? ps.map(paperCard).join('') : `<div class="panel empty"><p class="mut">${art ? 'PDF·HTML·TXT 파일을 추가하세요.' : '온라인 앱에서 만든 파일을 가져오세요.'}</p></div>`}</div>
  </section>`;
};
ACT.addPaper = () => { sheet(uploadPanel(), { wide: true }); };
const sortTitle = p => String(p.title || '').replace(/^(the|a|an|le|la|les|l'|der|die|das)\s+/i, '').replace(/^[^\p{L}\p{N}]+/u, '');
ACT.libSort = () => { APP.st.settings.libSort = APP.st.settings.libSort === 'title' ? 'added' : 'title'; saveState(); render(); };
ACT.focusUpload = ACT.addPaper;
ACT.focusSync = () => go('settings');
function paperCard(p) {
  const st = paperStats(p); const [cls, label] = paperStatus(p, st);
  const showSt = cls !== 'ok';
  return `<article class="pcard">${showSt ? `<span class="pst ${cls}">${esc(label)}</span>` : ''}
  ${p.parent ? `<p class="mut sm">보충자료 · ${esc(APP.papers[p.parent]?.title || '')}</p>` : ''}<h3>${esc(p.title)}</h3><p class="mut sm">${esc([p.author, p.year].filter(Boolean).join(' · '))}</p>
  ${st ? `<div class="prog"><span>${st.fall ? '본문' : '진도'}</span>${bar(st.ml, st.mn, 'learn')}<b>${st.ml}/${st.mn}</b></div>${st.fall ? `<div class="prog"><span>각주</span>${bar(st.fl, st.fn, 'learn')}<b>${st.fl}/${st.fn}${st.fskip ? ` <span class="mut">· 건너뜀 ${st.fskip}</span>` : ''}</b></div>` : ''}${st.ready < st.n ? `<div class="prog"><span>준비</span>${bar(st.ready, st.n, 'prep')}<b>${st.ready}/${st.n}</b></div>` : ''}` : ''}
  ${p.purged && APP.env === 'artifact' ? '<p class="mut sm">휴대폰으로 보냄 · 온라인 교재 비움</p>' : ''}
  ${p.missing?.length ? `<p class="mut sm warnc">빠진 파일 ${p.missing.length}개 — ··· 에서 추가</p>` : ''}
  ${p.scanned?.length ? `<p class="mut sm">스캔 페이지 ${p.scanned.length}쪽 — OCR 필요</p>` : ''}
  <div class="row">${p.status === 'ready' ? `<button class="btn sm" data-act="openPaper" data-p="${p.id}">강독</button>` : ''}<button class="btn sm line" data-act="paperMore" data-p="${p.id}">···</button></div></article>`;
}
ACT.paperMore = el => {
  const p = APP.papers[el.dataset.p]; const st = paperStats(p);
  const html = p.kind === 'html'; const F = APP.fn[p.id] || {};
  sheet(`<h3>${esc(p.title)}</h3><p class="mut sm">${esc([p.author, p.year, p.journal, p.vol, p.pages && 'pp. ' + p.pages].filter(Boolean).join(' · '))}</p>
  ${html ? `<p class="mut sm">${esc([p.firstPub && '최초 게시 ' + p.firstPub, p.revised && '개정 ' + p.revised].filter(Boolean).join(' · '))}</p>` : ''}
  ${p.missing?.length ? `<div class="card warnbox"><p class="lab">빠진 파일</p><ul>${p.missing.map(m => `<li>${esc(m.label)}</li>`).join('')}</ul></div>` : ''}
  <div class="table list">${p.status === 'ready' && (F.toc || []).length ? `<button class="trow" data-act="tocOpen" data-p="${p.id}">목차</button>` : ''}${F.refs || (F.extras || []).length ? `<button class="trow" data-act="refsOpen" data-p="${p.id}">참고문헌·부록</button>` : ''}${html ? `<button class="trow" data-act="srcInfo" data-p="${p.id}">출처·저작권</button>` : ''}${st?.fall ? `<button class="trow" data-act="fnAll" data-p="${p.id}" data-on="${st.fskip < st.fall ? 1 : 0}">${st.fskip < st.fall ? '각주 모두 건너뛰기' : '각주 모두 다시 포함'}</button>` : ''}${html && APP.env === 'artifact' ? `<label class="trow file" role="button" tabindex="0">빠진 파일 추가 (각주·보충자료·그림)<input type="file" multiple accept=".html,.htm,.xhtml,text/html,image/*" data-in="addMissing" data-p="${p.id}" hidden></label>` : ''}${p.status === 'ready' ? `<button class="trow" data-act="editPaper" data-p="${p.id}">원문 검토</button>` : ''}${st && st.n && st.learned === st.n ? `<button class="trow" data-act="examPaper" data-p="${p.id}">완독 종합 시험</button>` : ''}${APP.env === 'artifact' ? `<button class="trow" data-act="exportPaper" data-p="${p.id}"><span>이 항목 보내기 (휴대폰·iPad)</span><span class="mut sm">${p.sentAt ? '보냄 ' + fmtDate(p.sentAt) : ''}</span></button><button class="trow" data-act="toggleExt" data-p="${p.id}"><span>${p.ext ? 'Claude 자동 준비 다시 켜기' : 'ChatGPT가 준비 (Claude 자동 준비 끄기)'}</span><span class="mut sm">${p.ext ? 'ChatGPT 담당' : ''}</span></button>${p.purged ? `<button class="trow" data-act="unpurge" data-p="${p.id}">온라인에서 다시 준비하기</button>` : `<button class="trow" data-act="purgePaper" data-p="${p.id}">온라인 교재 비우기 (보낸 뒤 공간 확보)</button>`}` : `<button class="trow" data-act="exportPaper" data-p="${p.id}">내보내기</button>`}${APP.env === 'artifact' ? `<button class="trow warnc" data-act="delPaper" data-p="${p.id}">삭제</button>` : ''}</div>`);
};
ACT.tocOpen = async el => { const pid = el.dataset.p; await loadPaperData(pid); tocSheet(pid); };
function tocSheet(pid) {
  const F = APP.fn[pid] || {}; const T = APP.text[pid]; const done = doneSids(pid);
  sheet(`<h3>목차</h3><div class="table list toc">${(F.toc || []).map(h => { const i = h.sid ? T.idx.get(h.sid) : null; return `<button class="trow lv${h.lv}" data-act="tocGo" data-p="${pid}" data-sid="${h.sid || ''}" ${h.sid ? '' : 'disabled'}><span>${esc(h.t)}</span>${i != null && done.has(h.sid) ? '<span class="mut sm">✓</span>' : ''}</button>`; }).join('') || '<p class="mut">목차가 없습니다.</p>'}</div>`, { wide: true });
}
ACT.tocGo = el => { const pid = el.dataset.p, sid = el.dataset.sid; if (!sid) return; closeSheet(); stopSpeech(); APP.ui = { ...APP.ui, pick: null, tk: null, q: null, diagI: 0 }; setCursor(pid, sid, 'first'); prepFocus(); go('read'); };
ACT.refsOpen = async el => { const pid = el.dataset.p; await loadPaperData(pid); const F = APP.fn[pid] || {}; const p = APP.papers[pid];
  sheet(`<h3>참고문헌·부록</h3><p class="mut sm">학습 순서와 진도에는 들어가지 않습니다.</p>${F.refs ? `<details open><summary>참고문헌</summary><pre class="refs" lang="${p.lang}">${esc(F.refs)}</pre></details>` : ''}${(F.extras || []).map(e => `<details><summary>${esc(e.t)}</summary><pre class="refs" lang="${p.lang}">${esc(e.body)}</pre></details>`).join('')}`, { wide: true }); };
ACT.srcInfo = el => { const p = APP.papers[el.dataset.p];
  sheet(`<h3>출처·저작권</h3><div class="card"><p>${esc(p.author)}, “${esc(p.title)}”, <i>${esc(p.journal || '')}</i>${p.revised || p.firstPub ? ` (${esc(p.pubinfo || [p.firstPub, p.revised].filter(Boolean).join('; '))})` : ''}</p>${p.url ? `<p class="mut sm">${esc(p.url)}</p>` : ''}${p.copyright ? `<p class="mut sm">${esc(p.copyright)}</p>` : ''}<p class="mut sm">원본 파일: ${esc(p.source || '')}</p></div><p class="mut sm">개인 학습용으로만 쓰고, 원문을 다른 사람에게 배포하지 마세요.</p>`); };
ACT.fnAll = async el => { const pid = el.dataset.p; await loadPaperData(pid); const on = el.dataset.on === '1'; const sids = APP.text[pid].s.filter(s => s.f && !s.x).map(s => s.id); addEvent('fnskip', { pid, f: '*', on, sids }); closeSheet(); toast(on ? '모든 각주를 건너뜁니다. 언제든 다시 포함할 수 있어요.' : '각주를 다시 학습 순서에 넣었습니다'); render(); };
IN.addMissing = async el => { const files = [...(el.files || [])]; const pid = el.dataset.p; el.value = ''; if (!files.length) return; closeSheet();
  try { APP.ui.upProg = '파일 읽는 중'; render(); const r = await importHtmlFiles(files, { lang: 'auto' }, m => { APP.ui.upProg = m; const e = $('#upprog'); if (e) e.textContent = m; }, { target: pid }); APP.ui.upProg = ''; PREP.kick(); const p = APP.papers[pid]; toast([...r.notices, p.missing?.length ? `아직 빠진 파일 ${p.missing.length}개` : '빠진 파일 없음'].join(' · ')); render(); }
  catch (e) { APP.ui.upProg = ''; console.error(e); toast(e?.message || '파일을 처리하지 못했습니다'); render(); } };
ACT.openPaper = async el => {
  const pid = el.dataset.p; await loadPaperData(pid); const T = APP.text[pid];
  const c = APP.st.cursor;
  if (!c || c.pid !== pid) { const done = doneSids(pid); const s = T.s.find(x => isLesson(x) && !done.has(x.id)) || T.s.find(isLesson); if (!s) { toast('본문 문장이 없습니다'); return; } setCursor(pid, s.id, 'first'); }
  prepFocus(); go('read');
};
ACT.editPaper = async el => { closeSheet(); await loadPaperData(el.dataset.p); go('edit', { editPid: el.dataset.p, editPage: 0, editing: null }); };
ACT.examPaper = async el => { closeSheet(); await loadPaperData(el.dataset.p); go('exam', { examPid: el.dataset.p }); };
ACT.delPaper = async el => {
  const p = APP.papers[el.dataset.p]; closeSheet();
  if (!await ask(`"${p.title}"을 서재에서 지울까요? 원문과 학습 자료가 지워집니다. 단어장·문법장·학습 기록·연구 노트는 남습니다.`, '삭제', '취소', true)) return;
  let T = null; try { await loadPaperData(p.id); T = APP.text[p.id]; } catch (e) { console.warn(e); }
  for (let i = 0; i < (p.chunks || 0); i++) remove('text', p.id + '_' + i);
  Object.keys(APP.mat).filter(k => k.startsWith(p.id + '_')).forEach(k => { remove('mat', k); delete APP.mat[k]; }); // only materials that exist
  remove('fn', p.id); remove('outline', p.id); Object.keys(APP.assets || {}).filter(k => k.startsWith(p.id + '|')).forEach(k => { remove('asset', k); delete APP.assets[k]; }); p.del = true; p.u = now(); save('papers', p.id, p);
  if (APP.st.cursor?.pid === p.id) { APP.st.cursor = null; saveState(); }
  delete APP.text[p.id]; render();
};
ACT.exportPaper = async el => {
  closeSheet(); const p = APP.papers[el.dataset.p]; await loadPaperData(p.id); flushTime();
  const st = paperStats(p); const pack = await buildPack({ pid: p.id, backup: APP.env !== 'artifact' });
  const safe = String(p.title || p.author || 'paper').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);
  const ok = await deliverFile(`philosophia-${safe}-${dayStr()}.json`, JSON.stringify(pack));
  if (ok && APP.env === 'artifact') { p.sentAt = pack.made; p.sentFull = st?.full || 0; p.u = now(); save('papers', p.id, p); toast(`보냈습니다 · 준비된 문장 ${st?.full || 0}/${st?.n || 0}개. 받은 파일은 iCloud Drive에 보관하세요.`); render(); }
};
/* clear an exported paper's teaching materials online to make room; the text, word book and records stay */
ACT.purgePaper = async el => {
  const p = APP.papers[el.dataset.p]; await loadPaperData(p.id); closeSheet();
  const keys = Object.keys(APP.mat).filter(k => k.startsWith(p.id + '_'));
  const after = keys.filter(k => (APP.mat[k].u || 0) > (p.sentAt || 0)).length;
  if (!p.sentAt) { toast('먼저 ··· → 이 항목 보내기로 휴대폰에 보내 주세요. 보내지 않은 교재는 비울 수 없습니다.'); return; }
  const msg = `${p.title}의 문장별 교재 ${keys.length}개를 온라인 앱에서 지웁니다.\n원문·단어장·문법장·학습 기록은 남고, 휴대폰에 보낸 교재도 그대로입니다.${after ? `\n주의: 보낸 뒤에 새로 준비된 ${after}개는 아직 휴대폰에 없습니다. 먼저 다시 보내는 것을 권합니다.` : ''}\n보낸 파일을 iCloud Drive 등에 보관해 두셨나요?`;
  if (!await ask(msg, '비우기')) return;
  keys.forEach(k => { remove('mat', k); delete APP.mat[k]; });
  p.purged = now(); p.u = now(); save('papers', p.id, p); WQ.full = false; PREP.kick();
  toast(`교재 ${keys.length}개를 비웠습니다. 이 자리에 다음 항목이 준비됩니다.`); render();
};
/* hand an item to another AI: Claude's automatic preparation skips it (a sentence opened by hand is still prepared on demand) */
ACT.toggleExt = el => { const p = APP.papers[el.dataset.p]; p.ext = p.ext ? '' : 'chatgpt'; p.u = now(); save('papers', p.id, p); closeSheet(); PREP.kick(); toast(p.ext ? '이 항목은 ChatGPT가 준비합니다. Claude 자동 준비에서 뺐어요.' : 'Claude가 이 항목을 다시 자동으로 준비합니다.'); render(); };
ACT.unpurge = el => { const p = APP.papers[el.dataset.p]; p.purged = 0; p.u = now(); save('papers', p.id, p); closeSheet(); PREP.kick(); toast('이 항목을 온라인에서 다시 준비합니다'); render(); };

/* upload (online only) */
function uploadPanel() {
  const u = APP.ui.up || (APP.ui.up = { lang: 'auto', pageStart: '' });
  const f = (k, l) => `<label><span>${l}</span><input data-in="up" data-k="${k}" value="${esc(u[k] || '')}"></label>`;
  return `<h3>논문 추가</h3>
  <div class="row"><label class="btn file">파일 선택 (PDF·HTML·TXT·MD)<input type="file" multiple accept=".pdf,.txt,.md,.markdown,.html,.htm,.xhtml,application/pdf,text/plain,text/markdown,text/html,image/*" data-in="upfile" hidden></label></div>
  <p class="mut sm">HTML은 여러 파일을 한 번에 고를 수 있어요 (본문·각주·보충자료·그림).</p>
  <div class="form2">${f('pageStart', '첫 쪽 번호')}<label><span>언어</span><select data-in="up" data-k="lang">${[['auto', '자동'], ['en', '영어'], ['fr', '프랑스어'], ['de', '독일어']].map(([k, n]) => `<option value="${k}" ${u.lang === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
  <details><summary>논문 정보 직접 입력</summary><div class="form2">${f('author', '저자')}${f('title', '원제')}${f('titleKo', '한국어 제목')}${f('year', '연도')}${f('journal', '학술지')}${f('vol', '권호')}${f('pages', '페이지')}${f('doi', 'DOI')}</div></details>
  <details><summary>본문 붙여넣기</summary><textarea id="pastebox" data-in="up" data-k="paste" rows="8">${esc(u.paste || '')}</textarea><button class="btn" data-act="importPaste">등록</button></details>`;
}
IN.up = el => { APP.ui.up[el.dataset.k] = el.value; };
IN.upfile = async el => {
  const files = [...(el.files || [])]; el.value = ''; if (!files.length) return;
  if (files.some(isHtmlFile)) return doImportHtml(files);
  const docs = files.filter(f => !isImgFile(f)); for (const f of docs) await doImport(f, null);
};
async function doImportHtml(files) {
  const u = APP.ui.up;
  try {
    APP.ui.upProg = 'HTML 읽는 중'; closeSheet(); render();
    const r = await importHtmlFiles(files, { ...u }, m => { APP.ui.upProg = m; const el = $('#upprog'); if (el) el.textContent = m; });
    APP.ui.upProg = ''; APP.ui.up = { lang: 'auto', pageStart: '' };
    const first = r.made.find(p => !p.parent) || r.made[0];
    if (first && (!APP.st.cursor || !APP.papers[APP.st.cursor.pid] || APP.papers[APP.st.cursor.pid].del)) { const s = APP.text[first.id].s.find(isLesson); if (s) setCursor(first.id, s.id, 'first'); }
    PREP.paused = false; APP.st.settings.auto = true; saveState(); PREP.until = 0; PREP.rl = 0; PREP.kick(); // add a file → it is analysed on its own
    const miss = r.made.reduce((a, p) => a + (p.missing?.length || 0), 0);
    toast([`${r.made.length}개 항목 추가 · 교재는 알아서 준비돼요`, miss ? `빠진 파일 ${miss}개` : ''].filter(Boolean).join(' · '));
    if (first) { const s = APP.text[first.id].s.find(isLesson); if (s) setCursor(first.id, s.id, 'first'); go('read'); } else render();
  } catch (e) { APP.ui.upProg = ''; console.error(e); toast(e?.message || 'HTML을 처리하지 못했습니다'); render(); }
}
ACT.importPaste = async () => { const t = APP.ui.up.paste || ''; if (t.trim().length < 20) { toast('원문을 붙여넣어 주세요'); return; } await doImport(null, t); };
async function doImport(file, text) {
  const u = APP.ui.up;
  try {
    APP.ui.upProg = '원문 읽는 중'; closeSheet(); render();
    const p = await importPaper({ ...u, lang: u.lang }, file, text, m => { APP.ui.upProg = m; const el = $('#upprog'); if (el) el.textContent = m; });
    APP.ui.upProg = ''; APP.ui.up = { lang: 'auto', pageStart: '' };
    if (!APP.st.cursor || !APP.papers[APP.st.cursor.pid] || APP.papers[APP.st.cursor.pid].del) { const s = APP.text[p.id].s.find(isLesson); if (s) setCursor(p.id, s.id, 'first'); }
    PREP.kick();
    toast(p.status === 'ready' ? `${APP.text[p.id].s.length}개 문장` : '텍스트를 추출하지 못했습니다');
    go('edit', { editPid: p.id, editPage: 0, editing: null });
  } catch (e) { APP.ui.upProg = ''; console.error(e); toast(e?.message || '원문을 처리하지 못했습니다'); render(); }
}

/* ---------- text review & correction ---------- */
VIEWS.edit = () => {
  const pid = APP.ui.editPid; const p = APP.papers[pid]; const T = APP.text[pid]; if (!p || !T) return VIEWS.library();
  const F = APP.fn[pid] || { notes: [], heads: [], refs: '' }; const per = 40; const pg = APP.ui.editPage || 0; const pages = Math.max(1, Math.ceil(T.s.length / per));
  const cm = p.cover; const mism = cm ? [['저자', p.author, cm.author], ['제목', p.title, cm.title]].filter(([, a, b]) => a && b && !b.toLowerCase().includes(String(a).toLowerCase().slice(0, 12))) : [];
  const learned = EV.list.some(e => e.pid === pid && e.ty === 'interp');
  return `<section class="panel"><button class="btn sm line" data-act="nav" data-v="library">‹ 서재</button>
  <h2>원문 검토</h2><p class="lead">${esc(p.author)} · ${esc(p.title)}</p>
  ${p.kind === 'html' ? `<div class="card"><p class="lab">출처</p><p>${esc(p.journal || 'HTML')}${p.pubinfo ? ' · ' + esc(p.pubinfo) : ''}</p>${p.url ? `<p class="mut sm">${esc(p.url)}</p>` : ''}${p.missing?.length ? `<p class="warnc">빠진 파일: ${p.missing.map(m => esc(m.label)).join(', ')}</p>` : ''}${(p.unplaced || []).length ? `<p class="warnc">본문에 각주 표시가 있지만 내용을 찾지 못한 각주: ${esc(p.unplaced.join(', '))}</p>` : ''}</div>` : ''}
  <div class="card" ${p.kind === 'html' ? 'hidden' : ''}><p class="lab">판본 확인</p>${cm ? `<p>PDF 표지 정보: ${esc(cm.author || '')} · ${esc(cm.title || '')}<br>${esc(cm.source || '')}</p>${mism.length ? `<p class="warnc">입력한 정보와 표지가 다릅니다: ${mism.map(m => esc(m[0])).join(', ')} — 맞는 판본인지 확인하세요.</p>` : '<p class="good">입력한 정보와 표지가 일치합니다.</p>'}` : '<p class="mut">표지 정보 없음</p>'}
  <p class="mut sm">첫 문장: <span lang="${p.lang}">${esc(cleanT(T.s.find(x => !x.x)?.t || ''))}</span> (p.${esc(T.s.find(x => !x.x)?.p ?? '')})</p></div>
  <p>${T.s.length}개 문장 · 본문 ${T.s.filter(x => !x.x && !x.f).length}개 · ${p.kind === 'html' ? `각주 문장 ${T.s.filter(x => !x.x && x.f).length}개 (각주 ${new Set(T.s.filter(x => x.f).map(x => x.f)).size}개)` : `각주 ${F.notes.length}개`} · 제외 ${T.s.filter(x => x.x).length}개 · 그림·표 ${(F.blocks || []).length}개 · 언어 ${esc(LANGS[p.lang]?.name || p.lang)}</p>
  ${p.scanned?.length ? `<div class="card warnbox"><p class="lab">OCR이 필요한 스캔 페이지</p><p>${p.scanned.map(sc => `PDF ${sc.n}쪽(p.${sc.p}) <button class="btn sm" data-act="ocr" data-n="${sc.n}" data-pg="${sc.p}">AI로 판독</button>`).join(' ')}</p><p class="mut sm">판독 결과는 원본과 대조하세요.</p>${liveBox('ocr')}</div>` : ''}
  ${learned ? '' : ''}
  <details><summary>논문 정보 수정</summary><div class="form2">${['author', 'title', 'titleKo', 'year', 'journal', 'vol', 'pages', 'doi', 'pageStart'].map(k => `<label><span>${{ author: '저자', title: '원제', titleKo: '한국어 제목', year: '연도', journal: '학술지', vol: '권호', pages: '페이지', doi: 'DOI', pageStart: '첫 쪽 번호' }[k]}</span><input data-in="pmeta" data-k="${k}" value="${esc(p[k] || '')}"></label>`).join('')}
  <label><span>언어</span><select data-in="pmeta" data-k="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${p.lang === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label></div></details>
  ${p.kind === 'html' ? '' : `<details><summary>머리말·꼬리말로 분리된 줄 (${F.heads.length})</summary><pre class="small">${esc(F.heads.join('\n'))}</pre></details>
  <details><summary>각주 (${F.notes.length})</summary><textarea id="fnbox" rows="8">${esc(F.notes.map(n => `[p.${n.p}] ${n.n} ${n.t}`).join('\n'))}</textarea><button class="btn sm" data-act="saveFn">각주 저장</button></details>`}
  <details><summary>참고문헌</summary><textarea id="refbox" rows="5">${esc(F.refs || '')}</textarea><button class="btn sm" data-act="saveRefs">저장</button></details>
  ${p.kind === 'html' ? '' : `<details><summary>전체 텍스트를 직접 고치고 다시 문장 분리</summary><p class="mut sm">[[p.쪽]] = 쪽 번호, 빈 줄 = 문단</p><textarea id="rawbox" rows="14" lang="${p.lang}">${esc(buildRaw(T.s))}</textarea><button class="btn" data-act="resplit">이 텍스트로 다시 분리</button></details>`}
  </section>
  <section class="panel"><h3>문장 목록</h3><p class="mut sm">문장을 눌러 고치기 · || 로 나누기</p>
  <ol class="slist" start="${pg * per + 1}">${T.s.slice(pg * per, pg * per + per).map((s, k) => { const i = pg * per + k; return `<li class="${s.x ? 'excl' : ''}">${APP.ui.editing === s.id ? `<textarea id="ed-${s.id}" lang="${p.lang}" rows="3">${esc(s.t)}</textarea><div class="row"><button class="btn sm" data-act="edSave" data-i="${i}">저장</button><button class="btn sm line" data-act="edCancel">취소</button></div>` : `<p lang="${p.lang}" data-act="edOpen" data-sid="${s.id}" role="button" tabindex="0">${esc(s.t)}</p>`}
    <div class="srow"><span class="mut sm">${s.f ? `<b>각주 ${esc(s.f)}</b> · ` : ''}${locOf(p, s)}${s.f ? '' : ` · 문단 ${s.a + 1}`}${s.x ? ' · 본문 아님' : ''}</span><button class="btn xs line" data-act="edMerge" data-i="${i}" ${i < T.s.length - 1 ? '' : 'disabled'}>다음과 합치기</button><button class="btn xs line" data-act="edX" data-i="${i}">${s.x ? '본문으로' : '본문 아님'}</button></div></li>`; }).join('')}</ol>
  <div class="row"><button class="btn sm line" data-act="edPage" data-d="-1" ${pg ? '' : 'disabled'}>이전</button><span>${pg + 1}/${pages}</span><button class="btn sm line" data-act="edPage" data-d="1" ${pg < pages - 1 ? '' : 'disabled'}>다음</button></div>
  <div class="row"><button class="btn go" data-act="openPaper" data-p="${pid}">확인 완료 — 강독 시작</button></div></section>`;
};
IN.pmeta = el => { const p = APP.papers[APP.ui.editPid]; p[el.dataset.k] = el.value; p.u = now(); save('papers', p.id, p); };
ACT.edPage = el => { APP.ui.editPage = Math.max(0, (APP.ui.editPage || 0) + Number(el.dataset.d)); APP.ui.editing = null; render(); };
ACT.edOpen = el => { APP.ui.editing = el.dataset.sid; render(); setTimeout(() => $('#ed-' + el.dataset.sid)?.focus(), 30); };
ACT.edCancel = () => { APP.ui.editing = null; render(); };
ACT.edSave = el => {
  const pid = APP.ui.editPid; const T = APP.text[pid]; const i = Number(el.dataset.i); const s = T.s[i]; const v = $('#ed-' + s.id).value;
  const parts = v.split('||').map(z => normLine(z)).filter(Boolean); if (!parts.length) { toast('빈 문장은 저장할 수 없습니다'); return; }
  if (parts[0] !== s.t) delete s.fmt; s.t = parts[0]; const extra = parts.slice(1).map(t => ({ id: 's' + Math.random().toString(36).slice(2, 8), t, p: s.p, a: s.a, ...(s.h != null ? { h: s.h } : {}), ...(s.f ? { f: s.f, fo: s.fo } : {}), ...(s.x ? { x: 1 } : {}) }));
  T.s.splice(i + 1, 0, ...extra); APP.ui.editing = null; saveText(pid); PREP.kick(); render();
};
ACT.edMerge = el => { const pid = APP.ui.editPid; const T = APP.text[pid]; const i = Number(el.dataset.i); const a = T.s[i], b = T.s[i + 1]; if ((a.f || '') !== (b.f || '')) { toast('본문과 각주는 합칠 수 없습니다'); return; } delete a.fmt; a.t = a.t + ' ' + b.t; T.s.splice(i + 1, 1); saveText(pid); PREP.kick(); render(); };
ACT.edX = el => { const pid = APP.ui.editPid; const T = APP.text[pid]; const s = T.s[Number(el.dataset.i)]; if (s.x) delete s.x; else s.x = 1; saveText(pid); render(); };
ACT.saveFn = () => { const pid = APP.ui.editPid; const lines = $('#fnbox').value.split('\n').map(l => l.match(/^\[p\.?\s*(\d+)\]\s*(\S+)\s+(.*)$/)).filter(Boolean); APP.fn[pid].notes = lines.map(m => ({ p: Number(m[1]), n: m[2], t: m[3] })); saveText(pid); toast('각주를 저장했습니다'); };
ACT.saveRefs = () => { const pid = APP.ui.editPid; APP.fn[pid].refs = $('#refbox').value; saveText(pid); toast('저장했습니다'); };
ACT.resplit = async () => {
  const pid = APP.ui.editPid; const p = APP.papers[pid]; const T = APP.text[pid];
  if (!await ask('이 텍스트로 문장을 다시 나눌까요? 내용이 같은 문장은 식별자와 학습 기록을 유지합니다.', '다시 분리')) return;
  const keep = new Map(T.s.map(s => [s.t, s]));
  T.s = parasToSentences(parseText($('#rawbox').value, Number(p.pageStart) || 1), p.lang, keep);
  saveText(pid); PREP.kick(); toast(`${T.s.length}개 문장`); render();
};
ACT.ocr = async el => {
  const pid = APP.ui.editPid; const p = APP.papers[pid]; const n = Number(el.dataset.n), page = Number(el.dataset.pg);
  try {
    const text = await ocrPage(pid, n); if (!text) return;
    const [body, notes] = String(text).split(/---\s*각주\s*---/);
    const T = APP.text[pid]; const add = parasToSentences(parseText(body, page), p.lang).map(s => ({ ...s, ocr: 1 }));
    let at = T.s.findIndex(s => s.p > page); if (at < 0) at = T.s.length;
    T.s.splice(at, 0, ...add);
    if (notes) notes.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => { const m = l.match(/^(\S{1,4})[.)]?\s+(.*)$/); APP.fn[pid].notes.push({ p: page, n: m ? m[1] : '?', t: m ? m[2] : l }); });
    p.scanned = (p.scanned || []).filter(sc => sc.n !== n); saveText(pid); PREP.kick(); toast(`${add.length}개 문장을 추가했습니다. 원본과 대조해 주세요.`); render();
  } catch (e) { toast(e?.message || '판독 실패'); }
};

/* ---------- sync panel ---------- */
function pendingAI() { const done = new Set(EV.list.filter(e => e.ty === 'aires').map(e => e.of)); return EV.list.filter(e => e.ty === 'aireq' && !done.has(e.id)); }
function syncPanel() {
  const s = APP.st.sync || {}; const pend = pendingAI().length; const art = APP.env === 'artifact';
  return `<section class="panel" id="syncp"><h2>${art ? '휴대폰·iPad 앱과 동기화' : '온라인 앱과 동기화'}</h2>
  <div class="table list"><button class="trow" data-act="syncOut"><span>${art ? '휴대폰·iPad 앱으로 보내기 (전체)' : '온라인 앱으로 보내기'}</span><span class="mut sm">${s.lastOut ? fmtDate(s.lastOut) : ''}</span></button>
  <label class="trow file" role="button" tabindex="0"><span>${art ? '휴대폰·iPad 앱 기록 가져오기' : '파일 가져오기'}</span><span class="mut sm">${s.lastIn ? fmtDate(s.lastIn) : ''}</span><input type="file" accept=".json,application/json" data-in="syncIn" hidden></label></div>
  <label class="tog"><input type="checkbox" data-in="syncFull" ${APP.ui.syncFull ? 'checked' : ''}> 전체 다시 보내기</label>
  ${art ? '<p class="mut sm">항목이 크면 서재의 ··· → <b>이 항목 보내기</b>로 하나씩 보내세요. 휴대폰이 큰 파일을 한 번에 읽지 않아도 됩니다.</p>' : ''}
  ${pend && art ? `<div class="row"><button class="btn sm ghost" data-act="runPending">보류된 답변 ${pend}건 AI 평가</button></div>${liveBox('judge')}` : ''}
  ${APP.ui.syncRep ? `<p class="mut sm">${esc(APP.ui.syncRep)}</p>` : ''}</section>`;
}
IN.syncFull = el => { APP.ui.syncFull = el.checked; };
ACT.syncOut = async () => {
  APP.ui.syncRep = ''; const since = APP.ui.syncFull ? 0 : (APP.st.sync?.lastOut || 0);
  for (const p of Object.values(APP.papers)) if (p.status === 'ready' && !p.del) await loadPaperData(p.id);
  flushTime(); const pack = await buildPack({ since });
  const name = `philosophia-${APP.env === 'artifact' ? 'to-ipad' : 'to-online'}-${dayStr()}-${new Date().getHours()}${String(new Date().getMinutes()).padStart(2, '0')}.json`;
  const ok = await deliverFile(name, JSON.stringify(pack));
  if (ok) { APP.st.sync = { ...(APP.st.sync || {}), lastOut: pack.made }; saveState(); render(); }
};
IN.syncIn = async el => {
  const file = el.files?.[0]; el.value = ''; if (!file) return;
  try {
    const pack = JSON.parse(await readFile(file));
    const rep = await mergePack(pack); await flushAndWait(); await reloadLibraries();
    APP.st.sync = { ...(APP.st.sync || {}), lastIn: now() }; saveState();
    const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    APP.ui.syncRep = `합침: 자료 ${sum(rep.added)}개 추가 · ${sum(rep.updated)}개 갱신 · 기록 ${rep.events}건 추가 · 중복 ${rep.dupEvents}건 건너뜀`;
    if (APP.env === 'pwa' && navigator.storage?.persist) navigator.storage.persist().then(p => APP.persisted = p).catch(() => {});
    if (APP.env === 'artifact') PREP.kick();
    render(); toast('합치기 완료');
  } catch (e) { console.error(e); toast(e?.message || '파일을 읽지 못했습니다'); }
};
async function flushAndWait() { flushWrites(); for (let i = 0; i < 600 && writesPending(); i++) { await sleep(100); flushWrites(); } }
ACT.runPending = async () => {
  const list = pendingAI().slice(0, 10);
  for (const r of list) {
    const p = APP.papers[r.pid]; if (!p) { addEvent('aires', { of: r.id, pid: r.pid, sid: r.sid, res: { ok: 'skip', miss: '논문 없음' } }); continue; }
    await loadPaperData(p.id); const T = APP.text[p.id]; const s = T.s[T.idx.get(r.sid)]; if (!s) continue; const m = APP.mat[p.id + '_' + s.id];
    let material = cleanT(s.t), ref = m?.T?.trans?.natural, ans = '';
    const src = EV.list.find(e => e.id === r.of);
    if (r.kind === 'interp' || r.kind === 're') ans = src?.text || '';
    else if (r.kind === 'phil') { ans = (sidEvents(r.sid, 'phil').pop() || {}).text || ''; ref = m?.P?.says; }
    else if (r.kind === 'apply') { material = r.item; ref = ''; ans = r.text; }
    if (!ans) { addEvent('aires', { of: r.id, pid: r.pid, sid: r.sid, res: { ok: 'skip' } }); continue; }
    const j = await aiJudge({ interp: '최초 해석', re: '재해석', phil: '철학적 의미 설명', apply: '새 예문 해석' }[r.kind] || r.kind, material, ref, ans);
    if (!j) break;
    addEvent('aires', { of: r.id, pid: r.pid, sid: r.sid, kind: r.kind, res: j, ans });
  }
  showAIResults();
};
function showAIResults() {
  const res = EV.list.filter(e => e.ty === 'aires' && e.res?.ok !== 'skip').slice(-10).reverse();
  sheet(`<h3>보류했던 답변의 AI 평가</h3>${res.map(r => { const s = APP.text[r.pid]?.s[APP.text[r.pid].idx.get(r.sid)]; return `<div class="card"><p class="lab">${esc({ interp: '최초 해석', re: '재해석', phil: '철학적 설명', apply: '새 예문' }[r.kind] || '')} · ${r.res.ok === 'yes' ? '맞음' : r.res.ok === 'partial' ? '부분적으로 맞음' : '보완 필요'}</p>${s ? `<p class="mut sm" lang="${APP.papers[r.pid]?.lang}">${esc(cleanT(s.t))}</p>` : ''}<p>내 답: ${esc(r.ans || '')}</p>${r.res.good ? `<p><b>잘한 점</b> ${esc(r.res.good)}</p>` : ''}${r.res.miss ? `<p><b>부족한 점</b> ${esc(r.res.miss)}</p>` : ''}${r.res.fix ? `<p class="mut">${esc(r.res.fix)}</p>` : ''}</div>`; }).join('') || '<p class="mut">결과 없음</p>'}`, { wide: true });
}

/* ---------- learning record ---------- */
function statsPanel() {
  const papers = Object.values(APP.papers).filter(p => !p.del);
  const doneEv = EV.list.filter(e => e.ty === 'done'); const doneSet = new Set(doneEv.map(e => e.sid));
  const completed = papers.filter(p => { const st = paperStats(p); return st && st.n && st.learned === st.n; }).length;
  const vk = Object.keys(APP.lex).filter(k => evOf(k)); const gk = gramKeysUnique().filter(k => evOf(k));
  const was = ks => ks.filter(k => knowledge(k).firstBad).length; const now_ = ks => ks.filter(k => knowledge(k).firstBad && isSolid(knowledge(k))).length;
  const secs = EV.list.filter(e => e.ty === 'time').reduce((a, e) => a + (e.sec || 0), 0) + TIME.acc;
  const today = EV.list.filter(e => e.ty === 'time' && e.day === dayStr()).reduce((a, e) => a + (e.sec || 0), 0) + TIME.acc;
  const errs = {}; EV.list.forEach(e => { if ((e.ty === 'err' && e.certain) || (e.ty === 'ans' && e.ok === false && e.etype)) errs[e.etype || 'other'] = (errs[e.etype || 'other'] || 0) + 1; });
  const ERRN = { word: '단어 뜻', pos: '품사', infl: '활용형', grammar: '문법 적용', 'subj-verb': '주어·동사', 'obj-comp': '목적어·보어', modifier: '수식 관계', conj: '접속 관계', clause: '주절·종속절', logic: '논리 관계', term: '철학 용어', reinterp: '재해석에 남은 오류', spell: '철자', form: '활용형(받아쓰기)', del: '못 들은 단어', wrong: '잘못 들은 단어', other: '기타' };
  const topErr = Object.entries(errs).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const dict = EV.list.filter(e => e.ty === 'dict');
  const revs = EV.list.filter(e => e.ty === 'ans' && e.ctx === 'review' && e.t > now() - 7 * DAY); const revOk = revs.filter(e => e.ok).length;
  // less help over time: help per finished sentence, first 10 vs last 10
  const helpOf = e => (e.help?.hints || 0) + (e.help?.taught || 0) + (e.help?.unk || 0) + (e.help?.early ? 3 : 0);
  const sorted = doneEv.slice().sort((a, b) => a.t - b.t); const avg = a => a.length ? (a.reduce((s, e) => s + helpOf(e), 0) / a.length).toFixed(1) : '—';
  const byLang = {}; papers.forEach(p => { const L = byLang[p.lang] || (byLang[p.lang] = { s: 0, v: 0, g: 0 }); L.s += doneEv.filter(e => e.pid === p.id).length; });
  vk.forEach(k => { const l = k.split(':')[1]; (byLang[l] ||= { s: 0, v: 0, g: 0 }).v++; }); gk.forEach(k => { const l = k.split(':')[1]; (byLang[l] ||= { s: 0, v: 0, g: 0 }).g++; });
  const streak = (() => { const days = new Set(EV.list.filter(e => ['done', 'ans', 'time'].includes(e.ty)).map(e => dayStr(e.t))); let n = 0, t = now(); if (!days.has(dayStr(t))) t -= DAY; while (days.has(dayStr(t))) { n++; t -= DAY; } return n; })();
  const tile = (n, l, sub = '') => `<div class="stat"><b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  return `<section class="sec"><h2>학습 기록</h2>
  <div class="stats">${tile(papers.length, '등록한 논문', `완독 ${completed}`)}${tile(doneSet.size, '학습 완료 문장')}${tile(`${now_(vk)}<em>/${was(vk)}</em>`, '몰랐던 단어 중 독립적으로 아는 것', `기록된 단어 ${vk.length}`)}${tile(`${now_(gk)}<em>/${was(gk)}</em>`, '몰랐던 문법 중 독립적으로 적용', `기록된 문법 ${gk.length}`)}${tile(fmtDur(today), '오늘 학습', `누적 ${fmtDur(secs)}`)}${tile(streak, '연속 학습 일수')}</div>
  <div class="grid2">
    <div class="panel"><h3>문장당 받은 도움</h3><p>처음 10문장 <b>${avg(sorted.slice(0, 10))}</b> → 최근 10문장 <b>${avg(sorted.slice(-10))}</b></p></div>
    <div class="panel"><h3>반복되는 오류</h3>${topErr.length ? `<ul>${topErr.map(([k, n]) => `<li>${esc(ERRN[k] || k)} <b>${n}</b></li>`).join('')}</ul>` : '<p class="mut">아직 없음</p>'}</div>
    <div class="panel"><h3>복습</h3><p>지난 7일 ${revs.length}문제 · 맞음 ${revOk}</p><p>받아쓰기 ${dict.length}회${dict.length ? ` · 최근 빠짐 ${dict[dict.length - 1].res.cnt.miss}, 잘못 들음 ${dict[dict.length - 1].res.cnt.wrong}` : ''}</p></div>
    <div class="panel"><h3>언어별</h3>${Object.entries(byLang).map(([l, v]) => `<p>${esc(LANGS[l]?.name || l)} · 문장 ${v.s} · 단어 ${v.v} · 문법 ${v.g}</p>`).join('') || '<p class="mut">아직 없음</p>'}</div>
  </div></section>`;
}

/* ---------- review ---------- */
const RV = { q: [], i: 0, st: null, mode: 'today' };
VIEWS.review = () => {
  const tabs = [['today', '오늘의 복습'], ['vocab', '단어장'], ['gram', '문법장'], ['sent', '문장'], ['apply', '응용 문제']];
  const m = APP.ui.rtab || 'today';
  return `<nav class="subtabs scroll">${tabs.map(([k, n]) => `<button class="${m === k ? 'on' : ''}" data-act="rtab" data-k="${k}">${n}</button>`).join('')}</nav>
  ${({ today: rToday, vocab: rVocab, gram: rGram, sent: rSent, apply: rApply })[m]()}`;
};
ACT.rtab = el => { APP.ui.rtab = el.dataset.k; stopSpeech(); render(); };
ACT.startReview = () => { RV.q = todayQueue().items; RV.i = 0; RV.st = null; RV.ctx = 'review'; APP.ui.rtab = 'today'; go('review'); };
function rToday() {
  if (!RV.q.length || RV.i >= RV.q.length) {
    const tq = todayQueue();
    const finished = RV.q.length && RV.i >= RV.q.length;
    return `<section class="panel"><h2>${finished ? '오늘의 복습 끝' : '오늘의 복습'}</h2>
    <p>${tq.items.length ? `지금 복습할 항목 ${tq.items.length}개 (약 ${tq.minutes || 1}분).${tq.total > tq.items.length ? ` 밀린 항목 ${tq.total}개 중 중요한 것부터 골랐습니다. 나머지는 다음 날로 나눠 배분합니다.` : ''}` : '지금 복습할 항목이 없습니다.'}</p>
    
    <div class="row">${tq.items.length ? `<button class="btn go" data-act="startReview">복습 시작</button>` : ''}<button class="btn line" data-act="nav" data-v="read">강독으로</button></div></section>`;
  }
  const it = RV.q[RV.i];
  return `<section class="panel rcard"><div class="rtop"><span class="mut">${RV.i + 1}/${RV.q.length}</span>${bar(RV.i, RV.q.length)}<button class="btn xs line" data-act="rvSkip">건너뛰기</button></div>${reviewCard(it)}</section>`;
}
ACT.rvSkip = () => { RV.i++; RV.st = null; stopSpeech(); render(); };
function modeHistory(key) { const h = {}; (evOf(key) || []).forEach(e => { if (e.mode) h[e.mode] = e.t; }); return h; }
function chooseMode(key, modes) { const h = modeHistory(key); return modes.slice().sort((a, b) => (h[a] || 0) - (h[b] || 0))[0]; }
function sentOf(key) { const [, pid, sid] = key.split(':'); const T = APP.text[pid]; if (!T) return null; const s = T.s[T.idx.get(sid)]; return s ? { p: APP.papers[pid], s, m: APP.mat[pid + '_' + sid] } : null; }
function vModes(L, dim) {
  if (dim === 'listening') return ['listen'];
  const m = ['mean', 'spell', 'ctx'];
  if ((L.senses || []).some(s => s.form && s.form.toLowerCase() !== L.lemma.toLowerCase())) m.push('lemma');
  if ((L.forms || []).length >= 2) m.push('form');
  if (new Set((L.senses || []).map(s => s.m)).size >= 2) m.push('poly');
  if (L.term) m.push('term');
  return m;
}
function reviewCard(it) {
  if (!RV.st || RV.st.key !== it.key || RV.st.dim !== it.dim) {
    RV.st = { key: it.key, dim: it.dim, mode: null, res: null, text: '' };
    if (it.type === 'v') { const L = APP.lex[it.key]; RV.st.mode = L ? chooseMode(it.key, vModes(L, it.dim)) : 'skip'; }
    else if (it.type === 'g') { const g = APP.gram[it.key]; const ms = ['explain']; if (g?.drills?.length) ms.push('drill'); if (g?.check?.length) ms.push('check'); if (applyFor(it.key)) ms.push('apply'); RV.st.mode = chooseMode(it.key, ms); RV.st.pickI = Math.floor(Math.random() * 99); }
    else { const so = sentOf(it.key); if (!so) { const [, pid] = it.key.split(':'); if (APP.papers[pid]) loadPaperData(pid).then(rerender); return '<p class="mut">불러오는 중…</p>'; } const ms = ['retrans']; if (so.m?.G?.struct?.subj) ms.push('struct'); if (so.m?.P) ms.push('phil'); if (APP.st.settings.dictRev) ms.push('dict'); RV.st.mode = chooseMode(it.key, ms); }
  }
  const S = RV.st; const k = knowledge(it.key, it.dim);
  const head = `<p class="mut sm">${it.type === 'v' ? '단어' : it.type === 'g' ? '문법' : '문장'} · ${kLabel(k.st)}${k.wrong ? ` · 틀린 적 ${k.wrong}회` : ''}${Object.keys(k.errs || {}).length ? ` · 반복 오류: ${Object.entries(k.errs).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([e]) => esc(e)).join(', ')}` : ''}</p>`;
  return head + (it.type === 'v' ? rvVocab(it, S) : it.type === 'g' ? rvGram(it, S) : rvSent(it, S));
}
function gradeBtns(auto) {
  return `<div class="grades"><p class="lab">${auto != null ? '결과를 확인했으면 다음으로' : '얼마나 떠올렸나요?'}</p>${auto != null ? `<button class="btn" data-act="grade" data-g="${auto}">다음</button>${auto > 0 ? '<button class="btn xs line" data-act="grade" data-g="1">사실 어렵게 맞혔다</button>' : ''}` : `<button class="btn warn" data-act="grade" data-g="0">못 떠올림</button><button class="btn ghost" data-act="grade" data-g="1">힌트·어렵게</button><button class="btn" data-act="grade" data-g="2">떠올림</button><button class="btn ghost" data-act="grade" data-g="3">쉬움</button>`}</div>`;
}
ACT.grade = el => {
  const it = RV.q[RV.i]; const S = RV.st; const g = Number(el.dataset.g);
  const so = it.type === 's' ? sentOf(it.key) : null;
  addEvent('ans', { keys: S.keys || [it.key], ok: g > 0, g, hint: g === 1, ctx: RV.ctx || 'review', mode: S.mode, dim: it.dim, self: S.self !== false && !S.ai, src: S.ai ? 'ai' : undefined, text: S.text || undefined, item: S.item, pid: so?.p.id, sid: so?.s.id });
  if (RV.ctx === 'apply' && APP.ui.ap) { APP.ui.ap.i++; APP.ui.ap.used++; RV.i = 0; RV.st = null; stopSpeech(); render(); return; }
  RV.i++; RV.st = null; stopSpeech(); render(); window.scrollTo(0, 0);
};
IN.rvText = el => { RV.st.text = el.value; };
const rvInput = (ph, lang) => `<textarea id="rvtext" data-in="rvText" placeholder="${esc(ph)}" ${lang ? `lang="${lang}" autocapitalize="off" autocorrect="off" spellcheck="false"` : ''}>${esc(RV.st.text || '')}</textarea>`;
ACT.rvReveal = () => { if (!RV.st.text?.trim() && !RV.st.allowEmpty) { toast('먼저 떠올린 답을 써 보세요(모르면 "모르겠다"라도)'); RV.st.allowEmpty = true; return; } RV.st.res = { shown: true }; render(); };
function rvVocab(it, S) {
  const L = APP.lex[it.key]; if (!L) return `<p class="mut">단어 자료가 없습니다.</p>${gradeBtns(0)}`;
  const lang = L.lang; const sense = pick((L.senses || []).filter(Boolean)) || {};
  const mc = (q) => { askQ('rv', q, (ok, pk) => { S.res = { ok, pick: pk }; render(); }); return qHTML('rv', q, S.res) + (S.res ? `${lexMini(L)}${gradeBtns(S.res.ok ? 2 : 0)}` : ''); };
  switch (S.mode) {
    case 'mean': return `<h3 lang="${lang}" class="big">${esc(L.lemma)} ${mini(L.lemma, lang)}</h3><p class="lab">이 단어의 뜻을 떠올려 쓰세요</p>${rvInput('뜻')}${S.res ? `${lexMini(L)}${gradeBtns()}` : `<button class="btn" data-act="rvReveal">확인</button>`}`;
    case 'spell': { const ok = S.res && norm(S.text) === norm(L.lemma); return `<p class="lab">뜻을 보고 ${esc(LANGS[lang].name)} 단어를 쓰세요</p><p class="big">${esc(L.basic)}</p><p class="mut sm">${esc(L.pos || '')}</p>${rvInput('단어', lang)}${S.res ? `<div class="fb ${ok ? 'good' : 'bad'}"><b>${ok ? '맞았습니다' : '정답'}</b> <span lang="${lang}">${esc(L.lemma)}</span> ${mini(L.lemma, lang)}${!ok && S.text ? renderDiff(diffWords(L.lemma, S.text)) : ''}</div>${gradeBtns(ok ? 2 : 0)}` : `<button class="btn" data-act="rvSpell">확인</button>`}`; }
    case 'ctx': { if (!sense.sent) { S.mode = 'mean'; return rvVocab(it, S); } const others = shuffle(Object.values(APP.lex).filter(o => o.lang === lang && o.key !== L.key && o.basic)).slice(0, 3).map(o => o.basic); if (others.length < 2) { S.mode = 'mean'; return rvVocab(it, S); } S.q = S.q || (() => { const o = shuffle([sense.m, ...others]); return { q: `이 문장에서 '${sense.form}'의 뜻은?\n${sense.sent}`, options: o, answer: o.indexOf(sense.m), explain: `${sense.form}: ${sense.m}` }; })(); return mc(S.q); }
    case 'lemma': { const s2 = (L.senses || []).find(s => s.form && s.form.toLowerCase() !== L.lemma.toLowerCase()); const ok = S.res && norm(S.text) === norm(L.lemma); return `<p class="lab">다음 활용형의 사전형(원형)을 쓰세요</p><p class="big" lang="${lang}">${esc(s2.form)}</p>${rvInput('원형', lang)}${S.res ? `<div class="fb ${ok ? 'good' : 'bad'}"><b>${ok ? '맞았습니다' : '정답'}</b> <span lang="${lang}">${esc(L.lemma)}</span></div>${gradeBtns(ok ? 2 : 0)}` : `<button class="btn" data-act="rvSpell" data-t="lemma">확인</button>`}`; }
    case 'form': { S.q = S.q || (() => { const target = sense.form || L.forms[0]; const o = shuffle([...new Set([target, ...L.forms])]).slice(0, 4); if (!o.includes(target)) o[0] = target; const sent = sense.sent ? sense.sent.replace(new RegExp('\\b' + target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'), '____') : `(${L.basic}) ____`; return { q: `빈칸에 알맞은 형태는?\n${sent}`, options: o, answer: o.indexOf(target), explain: `${target} (원형 ${L.lemma})` }; })(); return mc(S.q); }
    case 'poly': { const ms = [...new Set((L.senses || []).map(s => s.m))]; S.q = S.q || (() => { const o = shuffle(ms).slice(0, 4); if (!o.includes(sense.m)) o[0] = sense.m; return { q: `'${L.lemma}'는 여러 뜻으로 쓰였습니다. 이 문장에서는?\n${sense.sent}`, options: o, answer: o.indexOf(sense.m), explain: sense.m }; })(); return mc(S.q); }
    case 'term': { S.q = S.q || (() => { const o = shuffle([L.term, L.basic]); return { q: `'${L.lemma}'의 철학적 전문용어로서의 의미는?`, options: o, answer: o.indexOf(L.term), explain: `일반적 의미: ${L.basic} / 철학적 의미: ${L.term}` }; })(); return mc(S.q); }
    case 'listen': { const ok = S.res && norm(S.text) === norm(L.lemma); return `<p class="lab">들려주는 단어를 쓰세요 (버튼을 눌러 들으세요)</p><button class="btn ghost" data-act="say" data-t="${esc(L.lemma)}" data-l="${lang}">▶ 듣기</button>${rvInput('들은 단어', lang)}${S.res ? `<div class="fb ${ok ? 'good' : 'bad'}"><b>${ok ? '맞았습니다' : '정답'}</b> <span lang="${lang}">${esc(L.lemma)}</span> — ${esc(L.basic)}</div>${gradeBtns(ok ? 2 : 0)}` : `<button class="btn" data-act="rvSpell">확인</button>`}`; }
  }
  return gradeBtns(0);
}
const norm = s => String(s || '').trim().toLowerCase().replace(/[’]/g, "'").replace(/[.!?,;:]+$/, '');
ACT.rvSpell = () => { if (!RV.st.text?.trim()) { toast('답을 써 보세요'); return; } RV.st.res = { shown: true }; RV.st.self = false; render(); };
function lexMini(L) { return `<div class="card"><p><b lang="${L.lang}">${esc(L.lemma)}</b> ${mini(L.lemma, L.lang)} <span class="mut">${esc(L.pos || '')}</span> — ${esc(L.basic || '')}</p>${L.term ? `<p class="mut sm">철학 용어: ${esc(L.term)}</p>` : ''}${(L.senses || []).slice(-2).map(s => `<p class="mut sm" lang="${L.lang}">${esc(s.sent)}</p><p class="mut sm">→ ${esc(s.m)}</p>`).join('')}</div>`; }
function applyFor(key) { for (const m of Object.values(APP.mat)) for (const a of m.X?.apply || []) if ((a.keys || []).includes(key)) return { a, m }; return null; }
function rvGram(it, S) {
  const g = APP.gram[it.key]; if (!g) return `<p class="mut">수업 자료가 없습니다.</p>${gradeBtns(0)}`;
  const lang = g.lang;
  if (S.mode === 'explain') return `<h3>${esc(g.name)}</h3><p class="lab">이 문법이 무엇이고 왜 쓰이는지 자기 말로 설명하세요</p>${rvInput('설명')}${S.res ? `<div class="card"><p class="lab">참고 설명</p><p>${esc(g.def)}</p><p class="mut">${esc(g.how)}</p>${(g.ex || []).slice(0, 1).map(e => `<p lang="${lang}"><b>${esc(e.t)}</b> ${mini(e.t, lang)} ${esc(e.ko)}</p>`).join('')}</div>${S.ai ? aiBox(S.ai) : ONLINE_AI() ? `<button class="btn sm ghost" data-act="rvAI" data-k="explain">AI 평가</button>${liveBox('judge')}` : ''}${gradeBtns(S.ai ? (S.ai.ok === 'yes' ? 2 : S.ai.ok === 'partial' ? 1 : 0) : null)}` : `<button class="btn" data-act="rvReveal">확인</button>`}`;
  if (S.mode === 'check') { const q = g.check[S.pickI % g.check.length]; askQ('rvg', q, (ok) => { S.res = { ok }; render(); }); return `<h3>${esc(g.name)}</h3>${qHTML('rvg', q, S.res)}${S.res ? gradeBtns(S.res.ok ? 2 : 0) : ''}`; }
  if (S.mode === 'drill') {
    const d = g.drills[S.pickI % g.drills.length]; const T = { blank: '빈칸 채우기', error: '문법 오류 찾기', transform: '문장 형태 바꾸기', interp: '새 예문 해석', find: '찾기' }[d.type] || '연습';
    const ok = S.res && [d.answer, ...(d.accept || [])].some(a => norm(a) === norm(S.text));
    return `<h3>${esc(g.name)} · ${T}</h3><p class="big" lang="${lang}">${esc(d.q)}</p>${rvInput('답', d.type === 'interp' ? '' : lang)}${S.res ? `<div class="fb ${ok ? 'good' : ''}"><p><b>참고 답</b> <span lang="${lang}">${esc(d.answer)}</span></p><p class="mut">${esc(d.explain || '')}</p></div>${ok ? gradeBtns(2) : gradeBtns()}` : `<button class="btn" data-act="rvSpell">확인</button>`}`;
  }
  if (S.mode === 'apply') { const a = applyFor(it.key)?.a; if (a) { S.keys = [...new Set([it.key, ...(a.keys || [])])]; S.item = a.t; } return rvApplyCard(a, S); }
  return gradeBtns(0);
}
function rvApplyCard(a, S) {
  if (!a) return `<p class="mut">응용 예문이 없습니다.</p>${gradeBtns(0)}`;
  const lang = a.t && APP.lex[(a.keys || []).find(k => k.startsWith('v:'))]?.lang || (a.keys?.[0] || 'g:en').split(':')[1];
  return `<p class="lab">처음 보는 예문입니다. 해석해 보세요</p><p class="big" lang="${lang}">${esc(a.t)} ${mini(a.t, lang)}</p>${(a.gloss || []).length ? `<p class="mut sm">도움말: ${a.gloss.map(g => `<span lang="${lang}">${esc(g.w)}</span>=${esc(g.m)}`).join(', ')}</p>` : ''}${rvInput('해석')}${S.res ? `<div class="card"><p class="lab">참고 번역</p><p>${esc(a.ko)}</p>${(a.points || []).length ? `<p class="mut sm">확인할 점: ${esc(a.points.join(' / '))}</p>` : ''}</div>${S.ai ? aiBox(S.ai) : ONLINE_AI() ? `<button class="btn sm ghost" data-act="rvAI" data-k="apply">AI 평가</button>${liveBox('judge')}` : ''}${gradeBtns(S.ai ? (S.ai.ok === 'yes' ? 2 : S.ai.ok === 'partial' ? 1 : 0) : null)}` : `<button class="btn" data-act="rvReveal">확인</button>`}`;
}
function aiBox(j) { return `<div class="card"><p class="lab">AI 평가 · ${j.ok === 'yes' ? '맞음' : j.ok === 'partial' ? '부분적으로 맞음' : '보완 필요'}</p>${j.good ? `<p>${esc(j.good)}</p>` : ''}${j.miss ? `<p class="mut">${esc(j.miss)}</p>` : ''}${j.own ? `<p class="mut">나의 해석·비판: ${esc(j.own)}</p>` : ''}</div>`; }
ACT.rvAI = async el => {
  const it = RV.q[RV.i]; const S = RV.st; let j = null;
  if (it.type === 'g' && S.mode === 'explain') { const g = APP.gram[it.key]; j = await aiJudge('문법 개념 설명', g.name, g.def + ' ' + g.how, S.text); }
  else if (S.mode === 'apply' || el.dataset.k === 'apply') { let a = null; if (S.item) for (const m of Object.values(APP.mat)) for (const z of m.X?.apply || []) if (z.t === S.item) a = z; a = a || applyFor(it.key)?.a; j = a && await aiJudge('새 예문 해석', a.t, a.ko, S.text); }
  else if (it.type === 's') { const so = sentOf(it.key); j = S.mode === 'phil' ? await aiJudge('문장의 철학적 의미 설명', cleanT(so.s.t), so.m?.P?.says, S.text) : await aiJudge('문장 재해석', cleanT(so.s.t), so.m?.T?.trans?.natural, S.text); }
  if (j) { S.ai = j; render(); }
};
function rvSent(it, S) {
  const so = sentOf(it.key); const { p, s, m } = so; const lang = p.lang;
  const prevI = EV.list.filter(e => e.sid === s.id && e.ty === 'interp').map(e => e.text).filter(Boolean);
  const reviewI = EV.list.filter(e => e.sid === s.id && e.ty === 'ans' && e.ctx === 'review' && e.mode === 'retrans' && e.text).map(e => e.text);
  const sent = `<p class="orig big" lang="${lang}">${esc(cleanT(s.t))}</p><p class="mut sm">${esc([p.author, p.title, 'p.' + s.p].filter(Boolean).join(' · '))}</p>`;
  const audio = `<div class="audiobar"><button class="btn sm ghost" data-act="say" data-t="${esc(cleanT(s.t))}" data-l="${lang}">▶ 듣기</button><button class="btn sm ghost" data-act="say" data-t="${esc(cleanT(s.t))}" data-l="${lang}" data-r="0.6">느리게</button></div>`;
  if (S.mode === 'retrans') return `<p class="lab">도움 없이 다시 해석하세요</p>${sent}${audio}${rvInput('해석')}${S.res ? `<div class="cmp"><div class="card"><p class="lab">처음 학습 때 해석</p><p>${esc(prevI[0] || '(없음)')}</p></div><div class="card"><p class="lab">지난 복습 때</p><p>${esc(reviewI[reviewI.length - 1] || '(없음)')}</p></div></div><div class="card"><p class="lab">기준 번역</p><p>${esc(m?.T?.trans?.natural || '')}</p><p class="mut sm">직역: ${esc(m?.T?.trans?.literal || '')}</p></div>${(m?.T?.points || []).length ? `<p class="mut sm">확인할 의미: ${m.T.points.map(x => esc(x.meaning)).join(' / ')}</p>` : ''}${S.ai ? aiBox(S.ai) : ONLINE_AI() ? `<button class="btn sm ghost" data-act="rvAI">AI 평가</button>${liveBox('judge')}` : ''}${gradeBtns(S.ai ? (S.ai.ok === 'yes' ? 2 : S.ai.ok === 'partial' ? 1 : 0) : null)}` : `<button class="btn" data-act="rvReveal">확인</button>`}`;
  if (S.mode === 'phil') return `<p class="lab">이 문장의 철학적 의미와 논증상 역할을 설명하세요</p>${sent}${rvInput('설명')}${S.res ? `<div class="card author"><p class="lab">저자가 말하는 것 (AI 해설)</p><p>${esc(m.P.says)}</p><p class="mut sm">역할: ${esc(m.P.role)}</p></div>${S.ai ? aiBox(S.ai) : ONLINE_AI() ? `<button class="btn sm ghost" data-act="rvAI">AI 평가</button>${liveBox('judge')}` : ''}${gradeBtns(S.ai ? (S.ai.ok === 'yes' ? 2 : S.ai.ok === 'partial' ? 1 : 0) : null)}` : `<button class="btn" data-act="rvReveal">확인</button>`}`;
  if (S.mode === 'struct') {
    const St = m.G.struct; if (!APP.ui.pick && !S.res) APP.ui.pick = { sel: [], rv: true };
    const marks = S.res ? new Set([...(St.subj || []), ...(St.verb || [])].map(Number)) : new Set(APP.ui.pick?.sel || []);
    return `<p class="lab">주절의 주어와 동사를 모두 눌러 표시하세요</p><p class="orig big" lang="${lang}">${toks(s.t).map(t => t.k === 'w' ? `<span class="w ${marks.has(t.i) ? (S.res ? ((St.subj || []).map(Number).includes(t.i) ? 'm-subj' : 'm-verb') : 'm-pick') : ''}" data-act="rvTok" data-i="${t.i}" role="button" tabindex="0">${esc(t.v)}</span>` : t.k === 'p' ? esc(t.v) : '').join('')}</p>${S.res ? `<div class="fb ${S.res.ok ? 'good' : 'bad'}"><b>${S.res.ok ? '정확합니다' : '정답이 표시되었습니다'}</b> 핵심 골격: <span lang="${lang}">${esc(St.core)}</span> — ${esc(St.coreKo || '')}</div>${gradeBtns(S.res.ok ? 2 : 0)}` : `<button class="btn" data-act="rvStruct">확인</button>`}`;
  }
  if (S.mode === 'dict') { const r = S.res && diffWords(s.t, S.text); return `<p class="lab">듣고 받아쓰세요 (원문은 가려져 있습니다)</p>${audio}${rvInput('들은 문장', lang)}${S.res ? `${renderDiff(r)}${gradeBtns(r.cnt.miss + r.cnt.wrong + r.cnt.spell + r.cnt.form + r.cnt.order === 0 ? 2 : r.cnt.miss + r.cnt.wrong <= 2 ? 1 : 0)}` : `<button class="btn" data-act="rvSpell">비교</button>`}`; }
  return gradeBtns(0);
}
ACT.rvTok = el => { if (RV.st?.res) return; const i = Number(el.dataset.i); const s = new Set(APP.ui.pick?.sel || []); s.has(i) ? s.delete(i) : s.add(i); APP.ui.pick = { sel: [...s], rv: true }; render(); };
ACT.rvStruct = () => { const it = RV.q[RV.i]; const so = sentOf(it.key); const St = so.m.G.struct; const want = new Set([...(St.subj || []), ...(St.verb || [])].map(Number)); const sel = new Set(APP.ui.pick?.sel || []); RV.st.res = { ok: sel.size === want.size && [...want].every(z => sel.has(z)) }; RV.st.self = false; APP.ui.pick = null; render(); };

/* books */
function rVocab() {
  const f = APP.ui.vf || (APP.ui.vf = { lang: '', q: '', term: false, sort: 'recent' });
  let list = Object.values(APP.lex).filter(L => evOf(L.key) || (L.senses || []).length);
  if (f.lang) list = list.filter(L => L.lang === f.lang); if (f.term) list = list.filter(L => L.term);
  if (f.q) { const q = f.q.toLowerCase(); list = list.filter(L => L.lemma.toLowerCase().includes(q) || (L.basic || '').includes(f.q)); }
  const K = L => knowledge(L.key, 'meaning');
  list.sort(f.sort === 'wrong' ? (a, b) => K(b).wrong - K(a).wrong : f.sort === 'freq' ? (a, b) => (b.senses?.length || 0) - (a.senses?.length || 0) : f.sort === 'abc' ? (a, b) => a.lemma.localeCompare(b.lemma) : (a, b) => (K(b).lastT || b.u || 0) - (K(a).lastT || a.u || 0));
  return `<section class="panel"><h2>단어장</h2>
  <div class="filters"><input placeholder="검색" data-in="vf" data-k="q" value="${esc(f.q)}"><select data-in="vf" data-k="lang"><option value="">모든 언어</option>${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${f.lang === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select><select data-in="vf" data-k="sort">${[['recent', '최근'], ['freq', '등장 많은 순'], ['wrong', '많이 틀린 순'], ['abc', '알파벳']].map(([k, v]) => `<option value="${k}" ${f.sort === k ? 'selected' : ''}>${v}</option>`).join('')}</select><label class="tog"><input type="checkbox" data-in="vf" data-k="term" ${f.term ? 'checked' : ''}> 철학 용어만</label></div>
  <p class="mut sm">${list.length}개</p>
  <div class="table">${list.slice(0, 300).map(L => { const k = K(L); return `<button class="trow" data-act="lexOpen" data-k="${esc(L.key)}"><b lang="${L.lang}">${esc(L.lemma)}</b><span>${esc(L.basic || '')}</span><span class="mut sm">${esc(L.pos || '')}${L.term ? ' · 철학 용어' : ''} · 등장 ${L.senses?.length || 0}</span><span class="tag st-${k.st}">${kLabel(k.st)}</span><span class="mut sm">${k.srs ? '복습 ' + fmtDate(k.srs.due) : ''}</span></button>`; }).join('')}</div>${list.length > 300 ? '<p class="mut">검색으로 좁혀 보세요(300개까지 표시)</p>' : ''}</section>`;
}
IN.vf = el => { APP.ui.vf[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; clearTimeout(IN.vf.t); IN.vf.t = setTimeout(render, el.tagName === 'INPUT' && el.type !== 'checkbox' ? 300 : 0); };
ACT.lexOpen = el => { const key = el.dataset.k; const L = APP.lex[key]; const k = knowledge(key, 'meaning'); const ev = (evOf(key) || []).filter(e => e.ty === 'ans'); sheet(lexCard(key, { lang: L.lang }) + `<div class="card"><p class="lab">기록</p><p>처음 학습 ${fmtDate((evOf(key) || [])[0]?.t)} · 마지막 복습 ${fmtDate(k.srs?.last)} · 다음 복습 ${fmtDate(k.srs?.due)}</p><p>정답 ${ev.filter(e => e.ok).length} · 오답 ${ev.filter(e => e.ok === false).length}${Object.keys(k.errs).length ? ' · 반복 오류: ' + Object.entries(k.errs).map(([e, n]) => esc(e) + ' ' + n).join(', ') : ''}</p></div>`, { wide: true }); };
function rGram() {
  const f = APP.ui.gf || (APP.ui.gf = { lang: '' });
  let list = gramKeysUnique().map(k => APP.gram[k]); if (f.lang) list = list.filter(g => g.lang === f.lang);
  const lv = {}; list.forEach(g => (lv[g.level || 3] ||= []).push(g));
  return `<section class="panel"><h2>문법장</h2>
  <div class="filters"><select data-in="gf" data-k="lang"><option value="">모든 언어</option>${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${f.lang === k ? 'selected' : ''}>${v.name}</option>`).join('')}</select></div>
  ${Object.keys(lv).sort().map(l => `<h3>난이도 ${esc(l)}</h3><div class="table">${lv[l].sort((a, b) => a.name.localeCompare(b.name)).map(g => { const k = knowledge(g.key); const ka = knowledge(g.key, 'apply'); return `<button class="trow" data-act="gramOpen" data-k="${esc(g.key)}"><b>${esc(g.name)}</b><span class="mut sm">${esc(g.cat || '')} · ${esc(LANGS[g.lang]?.name || '')}</span><span class="tag st-${k.st}">${kLabel(k.st)}</span><span class="mut sm">${k.srs ? '복습 ' + fmtDate(k.srs.due) : '아직 학습 전'}</span></button>`; }).join('')}</div>`).join('') || '<p class="mut">아직 없음</p>'}</section>`;
}
IN.gf = el => { APP.ui.gf[el.dataset.k] = el.value; render(); };
ACT.gramOpen = el => {
  const g = APP.gram[el.dataset.k]; const k = knowledge(g.key); const lang = g.lang;
  const occ = []; for (const m of Object.values(APP.mat)) for (const x of m.G?.gram || []) if (x.key === g.key) { const T = APP.text[m.pid]; const s = T?.s[T.idx.get(m.sid)]; if (s) occ.push({ span: x.span, here: x.here, sent: cleanT(s.t), p: APP.papers[m.pid] }); }
  const miss = (evOf(g.key) || []).filter(e => e.ok === false || (e.ty === 'err' && e.certain));
  sheet(`<h3>${esc(g.name)}</h3><p class="mut">${esc(g.cat || '')} · 난이도 ${esc(g.level)} · <span class="tag st-${k.st}">${kLabel(k.st)}</span> · 적용: ${kLabel(knowledge(g.key, 'apply').st)}</p>
  <div class="kv"><span>정의</span><div>${esc(g.def)}</div></div><div class="kv"><span>왜</span><div>${esc(g.why)}</div></div><div class="kv"><span>사용 원리</span><div>${esc(g.how)}</div></div>
  ${(g.prereq || []).length ? `<div class="kv"><span>선행 문법</span><div>${g.prereq.map(p => APP.gram[p.key] ? `<button class="chip" data-act="gramOpen" data-k="${esc(p.key)}">${esc(APP.gram[p.key].name)} · ${kLabel(knowledge(p.key).st)}</button>` : `<span class="chip">${esc(p.name)}</span>`).join(' ')}</div></div>` : ''}
  ${(g.related || []).length ? `<div class="kv"><span>관련 문법</span><div>${g.related.map(p => APP.gram[p.key] ? `<button class="chip" data-act="gramOpen" data-k="${esc(p.key)}">${esc(APP.gram[p.key].name)}</button>` : `<span class="chip">${esc(p.name)}</span>`).join(' ')}</div></div>` : ''}
  <div class="kv"><span>쉬운 예문</span><div>${(g.ex || []).map(e => `<p lang="${lang}"><b>${esc(e.t)}</b> ${mini(e.t, lang)} ${esc(e.ko)}</p>`).join('')}</div></div>
  ${occ.length ? `<div class="kv"><span>논문 속 예문</span><div>${occ.slice(0, 6).map(o => `<p lang="${lang}">${esc(o.sent)}</p><p class="mut sm">"${esc(o.span)}" — ${esc(o.here)}</p>`).join('<hr>')}</div></div>` : ''}
  <div class="kv"><span>기록</span><div>처음 학습 ${fmtDate((evOf(g.key) || [])[0]?.t)} · 다음 복습 ${fmtDate(k.srs?.due)} · 틀린 횟수 ${miss.length}${Object.keys(k.errs).length ? ' · 반복 오류: ' + Object.entries(k.errs).map(([e, n]) => esc(e) + ' ' + n).join(', ') : ''}${miss.length >= 2 && (g.prereq || []).length ? '<p class="note">여러 번 틀렸습니다. 위 선행 문법의 상태도 확인해 보세요.</p>' : ''}</div></div>`, { wide: true });
};
function rSent() {
  const done = EV.list.filter(e => e.ty === 'done'); const seen = new Set(); const rows = [];
  done.slice().reverse().forEach(e => { if (seen.has(e.sid)) return; seen.add(e.sid); const T = APP.text[e.pid]; const s = T?.s[T.idx.get(e.sid)]; const k = knowledge('s:' + e.pid + ':' + e.sid); rows.push({ e, s, k, p: APP.papers[e.pid] }); });
  Object.keys(APP.papers).forEach(pid => { if (!APP.text[pid] && APP.papers[pid].status === 'ready' && !APP.ui['ld' + pid]) { APP.ui['ld' + pid] = 1; loadPaperData(pid).then(rerender); } });
  return `<section class="panel"><h2>공부한 문장</h2><div class="table">${rows.map(r => `<div class="trow"><span lang="${r.p?.lang}">${esc(r.s ? cleanT(r.s.t) : '(불러오는 중)')}</span><span class="mut sm">${esc(r.p?.title || '')} · p.${esc(r.s?.p ?? '')} · ${fmtDate(r.e.t)}${r.e.skipped?.length ? ' · 일부 단계 건너뜀' : ''}</span><span class="mut sm">${r.k.srs ? '다음 복습 ' + fmtDate(r.k.srs.due) : ''}</span>${r.s ? `<button class="btn xs line" data-act="reopen" data-p="${r.e.pid}" data-s="${r.e.sid}">다시 공부</button>` : ''}</div>`).join('') || '<p class="mut">아직 없음</p>'}</div></section>`;
}
ACT.reopen = el => { setCursor(el.dataset.p, el.dataset.s, 'first'); go('read'); };
function rApply() {
  const keys = new Set([...Object.keys(EV.byKey)]); const items = [];
  for (const m of Object.values(APP.mat)) for (const a of m.X?.apply || []) if ((a.keys || []).some(k => keys.has(canonKey(k))) && EV.bySid[m.sid]?.some(e => e.ty === 'done')) items.push(a);
  if (!APP.ui.ap || APP.ui.ap.used >= items.length) APP.ui.ap = { list: shuffle(items).slice(0, 10), i: 0, used: 0 };
  const A = APP.ui.ap; const a = A.list[A.i];
  if (!a) return `<section class="panel"><h2>응용 문제</h2><p class="mut">아직 문제가 없어요.</p></section>`;
  RV.st = RV.st && RV.st.key === 'apply' + A.i ? RV.st : { key: 'apply' + A.i, mode: 'apply', text: '', keys: a.keys || [], item: a.t };
  RV.q = [{ key: (a.keys || [])[0] || 'g:x', type: 'g' }]; RV.i = 0; RV.ctx = 'apply';
  return `<section class="panel rcard"><h2>응용 문제 <span class="mut">${A.i + 1}/${A.list.length}</span></h2>${rvApplyCard(a, RV.st)}</section>`;
}

/* ---------- exam after finishing a paper ---------- */
VIEWS.exam = () => {
  const pid = APP.ui.examPid; const p = APP.papers[pid]; const T = APP.text[pid]; if (!p || !T) return VIEWS.library();
  const lessons = T.s.filter(isLesson); const done = doneSids(pid); const st = paperStats(p);
  if (!APP.ui.examQ || APP.ui.examQ.pid !== pid) {
    const helpOf = sid => { const e = EV.list.filter(z => z.ty === 'done' && z.sid === sid).pop(); return e ? (e.help?.hints || 0) + (e.help?.taught || 0) + (e.help?.unk || 0) : 0; };
    const key = lessons.filter(s => done.has(s.id)).sort((a, b) => helpOf(b.id) - helpOf(a.id)).slice(0, 5);
    const vk = [...new Set(lessons.flatMap(s => Object.values(APP.mat[pid + '_' + s.id]?.W?.tok || {}).map(t => t.key)))].filter(k => APP.lex[k] && !FUNC_POS.has(k.split(':')[3])).sort((a, b) => knowledge(b).wrong - knowledge(a).wrong).slice(0, 8);
    const gk = [...new Set(lessons.flatMap(s => (APP.mat[pid + '_' + s.id]?.G?.gram || []).map(g => g.key)))].filter(k => APP.gram[k]).sort((a, b) => knowledge(b).wrong - knowledge(a).wrong).slice(0, 5);
    const q = [...key.map(s => ({ key: 's:' + pid + ':' + s.id, type: 's', force: 'retrans' })), ...vk.map(k => ({ key: k, type: 'v' })), ...gk.map(k => ({ key: k, type: 'g' }))];
    APP.ui.examQ = { pid, q, i: 0, phase: 'items' };
  }
  const X = APP.ui.examQ; const o = APP.outline[pid];
  if (X.phase === 'items' && X.i < X.q.length) {
    if (RV.q !== X.q) { RV.q = X.q; RV.i = X.i; RV.st = null; RV.ctx = 'exam'; }
    X.i = RV.i;
    if (RV.i >= X.q.length) { X.phase = 'essay'; return VIEWS.exam(); }
    const it = X.q[RV.i]; if (it.force && (!RV.st || RV.st.key !== it.key)) { reviewCard(it); RV.st.mode = it.force; }
    return `<section class="panel"><h2>완독 종합 시험</h2><p class="lead">${esc(p.title)}</p><p class="mut sm">도움 없이 풉니다. 1부: 주요 문장·핵심 어휘·핵심 문법 (${RV.i + 1}/${X.q.length})</p></section><section class="panel rcard">${reviewCard(it)}</section>`;
  }
  X.phase = 'essay';
  const firstI = sid => EV.list.find(e => e.sid === sid && e.ty === 'interp' && e.kind === 'first')?.text;
  const examI = EV.list.filter(e => e.ctx === 'exam' && e.mode === 'retrans' && e.text);
  const concepts = [...new Map(lessons.flatMap(s => APP.mat[pid + '_' + s.id]?.P?.concepts || []).map(c => [c.term, c])).values()].slice(0, 5);
  const E2 = APP.ui.examE || (APP.ui.examE = {});
  return `<section class="panel"><h2>완독 종합 시험 · 2부</h2><p class="lead">${esc(p.title)}</p><p>학습한 문장 ${st?.learned}/${st?.n}</p></section>
  <section class="panel"><h3>처음과 지금</h3>${examI.length ? examI.map(e => `<div class="cmp"><div class="card"><p class="lab">처음 학습 때</p><p>${esc(firstI(e.sid) || '(없음)')}</p></div><div class="card"><p class="lab">종합 시험</p><p>${esc(e.text)}</p></div></div>`).join('') : '<p class="mut">1부의 재해석이 여기에 비교됩니다.</p>'}</section>
  <section class="panel"><h3>주요 개념을 설명하세요</h3>${concepts.map((c, i) => `<div class="card"><p><b lang="${p.lang}">${esc(c.term)}</b></p><textarea data-in="examE" data-k="c${i}">${esc(E2['c' + i] || '')}</textarea>${E2.show ? `<p class="mut">AI 해설: ${esc(c.special)}</p>` : ''}</div>`).join('') || '<p class="mut">개념 자료가 아직 없습니다.</p>'}</section>
  <section class="panel"><h3>논문 전체의 논증 구조를 정리하세요</h3><textarea rows="6" data-in="examE" data-k="arg">${esc(E2.arg || '')}</textarea>${E2.show && o ? `<div class="card"><p class="lab">AI가 정리한 구조 (참고)</p><p>${esc(o.thesis || '')}</p><p class="mut">${esc(o.flow || '')}</p><ol>${(o.parts || []).map(x => `<li><b>${esc(x.title)}</b> (${esc(x.role)}) ${esc(x.summary)}</li>`).join('')}</ol></div>` : ''}</section>
  <section class="panel"><h3>나의 철학적 비판</h3><textarea rows="6" data-in="examE" data-k="crit">${esc(E2.crit || '')}</textarea><p class="mut sm">저장하면 연구 노트(반론)에 들어갑니다.</p></section>
  <section class="panel"><h3>처음 보는 문장 — 독립 독해</h3>${(() => { const used = new Set(EV.list.filter(e => e.item).map(e => e.item)); const a = lessons.flatMap(s => APP.mat[pid + '_' + s.id]?.X?.apply || []).find(z => !used.has(z.t)); return a ? `<p class="big" lang="${p.lang}">${esc(a.t)} ${mini(a.t, p.lang)}</p><textarea data-in="examE" data-k="un">${esc(E2.un || '')}</textarea>${E2.show ? `<p class="mut">참고 번역: ${esc(a.ko)}</p>` : ''}` : '<p class="mut">새 예문이 없습니다.</p>'; })()}${ONLINE_AI() ? `<button class="btn sm ghost" data-act="examUnseen">AI에게 처음 보는 철학 문장 받기</button>${liveBox('alt')}${E2.unseen ? `<p class="big" lang="${p.lang}">${esc(E2.unseen.t)}</p><textarea data-in="examE" data-k="un2">${esc(E2.un2 || '')}</textarea>${E2.show ? `<p class="mut">참고 번역: ${esc(E2.unseen.ko)}</p>` : ''}` : ''}` : ''}</section>
  <div class="row"><button class="btn go" data-act="examFinish">${E2.show ? '결과 저장' : '답 확인하고 저장'}</button><button class="btn line" data-act="examRestart">처음부터 다시</button></div>`;
};
IN.examE = el => { APP.ui.examE[el.dataset.k] = el.value; };
ACT.examRestart = () => { APP.ui.examQ = null; APP.ui.examE = {}; render(); };
ACT.examUnseen = async () => { const p = APP.papers[APP.ui.examPid]; const solid = Object.values(APP.lex).filter(x => x.lang === p.lang && isSolid(knowledge(x.key))).map(x => x.lemma).slice(0, 80); const r = await aiLive('alt', `과제: 처음 보는 철학 문장 만들기\n언어: ${LANGS[p.lang].name}\n학습자가 아는 단어: ${solid.join(', ')}\n규칙: 실제 철학자의 문장을 인용하지 말고, 학습한 어휘·문법을 주로 쓴 새 철학적 문장 하나를 만든다.\n형식:{"t":"","ko":"","gloss":[{"w":"","m":""}]}`); if (r) { APP.ui.examE.unseen = r; render(); } };
ACT.examFinish = () => {
  const pid = APP.ui.examPid; const p = APP.papers[pid]; const E2 = APP.ui.examE;
  if (!E2.show) { E2.show = true; render(); return; }
  addEvent('exam', { pid, answers: { ...E2, show: undefined } });
  if (E2.crit?.trim()) addNote({ type: 'obj', text: E2.crit.trim(), pid, quote: '', page: '', num: '' });
  toast('종합 시험 기록을 저장했습니다'); APP.ui.examQ = null; APP.ui.examE = {}; go('library');
};

/* ---------- research notes ---------- */
VIEWS.notes = () => {
  const f = APP.ui.nf || (APP.ui.nf = { type: '', pid: '', q: '' });
  let list = Object.values(APP.notes).filter(n => !n.del);
  if (f.type) list = list.filter(n => n.type === f.type); if (f.pid) list = list.filter(n => n.pid === f.pid);
  if (f.q) list = list.filter(n => (n.text + ' ' + (n.quote || '')).toLowerCase().includes(f.q.toLowerCase()));
  list.sort((a, b) => (b.u || 0) - (a.u || 0));
  const ps = Object.values(APP.papers).filter(p => !p.del);
  return `<section class="panel"><h2>연구 노트</h2>
  <div class="newnote"><select id="nn-type">${Object.entries(NOTE_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><select id="nn-pid"><option value="">논문 연결 없음</option>${ps.map(p => `<option value="${p.id}">${esc(p.title)}</option>`).join('')}</select><textarea id="nn-text" placeholder="새 노트"></textarea><button class="btn" data-act="noteNew">추가</button></div>
  <div class="filters"><input placeholder="검색" data-in="nf" data-k="q" value="${esc(f.q)}"><select data-in="nf" data-k="type"><option value="">모든 종류</option>${Object.entries(NOTE_TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select><select data-in="nf" data-k="pid"><option value="">모든 논문</option>${ps.map(p => `<option value="${p.id}" ${f.pid === p.id ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></div>
  <div class="row"><button class="btn sm line" data-act="notesExport" data-f="md">Markdown으로 내보내기</button><button class="btn sm line" data-act="notesExport" data-f="txt">TXT로 내보내기</button></div>
  <div class="notes">${list.map(n => { const p = APP.papers[n.pid]; return `<article class="note-card"><div class="row"><span class="tag">${esc(NOTE_TYPES[n.type] || n.type)}</span><span class="mut sm">${fmtDate(n.u)}${n.hist?.length ? ` · 이전 내용 ${n.hist.length}개 보존` : ''}</span></div>
  ${APP.ui.nEdit === n.id ? `<textarea id="ne-${n.id}">${esc(n.text)}</textarea><div class="row"><button class="btn sm" data-act="noteSave" data-id="${n.id}">저장</button><button class="btn sm line" data-act="noteEdit" data-id="">취소</button></div>` : `<p data-act="noteEdit" data-id="${n.id}" role="button" tabindex="0">${esc(n.text).replace(/\n/g, '<br>')}</p>`}
  ${n.quote ? `<blockquote lang="${p?.lang || 'en'}">${esc(n.quote)}</blockquote>` : ''}${p ? `<p class="mut sm">${esc(p.author)}, ${esc(p.title)} (${esc(p.year)})${n.page ? ', p.' + esc(n.page) : ''}${n.num ? ', 문장 ' + esc(n.num) : ''}</p>` : ''}
  <div class="row"><button class="btn xs line" data-act="noteDel" data-id="${n.id}">삭제</button>${n.sid ? `<button class="btn xs line" data-act="reopen" data-p="${n.pid}" data-s="${n.sid}">문장으로</button>` : ''}</div></article>`; }).join('') || '<p class="mut">노트가 없습니다.</p>'}</div></section>`;
};
IN.nf = el => { APP.ui.nf[el.dataset.k] = el.value; clearTimeout(IN.nf.t); IN.nf.t = setTimeout(render, 250); };
ACT.noteNew = () => { const t = $('#nn-text').value.trim(); if (!t) return; addNote({ type: $('#nn-type').value, text: t, pid: $('#nn-pid').value || '' }); render(); };
ACT.noteEdit = el => { APP.ui.nEdit = el.dataset.id; render(); };
ACT.noteSave = el => { const n = APP.notes[el.dataset.id]; const t = $('#ne-' + n.id).value; if (t !== n.text) { n.hist = [...(n.hist || []), { text: n.text, u: n.u, type: n.type }]; n.text = t; n.u = now(); save('notes', n.id, n); } APP.ui.nEdit = null; render(); };
ACT.noteDel = async el => { if (!await ask('이 노트를 지울까요?', '삭제', '취소', true)) return; const n = APP.notes[el.dataset.id]; n.del = true; n.u = now(); save('notes', n.id, n); render(); };
ACT.notesExport = async el => {
  const md = el.dataset.f === 'md'; const list = Object.values(APP.notes).filter(n => !n.del).sort((a, b) => (a.pid || '').localeCompare(b.pid || '') || (a.created || 0) - (b.created || 0));
  const groups = {}; list.forEach(n => (groups[n.pid || ''] ||= []).push(n));
  let out = md ? `# PHILOSOPHIA 연구 노트\n\n내보낸 날: ${new Date().toLocaleString('ko-KR')}\n\n` : `PHILOSOPHIA 연구 노트\n내보낸 날: ${new Date().toLocaleString('ko-KR')}\n\n`;
  for (const [pid, ns] of Object.entries(groups)) {
    const p = APP.papers[pid]; out += md ? `## ${p ? `${p.author}, *${p.title}* (${p.year})` : '논문과 연결되지 않은 노트'}\n\n` : `== ${p ? `${p.author}, ${p.title} (${p.year})` : '논문과 연결되지 않은 노트'} ==\n\n`;
    for (const n of ns) out += md ? `### ${NOTE_TYPES[n.type] || n.type}${n.page ? ` · p.${n.page}` : ''}${n.num ? ` · 문장 ${n.num}` : ''}\n\n${n.quote ? `> ${n.quote}\n\n` : ''}${n.text}\n\n` : `[${NOTE_TYPES[n.type] || n.type}]${n.page ? ` p.${n.page}` : ''}${n.num ? ` 문장 ${n.num}` : ''}\n${n.quote ? `원문: ${n.quote}\n` : ''}${n.text}\n\n`;
  }
  await deliverFile(`philosophia-notes-${dayStr()}.${md ? 'md' : 'txt'}`, out, md ? 'text/markdown' : 'text/plain');
};

/* ---------- settings ---------- */
VIEWS.settings = () => {
  const s = APP.st.settings; const art = APP.env === 'artifact'; const voices = l => devVoices(l); const u = APP.st.usage || {};
  const sec = APP.ui.setSec || 'main';
  if (sec === 'stats') return `<button class="btn sm line" data-act="setSec" data-k="main">‹ 설정</button>${statsPanel()}`;
  return `<h1>설정</h1>
  ${syncPanel()}
  <section class="panel"><h2>학습</h2><div class="table list"><button class="trow" data-act="setSec" data-k="stats"><span>학습 기록</span><span class="mut">›</span></button></div>
  <div class="form2"><label><span>하루 복습 문제 수</span><input type="number" min="5" max="200" value="${s.revMax}" data-in="set" data-k="revMax"></label><label><span>하루 복습 시간(분)</span><input type="number" min="3" max="120" value="${s.revMin}" data-in="set" data-k="revMin"></label></div>
  <label class="tog"><input type="checkbox" data-in="set" data-k="listenRev" ${s.listenRev ? 'checked' : ''}> 듣고 쓰기 복습</label> <label class="tog"><input type="checkbox" data-in="set" data-k="dictRev" ${s.dictRev ? 'checked' : ''}> 받아쓰기 복습</label></section>
  ${art ? `<section class="panel"><h2>자동 분석</h2><p>${esc(PREP.label())}<span class="mut sm">${PREP.detail() ? ' · ' + esc(PREP.detail()) : ''}</span></p>${PREP.lastErr ? `<p class="mut sm">${esc(PREP.lastErr)}</p>` : ''}
  <div class="row"><label class="tog"><input type="checkbox" data-in="set" data-k="auto" ${s.auto ? 'checked' : ''}> 켜기</label>${PREP.paused || !s.auto ? `<button class="btn sm ghost" data-act="prepResume">재개</button>` : `<button class="btn sm line" data-act="prepPause">일시정지</button>`}${Object.keys(PREP.fails).length ? `<button class="btn sm line" data-act="prepRetry">실패 다시 시도</button>` : ''}</div>
  <p class="mut sm">오늘 AI 호출 ${u.day === dayStr() ? u.calls || 0 : 0}회</p></section>` : ''}
  <section class="panel"><h2>음성</h2><div class="form2"><label><span>엔진</span><select data-in="set" data-k="engine"><option value="device" ${s.engine === 'device' ? 'selected' : ''}>기기 음성</option>${art && APP.cap.tts ? `<option value="claude" ${s.engine === 'claude' ? 'selected' : ''}>Claude 음성</option>` : ''}</select></label>
  <label><span>속도 ${s.rate}×</span><input type="range" min="0.5" max="1.5" step="0.1" value="${s.rate}" data-in="set" data-k="rate"></label>
  ${Object.entries(LANGS).map(([l, L]) => `<label><span>${L.name}${voices(l).length ? '' : ' · <span class="warnc">음성 없음</span>'}</span><select data-in="voice" data-l="${l}"><option value="">자동</option>${voices(l).map(v => `<option value="${esc(v.voiceURI)}" ${s.voice?.[l] === v.voiceURI ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>`).join('')}</div>
  <details><summary>오프라인 음성 설치</summary><p class="mut sm">iPad 설정 → 손쉬운 사용 → 읽기 및 말하기 → 음성</p></details></section>
  <section class="panel"><h2>화면</h2><div class="form2">
  <label><span>테마</span><select data-in="set" data-k="theme">${[['auto', '자동'], ['dark', '다크'], ['light', '라이트']].map(([k, v]) => `<option value="${k}" ${s.theme === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  <label><span>원문 글자 ${Math.round(s.fs * 100)}%</span><input type="range" min="0.8" max="1.6" step="0.05" value="${s.fs}" data-in="set" data-k="fs"></label>
  <label><span>설명 글자 ${Math.round(s.efs * 100)}%</span><input type="range" min="0.85" max="1.4" step="0.05" value="${s.efs}" data-in="set" data-k="efs"></label></div></section>
  <section class="panel"><h2>백업</h2><p class="mut sm">${esc({ db: 'Claude 저장소', idb: '이 기기', memory: '임시 저장' }[STORE.kind])} <span id="storeEst"></span></p>
  <div class="table list"><button class="trow" data-act="exp" data-k="all">전체 백업</button><button class="trow" data-act="exp" data-k="vocab">단어장 내보내기</button><button class="trow" data-act="exp" data-k="gram">문법장 내보내기</button><button class="trow" data-act="notesExport" data-f="md">연구 노트 내보내기</button><button class="trow" data-act="exp" data-k="log">학습 기록 내보내기</button><label class="trow file" role="button" tabindex="0">백업 가져오기<input type="file" accept=".json,application/json" data-in="syncIn" hidden></label>${APP.env === 'pwa' ? `<button class="trow" data-act="persist">영구 보존 요청${APP.persisted ? ' · 허용됨' : ''}</button>` : ''}</div></section>`;
};
ACT.setSec = el => { APP.ui.setSec = el.dataset.k; render(); window.scrollTo(0, 0); };
IN.set = el => { const s = APP.st.settings; const k = el.dataset.k; s[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' || el.type === 'number' ? Number(el.value) : el.value; saveState(); applySettings(); if (k === 'auto' && s.auto) PREP.kick(); if (el.type !== 'range') rerender(); };
IN.voice = el => { APP.st.settings.voice = { ...(APP.st.settings.voice || {}), [el.dataset.l]: el.value }; saveState(); };
ACT.prepPause = () => { PREP.paused = true; render(); };
ACT.prepResume = () => { PREP.paused = false; APP.st.settings.auto = true; saveState(); PREP.until = 0; PREP.rl = 0; PREP.kick(); render(); };
ACT.prepRetry = () => { PREP.fails = {}; PREP.lastErr = ''; PREP.kick(); render(); };
ACT.persist = async () => { try { APP.persisted = await navigator.storage.persist(); toast(APP.persisted ? '영구 보존이 허용되었습니다' : '기기가 영구 보존을 허용하지 않았습니다. 백업을 자주 만들어 주세요.'); render(); } catch (e) { toast('이 기기에서는 요청할 수 없습니다'); } };
ACT.exp = async el => {
  const k = el.dataset.k;
  if (k === 'all') { for (const p of Object.values(APP.papers)) if (p.status === 'ready' && !p.del) await loadPaperData(p.id); flushTime(); const pack = await buildPack({ since: 0, backup: true }); return deliverFile(`philosophia-backup-${dayStr()}.json`, JSON.stringify(pack)); }
  if (k === 'vocab') { const rows = Object.values(APP.lex).map(L => { const km = knowledge(L.key, 'meaning'); return { ...L, state: { meaning: km.st, spelling: knowledge(L.key, 'spelling').st, listening: knowledge(L.key, 'listening').st }, right: km.right, wrong: km.wrong, errors: km.errs, firstStudied: (evOf(L.key) || [])[0]?.t || null, lastReview: km.srs?.last || null, nextReview: km.srs?.due || null }; }); return deliverFile(`philosophia-vocab-${dayStr()}.json`, JSON.stringify(rows, null, 1)); }
  if (k === 'gram') { const rows = Object.values(APP.gram).map(g => { const kk = knowledge(g.key); return { ...g, state: kk.st, apply: knowledge(g.key, 'apply').st, wrong: kk.wrong, errors: kk.errs, firstStudied: (evOf(g.key) || [])[0]?.t || null, nextReview: kk.srs?.due || null }; }); return deliverFile(`philosophia-grammar-${dayStr()}.json`, JSON.stringify(rows, null, 1)); }
  if (k === 'log') { flushTime(); return deliverFile(`philosophia-log-${dayStr()}.json`, JSON.stringify({ app: 'PHILOSOPHIA', kind: 'log', made: now(), events: EV.list }, null, 0)); }
};
setInterval(() => { const el = $('#storeEst'); if (el && navigator.storage?.estimate && !el.textContent) navigator.storage.estimate().then(e => { el.textContent = `· ${(e.usage / 1048576).toFixed(1)}MB 사용`; }).catch(() => {}); }, 1500);
