'use strict';
/* 세션 창의 책갈피·메모 (2026-11 사용자 요청, 시안 승인)
 *  · 책갈피 = 세션(목록 키)별 대화 턴. 요청·답변 글을 같이 저장해 두어, 기록에서 못 찾거나 세션이 꺼져도 사본으로 보여 준다(사용자 선택).
 *  · 메모 = 작업 폴더(저장소 루트)별 메모 여러 개 — 같은 폴더에서 새로 연 세션에도 이어진다(사용자 선택).
 *    처음엔 폴더당 글 하나였다가 '새 메모·삭제'를 넣으며 목록으로 바꿈(2026-11 사용자 선택 시안 B: 목록 → 아래에서 편집).
 *  · 파일: { bookmarks: { <세션 키>: [{ ts, title, snippet, prompt, text, at }] }, memos: { <루트>: [{ id, text, at }] } }
 *    (옛 형식 { text, at }은 읽을 때 메모 하나짜리 목록으로 바꾼다)
 */
const fs = require('fs');

const MAX_PER_SESSION = 200, MAX_TEXT = 200000, MAX_MEMO = 100000, MAX_MEMOS = 100;

function clean(c) {
  const d = { bookmarks: {}, memos: {} }; if (!c || typeof c !== 'object') return d;
  if (c.bookmarks && typeof c.bookmarks === 'object') for (const [k, list] of Object.entries(c.bookmarks)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter(b => b && Number.isFinite(b.ts)).map(b => ({ ts: b.ts, title: String(b.title || ''), snippet: String(b.snippet || ''), prompt: String(b.prompt || ''), text: String(b.text || ''), at: Number(b.at) || 0 }));
    if (ok.length) d.bookmarks[k] = ok;
  }
  if (c.memos && typeof c.memos === 'object') for (const [k, m] of Object.entries(c.memos)) {
    if (m && !Array.isArray(m) && typeof m.text === 'string') { if (m.text.trim()) d.memos[k] = [{ id: 'm0', text: m.text, at: Number(m.at) || 0 }]; continue; } // 옛 형식
    if (!Array.isArray(m)) continue;
    const seen = new Set(), ok = [];
    for (const x of m) if (x && typeof x.id === 'string' && x.id && !seen.has(x.id) && typeof x.text === 'string') { seen.add(x.id); ok.push({ id: x.id, text: x.text, at: Number(x.at) || 0 }); }
    if (ok.length) d.memos[k] = ok.slice(0, MAX_MEMOS);
  }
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
// 메모 제목 = 첫 줄(따로 적는 칸 없음)
// ``` 펜스 줄은 건너뛴다(코드 블록에서 가져온 메모의 제목이 '```'가 되지 않게)
// 한 줄에 붙여 쓴 ```명령``` 도 펜스를 떼고 본다
const FENCE_ONLY = /^\s*(```|~~~)[\w+-]*\s*$/;
const unfence = (l) => l.replace(/^\s*(```|~~~)/, '').replace(/(```|~~~)\s*$/, '');
function memoTitle(text) { const line = String(text || '').split('\n').find(l => l.trim() && !FENCE_ONLY.test(l)); return line ? unfence(line).trim().slice(0, 60) : ''; }
function newMemoId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// 메모 속 빠르게 복사할 것: ``` 코드 블록(통째로 한 줄), http 주소, `백틱` 안 글, '실행:'·'$ ' 뒤 명령 — 나온 순서대로, 중복 없이
function quickItems(text) {
  const out = [], seen = new Set();
  const add = (v, kind) => { v = kind === 'block' ? v.replace(/^\n+|\s+$/g, '') : v.trim(); if (v.trim() && v.length <= 4000 && !seen.has(v)) { seen.add(v); out.push({ value: v, kind }); } };
  let fence = null, buf = [];
  for (const line of String(text || '').split('\n')) {
    // 코드 블록 안 줄은 다른 규칙을 안 탄다. 닫는 펜스가 없으면 끝까지를 블록으로
    // 닫는 펜스는 줄 끝에 붙어 있어도 된다(예: 명령```)
    if (fence) { const t = line.trimEnd(); if (t.endsWith(fence)) { const rest = t.slice(0, -3); if (rest.trim()) buf.push(rest); add(buf.join('\n'), 'block'); fence = null; buf = []; } else buf.push(line); continue; }
    const f = line.match(/^\s*(```|~~~)(.*)$/);
    if (f) {
      const rest = f[2].trimEnd();
      if (rest.length > 3 && rest.endsWith(f[1])) { add(rest.slice(0, -3), 'block'); continue; } // 한 줄짜리 ```명령```
      fence = f[1]; buf = /^[\w+-]*$/.test(rest) ? [] : [rest]; continue; // ```sh 는 언어 표시, 그 밖의 글은 첫 줄
    }
    const cmd = line.match(/^\s*(?:실행\s*[:：]|\$)\s*(.+)$/);
    if (cmd) { add(cmd[1], 'cmd'); continue; }
    const re = /`([^`\n]+)`|(https?:\/\/[^\s<>"'`)\]]+)/g; let m;
    while ((m = re.exec(line))) m[1] ? add(m[1], /^https?:\/\//.test(m[1]) ? 'url' : 'code') : add(m[2].replace(/[.,;:]+$/, ''), 'url');
    if (out.length >= 30) break;
  }
  if (fence && buf.length) add(buf.join('\n'), 'block');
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
    // 그 폴더 메모 전부를 이은 글(내용 있는 것만) — 목록의 '메모 있음' 표시용
    memo(root) { return ((root && cfg.memos[root]) || []).map(m => m.text).filter(t => t.trim()).join('\n\n'); },
    memos(root) { return ((root && cfg.memos[root]) || []).map(m => ({ ...m })); }, // 화면 순서(새 메모가 위)
    // 고쳐 쓰기 — 없는 id면 맨 위에 새로 만든다(화면이 id를 정해 바로 적기 시작할 수 있게). 빈 메모도 지우기 전까진 남긴다
    saveMemo(root, id, text) {
      if (!root || typeof id !== 'string' || !id || id.length > 64) return false;
      text = String(text || '').slice(0, MAX_MEMO);
      const list = cfg.memos[root] || [], m = list.find(x => x.id === id);
      if (m) { if (m.text === text) return true; m.text = text; m.at = Date.now(); }
      else { if (list.length >= MAX_MEMOS) return false; list.unshift({ id, text, at: Date.now() }); }
      cfg.memos[root] = list; save(); return true;
    },
    addMemo(root, text) { const id = newMemoId(); return this.saveMemo(root, id, text) ? id : null; },
    removeMemo(root, id) {
      const list = ((root && cfg.memos[root]) || []).filter(x => x.id !== id);
      if (list.length) cfg.memos[root] = list; else delete cfg.memos[root];
      save();
    },
  };
}

module.exports = { createNotesStore, quickItems, snippetOf, titleOf, memoTitle, newMemoId };
