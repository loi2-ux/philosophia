'use strict';
/* PHILOSOPHIA — online part (runs only inside the Claude artifact):
   Claude calls, automatic material preparation queue, live diagnosis, PDF/TXT/MD import. */

const SYS = `너는 PHILOSOPHIA의 개인 외국어 교사다. 학습자는 한국의 대학 철학과 학부생으로 철학에 관심이 높지만 영어·프랑스어·독일어의 어휘와 문법 지식이 거의 없다.
- 외국어 설명은 완전한 초보자도 이해하도록 쉬운 한국어로 쓴다. 문법 용어는 다른 문법 용어로만 설명하지 말고 처음부터 풀어 쓴다.
- 철학 설명은 대학 철학과 전공 수준으로, 지나치게 단순화하지 않는다.
- 원문에 없는 내용을 원문인 것처럼 쓰지 않는다. 존재하지 않는 인용·문헌·쪽수를 만들지 않는다.
- 확실하지 않은 번역·해석·발음은 unsure 항목에 이유와 함께 적는다.
- 모든 설명은 한국어. 출력은 요청한 형식의 JSON 객체 하나뿐이며 코드블록이나 다른 말을 덧붙이지 않는다.`;

const AI = { busy: 0 };
function parseJ(t) {
  t = String(t).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw { code: 'format', message: '응답 형식을 읽을 수 없습니다' };
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw { code: 'format', message: '응답 JSON 형식 오류' }; }
}
function countUsage() {
  const u = APP.st.usage || (APP.st.usage = {}); const d = dayStr();
  if (u.day !== d) { u.day = d; u.calls = 0; } u.calls++; u.total = (u.total || 0) + 1;
  clearTimeout(countUsage.t); countUsage.t = setTimeout(saveState, 5000);
}
const PREP_MODEL = 'claude-sonnet-5-5';
async function aiCall(prompt, opts = {}) {
  if (!APP.cap.sample) throw { code: 'noai', message: '이 환경에서는 Claude 분석을 쓸 수 없습니다' };
  if (!navigator.onLine) throw { code: 'offline', message: '인터넷 연결이 없습니다' };
  const o = { modelTier: opts.tier || 'default' };
  // v1.8.3: background preparation (no live text shown) runs on Sonnet to save usage; live answers keep the default model
  if (!opts.onText && PREP_MODEL) o.model = PREP_MODEL;
  if (opts.onText) o.onText = opts.onText; if (opts.images) o.images = opts.images; if (opts.signal) o.signal = opts.signal;
  countUsage();
  const r = await APP.cap.sample(opts.raw ? prompt : SYS + '\n\n' + prompt, o);
  if (r.modelApplied) APP.ui.lastModel = r.modelApplied;
  if (r.truncated) throw { code: 'truncated', message: '응답이 너무 길어 잘렸습니다' };
  return opts.raw ? r.text : parseJ(r.text);
}
const aiMsg = e => e?.code === 'rate_limited' ? 'Claude 사용량 제한에 걸렸습니다. 잠시 후 자동으로 다시 시도합니다.' : e?.code === 'not_granted' ? 'Claude 사용이 허용되지 않았습니다(설정에서 허용 필요).' : e?.code === 'offline' ? '인터넷 연결이 없어 AI 분석을 할 수 없습니다.' : (e?.message || 'AI 호출 실패');
/* interactive call: shown with progress, has priority over the background queue */
async function aiLive(key, prompt, opts = {}) {
  APP.ui.live = APP.ui.live || {}; APP.ui.live[key] = '생각하는 중…'; AI.busy++; rerender();
  try {
    return await aiCall(prompt, { ...opts, onText: ({ text }) => { APP.ui.live[key] = text.length ? `응답 받는 중… ${text.length.toLocaleString()}자` : '생각하는 중…'; const el = document.getElementById('live-' + key); if (el) el.textContent = APP.ui.live[key]; } });
  } catch (e) { toast(aiMsg(e)); if (e?.code === 'rate_limited') PREP.limit(); return null; }
  finally { AI.busy--; delete APP.ui.live[key]; rerender(); }
}
const liveBox = key => APP.ui.live?.[key] ? `<div class="busy"><span class="spin"></span><span id="live-${key}">${esc(APP.ui.live[key])}</span></div>` : '';

/* ---------- prompt helpers ---------- */
function paperLine(p) { return `${p.author || '저자 미상'}, "${p.title || '제목 미상'}"${p.year ? ' (' + p.year + ')' : ''}${p.journal ? ', ' + p.journal : ''}`; }
function ctxOf(pid, sid, before = 2, after = 1) {
  const T = APP.text[pid]; const i = T.idx.get(sid); const prev = [], next = []; const cur = T.s[i];
  // a footnote is read with its own sentences and the sentence that cites it; main text skips footnotes
  const same = z => !z.x && (cur.f ? (z.f === cur.f || z.id === cur.fo) : !z.f);
  for (let j = i - 1; j >= 0 && prev.length < before; j--) if (same(T.s[j])) prev.unshift(cleanT(T.s[j].t));
  for (let j = i + 1; j < T.s.length && next.length < after; j++) if (same(T.s[j])) next.push(cleanT(T.s[j].t));
  return { prev: (cur.f ? `[각주 ${cur.f} — 본문 문장에 달린 각주] ` : '') + prev.join(' '), next: next.join(' ') };
}
const numbered = t => wordToks(t).map((w, i) => `${i}: ${w}`).join(' | ');
const fullKey = (lang, k) => { k = String(k || '').trim(); if (!k) return ''; if (/^[vg]:(en|fr|de):/.test(k)) return k; if (k.startsWith('v:')) return 'v:' + lang + ':' + k.slice(2).toLowerCase(); if (k.startsWith('g:')) return 'g:' + lang + ':' + k.slice(2).toLowerCase(); return 'g:' + lang + ':' + k.toLowerCase(); };
const lexKey = (lang, lemma, posKey) => `v:${lang}:${String(lemma).toLowerCase()}:${posKey || 'other'}`;
const gramKey = (lang, k) => `g:${lang}:${String(k).toLowerCase().replace(/\s+/g, '-')}`;
/* keys that point at material that exists: a word key must be a word of this sentence (or in the word book),
   a grammar key one of this sentence's grammar points (or in the grammar book). Inflected forms used as keys
   (v:en:was:aux while the word analysis says be/aux) are mapped to the word of that form; keys with nothing behind them are dropped. */
