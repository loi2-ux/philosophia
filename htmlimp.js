'use strict';
/* PHILOSOPHIA — HTML import (Stanford Encyclopedia of Philosophy aware).
   Everything happens on the device: DOMParser builds an inert document, so scripts in the file never run.
   Output: sentences in study order (each footnote's sentences right after the sentence that cites it),
   a table of contents, figures/tables/pre blocks at their original place, bibliography and other end matter
   kept verbatim, and source/copyright information. */

const H_SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'CANVAS', 'VIDEO', 'AUDIO', 'LINK', 'META', 'HEAD', 'TITLE', 'MJX-ASSISTIVE-MML']);
const H_BLOCK = new Set(['P', 'LI', 'BLOCKQUOTE', 'DD', 'DT', 'DIV', 'UL', 'OL', 'DL', 'SECTION', 'ARTICLE', 'MAIN', 'CENTER', 'FIGURE', 'FIGCAPTION', 'TABLE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'ADDRESS']);
const H_FMT = { I: 'i', EM: 'i', CITE: 'i', VAR: 'i', DFN: 'i', B: 'b', STRONG: 'b', SUP: 'sup', SUB: 'sub', U: 'u', CODE: 'code', TT: 'code', KBD: 'code', SAMP: 'code' };
const NOTE_ID = /^(?:note|fn|footnote|endnote|n)[-_:]?\d+[a-z]?$/i;
const SEP_SKIP_IDS = new Set(['toc', 'academic-tools', 'article-banner', 'article-sidebar', 'header-wrapper', 'footer', 'site-navigation', 'search', 'article-nav', 'related-entries-nav', 'pubinfo']);
const END_HEAD = /^(?:\d+\.?\s*)?(bibliography|references|works cited|other internet resources|related entries|academic tools|acknowledg(?:e)?ments?|notes)\b/i;

const hBase = h => { try { return decodeURIComponent(String(h || '').split(/[?#]/)[0].split('/').pop() || ''); } catch (e) { return String(h || '').split(/[?#]/)[0].split('/').pop() || ''; } };
const hFrag = h => { const i = String(h || '').indexOf('#'); return i < 0 ? '' : String(h).slice(i + 1); };
const isNoteRef = a => { const h = a.getAttribute('href') || ''; const f = hFrag(h); if (!f) return false; if (/notes?\.html?$/i.test(hBase(h)) && f) return true; return /^#/.test(h) && NOTE_ID.test(f); };

/* ---------- inline text with formatting ranges ---------- */
function newBuf() { return { s: '', fmt: [], anchors: [], refs: [] }; }
function bufAdd(B, text) {
  let t = String(text).replace(/[  -​  　]/g, ' ').replace(/[\r\n\t ]+/g, ' ');
  if (!t) return;
  if ((!B.s || B.s.endsWith(' ')) && t.startsWith(' ')) t = t.slice(1);
  B.s += t;
}
function walkInline(node, B, O) {
  if (node.nodeType === 3) { bufAdd(B, node.nodeValue); return; }
  if (node.nodeType !== 1) return;
  const el = node, tag = el.tagName.toUpperCase();
  if (O.skip && O.skip.has(el)) return;
  if (tag === 'SCRIPT') { // MathJax 2 keeps the TeX source in a script element
    const ty = (el.getAttribute('type') || '').toLowerCase();
    if (ty.startsWith('math/tex')) { const a = B.s.length; bufAdd(B, (/display/.test(ty) ? '\\[' : '\\(') + el.textContent.trim() + (/display/.test(ty) ? '\\]' : '\\)')); B.fmt.push([a, B.s.length, 'math']); }
    return;
  }
  const cls = (el.getAttribute('class') || '');
  if (tag === 'MJX-CONTAINER' || tag === 'MATH') { // MathJax 3 / MathML: keep the readable text
    const m = tag === 'MATH' ? el : el.querySelector('math'); const t = ((m || el).getAttribute('alttext') || (m || el).textContent).replace(/\s+/g, ' ').trim();
    if (B.s && !B.s.endsWith(' ')) bufAdd(B, ' '); const a = B.s.length; bufAdd(B, t); B.fmt.push([a, B.s.length, 'math']); bufAdd(B, ' '); return;
  }
  if (/MathJax_Preview|MathJax_Display|MJX_Assistive|(?:^|\s)MathJax(?:_SVG|_CHTML)?(?:\s|$)/.test(cls) && tag !== 'DIV') return; // rendered copies of the TeX kept in the script element
  if (H_SKIP.has(tag)) return;
  const idn = el.getAttribute('id') || el.getAttribute('name') || '';
  if (O.noteTargets && idn && NOTE_ID.test(idn)) { B.anchors.push(idn); if (tag === 'A' && /^\s*\[?\s*\d+[a-z]?\s*\]?\s*\.?\s*$/i.test(el.textContent)) return; }
  if (O.noteTargets && tag === 'A' && /^\s*(?:[↩↑⤴^]|back|return)\s*$/i.test(el.textContent)) return; // back-links inside notes
  if (tag === 'A' && isNoteRef(el)) { emitRef(B, hFrag(el.getAttribute('href')), el.textContent, O); return; }
  if (tag === 'SUP') { const a = el.querySelector('a'); if (a && isNoteRef(a) && el.textContent.replace(/[\[\]\s]/g, '') === a.textContent.replace(/[\[\]\s]/g, '')) { emitRef(B, hFrag(a.getAttribute('href')), a.textContent, O); return; } }
  if (tag === 'BR') { bufAdd(B, ' '); return; }
  if (tag === 'IMG') { const alt = (el.getAttribute('alt') || '').trim(); if (alt && alt.length <= 12) bufAdd(B, alt); else O.inlineImgs && O.inlineImgs.push({ src: el.getAttribute('src') || '', alt }); return; }
  const f = H_FMT[tag];
  const isBlock = H_BLOCK.has(tag);
  if (isBlock) bufAdd(B, ' ');
  const a = B.s.length;
  for (const c of el.childNodes) walkInline(c, B, O);
  if (f && B.s.length > a) B.fmt.push([a, B.s.length, f]);
  if (isBlock) bufAdd(B, ' ');
}
function emitRef(B, frag, text, O) {
  let lab = String(text || '').replace(/[\[\]\s()]/g, '');
  if (!lab || lab.length > 4 || /[⟦⟧]/.test(lab)) lab = String((O.refN = (O.refN || 0) + 1));
  if (B.s && !B.s.endsWith(' ')) { /* attach directly to the preceding word or punctuation */ }
  B.s += '⟦' + lab + '⟧'; B.refs.push({ lab, id: frag });
}
function finishBuf(B) {
  // TeX delimiters written as text (\( … \), \[ … \], $$ … $$)
  const re = /\\\((.+?)\\\)|\\\[(.+?)\\\]|\$\$(.+?)\$\$/g; let m;
  while ((m = re.exec(B.s))) { const a = m.index, b = a + m[0].length; if (!B.fmt.some(([x, y, t]) => t === 'math' && x <= a && y >= b)) B.fmt.push([a, b, 'math']); }
  const lead = B.s.length - B.s.replace(/^\s+/, '').length; const s = B.s.trim();
  const fmt = B.fmt.map(([a, b, t]) => [Math.max(0, a - lead), Math.min(s.length, b - lead), t]).filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  return { s, fmt, anchors: B.anchors, refs: B.refs };
}

/* ---------- block walk: paragraphs, headings, tables, figures, preformatted text ---------- */
function hasBlockChild(el) { for (const c of el.children) if (H_BLOCK.has(c.tagName.toUpperCase()) && !H_SKIP.has(c.tagName.toUpperCase())) return true; return false; }
function walkBlocks(root, out, O) {
  let run = [];
  const flush = () => { if (!run.length) return; const B = newBuf(); run.forEach(n => walkInline(n, B, O)); run = []; pushPara(out, finishBuf(B), O); };
  for (const n of root.childNodes) {
    if (n.nodeType === 3) { if (n.nodeValue.trim()) run.push(n); continue; }
    if (n.nodeType !== 1) continue;
    const el = n, tag = el.tagName.toUpperCase(); const id = el.getAttribute('id') || '';
    if (O.skip && O.skip.has(el)) { flush(); continue; }
    if (id && SEP_SKIP_IDS.has(id)) { flush(); continue; }
    if (H_SKIP.has(tag) && !(tag === 'SCRIPT' && /math\/tex/i.test(el.getAttribute('type') || ''))) { flush(); continue; }
    if (!H_BLOCK.has(tag)) { run.push(n); continue; }
    flush();
    if (/^H[1-6]$/.test(tag)) { const B = newBuf(); walkInline(el, B, O); const t = finishBuf(B).s.replace(/⟦[^⟧]*⟧/g, '').trim(); if (t) out.push({ k: 'h', lv: Number(tag[1]), t, id: id || el.querySelector('[id],[name]')?.getAttribute('id') || el.querySelector('[name]')?.getAttribute('name') || '' }); continue; }
    if (tag === 'HR') continue;
    if (tag === 'TABLE') { out.push({ k: 'table', html: cleanTable(el), t: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 300) }); continue; }
    if (tag === 'PRE') { out.push({ k: 'pre', t: el.textContent.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '') }); continue; }
    if (tag === 'FIGURE') { const img = el.querySelector('img'); const cap = el.querySelector('figcaption'); if (img) out.push({ k: 'img', src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '', cap: cap ? cap.textContent.replace(/\s+/g, ' ').trim() : '' }); const tb = el.querySelector('table'); if (tb) out.push({ k: 'table', html: cleanTable(tb), t: tb.textContent.replace(/\s+/g, ' ').trim().slice(0, 300) }); continue; }
    if (tag === 'LI' || tag === 'DD' || tag === 'DT' || tag === 'P' || tag === 'BLOCKQUOTE' || tag === 'DIV' || tag === 'CENTER' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'MAIN' || tag === 'ADDRESS' || tag === 'FIGCAPTION') {
      const only = [...el.children]; const imgOnly = only.length && only.every(c => c.tagName.toUpperCase() === 'IMG' || c.tagName.toUpperCase() === 'BR') && !el.textContent.trim();
      if (imgOnly) { only.filter(c => c.tagName.toUpperCase() === 'IMG').forEach(img => out.push({ k: 'img', src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '', cap: '' })); continue; }
      if (hasBlockChild(el)) { const q = O.quote; if (tag === 'BLOCKQUOTE') O.quote = 1; walkBlocks(el, out, O); O.quote = q; continue; }
      const B = newBuf(); walkInline(el, B, O); const P = finishBuf(B); if (tag === 'BLOCKQUOTE' || O.quote) P.q = 1; pushPara(out, P, O); continue;
    }
    walkBlocks(el, out, O); // UL, OL, DL …
  }
  flush();
}
function pushPara(out, P, O) {
  (O.inlineImgs || []).splice(0).forEach(im => out.push({ k: 'img', src: im.src, alt: im.alt, cap: '' }));
  if (!P.s && !P.anchors.length) return;
  out.push({ k: 'p', ...P });
}
function cleanTable(tb) {
  const keep = new Set(['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'I', 'EM', 'B', 'STRONG', 'SUP', 'SUB', 'BR', 'CODE']);
  const rec = n => {
    if (n.nodeType === 3) return esc(n.nodeValue.replace(/\s+/g, ' '));
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toUpperCase(); if (H_SKIP.has(tag)) return '';
    if (tag === 'IMG') return esc(n.getAttribute('alt') || '');
    const inner = [...n.childNodes].map(rec).join('');
    if (!keep.has(tag)) return inner;
    const t = tag.toLowerCase(); if (t === 'br') return '<br>';
    const at = ['colspan', 'rowspan'].map(k => n.getAttribute(k) && /^\d+$/.test(n.getAttribute(k)) ? ` ${k}="${n.getAttribute(k)}"` : '').join('');
    return `<${t}${at}>${inner}</${t}>`;
  };
  return rec(tb);
}

/* ---------- classify a saved page ---------- */
function htmlInfo(name, raw) {
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const meta = n => doc.querySelector(`meta[name="${n}"],meta[property="${n}"]`)?.getAttribute('content') || '';
  const saved = (raw.slice(0, 600).match(/<!--\s*saved from url=\(\d+\)(\S+?)\s*-->/i) || [])[1] || '';
  const url = saved || doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || meta('og:url') || meta('citation_public_url') || meta('DC.identifier') || '';
  const slug = (url.match(/plato\.stanford\.edu\/(?:archives\/[^/]+\/)?entries\/([^/#?]+)/i) || [])[1] || '';
  const tail = slug ? hBase(url.split(/entries\/[^/]+/i)[1] || '') : hBase(name);
  const ttl = (doc.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim();
  const ae = doc.getElementById('aueditable');
  const h1 = (ae?.querySelector('h1') || doc.querySelector('article h1,main h1,[role="main"] h1') || [...doc.querySelectorAll('h1')].find(h => !h.closest('header,nav,footer,aside')) || doc.querySelector('h1'))?.textContent.replace(/\s+/g, ' ').trim() || '';
  const firstH = (ae?.querySelector('h1,h2') || doc.querySelector('h1,h2'))?.textContent.replace(/\s+/g, ' ').trim() || '';
  const sep = !!(slug || /Stanford Encyclopedia of Philosophy/i.test(ttl) || doc.getElementById('aueditable'));
  let role = 'main';
  const notesHead = firstH.match(/^Notes to\s+(.+)$/i) || ttl.match(/^\s*Notes to\s+(.+)$/i);
  const noteEls = doc.querySelectorAll('[id^="note-"],[name^="note-"],[id^="note"],[name^="note"]').length;
  const isMainLike = !!(doc.getElementById('main-text') || doc.getElementById('preamble') || doc.getElementById('pubinfo'));
  const paras = (ae || doc.body)?.querySelectorAll('p').length || 0;
  if (/^notes?\.html?$/i.test(tail) || /(^|[\s_-])notes?([\s_.-]|$)|notes to/i.test(name) || /^\s*Notes to\b/i.test(ttl) || notesHead) role = 'notes';
  // a SEP supplement may carry a few numbered notes of its own; it is still a supplement
  else if (/^Supplement to\b/i.test(h1) || /^Supplement to\b/i.test(firstH) || (slug && tail && !/^(index|notes?)\.html?$/i.test(tail))) role = 'supp';
  else if (!isMainLike && noteEls >= 1 && noteEls * 2 >= paras) role = 'notes';
  else if (sep && !doc.getElementById('main-text') && !doc.getElementById('preamble') && !doc.getElementById('pubinfo')) role = 'supp';
  else if (slug && tail && !/^index\.html?$/i.test(tail)) role = 'supp';
  const cleanTitle = t => t.replace(/\s*\((?:The\s+)?Stanford Encyclopedia of Philosophy(?:\/[^)]*)?\)\s*$/i, '').replace(/^Notes to\s+/i, '').replace(/^Supplement to\s+/i, '').trim();
  let title = cleanTitle(h1 || ttl);
  if (role === 'supp') { const part = ttl.replace(/\s*\((?:The\s+)?Stanford Encyclopedia of Philosophy[^)]*\)\s*$/i, '').split(/\s+>\s+/)[1]; const h2 = (ae || doc).querySelector('h2')?.textContent.replace(/\s+/g, ' ').trim(); if (/^Supplement to\b/i.test(h1) || !h1) title = (h2 || part || title); else if (part) title = part; }
  return { name, raw, doc, url, slug, tail: tail || name, role, sep, title, pageTitle: cleanTitle(ttl), notesOf: notesHead ? cleanTitle(notesHead[1]) : '' };
}

/* ---------- extract one page ---------- */
function extractPage(info, O = {}) {
  const doc = info.doc; const root = doc.getElementById('aueditable') || doc.querySelector('article') || doc.querySelector('main,[role="main"]') || doc.body;
  if (!root) return { paras: [], refs: '', extras: [], meta: {} };
  // in-page footnotes (generic pages): the containers of the note targets are read as notes, not as body text
  const skip = new Set(); O.skip = skip;
  const refIds = [...doc.querySelectorAll('a[href]')].filter(a => /^#/.test(a.getAttribute('href') || '') && isNoteRef(a)).map(a => hFrag(a.getAttribute('href')));
  const inPage = new Map();
  for (const id of new Set(refIds)) { const t = doc.getElementById(id) || doc.querySelector(`[name="${CSS.escape(id)}"]`); if (!t) continue; const box = t.closest('ol,ul,section,div,dl,aside,footer') || t.parentElement; if (box && box !== root && !box.contains(root) && !box.contains(doc.getElementById('main-text') || null)) skip.add(box); }
  for (const box of skip) { const n = readNotes(box); n.forEach((v, k) => inPage.set(k, v)); }
  const meta = {};
  const pub = doc.getElementById('pubinfo')?.textContent.replace(/\s+/g, ' ').trim() || '';
  if (pub) { meta.pubinfo = pub; meta.firstPub = (pub.match(/First published\s+([^;]+)/i) || [])[1]?.trim() || ''; meta.revised = (pub.match(/(?:substantive )?revision\s+(.+)$/i) || [])[1]?.trim() || ''; }
  const cpEl = doc.getElementById('article-copyright');
  if (cpEl) { meta.copyright = cpEl.textContent.replace(/\s+/g, ' ').trim(); const by = cpEl.innerHTML.split(/<br\s*\/?>/i).slice(1).map(h => new DOMParser().parseFromString(h, 'text/html').body.textContent.replace(/<[^>]*>|\s+/g, ' ').replace(/\s*<.*$/, '').replace(/\s+[\w.+-]+@\S+/, '').trim()).filter(Boolean); if (by.length) meta.authors = by.map(b => b.replace(/\s*\S+@\S+.*$/, '').trim()).filter(Boolean); }
  const ma = [...doc.querySelectorAll('meta[name="citation_author"],meta[name="DC.creator"],meta[name="author"]')].map(m => m.getAttribute('content')).filter(Boolean);
  if (ma.length && !meta.authors?.length) meta.authors = ma;
  const blocks = []; const ext = []; let mode = 'body'; let curExt = null;
  const wantRoot = [...root.children];
  const pushTo = (b) => { if (mode === 'body') blocks.push(b); else if (curExt) curExt.items.push(b); };
  for (const el of wantRoot) {
    const id = el.getAttribute('id') || ''; const tag = el.tagName.toUpperCase();
    if (skip.has(el) || SEP_SKIP_IDS.has(id) || H_SKIP.has(tag)) continue;
    if (tag === 'H1' && !O.keepH1) continue;
    if (['bibliography', 'other-internet-resources', 'related-entries', 'acknowledgments', 'acknowledgements'].includes(id)) { const tmp = []; walkBlocks(el, tmp, O); const h = tmp.find(b => b.k === 'h'); ext.push({ id, t: h?.t || id, items: tmp.filter(b => b !== h) }); continue; }
    const tmp = []; walkBlocks({ childNodes: [el] }, tmp, O);
    for (const b of tmp) {
      if (b.k === 'h' && b.lv <= 3) { if (END_HEAD.test(b.t)) { mode = 'ext'; curExt = { id: b.id, t: b.t, lv: b.lv, items: [] }; ext.push(curExt); continue; } if (mode === 'ext' && b.lv <= (curExt?.lv || 2)) { mode = 'body'; curExt = null; } }
      pushTo(b);
    }
  }
  const extras = ext.map(e => ({ t: e.t, body: e.items.map(b => b.k === 'p' ? b.s.replace(/⟦[^⟧]*⟧/g, '') : b.k === 'h' ? '\n' + b.t : b.k === 'pre' ? b.t : b.k === 'table' ? b.t : '').filter(Boolean).join('\n') }));
  const bib = extras.find(e => /bibliograph|references|works cited/i.test(e.t));
  return { blocks, extras: extras.filter(e => e !== bib && !/^academic tools/i.test(e.t)).map(e => ({ ...e, body: e.body.trim() })), refs: bib ? bib.body.trim() : '', meta, inPage, title: info.title };
}
function readNotes(container) {
  const out = []; const O = { noteTargets: true };
  walkBlocks(container, out, O);
  const notes = new Map(); let cur = null;
  for (const b of out) {
    if (b.k !== 'p') continue;
    const tgt = (b.anchors || []).find(a => NOTE_ID.test(a));
    if (tgt) { cur = { id: tgt, paras: [] }; notes.set(tgt, cur); }
    if (!cur) continue;
    let s = b.s, fmt = b.fmt; const lead = s.length - s.replace(/^[\s.):\]]+/, '').length; if (lead) { s = s.slice(lead); fmt = fmt.map(([a, c, t]) => [a - lead, c - lead, t]).filter(([a, c]) => c > 0).map(([a, c, t]) => [Math.max(0, a), c, t]); }
    if (s) cur.paras.push({ s, fmt, q: b.q });
  }
  if (!notes.size) { // no note anchors: paragraphs or list items that start with their number
    let cur2 = null; let li = 0;
    for (const b of out) { if (b.k !== 'p') continue; const m = b.s.match(/^\[?(\d{1,3})\]?[.)]?\s+/);
      if (m) { const lab = m[1]; cur2 = { id: 'note-' + lab, paras: [] }; notes.set('note-' + lab, cur2); notes.set(lab, cur2); const cut = m[0].length; cur2.paras.push({ s: b.s.slice(cut), fmt: (b.fmt || []).map(([a, c, t]) => [a - cut, c - cut, t]).filter(([a, c]) => c > 0).map(([a, c, t]) => [Math.max(0, a), c, t]) }); }
      else if (cur2) cur2.paras.push({ s: b.s, fmt: b.fmt || [] }); }
  }
  return notes;
}
function readNotesDoc(info) { const doc = info.doc; const root = doc.getElementById('aueditable') || doc.querySelector('article,main') || doc.body; return readNotes(root); }

/* ---------- sentences ---------- */
function htmlSentences(blocks, lang, keep, used) {
  const sents = [], toc = [], blk = []; let a = 0, h = -1, last = null;
  const nid = () => { let id; do { id = 's' + Math.random().toString(36).slice(2, 8); } while (used.has(id)); used.add(id); return id; };
  for (const b of blocks) {
    if (b.k === 'h') { h = toc.length; toc.push({ lv: b.lv, t: b.t, id: b.id, sid: null }); continue; }
    if (b.k !== 'p') { blk.push({ ...b, after: last }); continue; }
    for (const sp of splitSentences(b.s, lang)) {
      const st = sp.a, en = sp.a + sp.t.length; const fmt = (b.fmt || []).filter(([x, y]) => y > st && x < en).map(([x, y, t]) => [Math.max(0, x - st), Math.min(sp.t.length, y - st), t]);
      const k = keep && keep.get('|' + sp.t); let id;
      if (k && !used.has(k.id)) { id = k.id; used.add(id); } else id = nid();
      const s = { id, t: sp.t, p: h + 1, a, h, ...(fmt.length ? { fmt } : {}), ...(b.q ? { q: 1 } : {}), ...(k?.x ? { x: 1 } : {}) };
      sents.push(s); last = id; for (const e of toc) if (!e.sid) e.sid = id;
    }
    a++;
  }
  return { sents, toc, blocks: blk };
}
/* put every footnote's sentences right after the first main sentence that cites it */
function insertNotes(main, notes, fnmap, lang, keep, used) {
  const out = []; const placed = new Set(); let a = 100000;
  const nid = () => { let id; do { id = 's' + Math.random().toString(36).slice(2, 8); } while (used.has(id)); used.add(id); return id; };
  const noteSents = (lab, owner) => {
    const n = notes.get(fnmap[lab]) || notes.get(lab); if (!n) return [];
    const r = [];
    for (const par of n.paras) { for (const sp of splitSentences(par.s, lang)) {
      const st = sp.a, en = sp.a + sp.t.length; const fmt = (par.fmt || []).filter(([x, y]) => y > st && x < en).map(([x, y, t]) => [Math.max(0, x - st), Math.min(sp.t.length, y - st), t]);
      const k = keep && keep.get(lab + '|' + sp.t); let id; if (k && !used.has(k.id)) { id = k.id; used.add(id); } else id = nid();
      r.push({ id, t: sp.t, p: owner.p, a, h: owner.h, f: lab, fo: owner.id, ...(fmt.length ? { fmt } : {}), ...(k?.x ? { x: 1 } : {}) });
    } a++; }
    return r;
  };
  for (const s of main) {
    out.push(s);
    const labs = [...s.t.matchAll(/⟦([^⟧]{1,4})⟧/g)].map(m => m[1]);
    for (const lab of labs) { if (placed.has(lab)) continue; const ns = noteSents(lab, s); if (ns.length) { placed.add(lab); out.push(...ns); } }
  }
  // notes nobody cites are kept at the end so nothing is lost
  const last = main[main.length - 1];
  for (const [lab, id] of Object.entries(fnmap)) if (!placed.has(lab) && last) { const ns = noteSents(lab, last); if (ns.length) { placed.add(lab); out.push(...ns); } }
  return { sents: out, placed };
}

/* ---------- group the selected files into entries and build papers ---------- */
function groupHtml(infos) {
  const mains = infos.filter(i => i.role === 'main');
  const groups = mains.map(m => ({ main: m, notes: null, supps: [] }));
  const find = i => groups.find(g => (i.slug && g.main.slug === i.slug)) || groups.find(g => i.notesOf && g.main.title && i.notesOf.toLowerCase() === g.main.title.toLowerCase()) || (groups.length === 1 && !i.slug ? groups[0] : null);
  const orphans = [];
  for (const i of infos) {
    if (i.role === 'main') continue;
    const g = find(i);
    if (!g) { orphans.push(i); continue; }
    if (i.role === 'notes' && !g.notes) g.notes = i; else g.supps.push(i);
  }
  return { groups, orphans };
}
function suppLinks(info) {
  const out = []; const seen = new Set();
  for (const a of info.doc.querySelectorAll('a[href]')) {
    const h = a.getAttribute('href') || ''; const b = hBase(h);
    if (!/\.html?$/i.test(b) || /^(notes?|index)\.html?$/i.test(b) || isNoteRef(a)) continue;
    const abs = /^[a-z]+:/i.test(h);
    if (abs && !(info.slug && new RegExp('/entries/' + info.slug + '/', 'i').test(h))) continue;
    if (!abs && (/^\.\.\//.test(h) || /^\//.test(h))) continue;
    if (seen.has(b)) continue; seen.add(b); out.push({ href: b, label: a.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) });
  }
  return out;
}
async function readAsset(file) {
  const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  if (url.length < 700e3 || /svg/.test(file.type)) return url.length < 900e3 ? url : null;
  try { // shrink large pictures so they fit in one stored document
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    for (const w of [1600, 1200, 900]) { const sc = Math.min(1, w / img.naturalWidth); const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * sc); cv.height = Math.round(img.naturalHeight * sc); const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height); const out = cv.toDataURL('image/jpeg', 0.85); if (out.length < 900e3) return out; }
  } catch (e) {}
  return null;
}
const isHtmlFile = f => /\.(x?html?)$/i.test(f.name || '') || /html/.test(f.type || '');
const isImgFile = f => /\.(png|jpe?g|gif|svg|webp)$/i.test(f.name || '') || /^image\//.test(f.type || '');

/* build (or rebuild) one paper from a main page plus optional notes page */
function buildHtmlPaper(info, notesInfo, lang, prev) {
  const X = extractPage(info);
  lang = lang || detectLang(X.blocks.filter(b => b.k === 'p').slice(0, 60).map(b => b.s).join(' '));
  const used = new Set();
  const keep = new Map(); (prev?.s || []).forEach(s => keep.set((s.f || '') + '|' + s.t, s));
  const H = htmlSentences(X.blocks, lang, keep, used);
  // which marker points to which note id
  const fnmap = {}; X.blocks.forEach(b => (b.refs || []).forEach(r => { if (!fnmap[r.lab]) fnmap[r.lab] = r.id; }));
  let notes = X.inPage; if (notesInfo) notes = readNotesDoc(notesInfo);
  else if (!notes.size && prev && prev.s.some(s => s.f)) { // updating without the notes file: keep the footnotes already studied
    notes = new Map(); for (const s of prev.s) if (s.f) { const n = notes.get(s.f) || { id: s.f, paras: [] }; n.paras.push({ s: s.t, fmt: s.fmt || [] }); notes.set(s.f, n); }
  }
  const ins = insertNotes(H.sents, notes, fnmap, lang, keep, used);
  const needNotes = Object.keys(fnmap).length > 0; const missingNotes = needNotes && ins.placed.size === 0;
  const unplaced = Object.keys(fnmap).filter(l => !ins.placed.has(l));
  return { X, lang, sents: ins.sents, toc: H.toc, blocks: H.blocks, fnmap, needNotes, missingNotes, unplaced, supp: suppLinks(info) };
}

/* entry point used by the upload sheet: several files at once (pages, notes, supplements, pictures) */
async function importHtmlFiles(files, meta, onp, opts = {}) {
  const htmls = files.filter(isHtmlFile), imgs = files.filter(isImgFile);
  onp('HTML 읽는 중');
  const infos = []; for (const f of htmls) infos.push(htmlInfo(f.name, await readFile(f)));
  const made = [], notices = [];
  let { groups, orphans } = groupHtml(infos);
  // files added later to an existing entry
  if (opts.target) {
    const tp = APP.papers[opts.target]; await loadPaperData(tp.id);
    // adding to an existing entry: a page with numbered notes is its notes page, whatever it looked like
    const nInfo = infos.find(i => i.role === 'notes') || infos.find(i => i.role !== 'supp' && readNotesDoc(i).size > 0); // a supplement with its own numbered notes is still a supplement
    const g = { notes: nInfo || null, supps: infos.filter(i => i !== nInfo && i.role === 'supp') };
    orphans = [];
    if (g.notes && tp.kind === 'html') { attachNotes(tp, g.notes); notices.push('각주 파일을 연결했습니다'); }
    for (const s of g.supps) made.push(await makeSupp(s, tp, meta, g.notes));
    if (imgs.length) notices.push(await saveAssets(tp.id, imgs));
    refreshMissing(tp); return { made: [tp, ...made], notices };
  }
  if (!groups.length && orphans.length) { groups = orphans.filter(o => o.role !== 'notes').map(m => ({ main: m, notes: null, supps: [] })); orphans = orphans.filter(o => o.role === 'notes'); }
  for (const g of groups) {
    onp(`${g.main.title || g.main.name} 처리 중`);
    const dup = Object.values(APP.papers).find(p => !p.del && p.kind === 'html' && !p.parent && ((g.main.slug && p.slug === g.main.slug) || (p.title && p.title.toLowerCase() === (g.main.title || '').toLowerCase())));
    let mode = 'new';
    if (dup) {
      mode = await choose(`"${dup.title}"은 이미 서재에 있습니다.`, [['update', '새 파일로 갱신 (학습 기록 유지)'], ['new', '따로 하나 더 추가'], ['skip', '건너뛰기']]);
      if (mode === 'skip') continue;
    }
    const prevT = mode === 'update' ? (await loadPaperData(dup.id), APP.text[dup.id]) : null;
    const R = buildHtmlPaper(g.main, g.notes, meta.lang && meta.lang !== 'auto' ? meta.lang : (dup && mode === 'update' ? dup.lang : null), prevT);
    const pid = mode === 'update' ? dup.id : uid('p');
    const old = mode === 'update' ? dup : {};
    const authors = R.X.meta.authors || [];
    const p = APP.papers[pid] = {
      ...old, id: pid, kind: 'html', author: meta.author || old.author || authors.join(', '), title: meta.title || old.title || g.main.title || g.main.name.replace(/\.(x?html?)$/i, ''), titleKo: meta.titleKo || old.titleKo || '',
      year: meta.year || old.year || ((R.X.meta.revised || R.X.meta.firstPub || '').match(/\b(1[89]|20)\d\d\b/) || [''])[0], journal: g.main.sep ? 'Stanford Encyclopedia of Philosophy' : (meta.journal || old.journal || ''),
      vol: old.vol || '', pages: '', doi: '', url: g.main.url || old.url || '', slug: g.main.slug || old.slug || '', firstPub: R.X.meta.firstPub || '', revised: R.X.meta.revised || '', pubinfo: R.X.meta.pubinfo || '', copyright: R.X.meta.copyright || old.copyright || '',
      source: g.main.name, lang: R.lang, pageStart: 1, added: old.added || now(), u: now(), status: R.sents.length ? 'ready' : 'noText', scanned: [], heads: 0,
      links: { notes: R.needNotes, supp: R.supp }, unplaced: R.unplaced
    };
    APP.text[pid] = { s: R.sents, idx: new Map() };
    APP.fn[pid] = { pid, kind: 'html', notes: [], heads: [], toc: R.toc, blocks: R.blocks, fnmap: R.fnmap, refs: R.X.refs, extras: R.X.extras };
    saveText(pid); made.push(p);
    for (const s of g.supps) made.push(await makeSupp(s, p, meta, g.notes));
    if (imgs.length) notices.push(await saveAssets(pid, imgs));
    refreshMissing(p);
  }
  for (const o of orphans) notices.push(`${o.name}: 어느 항목의 ${o.role === 'notes' ? '각주' : '보충자료'}인지 찾지 못했습니다. 항목의 ··· → 빠진 파일 추가로 넣어 주세요.`);
  return { made, notices };
}
async function makeSupp(info, parent, meta, notesInfo = null) { // SEP supplements share the entry's notes page
  const dup = Object.values(APP.papers).find(p => !p.del && p.parent === parent.id && p.suppOf === info.tail);
  const prevT = dup ? (await loadPaperData(dup.id), APP.text[dup.id]) : null;
  const R = buildHtmlPaper(info, notesInfo, parent.lang, prevT);
  const pid = dup ? dup.id : uid('p'); const old = dup || {};
  const p = APP.papers[pid] = { ...old, id: pid, kind: 'html', parent: parent.id, suppOf: info.tail, author: parent.author, title: info.title || info.tail, titleKo: old.titleKo || '', year: parent.year, journal: parent.journal, url: info.url || '', slug: parent.slug, copyright: parent.copyright, source: info.name, lang: R.lang, pageStart: 1, added: old.added || now(), u: now(), status: R.sents.length ? 'ready' : 'noText', scanned: [], heads: 0, links: { notes: R.needNotes, supp: [] }, unplaced: R.unplaced };
  APP.text[pid] = { s: R.sents, idx: new Map() };
  APP.fn[pid] = { pid, kind: 'html', notes: [], heads: [], toc: R.toc, blocks: R.blocks, fnmap: R.fnmap, refs: R.X.refs, extras: R.X.extras };
  saveText(pid); return p;
}
function attachNotes(p, notesInfo) {
  const T = APP.text[p.id]; const F = APP.fn[p.id]; const used = new Set();
  const keep = new Map(T.s.map(s => [(s.f || '') + '|' + s.t, s]));
  const main = T.s.filter(s => !s.f); main.forEach(s => used.add(s.id));
  const ins = insertNotes(main, readNotesDoc(notesInfo), F.fnmap || {}, p.lang, keep, used);
  T.s = ins.sents; p.unplaced = Object.keys(F.fnmap || {}).filter(l => !ins.placed.has(l)); saveText(p.id);
}
async function saveAssets(pid, imgs) {
  let ok = 0, big = 0;
  for (const f of imgs) { const data = await readAsset(f); if (!data) { big++; continue; } const id = pid + '|' + f.name; save('asset', id, { id, pid, name: f.name, data, u: now() }); (APP.assets ||= {})[id] = data; ok++; }
  return `그림 ${ok}개 저장${big ? ` · ${big}개는 너무 커서 저장하지 못함` : ''}`;
}
function refreshMissing(p) {
  const F = APP.fn[p.id] || {}; const T = APP.text[p.id];
  const miss = [];
  if (p.links?.notes && !(T?.s || []).some(s => s.f)) miss.push({ k: 'notes', label: '각주 파일 (notes)' });
  const have = new Set(Object.values(APP.papers).filter(q => !q.del && q.parent === p.id).map(q => q.suppOf));
  (p.links?.supp || []).filter(s => !have.has(s.href)).forEach(s => miss.push({ k: 'supp', label: `보충자료: ${s.label || s.href}`, href: s.href }));
  const assets = APP.assetIdx?.[p.id] || new Set();
  (F.blocks || []).filter(b => b.k === 'img' && b.src && !/^data:/.test(b.src)).forEach(b => { const n = hBase(b.src); if (!assets.has(n) && !(APP.assets || {})[p.id + '|' + n]) miss.push({ k: 'img', label: `그림: ${n}` }); });
  p.missing = miss; p.u = now(); save('papers', p.id, p);
}
/* a small chooser built on the sheet */
let chooseRes = null;
function choose(msg, opts) {
  return new Promise(res => { chooseRes = res; sheet(`<p class="lead">${esc(msg)}</p><div class="table list">${opts.map(([k, l]) => `<button class="trow" data-act="chooseOne" data-k="${k}">${esc(l)}</button>`).join('')}</div>`); });
}
ACT.chooseOne = el => { closeSheet(); chooseRes && chooseRes(el.dataset.k); chooseRes = null; };
