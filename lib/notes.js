'use strict';
/* 세션 창의 책갈피·메모 (2026-11 사용자 요청, 시안 승인)
 *  · 책갈피 = 세션(목록 키)별 대화 턴. 요청·답변 글을 같이 저장해 두어, 기록에서 못 찾거나 세션이 꺼져도 사본으로 보여 준다(사용자 선택).
 *  · 메모 = 작업 폴더(저장소 루트)별 글 하나 — 같은 폴더에서 새로 연 세션에도 이어진다(사용자 선택).
 *  · 파일: { bookmarks: { <세션 키>: [{ ts, title, snippet, prompt, text, at }] }, memos: { <루트>: { text, at } } }
 */
const fs = require('fs');

const MAX_PER_SESSION = 200, MAX_TEXT = 200000, MAX_MEMO = 100000;

function clean(c) {
  const d = { bookmarks: {}, memos: {} }; if (!c || typeof c !== 'object') return d;
  if (c.bookmarks && typeof c.bookmarks === 'object') for (const [k, list] of Object.entries(c.bookmarks)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter(b => b && Number.isFinite(b.ts)).map(b => ({ ts: b.ts, title: String(b.title || ''), snippet: String(b.snippet || ''), prompt: String(b.prompt || ''), text: String(b.text || ''), at: Number(b.at) || 0 }));
    if (ok.length) d.bookmarks[k] = ok;
  }
  if (c.memos && typeof c.memos === 'object') for (const [k, m] of Object.entries(c.memos)) if (m && typeof m.text === 'string' && m.text) d.memos[k] = { text: m.text, at: Number(m.at) || 0 };
  return d;
}
// 답변 앞부분 한 줄(마크다운 기호를 걷어 냄)
function snippetOf(md) {
  return String(md || '').replace(/```[\s\S]*?```/g, ' ').replace(/[`*#>|_-]+/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 90);
}
function titleOf(prompt) {
  const line = String(prompt || '').split('\n').find(l => l.trim() && !/^\[첨부 파일/.test(l.trim()));
  return (line || '(요청 없음)').trim().slice(0, 80);
}
// 메모 속 빠르게 복사할 것: http 주소, `백틱` 안 글, '실행:'·'$ ' 뒤 명령 — 나온 순서대로, 중복 없이
function quickItems(text) {
  const out = [], seen = new Set();
  const add = (v, kind) => { v = v.trim(); if (v && v.length <= 2000 && !seen.has(v)) { seen.add(v); out.push({ value: v, kind }); } };
  for (const line of String(text || '').split('\n')) {
    const cmd = line.match(/^\s*(?:실행\s*[:：]|\$)\s*(.+)$/);
    if (cmd) { add(cmd[1], 'cmd'); continue; }
    const re = /`([^`\n]+)`|(https?:\/\/[^\s<>"'`)\]]+)/g; let m;
    while ((m = re.exec(line))) m[1] ? add(m[1], /^https?:\/\//.test(m[1]) ? 'url' : 'code') : add(m[2].replace(/[.,;:]+$/, ''), 'url');
    if (out.length >= 30) break;
  }
  return out;
}

function createNotesStore(file) {
  let cfg = clean(null);
  try { cfg = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
  const save = () => { try { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cfg)); fs.renameSync(tmp, file); } catch {} };
  return {
    get cfg() { return cfg; },
    // 화면용 목록(최근에 단 것이 위) — 본문은 빼고
    marks(key) { return (cfg.bookmarks[key] || []).slice().sort((a, b) => b.at - a.at).map(({ ts, title, snippet, at }) => ({ ts, title, snippet, at })); },
    get(key, ts) { return (cfg.bookmarks[key] || []).find(b => b.ts === ts) || null; },
    has(key, ts) { return (cfg.bookmarks[key] || []).some(b => b.ts === ts); },
    add(key, turn) {
      if (!key || !turn || !Number.isFinite(turn.tsMs)) return false;
      const list = (cfg.bookmarks[key] || []).filter(b => b.ts !== turn.tsMs);
      list.push({ ts: turn.tsMs, title: titleOf(turn.prompt), snippet: snippetOf(turn.text), prompt: String(turn.prompt || '').slice(0, MAX_TEXT), text: String(turn.text || '').slice(0, MAX_TEXT), at: Date.now() });
      while (list.length > MAX_PER_SESSION) list.splice(list.reduce((mi, b, i) => b.at < list[mi].at ? i : mi, 0), 1);
      cfg.bookmarks[key] = list; save(); return true;
    },
    remove(key, ts) {
      const list = (cfg.bookmarks[key] || []).filter(b => b.ts !== ts);
      if (list.length) cfg.bookmarks[key] = list; else delete cfg.bookmarks[key];
      save();
    },
    memo(root) { return (root && cfg.memos[root] && cfg.memos[root].text) || ''; },
    setMemo(root, text) {
      if (!root) return; text = String(text || '').slice(0, MAX_MEMO);
      if (text.trim()) cfg.memos[root] = { text, at: Date.now() }; else delete cfg.memos[root];
      save();
    },
  };
}

module.exports = { createNotesStore, quickItems, snippetOf, titleOf };