function fixKeys(lang, keys, m) {
  const tok = Object.values(m?.W?.tok || {}); const vset = new Set(tok.map(t => t.key));
  const gset = new Set((m?.G?.gram || []).flatMap(g => [g.key, ...(g.prereq || []).map(p => p.key)]));
  const out = [];
  for (let k of keys || []) {
    k = fullKey(lang, k); if (!k) continue;
    if (k.startsWith('v:')) {
      if (!vset.has(k) && !APP.lex[k]) {
        const [, , w, pos] = k.split(':');
        let c = tok.filter(t => String(t.form || '').toLowerCase().replace(/[’']s$/, '') === w || String(t.form || '').toLowerCase() === w);
        if (!c.length) c = tok.filter(t => String(t.lemma || '').toLowerCase() === w);
        const hit = c.find(t => t.key.split(':')[3] === pos) || c[0]; if (!hit) continue; k = hit.key;
      }
    } else if (k.startsWith('g:')) {
      if (!gset.has(k)) { const r = [...gset].find(x => gSig(x) === gSig(k)) || APP.gram[k]?.key; if (!r) continue; k = r; }
    }
    if (!out.includes(k)) out.push(k);
  }
  return out;
}
/* stored materials made before fixKeys existed are repaired when they are loaded (in memory only) */
function repairMat(m, lang) {
  if (!m || m.fixed === 2) return m;
  const fk = a => fixKeys(lang, a, m);
  if (m.T) { (m.T.points || []).forEach(x => x.keys = fk(x.keys)); (m.T.errors || []).forEach(x => x.keys = fk(x.keys)); (m.T.diag || []).forEach(x => x.keys = fk(x.keys)); }
  if (m.X) { m.X.vchecks = (m.X.vchecks || []).map(x => ({ ...x, key: fk([x.key])[0] })).filter(x => x.key); (m.X.apply || []).forEach(x => x.keys = fk(x.keys)); }
  m.fixed = 2; return m;
}
const resolveG = k => APP.gram[k]?.key || k;
function knowSummary(keys) { return keys.slice(0, 60).map(k => `${k} = ${kLabel(knowledge(k).st)}`).join('\n'); }

/* ---------- material preparation tasks ---------- */
function matOf(pid, sid) { const k = pid + '_' + sid; return APP.mat[k] || (APP.mat[k] = { pid, sid, u: 0 }); }
function saveMat(m) { m.u = now(); save('mat', m.pid + '_' + m.sid, m); }
const PARTS = ['W', 'G', 'T', 'X', 'P'];
function partDone(m, part, s) {
  if (!m || m.src && s && m.src !== s.t) return false;
  if (part === 'W') return !!m.W && wordToks(s.t).every((_, i) => m.W.tok?.[i]);
  return !!m[part];
}
function sentReady(pid, s) { const m = APP.mat[pid + '_' + s.id]; return ['W', 'G', 'T'].every(p => partDone(m, p, s)); }
function sentFull(pid, s) { const m = APP.mat[pid + '_' + s.id]; return PARTS.every(p => partDone(m, p, s)); }

async function taskW(p, s) {
  const m = matOf(p.id, s.id); if (m.src !== s.t) { Object.assign(m, { src: s.t, W: null, G: null, T: null, X: null, P: null }); }
  m.W = m.W || { tok: {} };
  const ws = wordToks(s.t); const need = ws.map((_, i) => i).filter(i => !m.W.tok[i]).slice(0, 14);
  if (!need.length) return;
  const heads = new Set(need.map(i => ws[i].toLowerCase().slice(0, 3)));
  const known = Object.values(APP.lex).filter(x => x.lang === p.lang && heads.has(String(x.lemma).toLowerCase().slice(0, 3))).map(x => `${x.lemma}/${x.posKey}`).slice(0, 120);
  const c = ctxOf(p.id, s.id);
  const r = await aiCall(`과제: 단어 분석
언어: ${LANGS[p.lang].name} (${p.lang})
논문: ${paperLine(p)}
앞 문맥: ${c.prev || '(없음)'}
현재 문장: ${cleanT(s.t)}
뒤 문맥: ${c.next || '(없음)'}
이번에 분석할 단어(번호: 원문 형태): ${need.map(i => i + ': ' + ws[i]).join(' | ')}
단어장에 이미 있는 원형/품사키: ${known.join(', ') || '(없음)'}

규칙:
- 위 번호마다 정확히 한 항목. 관사·전치사·접속사·대명사·조동사도 빠짐없이.
- 단어장에 이미 있는 원형/품사키와 같으면 "known":true로 하고 entry는 생략. 그 단어가 이 문장에서 단어장의 기존 뜻과 다른 새 뜻으로 쓰였으면 "newSense":true.
- 여러 뜻이 있으면 이 문장에서의 뜻(ctx)을 먼저. 철학 전문용어로 쓰였다면 entry.term에 전공 수준으로.
- 동형이의어는 품사키로 구분.
형식:
{"tokens":[{"i":0,"form":"원문 형태","lemma":"사전형","posKey":"noun|verb|adj|adv|prep|conj|det|pron|aux|num|part|intj|other","pos":"품사(한국어)","ctx":"이 문장에서의 뜻","role":"이 문장에서의 역할(쉽게)","infl":"활용·변화 설명 (예: require + 3인칭 단수 현재 -s)","known":false,"newSense":false,"entry":{"basic":"기본 뜻","other":"다른 문맥에서의 뜻","term":"","ipa":"","pron":"한글 근사 발음과 한국어 사용자가 주의할 점","syll":"음절 구분","stress":"강세","morph":"접두사·어근·접미사","forms":["주요 활용형"],"rel":["관련 단어"],"ex":"아주 쉬운 예문","exko":"예문 번역"},"unsure":""}]}`);
  for (const t of r.tokens || []) {
    const i = Number(t.i); if (!(i >= 0 && i < ws.length) || !t.lemma) continue;
    const key = lexKey(p.lang, t.lemma, t.posKey);
    m.W.tok[i] = { form: t.form || ws[i], key, lemma: t.lemma, pos: t.pos, ctx: t.ctx, role: t.role, infl: t.infl, newSense: !!t.newSense, unsure: t.unsure || '' };
    const cur = APP.lex[key];
    const sense = { m: t.ctx, sid: s.id, pid: p.id, form: t.form || ws[i], sent: cleanT(s.t).slice(0, 400) };
    if (!cur) {
      const e = t.entry || {};
      APP.lex[key] = { key, lang: p.lang, lemma: t.lemma, posKey: t.posKey || 'other', pos: t.pos, ...e, isTerm: !!e.term, senses: [sense], u: now() };
    } else {
      if (!cur.senses.some(x => x.sid === s.id && x.form === sense.form)) cur.senses.push(sense);
      if (cur.senses.length > 80) cur.senses = cur.senses.slice(-80);
      if (!cur.basic && t.entry) Object.assign(cur, t.entry);
      cur.u = now();
    }
    save('lex', key, APP.lex[key]);
  }
  saveMat(m);
}
async function taskG(p, s) {
  const m = matOf(p.id, s.id);
  const known = Object.values(APP.gram).filter(g => g.lang === p.lang).map(g => g.key.split(':').slice(2).join(':') + '(' + g.name + ')').slice(0, 200);
  const c = ctxOf(p.id, s.id);
  const r = await aiCall(`과제: 문법과 문장 구조 분석
언어: ${LANGS[p.lang].name} (${p.lang})
앞 문맥: ${c.prev || '(없음)'}
현재 문장: ${cleanT(s.t)}
토큰 번호: ${numbered(s.t)}
문법장에 이미 있는 문법 키: ${known.join(', ') || '(없음)'}

규칙:
- 이 문장에 실제로 쓰인 문법을 빠짐없이: 주어, 동사, 목적어, 보어, 수식어, 관사, 전치사, 접속사, 단수·복수, 인칭, 시제, 수일치, 조동사, 부정사, 동명사, 분사, 수동태, 관계사, 비교, 가정법, 주절·종속절, 언어별 특유 문법 가운데 해당하는 것.
- 같은 문법은 문법장에 있는 키를 그대로 쓴다. 새 문법이면 영문 소문자-하이픈 키를 만든다.
- prereq: 이 문법을 이해하려면 먼저 알아야 하는 더 기초적인 개념(예: 수동태 → be-verb, past-participle, subject).
- chunks는 문장 전체를 순서대로 빠짐없이 덮는다. depth는 주절 구성요소 0, 그 안에 딸린 것 1, 그 안 2…
형식:
{"gram":[{"key":"","name":"한국어 이름","level":1,"cat":"분류","span":"원문 해당 부분(정확히 복사)","here":"이 문장에서 어떻게 쓰였는지 초보자 설명","q":{"q":"이 문장에 적용하는 확인 질문","options":["","",""],"answer":0,"explain":""},"prereq":[{"key":"","name":""}]}],
"struct":{"core":"주어+동사(+필수 요소)만 남긴 골격(원문 단어만)","coreKo":"골격의 뜻","build":[{"t":"골격에 하나씩 덧붙인 문장","add":"덧붙인 것"}],"reading":"끊어 읽을 곳을 / 로 표시한 원문","chunks":[{"id":"c1","t":"원문 구간(정확히 복사)","role":"subj|verb|obj|comp|mod|sub|rel|prep|conj|adv|other","label":"한국어 역할","ko":"뜻","head":null,"depth":0}],"subj":[0],"verb":[1]},
"unsure":[]}`);
  m.G = { gram: (r.gram || []).map(g => ({ ...g, key: resolveG(gramKey(p.lang, g.key)), prereq: (g.prereq || []).map(x => ({ key: resolveG(gramKey(p.lang, x.key)), name: x.name })) })), struct: r.struct || {}, unsure: r.unsure || [] };
  saveMat(m);
}
async function taskL(lang, key, name, sample) {
  const r = await aiCall(`과제: 문법 수업 자료 만들기
언어: ${LANGS[lang].name} (${lang})
문법 키: ${key.split(':').slice(2).join(':')} (${name || ''})
이 문법이 쓰인 논문 문장(참고용): ${sample || '(없음)'}
학습자: 외국어 문법을 전혀 모를 수 있다. 문법 용어를 다른 문법 용어로만 설명하지 말고, 필요한 기초 개념은 prereq로 분리한다.
교육 순서: 1 무엇인지 → 2 왜 필요한지 → 3 기본 사용법 → 4 매우 쉬운 예문 → 5 예문 구조 → 6 학습자가 직접 해석·분석 → 7 원래 문장에 적용(앱이 따로 처리) → 8 새 예문으로 확인.
형식:
{"name":"","level":1,"cat":"","def":"","why":"","how":"","ex":[{"t":"매우 쉬운 예문","ko":"번역","struct":"예문 구조 설명"}],"try":{"t":"학습자가 직접 다뤄 볼 쉬운 예문","q":"질문","options":["","",""],"answer":0,"explain":""},
"alt":{"explain":"다른 각도의 더 쉬운 설명","ex":[{"t":"","ko":""}]},
"prereq":[{"key":"","name":""}],"related":[{"key":"","name":""}],
"faq":[{"q":"학습자가 물을 법한 질문","a":"짧은 답"}],
"check":[{"q":"새 예문을 쓴 객관식 확인 질문","options":["","","",""],"answer":0,"explain":""}],
"drills":[{"type":"blank|error|transform|interp|find","q":"","answer":"","accept":[""],"explain":""}],
"unsure":[]}
ex는 3개, check는 서로 다른 새 예문으로 3개, drills는 4개, faq는 3개.`);
  const g = APP.gram[key] = { key, lang, ...r, name: r.name || name, prereq: (r.prereq || []).map(x => ({ key: resolveG(gramKey(lang, x.key)), name: x.name })).filter(x => gSig(x.key) !== gSig(key)), related: (r.related || []).map(x => ({ key: resolveG(gramKey(lang, x.key)), name: x.name })), u: now() };
  save('gram', key, g);
}
async function taskT(p, s) {
  const m = matOf(p.id, s.id); const c = ctxOf(p.id, s.id);
  const words = Object.values(m.W?.tok || {}).map(t => `${t.form}=${t.key.split(':').slice(2).join(':')}`).join(', ');
  const grams = (m.G?.gram || []).map(g => g.key.split(':').slice(2).join(':') + '(' + g.name + ')').join(', ');
  const r = await aiCall(`과제: 기준 번역과 오류 진단 자료
언어: ${LANGS[p.lang].name} (${p.lang})  논문: ${paperLine(p)}
앞 문맥: ${c.prev || '(없음)'}
현재 문장: ${cleanT(s.t)}
토큰 번호: ${numbered(s.t)}
단어 키(원형:품사): ${words}
문법 키: ${grams}
핵심 골격: ${m.G?.struct?.core || ''}

규칙:
- keys 형식: 단어는 "v:원형:품사키", 문법은 "g:문법키"(위 목록의 것을 사용).
- diag는 학습자의 최초 해석에서 무엇을 모르는지 찾는 짧은 진단 질문이다. 한 질문은 한 가지만 묻는다. 주어 찾기·동사 찾기는 kind "pick"(answer는 정답 토큰 번호 배열), 나머지는 kind "mc"(answer는 보기 번호). 이 문장에 해당하는 것만 4~7개.
- hints는 정답을 점점 더 드러내는 5단계: 1 핵심 구조, 2 단어 의미, 3 문법, 4 구문별 해석, 5 최종 기준 번역.
- 표현이 달라도 의미와 문법 관계가 맞으면 정답으로 인정한다.
- points마다 kw: 학습자의 한국어 해석에 그 의미가 들어 있는지 기기가 단어 비교로 판단할 핵심어 묶음. 묶음 하나는 같은 뜻의 여러 표현(예: ["인간","사람"]). 조사·어미를 뺀 짧은 어간으로 1~3묶음.
- errors마다 sig: 그 오류를 범한 한국어 해석에 나타날 표현 묶음(kw와 같은 방식). 판별이 어려우면 빈 배열.
- faq: 학습자가 이 문장에서 물을 법한 "왜 이렇게 해석하나요?" 질문과 짧은 답 2~3개(정답 번역 문장을 통째로 쓰지 않는다).
형식:
{"trans":{"literal":"어순을 최대한 보존한 직역","natural":"자연스러운 한국어 번역","academic":"철학 용어를 고려한 학술적 번역","termNote":"주요 용어 번역 근거"},
"points":[{"span":"원문 구간","meaning":"해석에 꼭 들어가야 할 의미","kw":[["",""]],"keys":[]}],
"errors":[{"id":"e1","type":"word|pos|infl|grammar|subj-verb|obj-comp|modifier|conj|clause|logic|term","desc":"예상 오류","cause":"원인(부족한 어휘·문법 지식)","wrong":"그 오류를 범한 해석 예","sig":[[""]],"keys":[]}],
"faq":[{"q":"","a":""}],
"diag":[{"id":"d1","kind":"mc","q":"","options":["",""],"answer":0,"keys":[],"onWrong":"e1","why":"이 질문으로 확인하는 것"}],
"hints":["","","","",""],
"accept":"정답으로 인정할 범위",
"unsure":[]}`);
  const fk = a => fixKeys(p.lang, a, m);
  m.T = { ...r, points: (r.points || []).map(x => ({ ...x, keys: fk(x.keys) })), errors: (r.errors || []).map(x => ({ ...x, keys: fk(x.keys) })), diag: (r.diag || []).map(x => ({ ...x, keys: fk(x.keys) })) };
  m.fixed = 2; saveMat(m);
}
async function taskX(p, s) {
  const m = matOf(p.id, s.id);
  const vk = [...new Set(Object.values(m.W?.tok || {}).filter(t => !['det', 'prep', 'conj', 'pron', 'aux', 'part'].includes(t.key.split(':')[3])).map(t => t.key))].slice(0, 10);
  const gk = (m.G?.gram || []).map(g => g.key);
  const solid = Object.values(APP.lex).filter(x => x.lang === p.lang && isSolid(knowledge(x.key))).map(x => x.lemma).slice(0, 80);
  const r = await aiCall(`과제: 확인 문제와 응용 예문
언어: ${LANGS[p.lang].name} (${p.lang})
원래 문장: ${cleanT(s.t)}
이 문장의 단어 키: ${vk.join(', ')}
이 문장의 문법 키: ${gk.join(', ')}
학습자가 이미 확실히 아는 단어: ${solid.join(', ') || '(아직 없음)'}
규칙:
- vchecks: 각 단어마다 원래 문장과 다른 새 예문 속에서 뜻을 묻는 객관식 1개.
- apply: 이 문장의 단어·문법을 다시 쓰는 새 예문 3개. 학습자가 아는 단어를 최대한 쓰고, 모를 만한 단어는 gloss에 뜻을 준다. 원래 문장을 외워서는 풀 수 없게 만든다.
형식:
{"vchecks":[{"key":"v:원형:품사키","q":"","options":["","","",""],"answer":0,"explain":""}],
"apply":[{"t":"새 예문","ko":"번역","keys":[],"gloss":[{"w":"","m":""}],"points":["확인할 의미 요소"]}]}`);
  const fk = a => fixKeys(p.lang, a, m);
  m.X = { vchecks: (r.vchecks || []).map(x => ({ ...x, key: fk([x.key])[0] })).filter(x => x.key), apply: (r.apply || []).map(x => ({ ...x, keys: fk(x.keys) })) };
  saveMat(m);
}
async function taskP(p, s) {
  const m = matOf(p.id, s.id); const T = APP.text[p.id]; const i = T.idx.get(s.id);
  const c = ctxOf(p.id, s.id, 5, 3); const o = APP.outline[p.id];
  const part = (o?.parts || []).find(x => i >= x.from && i <= x.to);
  const lessons = T.s.filter(x => !x.x && !x.f); const pos = lessons.findIndex(x => x.id === s.id) + 1;
  const r = await aiCall(`과제: 철학적 독해 자료
논문: ${paperLine(p)}
논문 전체 논지(앱이 앞서 정리한 것, 불확실할 수 있음): ${o?.thesis || '(미정리)'}
이 문장이 속한 부분: ${part ? part.title + ' — ' + part.summary : '(미정리)'}
앞 문장들: ${c.prev || '(없음)'}
현재 문장: ${cleanT(s.t)}
뒤 문장들: ${c.next || '(없음)'}
위치: ${s.f ? `각주 ${s.f} (본문 ${lessons.findIndex(x => x.id === s.fo) + 1}번째 문장에 달린 각주)` : `본문 ${lessons.length}문장 중 ${pos}번째`}, ${locOf(p, s)}
규칙:
- says(저자가 실제로 말하는 것)는 이 문장과 주어진 문맥에만 근거한다.
- 원문에 직접 나오지 않는 해석·평가·연결은 interp, history, relations, critiques에 쓰고 해석임을 분명히 한다.
- 이 글보다 나중에 나온 저작의 개념을 이 글에 소급하지 않는다. 비교가 필요하면 "후대 저작에서는"이라고 구분한다.
- 백과사전 항목(SEP 등)이면 "저자"는 항목 집필자이고, 항목이 소개하는 철학자의 주장과 집필자 자신의 평가를 구분한다.
- 단순한 연결 문장이나 보충 설명이면 depth를 "light"로 하고 짧게 쓴다.
- role은 다음 중 하나: ${ROLE_TYPES.join(', ')}.
형식:
{"depth":"light|full","role":"","roleWhy":"","says":"","concepts":[{"term":"원어","ko":"번역어","general":"일반적 의미","special":"철학적 전문 의미"}],"prev":"앞 문장과의 관계","para":"현재 문단에서의 역할","paper":"논문 전체에서의 위치","history":"","relations":[{"who":"","how":""}],"critiques":[""],"questions":[""],"interp":"AI의 해석(원문에 직접 나오지 않음)","unsure":[]}`, { tier: 'default' });
  m.P = r; saveMat(m);
}
async function taskOutline(p, k) {
  const T = APP.text[p.id]; const n = T.s.length; const C = 70; const from = k * C, to = Math.min(n - 1, from + C - 1);
  const o = APP.outline[p.id] || (APP.outline[p.id] = { pid: p.id, parts: [], chunksDone: [], u: 0 });
  if (k < Math.ceil(n / C)) {
    const lines = []; for (let i = from; i <= to; i++) if (!T.s[i].x) lines.push(`[${i}] (${T.s[i].f ? '각주 ' + T.s[i].f : locOf(p, T.s[i])}) ${cleanT(T.s[i].t)}`);
    const r = await aiCall(`과제: 논문 논증 구조 파악 (${k + 1}/${Math.ceil(n / C)} 구간)
논문: ${paperLine(p)}
이 구간의 문장들([번호]):
${lines.join('\n')}
형식:{"parts":[{"from":${from},"to":${to},"title":"짧은 제목","summary":"이 부분에서 저자가 하는 일(원문 근거)","role":"${ROLE_TYPES.join('|')}"}]}
from/to는 위 문장 번호 범위 안에서 연속되게 나눈다.`, { tier: 'default' });
    o.parts = o.parts.filter(x => x.to < from || x.from > to).concat((r.parts || []).map(x => ({ ...x, from: Number(x.from), to: Number(x.to) }))).sort((a, b) => a.from - b.from);
    o.chunksDone = [...new Set([...(o.chunksDone || []), k])];
  } else {
    const r = await aiCall(`과제: 논문 전체 논지 정리
논문: ${paperLine(p)}
구간 요약:
${o.parts.map(x => `[${x.from}-${x.to}] ${x.title}: ${x.summary}`).join('\n')}
형식:{"thesis":"논문의 중심 주장","flow":"논증 흐름 요약","unsure":[]}`);
    Object.assign(o, r, { complete: true });
  }
  o.u = now(); save('outline', p.id, o);
}

/* ---------- the queue: runs automatically while the artifact is open and online ---------- */
const SERIAL_KINDS = new Set(['W', 'G', 'L', 'O']); // these build the shared word and grammar books, so one at a time
const PREP = {
  state: '', cur: null, until: 0, rl: 0, paused: false, running: false, fails: {}, doneN: 0, lastErr: '', par: 3, okRun: 0, inflight: new Map(),
  label() {
    if (!APP.cap.sample) return 'AI 분석 불가';
    return { running: '교재 준비 중' + (this.inflight.size > 1 ? ` ×${this.inflight.size}` : ''), idle: '교재 준비 완료', paused: '자동 분석 일시정지', offline: '인터넷 연결 대기', hidden: '앱 비활성 — 일시정지', limited: '사용량 제한 — 일시정지', denied: 'Claude 사용 미허용', full: '저장 공간 가득 참 — 분석 멈춤', '': '' }[this.state] ?? '';
  },
  detail() {
    if (this.state === 'running' && this.cur) return this.cur.desc;
    if (this.state === 'limited') return `${new Date(this.until).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 이후 다시 시도합니다.`;
    if (this.state === 'idle') return '등록된 논문의 학습 자료가 모두 준비되었습니다(실패한 항목 제외).';
    return '';
  },
  start() { this.kick(); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.kick(); }); },
  kick() { if (!this.running) setTimeout(() => this.loop(), 50); },
  maxPar() { return Math.max(1, Math.min(5, Number(APP.st.settings.prepPar) || 3)); },
  limit() { this.par = 1; this.okRun = 0; this.rl++; this.until = now() + Math.min(30, 3 * 2 ** (this.rl - 1)) * 60e3; this.state = 'limited'; setTimeout(() => this.kick(), this.until - now() + 1000); },
  failKey: t => t.kind + '|' + (t.pid || '') + '|' + (t.sid || t.key || t.k || ''),
  canTry(t) { const f = this.fails[this.failKey(t)]; return !f || (f.n < 3 && now() > f.t + 2 ** f.n * 60e3); },
  failed(t, e) { const k = this.failKey(t); const f = this.fails[k] || (this.fails[k] = { n: 0 }); f.n++; f.t = now(); f.msg = aiMsg(e); this.lastErr = `${t.desc}: ${f.msg}`; },
  async next(busy = { keys: new Set(), serial: false }) {
    const ok = t => this.canTry(t) && !busy.keys.has(this.failKey(t)) && !(SERIAL_KINDS.has(t.kind) && busy.serial);
    const cur = APP.st.cursor;
    const ps = Object.values(APP.papers).filter(p => p.status === 'ready' && !p.del && !p.purged && !p.ext).sort((a, b) => (b.id === cur?.pid) - (a.id === cur?.pid) || (a.added || 0) - (b.added || 0));
    for (const p of ps) {
      await loadPaperData(p.id); const T = APP.text[p.id]; if (!T.s.length) continue;
      const lessons = T.s.filter(isLesson);
      let startI = 0; if (cur?.pid === p.id) startI = Math.max(0, lessons.findIndex(x => x.id === cur.sid));
      const order = lessons.slice(startI).concat(lessons.slice(0, startI));
      const o = APP.outline[p.id]; const nChunks = Math.ceil(T.s.length / 70);
      // the current sentence and the next two come before the paper outline
      for (let w = 0; w < order.length; w++) {
        const s = order[w]; const m = APP.mat[p.id + '_' + s.id];
        let wait = false; // translation and the rest need this sentence's word and grammar analysis first
        for (const part of ['W', 'G']) if (!partDone(m, part, s)) { const t = { kind: part, pid: p.id, sid: s.id, desc: `${p.title || '논문'} · 문장 ${lessons.indexOf(s) + 1} ${part === 'W' ? '어휘 분석' : '문법·구조 분석'}` }; if (ok(t)) return t; wait = true; break; }
        if (wait) continue;
        const lt = this.lessonTask(p, m, ok); if (lt) return lt;
        if (!partDone(m, 'T', s)) { const t = { kind: 'T', pid: p.id, sid: s.id, desc: `${p.title || '논문'} · 문장 ${lessons.indexOf(s) + 1} 진단 자료·기준 번역` }; if (ok(t)) return t; continue; }
        if (!partDone(m, 'X', s)) { const t = { kind: 'X', pid: p.id, sid: s.id, desc: `${p.title || '논문'} · 문장 ${lessons.indexOf(s) + 1} 확인 문제·응용 예문` }; if (ok(t)) return t; }
        const ci = Math.floor(T.idx.get(s.id) / 70);
        if (!(o?.chunksDone || []).includes(ci)) { const t = { kind: 'O', pid: p.id, k: ci, desc: `${p.title || '논문'} · 논증 구조 파악 (${ci + 1}/${nChunks} 구간)` }; if (ok(t)) return t; }
        if ((o?.chunksDone || []).includes(ci) && !partDone(m, 'P', s)) { const t = { kind: 'P', pid: p.id, sid: s.id, desc: `${p.title || '논문'} · 문장 ${lessons.indexOf(s) + 1} 철학적 해설` }; if (ok(t)) return t; }
      }
      if (o && !o.complete && (o.chunksDone || []).length >= nChunks) { const t = { kind: 'O', pid: p.id, k: nChunks, desc: `${p.title || '논문'} · 전체 논지 정리` }; if (ok(t)) return t; }
    }
    return null;
  },
  lessonTask(p, m, ok = t => this.canTry(t)) {
    if (!m?.G) return null;
    const want = [];
    for (const g of m.G.gram || []) { want.push([g.key, g.name, g.span]); (g.prereq || []).forEach(x => want.push([x.key, x.name, ''])); }
    for (let depth = 0; depth < 2; depth++) for (const [k] of want.slice()) (APP.gram[k]?.prereq || []).forEach(x => want.push([x.key, x.name, '']));
    for (const [key, name, span] of want) if (!APP.gram[key]) { const t = { kind: 'L', key, lang: p.lang, name, sample: span ? cleanT(APP.text[p.id].s[APP.text[p.id].idx.get(m.sid)].t) : '', desc: `문법 수업 자료: ${name || key}` }; if (ok(t)) return t; }
    return null;
  },
  async run(t) {
    const p = APP.papers[t.pid];
    try {
      if (t.kind === 'L') await taskL(t.lang, t.key, t.name, t.sample);
      else if (t.kind === 'O') await taskOutline(p, t.k);
      else { const s = APP.text[t.pid].s[APP.text[t.pid].idx.get(t.sid)]; await ({ W: taskW, G: taskG, T: taskT, X: taskX, P: taskP })[t.kind](p, s); }
      this.rl = 0; this.doneN++;
      if (++this.okRun >= 12 && this.par < this.maxPar()) { this.par++; this.okRun = 0; } // calm for a while: allow one more at a time
      return true;
    } catch (e) {
      if (e?.code === 'rate_limited' || /too many|concurren|429|overloaded/i.test(String(e?.message || e?.code || ''))) { this.limit(); return false; }
      if (e?.code === 'not_granted') { this.state = 'denied'; this.paused = true; return false; }
      if (e?.code === 'offline') { this.state = 'offline'; return false; }
      this.failed(t, e); return false;
    }
  },
  async loop() {
    if (this.running) return; this.running = true;
    const fly = this.inflight;
    try {
      for (;;) {
        if (!APP.cap.sample) { this.state = 'noai'; break; }
        if (this.paused || !APP.st.settings.auto) { if (this.state !== 'denied') this.state = 'paused'; break; }
        if (!navigator.onLine) { this.state = 'offline'; break; }
        if (document.visibilityState !== 'visible') { this.state = 'hidden'; break; }
        if (this.until > now()) { this.state = 'limited'; break; }
        if (WQ.full) { this.state = 'full'; break; }
        if (AI.busy) { await sleep(1500); continue; }
        const cap = Math.max(1, Math.min(this.par, this.maxPar()));
        while (fly.size < cap && this.until <= now()) {
          const busy = { keys: new Set(fly.keys()), serial: [...fly.values()].some(v => SERIAL_KINDS.has(v.t.kind)) };
          const t = await this.next(busy); if (!t) break;
          const k = this.failKey(t);
          const pr = this.run(t).finally(() => { fly.delete(k); prepUI(); });
          fly.set(k, { t, pr }); this.cur = t; this.state = 'running'; headerStatus(); prepUI();
          await sleep(200);
        }
        if (!fly.size) { if (this.until > now()) { this.state = 'limited'; break; } this.state = 'idle'; break; }
        await Promise.race([...fly.values()].map(v => v.pr));
        await sleep(200);
      }
    } finally {
      await Promise.allSettled([...fly.values()].map(v => v.pr));
      this.running = false; this.cur = null; headerStatus(); prepUI();
    }
  }
};
function prepUI() { if (['library', 'settings'].includes(APP.view)) rerender(); else if (APP.view === 'read') { const el = $('#prepline'); if (!el) return; const x = typeof LC === 'function' && LC(); if (x && sentReady(x.p.id, x.s) && !APP.ui.preparing) { rerender(); return; } el.textContent = PREP.label() + (PREP.detail() ? ' — ' + PREP.detail() : ''); } }
async function prepNow(pid, sid) { // make the current sentence ready right away (used when the learner opens an unprepared sentence)
  const p = APP.papers[pid]; const s = APP.text[pid].s[APP.text[pid].idx.get(sid)];
  if (p.purged) { toast('이 항목은 온라인 교재를 비웠습니다. 휴대폰에서 공부하거나 ··· → 온라인에서 다시 준비하기를 누르세요.'); return false; }
  for (const part of ['W', 'G', 'T']) {
    let guard = 0;
    while (!partDone(APP.mat[pid + '_' + sid], part, s) && guard++ < 6) {
      AI.busy++; APP.ui.preparing = `${part === 'W' ? '어휘' : part === 'G' ? '문법·구조' : '진단 자료'} 준비 중…`; rerender();
      try { await ({ W: taskW, G: taskG, T: taskT })[part](p, s); }
      catch (e) { toast(aiMsg(e)); if (e?.code === 'rate_limited') PREP.limit(); return false; }
      finally { AI.busy--; APP.ui.preparing = ''; }
      if (part === 'G') { let lt; let g2 = 0; while ((lt = PREP.lessonTask(p, APP.mat[pid + '_' + sid])) && g2++ < 12) { AI.busy++; try { await taskL(lt.lang, lt.key, lt.name, lt.sample); } catch (e) { PREP.failed(lt, e); break; } finally { AI.busy--; } } }
    }
  }
  rerender(); return true;
}

/* ---------- live diagnosis & evaluation ---------- */
async function aiDiagnose(p, s, first) {
  const m = APP.mat[p.id + '_' + s.id]; const ws = wordToks(s.t);
  const keys = [...new Set([...Object.values(m.W?.tok || {}).map(t => t.key), ...(m.G?.gram || []).map(g => g.key)])];
  const mark = a => (a || []).map(i => ws[i]).join(', ') || '(없음)';
  return aiLive('diag', `과제: 학습자의 최초 해석 진단
언어: ${LANGS[p.lang].name}
문장: ${cleanT(s.t)}
토큰 번호: ${numbered(s.t)}
기준 번역(학습자에게 아직 공개하지 않음): ${m.T?.trans?.natural || ''} / 직역: ${m.T?.trans?.literal || ''}
꼭 들어가야 할 의미: ${(m.T?.points || []).map((x, i) => `${i}) ${x.span} → ${x.meaning}`).join(' ; ')}
예상 오류: ${(m.T?.errors || []).map(e => e.id + ' ' + e.desc).join(' ; ')}
사용 가능한 키(단어·문법): ${keys.join(', ')}
학습자 표시 — 모르는 단어: ${mark(first.unk)} / 확신 없음: ${mark(first.unsure)} / 주어로 표시: ${mark(first.subj)} / 동사로 표시: ${mark(first.verb)} / 전혀 모르겠음: ${first.giveup ? '예' : '아니오'}
학습자 해석: "${first.text || ''}"
학습자의 기존 지식 상태:
${knowSummary(keys)}
규칙:
- 맞게 이해한 부분을 먼저 구체적으로 찾는다. 표현이 달라도 의미·문법 관계가 맞으면 맞은 것이다.
- 오류마다 어떤 어휘·문법 지식이 부족해서 생겼는지 원인을 적는다. 해석만으로 원인을 확정할 수 없으면 certain:false로 두고 ask에 짧은 객관식 진단 질문을 만든다(최대 3개, 한 질문에 한 가지만).
- plan: 가르칠 키를 순서대로(선행 지식 먼저). 이미 독립적으로 아는 것은 skip.
- summary는 학습자에게 보여 줄 한두 문장. 정답 번역을 드러내지 않는다.
형식:{"right":[{"span":"","note":""}],"errors":[{"type":"word|pos|infl|grammar|subj-verb|obj-comp|modifier|conj|clause|logic|term","span":"","desc":"","cause":"","keys":[],"certain":true}],"ask":[{"q":"","options":["",""],"answer":0,"keys":[],"onWrong":""}],"plan":[],"skip":[],"summary":""}`);
}
async function aiReinterp(p, s, first, re, diag) {
  const m = APP.mat[p.id + '_' + s.id];
  return aiLive('re', `과제: 재해석 평가
문장: ${cleanT(s.t)}
기준 번역(비공개): ${m.T?.trans?.natural || ''} / 직역: ${m.T?.trans?.literal || ''}
꼭 들어가야 할 의미: ${(m.T?.points || []).map((x, i) => `${i}) ${x.span} → ${x.meaning}`).join(' ; ')}
최초 해석: "${first?.text || '(없음)'}"
최초 진단 오류: ${(diag?.errors || []).map(e => e.desc).join(' ; ') || '(없음)'}
이번 재해석: "${re}"
규칙: 표현 차이는 오류가 아니다. 정답 번역을 드러내지 말고 피드백한다. keys는 위 문장의 단어(v:원형:품사키)·문법(g:키) 형식.
형식:{"ok":true,"pointsHit":[0],"resolved":[""],"remaining":[{"desc":"","keys":[]}],"new":[{"desc":"","keys":[]}],"applied":[{"key":"","desc":""}],"note":""}`);
}
async function aiJudge(kind, material, ref, answer) {
  return aiLive('judge', `과제: 학습자 답 평가 (${kind})
자료: ${material}
참고 답(학습자 비공개): ${ref || '(없음)'}
학습자 답: "${answer}"
규칙: 표현이 달라도 의미가 맞으면 정답. 철학적 질문은 하나의 표현을 강요하지 말고 저자의 주장에 대한 정확한 이해와 학습자의 독자적 해석·비판을 구분해 평가한다.
형식:{"ok":"yes|partial|no","good":"잘한 점","miss":"부족한 점","fix":"다음에 확인할 것","own":"학습자 자신의 해석·비판에 해당하는 부분(있다면)"}`);
}
async function aiAltExplain(lang, key, failedQ) {
  const g = APP.gram[key];
  return aiLive('alt', `과제: 다른 방식의 더 쉬운 설명
언어: ${LANGS[lang].name}
문법: ${g?.name || key}
기존 설명: ${g?.def || ''} ${g?.how || ''}
학습자가 틀린 문제: ${failedQ || ''}
규칙: 같은 설명을 반복하지 말고 다른 비유·다른 예문으로 더 쉽게. 새 확인 문제 하나 포함.
형식:{"explain":"","ex":[{"t":"","ko":""}],"check":{"q":"","options":["","",""],"answer":0,"explain":""}}`);
}

