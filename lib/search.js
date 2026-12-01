'use strict';
/* 세션 안 전체 검색(2026-11 사용자 요청 '한 세션 내의 모든 내용에 대해 검색').
 *  · 범위 = 요청·답변 글만(사용자 선택 — 중간 과정·도구 출력은 잡음이 많아 뺌)
 *  · 일치 = 띄어쓰기로 나눈 단어가 모두 들어 있는 턴(대소문자 무시) + "따옴표" 안은 그대로 일치(사용자 선택)
 *  · 보고 화면은 최근 64MB까지만 읽는다 → 검색은 기록 파일 전체를 따로 훑어 색인을 만든다.
 *    기록 파일은 수백 MB까지 커지므로 32MB씩 끊어 읽고, 다음엔 마지막 턴이 시작한 자리부터만 다시 읽는다(덧붙기만 하는 파일).
 */
const fs = require('fs');
const { claudeTurnsIn, codexTurnsIn } = require('./report');

const CHUNK = 32 * 1024 * 1024;
const MAX_CODEX = 256 * 1024 * 1024;
const MAX_RESULTS = 300;

// 색인 항목 — 검색·결과 줄·따로 불러오기에 필요한 것만
const slim = (t) => ({ prompt: t.prompt || '', text: t.text || '', tsMs: t.tsMs || null, askMs: t.askMs || null, images: [], ...(t.from ? { from: t.from } : {}), ...(t.task ? { task: true } : {}) });

function readRange(file, start, len) {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, start); return b.subarray(0, n); }
  finally { fs.closeSync(fd); }
}

// Claude: frozen(끝난 턴들) + base(아직 안 끝났을 수 있는 마지막 턴의 시작 바이트)부터 끝까지 다시 읽기
function updateClaude(st, file, size, CH) {
  let chunk = CH;
  for (;;) {
    const len = Math.min(size - st.base, chunk);
    if (len <= 0) { st.tail = []; return; }
    const buf = readRange(file, st.base, len), raw = buf.toString('utf8');
    const turns = claudeTurnsIn(raw, true).map(t => ({ ...t, partial: false }));
    const atEnd = st.base + len >= size;
    const last = turns[turns.length - 1];
    // 마지막 턴은 덜 쓰였을 수 있으니 얼리지 않는다. 그 시작 자리 = 다음에 읽을 곳
    const cut = last && last.off > 0 ? Buffer.byteLength(raw.slice(0, last.off)) : 0;
    if (!atEnd && cut === 0) { chunk *= 2; continue; } // 턴 하나가 덩어리보다 큼 → 더 크게 다시
    st.frozen.push(...turns.slice(0, cut ? -1 : 0).map(slim));
    if (cut) st.base += cut;
    if (atEnd) { st.tail = cut ? [slim(last)] : turns.map(slim); return; }
    chunk = CH;
  }
}

function createSearchIndex({ chunk = CHUNK } = {}) { // chunk: 테스트에서 덩어리 경계를 시험하려고 작게
  const cache = new Map(); // file → { size, mtimeMs, provider, frozen, base, tail }
  function turnsOf(file, provider) {
    const s = fs.statSync(file);
    let st = cache.get(file);
    if (st && st.size === s.size && st.mtimeMs === s.mtimeMs) return st.frozen.concat(st.tail);
    if (provider === 'codex') {
      const len = Math.min(s.size, MAX_CODEX);
      const turns = codexTurnsIn(readRange(file, s.size - len, len).toString('utf8'), len === s.size).filter(t => !t.partial).map(slim);
      st = { size: s.size, mtimeMs: s.mtimeMs, provider, frozen: turns, base: 0, tail: [] };
    } else {
      if (!st || st.provider !== provider || s.size < st.size) st = { size: 0, mtimeMs: 0, provider, frozen: [], base: 0, tail: [] }; // 새 파일·줄어듦 → 처음부터
      updateClaude(st, file, s.size, chunk);
      st.size = s.size; st.mtimeMs = s.mtimeMs;
    }
    cache.set(file, st);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
    return st.frozen.concat(st.tail);
  }
  return { turnsOf, forget: (file) => cache.delete(file) };
}

// "따옴표" 안은 그대로, 나머지는 띄어쓰기로 나눈 단어(소문자)
function parseQuery(q) {
  const phrases = [], words = [];
  const rest = String(q || '').replace(/["“”]([^"“”]+)["“”]/g, (_, p) => { if (p.trim()) phrases.push(p); return ' '; });
  for (const w of rest.split(/\s+/)) { const x = w.replace(/["“”]/g, ''); if (x) words.push(x.toLowerCase()); }
  return { words: [...new Set(words)], phrases: [...new Set(phrases)] };
}
const isEmpty = (q) => !q.words.length && !q.phrases.length;

// 턴이 맞으면 첫 위치 { where:'ask'|'answer', idx, len }, 아니면 null
function matchTurn(t, q) {
  const p = t.prompt || '', a = t.text || '', pl = p.toLowerCase(), al = a.toLowerCase();
  for (const w of q.words) if (!pl.includes(w) && !al.includes(w)) return null;
  for (const ph of q.phrases) if (!p.includes(ph) && !a.includes(ph)) return null;
  let best = null;
  // 결과 줄에 보일 자리: 따옴표 구절 > 단어, 요청 > 답변, 앞쪽 우선
  const take = (where, idx, len, pri) => { if (idx < 0) return; const rank = pri * 4e9 + (where === 'ask' ? 0 : 2e9) + idx; if (!best || rank < best.rank) best = { where, idx, len, rank }; };
  for (const ph of q.phrases) { take('ask', p.indexOf(ph), ph.length, 0); take('answer', a.indexOf(ph), ph.length, 0); }
  for (const w of q.words) { take('ask', pl.indexOf(w), w.length, 1); take('answer', al.indexOf(w), w.length, 1); }
  return best && { where: best.where, idx: best.idx, len: best.len };
}
function snippet(s, idx, len, pad = 36) {
  const one = (x) => x.replace(/\s+/g, ' ');
  const a = Math.max(0, idx - pad), b = Math.min(s.length, idx + len + pad * 2);
  return { before: (a > 0 ? '…' : '') + one(s.slice(a, idx)).trimStart(), hit: one(s.slice(idx, idx + len)), after: one(s.slice(idx + len, b)).trimEnd() + (b < s.length ? '…' : '') };
}
const shortWhen = (ms) => ms ? new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

// 결과는 최신부터. back = 그 턴 뒤에 있는 턴 수(화면이 이전 대화를 몇 번 불러와야 닿는지 가늠)
function search(turns, raw) {
  const q = parseQuery(raw);
  if (isEmpty(q)) return { total: 0, results: [], words: [], phrases: [] };
  const results = []; let total = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]; if (!t.tsMs) continue;
    const m = matchTurn(t, q); if (!m) continue;
    total++;
    if (results.length < MAX_RESULTS) {
      const src = m.where === 'ask' ? t.prompt : t.text;
      const first = (String(t.prompt || '').split('\n').find(l => l.trim()) || '').trim().slice(0, 80);
      results.push({ ts: t.tsMs, back: turns.length - 1 - i, when: shortWhen(t.tsMs), where: m.where, first: t.task ? '(백그라운드 작업 알림)' : first, ...snippet(src, m.idx, m.len) });
    }
  }
  return { total, results, words: q.words, phrases: q.phrases };
}

module.exports = { createSearchIndex, parseQuery, matchTurn, search, MAX_RESULTS };