/* ---------- PDF / TXT / MD import ---------- */
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('PDF 처리 도구를 불러오지 못했습니다(인터넷 연결 확인)')); document.head.appendChild(s); }); }
async function loadPdfjs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  const B = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  await loadScript(B + 'pdf.worker.min.js'); await loadScript(B + 'pdf.min.js');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = B + 'pdf.worker.min.js';
  return window.pdfjsLib;
}
const PDFS = {};
async function readPdf(file, onp) {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    onp(`PDF ${n}/${pdf.numPages}쪽 읽는 중`);
    const pg = await pdf.getPage(n); const vp = pg.getViewport({ scale: 1 }); const tc = await pg.getTextContent();
    const items = [];
    for (const it of tc.items) { if (typeof it.str !== 'string' || !it.str) continue; const t = it.transform; items.push({ s: it.str, x: t[4], y: t[5], w: it.width || 0, h: Math.abs(t[3]) || Math.hypot(t[2], t[3]) || it.height || 10 }); }
    pages.push({ n, W: vp.width, H: vp.height, items });
  }
  return { pdf, pages };
}
function toLines(pg) {
  const txt = pg.items.filter(i => i.s.trim()); const mid = pg.W / 2;
  const cross = txt.filter(i => i.x < mid - 6 && i.x + i.w > mid + 6).length, L = txt.filter(i => i.x + i.w <= mid + 6).length, R = txt.filter(i => i.x >= mid - 6).length;
  const two = txt.length > 30 && cross < txt.length * 0.04 && L > txt.length * 0.25 && R > txt.length * 0.25;
  const groups = two ? [pg.items.filter(i => i.x + i.w / 2 < mid), pg.items.filter(i => i.x + i.w / 2 >= mid)] : [pg.items];
  const lines = [];
  groups.forEach((g, col) => {
    const arr = g.slice().sort((a, b) => b.y - a.y || a.x - b.x); let cur = null;
    for (const it of arr) {
      if (cur && Math.abs(it.y - cur.y) <= Math.max(2, Math.max(cur.h, it.h) * 0.5)) { cur.items.push(it); if (it.h > cur.h && it.s.trim()) { cur.h = it.h; cur.y = it.y; } }
      else { cur = { y: it.y, h: it.h, col, items: [it] }; lines.push(cur); }
    }
  });
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x); let s = '', pe = null;
    for (const it of l.items) {
      const sup = it.h < l.h * 0.8 && /^\s*[\d*†‡]{1,3}\s*$/.test(it.s) && it.y > l.y + 0.5;
      const t = sup ? '⟦' + it.s.trim() + '⟧' : it.s;
      if (pe !== null && !sup) { const gap = it.x - pe; if (gap > l.h * 0.18 && !/\s$/.test(s) && !/^\s/.test(t)) s += ' '; }
      s += t; pe = it.x + it.w;
    }
    l.text = normLine(s); l.x = l.items[0].x; l.xe = pe;
  }
  return lines.filter(l => l.text);
}
function processPages(pages, pageStart, lang) {
  const P = pages.map(pg => ({ pg, lines: toLines(pg) }));
  let cover = null;
  P.forEach(o => { const all = o.lines.map(l => l.text).join(' '); o.cover = o.pg.n <= 2 && /use of the JSTOR archive|JSTOR is a not-for-profit|Stable URL:|This content downloaded from/i.test(all) && o.lines.length < 60 && /Source:/i.test(all); if (o.cover) cover = all; });
  const sz = []; P.forEach(o => !o.cover && o.lines.forEach(l => { for (let i = 0; i < Math.min(l.text.length, 200); i += 10) sz.push(l.h); }));
  sz.sort((a, b) => a - b); const body = sz.length ? sz[Math.floor(sz.length / 2)] : 10;
  const norm = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const cnt = {}; P.forEach(o => { if (o.cover) return; o.lines.forEach(l => { if (l.y > o.pg.H * 0.9 || l.y < o.pg.H * 0.08) { const k = norm(l.text); cnt[k] = (cnt[k] || 0) + 1; } }); });
  const real = P.filter(o => !o.cover).length;
  const heads = [], notes = [], paras = [], scanned = []; let refs = '', inRefs = false, cur = null, pidx = 0, pnum = pageStart, curN = null;
  for (const o of P) {
    if (o.cover) { heads.push(`[PDF ${o.pg.n}쪽] 표지(JSTOR 등) — 본문에서 제외`); continue; }
    const jp = pnum++;
    const bodyChars = o.lines.reduce((a, l) => a + l.text.length, 0);
    if (bodyChars < 40) { scanned.push({ n: o.pg.n, p: jp }); continue; }
    const L = o.lines.filter(l => {
      const edge = l.y > o.pg.H * 0.9 || l.y < o.pg.H * 0.08; if (!edge) return true;
      const k = norm(l.text);
      if (/^[-–—\s]*(#+|[ivxlcdm]+)[-–—\s]*$/i.test(l.text.replace(/\d/g, '#')) || (real >= 4 && cnt[k] >= 3) || /This content downloaded|All use subject to/i.test(l.text)) { heads.push(`[p.${jp}] ${l.text}`); return false; }
      return true;
    });
    const byY = L.slice().sort((a, b) => b.y - a.y);
    let fs = -1; for (let i = byY.length - 1; i >= 0; i--) { const l = byY[i]; if (l.h < body * 0.88 && l.y < o.pg.H * 0.5) fs = i; else break; }
    const fset = new Set(fs >= 0 ? byY.slice(fs) : []);
    byY.filter(l => fset.has(l)).forEach(l => {
      const m = l.text.match(/^(?:⟦([^⟧]{1,4})⟧|(\d{1,3})\.?\s|([*†‡§]))\s*(.*)$/);
      if (m) { curN = { p: jp, n: m[1] || m[2] || m[3], t: m[4] }; notes.push(curN); }
      else if (curN) { curN.t = /\p{L}-$/u.test(curN.t) && /^\p{Ll}/u.test(l.text) ? curN.t.slice(0, -1) + l.text : curN.t + ' ' + l.text; }
      else { curN = { p: jp, n: '?', t: l.text }; notes.push(curN); }
    });
    const B = L.filter(l => !fset.has(l));
    const colLeft = {}, colRight = {}; B.forEach(l => { colLeft[l.col] = Math.min(colLeft[l.col] ?? 1e9, l.x); colRight[l.col] = Math.max(colRight[l.col] ?? 0, l.xe); });
    const gaps = []; for (let i = 1; i < B.length; i++) if (B[i].col === B[i - 1].col) { const g = B[i - 1].y - B[i].y; if (g > 0) gaps.push(g); }
    gaps.sort((a, b) => a - b); const lg = gaps.length ? gaps[Math.floor(gaps.length / 2)] : body * 1.2;
    B.forEach((l, i) => {
      const prev = B[i - 1];
      if (!inRefs && l.h >= body * 0.95 && /^(references|bibliography|works cited|bibliographie|références|literatur|literaturverzeichnis)$/i.test(l.text)) { inRefs = true; return; }
      if (inRefs) { refs += (refs ? '\n' : '') + `[p.${jp}] ` + l.text; return; }
      const big = l.h > body * 1.2;
      let np = !cur || big || (cur && cur.x && !big);
      if (!np) {
        if (l.x > colLeft[l.col] + body * 0.8) np = true;
        else if (prev && prev.col === l.col && prev.y - l.y > lg * 1.6) np = true;
        else if (prev && /[.?!:"”]$/.test(prev.text) && prev.xe < colRight[prev.col] - body * 3) np = true;
      }
      if (np) { cur = { a: pidx++, segs: [], ...(big ? { x: 1 } : {}) }; paras.push(cur); }
      cur.segs.push({ t: l.text, page: jp });
    });
  }
  const sents = parasToSentences(paras, lang);
  return { sents, notes, heads, refs, scanned, cover };
}
function coverMeta(cover) {
  if (!cover) return null;
  const g = re => (cover.match(re) || [])[1]?.trim();
  return { title: g(/^(.*?)\s+Author\(s\):/i), author: g(/Author\(s\):\s*(.*?)\s+Source:/i), source: g(/Source:\s*(.*?)\s+(?:Published by|Stable URL)/i) };
}
async function importPaper(meta, file, rawText, onp) {
  const pid = meta.id || uid('p');
  const pageStart = Number(meta.pageStart) || 1;
  let res, lang = meta.lang && meta.lang !== 'auto' ? meta.lang : null;
  if (file && /pdf$/i.test(file.name || '') || file?.type === 'application/pdf') {
    const { pdf, pages } = await readPdf(file, onp); PDFS[pid] = pdf;
    onp('문단·문장 분리 중');
    const sample = pages.slice(0, 6).map(p => p.items.map(i => i.s).join(' ')).join(' ');
    lang = lang || detectLang(sample);
    res = processPages(pages, pageStart, lang);
  } else {
    const raw = rawText ?? await readFile(file);
    lang = lang || detectLang(raw);
    onp('문단·문장 분리 중');
    res = { sents: parasToSentences(parseText(raw, pageStart), lang), notes: [], heads: [], refs: '', scanned: [], cover: null };
  }
  const cm = coverMeta(res.cover);
  const p = APP.papers[pid] = {
    id: pid, author: meta.author || cm?.author || '', title: meta.title || cm?.title || (file?.name || '붙여넣은 원문').replace(/\.(pdf|txt|md|markdown)$/i, ''), titleKo: meta.titleKo || '', year: meta.year || '', journal: meta.journal || '', vol: meta.vol || '', pages: meta.pages || '', doi: meta.doi || '',
    source: meta.source || (file ? file.name : '직접 붙여넣기'), lang, pageStart, added: now(), u: now(), status: res.sents.length ? 'ready' : 'noText', cover: cm, scanned: res.scanned, heads: res.heads.length
  };
  APP.text[pid] = { s: res.sents, idx: new Map() };
  APP.fn[pid] = { pid, notes: res.notes, heads: res.heads, refs: res.refs };
  saveText(pid);
  return p;
}
async function ocrPage(pid, n) {
  const pdf = PDFS[pid]; if (!pdf) throw { message: 'PDF가 메모리에 없습니다. 같은 PDF를 다시 올려 주세요.' };
  const lim = await (APP.cap.sample.limits?.() || {}); if (lim && lim.images === false) throw { message: '이 환경에서는 이미지 판독을 쓸 수 없습니다' };
  const pg = await pdf.getPage(n); const vp = pg.getViewport({ scale: 2 });
  const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
  await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  return aiLive('ocr', `이 이미지는 학술 논문의 한 페이지다. 보이는 본문 텍스트를 한 글자도 고치거나 요약하지 말고 그대로 옮겨 적어라. 머리말·꼬리말(쪽 번호, 학술지명)은 빼라. 각주는 맨 끝의 "---각주---" 줄 아래에 적어라. 문단 사이는 빈 줄로 나눈다. 읽을 수 없는 부분은 [판독 불가]로 표시한다. 텍스트만 출력한다.`, { raw: true, images: [blob] });
}
