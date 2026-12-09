'use strict';
/* 최종 보고 보기 — 세션이 마지막 턴에서 남긴 답변을 읽어 문서형 창(폼 창과 같은 밝은 테마)으로 보여준다.
 *  · Claude: ~/.claude/projects/<enc(cwd)>/<sid>.jsonl 꼬리에서 마지막 도구 호출 뒤의 assistant 텍스트 + 그 턴의 사용자 요청
 *  · Codex: rollout 꼬리에서 마지막 user_message 뒤의 assistant 메시지(final_answer)
 * 본문은 마크다운 일부만 렌더한다(escape 먼저 → XSS 안전). 스크립트는 아래 '추가 명령' 칸 하나뿐이고 nonce가 맞는 것만 돈다(CSP).
 */
const fs = require('fs');
const path = require('path');
const { codeBlock, HL_CSS, COPY_JS } = require('./highlight');
const { splitAttach, ATTACH_CSS, ATTACH_JS, IMAGE_EXT } = require('./attach');

const blocksOf = (c) => typeof c === 'string' ? [{ type: 'text', text: c }] : (Array.isArray(c) ? c.filter(Boolean) : []);
// 사람이 친 프롬프트인지 (명령 출력·시스템 알림·메타 항목 제외)
const isHumanPrompt = (o, texts) => !o.isMeta && texts.length && !/^\s*<(command-|local-command|system-reminder|task-notification|bash-)/.test(texts[0]);
// 크로스세션 메시지(폼 답변·보고 창 추가 명령·패널 메시지가 소켓으로 들어온 것) — 기록엔 isMeta + origin.kind 'peer'로 남는다.
// 이것도 새 턴의 시작이다(실측: 경계로 안 봐서 이전 턴 답변이 이어 붙었다). 표시용으로 안내 문구를 벗긴다
const PEER_HEAD = /^\s*Another Claude session sent a message:\s*\n?/;
const isPeerPrompt = (o, texts) => texts.length && ((o.origin && o.origin.kind === 'peer') || PEER_HEAD.test(texts[0]));
// 다른 Claude 세션이 SendMessage로 보낸 것은 <cross-session-message from=… from-name=…>본문</cross-session-message> + 안내 문구로 남는다
// (2026-11 사용자 요청 '요청 칸에 xml이 다 보여서 안 예쁘다') → 태그·안내를 떼고 보낸 세션 이름만 따로(요청 칸 머리에 작게)
// Hoo가 소켓으로 넣는 메시지 끝의 안내(2026-12 사용자 요청): 받는 세션엔 'Another Claude session sent a message'와 본문만 보여
// 보낸 세션을 찾아 SendMessage로 답하려다 '보낸 쪽 이름이 없어 못 돌려보냈다'고 했다 → 보낸 곳이 앱이고 답은 평소 답변이면 된다고 알린다.
// 사용자가 직접 친 것처럼 꾸미지 않는다(받는 쪽 안전장치 존중) — 보낸 주체와 답할 곳만. 보고 화면 요청 칸에선 떼어 낸다
// 사용자가 앱 입력칸·폼·패널에 직접 쓴 글이면 그렇게 밝힌다(2026-12 사용자 지적 '내가 직접 친 게 맞잖아'). 앱이 만든 알림(`!` 명령 결과)은 앱 알림으로
const HOO_TAIL = '\n\n[Hoo 앱에서 사용자가 보냄 · 답은 SendMessage 말고 평소 답변으로]';
const HOO_APP_TAIL = '\n\n[Hoo 앱 알림 · 답은 SendMessage 말고 평소 답변으로]';
const HOO_TAIL_RE = /\n*\[(?:Hoo 앱|사용자가 Hoo 데스크탑 앱|Hoo 데스크탑 앱이 보낸)[^\]]*\]\s*$/;
function peerPrompt(o, texts) {
  const org = (o && o.origin) || {};
  let t = typeof org.body === 'string' && org.body.trim() ? org.body : texts.join('\n');
  t = t.replace(PEER_HEAD, '').replace(/\n+This came from another Claude session[\s\S]*$/, '');
  let from = typeof org.name === 'string' && org.name ? org.name : null;
  const m = t.match(/^\s*<cross-session-message\b([^>]*)>\s*\n?([\s\S]*?)(?:\s*<\/cross-session-message>[\s\S]*)?$/);
  if (m) { t = m[2]; const n = m[1].match(/\bfrom-name="([^"]*)"/); if (!from && n) from = n[1]; }
  t = t.replace(/\n*<artifact-content-authored-by-others\/>[\s\S]*$/, '').replace(HOO_TAIL_RE, '');
  return { text: t.trim(), from };
}
// 백그라운드 작업 알림으로 시작한 턴도 경계(그 뒤 답변은 알림에 대한 것)
const isTaskTurn = (o, texts) => (o.origin && o.origin.kind === 'task-notification') || (texts.length && /^\s*<task-notification>/.test(texts[0]));

// ── 대화 턴 나누기 (2026-11, 사용자 요청 '위로 스크롤하면 이전 대화도') ──
// 턴 = 사람 요청(또는 소켓으로 온 요청·작업 알림) 하나 + 그 뒤 답변. 답변 = 마지막 도구 호출 뒤의 글(없으면 그 턴의 마지막 글),
// 중간 글(mids) = 도구 호출 사이사이에 쓴 글(화면에선 흐리게 접힘).
// 기록 파일은 수십 MB까지 커지므로 꼬리 1MB부터 읽고, 턴이 모자라면 4배씩 넓힌다(최대 64MB).
const MAX_WINDOW = 64 * 1024 * 1024;
function readWindow(file, max) {
  const fd = fs.openSync(file, 'r');
  try { const size = fs.fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, size - len); return { text: b.toString('utf8'), atStart: len === size }; }
  finally { fs.closeSync(fd); }
}
// 사람 요청에 붙은 이미지(터미널에 붙여 넣은 스크린샷 등) → data: 주소. 너무 큰 건 뺀다
function promptImages(blocks) {
  const out = [];
  for (const b of blocks) {
    if (out.length >= 4) break;
    const src = b && b.type === 'image' && b.source;
    if (src && src.type === 'base64' && /^image\/(png|jpe?g|gif|webp)$/.test(src.media_type || '') && typeof src.data === 'string' && src.data.length < 3 * 1024 * 1024) out.push('data:' + src.media_type + ';base64,' + src.data);
  }
  return out;
}
// 중간 과정 한 줄(2026-11, 사용자 요청 '중간에 무슨 일이 지나갔는지 모르겠다'): 도구 호출 = 무엇을 했는지 짧은 이름
const base = (p) => String(p || '').split('/').filter(Boolean).pop() || '';
const clip = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const SKIP_TOOLS = /^(ToolSearch|TaskUpdate|TaskList|TaskGet|TaskOutput|TodoRead|SendFeedback)$/;
function stepLabel(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  if (!name || SKIP_TOOLS.test(name)) return null;
  switch (name) {
    case 'Bash': return i.description ? clip(i.description) : '명령 실행 · ' + clip(String(i.command || '').split('\n')[0], 70);
    case 'Read': return base(i.file_path) + ' 읽기';
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return base(i.file_path || i.notebook_path) + (name === 'Write' ? ' 작성' : ' 수정');
    case 'Grep': return '코드 검색' + (i.pattern ? ' · ' + clip(i.pattern, 60) : '');
    case 'Glob': return '파일 찾기' + (i.pattern ? ' · ' + clip(i.pattern, 60) : '');
    case 'WebSearch': return '웹 검색' + (i.query ? ' · ' + clip(i.query, 60) : '');
    case 'WebFetch': return '웹 페이지 읽기';
    case 'Task': case 'Agent': return clip(i.description || '에이전트 작업') + ' (에이전트)';
    case 'TodoWrite': { const t = Array.isArray(i.todos) && i.todos.find(x => x && x.status === 'in_progress'); return t ? clip(t.activeForm || t.content) : '할 일 정리'; }
    case 'TaskCreate': return clip(i.subject || i.title || '할 일 추가');
    case 'AskUserQuestion': return '질문하기';
    case 'Skill': return '스킬 · ' + clip(i.skill || '', 50);
    case 'Monitor': return '감시 · ' + clip(i.description || '', 60);
  }
  if (name.startsWith('mcp__')) return name.split('__').slice(2).join(' ').replace(/_/g, ' ') || name;
  return name;
}
function finishTurn(t) {
  const text = (t.finals.length ? t.finals : t.earlier.slice(-1)).join('\n\n').trim();
  const mids = (t.finals.length ? t.earlier : t.earlier.slice(0, -1)).map(x => x.trim()).filter(Boolean);
  // 중간 과정 = 도구 줄 + 중간 글(답변으로 쓴 글은 뺀다). live = 진행 중 화면용(마지막 글까지 다)
  const ans = new Set(t.finals.length ? t.pendSay : t.steps.filter(x => x.k === 'say').slice(-1));
  const steps = t.steps.filter(x => !ans.has(x));
  return { prompt: t.prompt.trim(), images: t.images, text, mids, steps, live: t.steps, askMs: t.askMs || null, tsMs: t.tsMs || t.askMs || null, ended: !!t.ended, ...(t.from ? { from: t.from } : {}), ...(t.task ? { task: true } : {}), ...(t.off != null ? { off: t.off } : {}) };
}
function claudeTurnsIn(raw, atStart) {
  const turns = []; let cur = null;
  // 턴 시각 = 마지막 답변 글의 시각, 아직 글이 없으면(도구로 끝남·진행 중·멈춤) 요청 시각 — 비어 있으면 책갈피·보던 턴 기억이 안 되고,
  // 세션 창이 기록 파일 mtime을 대신 써서 바뀔 때마다 보고를 다시 불러왔다(실측: 책갈피로 간 턴이 곧 최신으로 돌아감)
  let lineAt = 0, nextAt = 0; // 지금 줄이 raw에서 시작하는 문자 위치 — 턴 시작 위치(off)로 남겨 검색 색인이 거기서부터 이어 읽는다
  const begin = (prompt, images, at) => { if (cur) turns.push(finishTurn(cur)); cur = { prompt, images: images || [], finals: [], earlier: [], steps: [], pendSay: [], tsMs: null, askMs: at || null, whole: true, off: lineAt }; };
  const flush = () => { if (cur) { cur.earlier.push(...cur.finals); cur.finals = []; cur.pendSay = []; } };
  for (const line of raw.split('\n')) {
    lineAt = nextAt; nextAt += line.length + 1;
    let o; try { o = JSON.parse(line); } catch { continue; }
    // 턴이 끝났다는 기록(Stop 뒤 turn_duration·stop_hook_summary) — 세션 창이 '끝난 턴'을 진행 중으로 그리지 않게(대화 압축 중 등, 2026-11 실측)
    if (o && o.type === 'system' && (o.subtype === 'turn_duration' || o.subtype === 'stop_hook_summary') && !o.isSidechain) { if (cur) cur.ended = true; continue; }
    const msg = o && o.message; if (!msg || typeof msg !== 'object' || o.isSidechain) continue;
    if (o.type && o.type !== 'user' && o.type !== 'assistant') continue; // api-request-blob 등 부기 항목
    const blocks = blocksOf(msg.content);
    if (msg.role === 'assistant') {
      const texts = blocks.filter(b => b.type === 'text' && b.text && b.text.trim()).map(b => b.text);
      if (!cur) { cur = { prompt: '', images: [], finals: [], earlier: [], steps: [], pendSay: [], tsMs: null, whole: atStart }; } // 창 앞에서 잘린 턴
      cur.ended = false;
      const at = o.timestamp ? Date.parse(o.timestamp) || null : null;
      if (texts.length) { cur.finals.push(...texts); if (at) cur.tsMs = at; for (const x of texts) { const st = { k: 'say', t: x.trim(), at }; cur.steps.push(st); cur.pendSay.push(st); } }
      for (const b of blocks) if (b.type === 'tool_use') { const l = stepLabel(b.name, b.input); if (l) cur.steps.push({ k: 'tool', t: l, at }); }
      if (blocks.some(b => b.type === 'tool_use')) flush(); // 도구를 부른 메시지의 글은 중간 글
    } else if (msg.role === 'user') {
      if (o.isCompactSummary || o.isVisibleInTranscriptOnly) continue; // 컨텍스트 압축 요약 — 요청이 아니다
      if (blocks.some(b => b.type === 'tool_result')) { flush(); continue; }
      const texts = blocks.filter(b => b.type === 'text' && b.text).map(b => b.text);
      if (texts.length && /^\s*\[Request interrupted by user/.test(texts[0])) continue; // 중간에 멈춤 표시 — 요청이 아니다
      const at = o.timestamp ? Date.parse(o.timestamp) || null : null;
      if (isPeerPrompt(o, texts)) { const pp = peerPrompt(o, texts); begin(pp.text, null, at); if (pp.from) cur.from = pp.from; }
      else if (isTaskTurn(o, texts)) { begin('(백그라운드 작업 알림)', null, at); cur.task = true; }
      else if (isHumanPrompt(o, texts) || (!o.isMeta && promptImages(blocks).length)) begin(texts.join('\n'), promptImages(blocks), at);
    }
  }
  if (cur) turns.push(finishTurn(cur));
  return turns.map((t, i) => ({ ...t, partial: i === 0 && !atStart && !t.prompt }));
}
function codexTurnsIn(raw, atStart) {
  const turns = []; let cur = null;
  const begin = (prompt, at) => {
    if (cur && !cur.final && !cur.mids.length) { cur.prompt = prompt; return; } // 같은 요청이 이벤트·메시지로 두 번 남는다
    if (cur) turns.push(cur); cur = { prompt, images: [], final: '', mids: [], steps: [], tsMs: null, askMs: at || null };
  };
  for (const line of raw.split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const p = o.payload || {}; const oat = o.timestamp ? Date.parse(o.timestamp) || null : null;
    if (o.type === 'event_msg' && p.type === 'user_message') begin(String(p.message || ''), oat);
    // 새 형식엔 user_message 이벤트가 없다 → user 메시지 항목(앞에 붙은 <environment_context> 등은 건너뜀, '## My request:' 뒤만)
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      let t = (p.content || []).map(c => typeof c === 'string' ? c : (c && c.text) || '').join('\n');
      const at = t.lastIndexOf('## My request:'); if (at >= 0) t = t.slice(at + 14);
      if (t.trim() && !/^\s*</.test(t)) begin(t, oat);
    }
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
      const t = (p.content || []).map(c => typeof c === 'string' ? c : (c && c.text) || '').join('').trim();
      if (!t) continue;
      if (!cur) cur = { prompt: '', images: [], final: '', mids: [], steps: [], tsMs: null, cut: !atStart };
      const st = { k: 'say', t, at: oat }; cur.steps.push(st);
      if (p.phase === 'commentary') cur.mids.push(t);
      else { if (cur.final) cur.mids.push(cur.final); cur.final = t; cur.finalStep = st; cur.tsMs = oat || cur.tsMs; }
    }
    // 도구 호출(명령 실행·파일 고치기) — 중간 과정 줄
    if (o.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call') && cur) {
      let l = p.name || '';
      if (/apply_patch/.test(l)) l = '파일 수정';
      else if (/shell|exec/.test(l)) { let a = {}; try { a = JSON.parse(p.arguments || '{}'); } catch {} const c = Array.isArray(a.command) ? a.command.join(' ') : (a.cmd || a.command || ''); l = '명령 실행 · ' + clip(String(c).replace(/^bash -lc /, ''), 70); }
      if (l) cur.steps.push({ k: 'tool', t: l, at: oat });
    }
    if (o.type === 'event_msg' && p.type === 'task_complete' && cur && !cur.final && p.last_agent_message) cur.final = String(p.last_agent_message);
    if (o.type === 'event_msg' && p.type === 'task_complete' && cur) cur.ended = true;
  }
  if (cur) turns.push(cur);
  return turns.map((t, i) => {
    let text = t.final, mids = t.mids;
    const steps0 = t.steps || [];
    let ansStep = t.final ? t.finalStep : null;
    if (!text && mids.length) { text = mids[mids.length - 1]; mids = mids.slice(0, -1); ansStep = steps0.filter(x => x.k === 'say').slice(-1)[0]; } // 답변이 없으면 마지막 글
    const steps = steps0.filter(x => x !== ansStep);
    return { prompt: t.prompt.trim(), images: [], text: text.trim(), mids, steps, live: steps0, askMs: t.askMs || null, tsMs: t.tsMs, ...(t.ended ? { ended: true } : {}), partial: i === 0 && !atStart && !t.prompt };
  });
}
// 마지막 want개 턴(+ 더 있는지). 창 앞에서 잘린 첫 턴은 뺀다(파일 처음부터 읽었으면 그대로)
function readTurns(file, provider, want = 1) {
  const parse = provider === 'codex' ? codexTurnsIn : claudeTurnsIn;
  for (let win = 1024 * 1024; ; win *= 4) {
    const { text, atStart } = readWindow(file, win);
    const all = parse(text, atStart);
    const turns = all.filter(t => !t.partial || all.length === 1);
    if (turns.length >= want + 1 || atStart || win >= MAX_WINDOW) return { turns: turns.slice(-want), more: turns.length > want || !atStart };
  }
}

// Claude 트랜스크립트 → { text, prompt, tsMs, mids, images } (못 찾으면 text '')
function claudeReport(file) {
  const { text, atStart } = readWindow(file, 1024 * 1024);
  const t = claudeTurnsIn(text, atStart).pop();
  return t ? { text: t.text, prompt: t.prompt, tsMs: t.tsMs, mids: t.mids, images: t.images } : { text: '', prompt: '', tsMs: null, mids: [], images: [] };
}
// Codex rollout → { text, prompt, tsMs, mids }
function codexReport(file) {
  const { text, atStart } = readWindow(file, 1024 * 1024);
  const t = codexTurnsIn(text, atStart).pop();
  return t ? { text: t.text, prompt: t.prompt, tsMs: t.tsMs, mids: t.mids, images: [] } : { text: '', prompt: '', tsMs: null, mids: [], images: [] };
}

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 줄 안 서식: `코드` · **굵게** · [글](http…) · → 화살표. escape가 먼저라 원문 HTML은 글자로만 보인다
// 맨 주소(http/https)도 링크로(2026-12 사용자 요청 '아티팩트 주소 등에 하이퍼링크가 안 붙는다').
// 주소 글자는 ASCII만 — 한국어 조사('…/abc에서')가 주소에 붙지 않게. 끝의 문장부호·닫는 괄호는 뺀다
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&*+,;=%]*[A-Za-z0-9\-_~/#=&%+]/g;
const linkHtml = (url, labelHtml) => '<a href="' + esc(url) + '" title="' + esc(url) + '">' + (labelHtml == null ? esc(url) : labelHtml) + '</a>';
// 글 → escape + 맨 주소만 링크(요청 칸처럼 서식 없는 글)
function linkText(raw) {
  let out = '', last = 0; const s = String(raw);
  for (const m of s.matchAll(URL_RE)) { out += esc(s.slice(last, m.index)) + linkHtml(m[0]); last = m.index + m[0].length; }
  return out + esc(s.slice(last));
}
function inline(raw) {
  const keep = [];
  const stash = (html) => '\u0000' + (keep.push(html) - 1) + '\u0000';
  // `주소` 처럼 백틱 안이 주소 하나뿐이면 코드 글꼴 그대로 링크로
  let t = String(raw).replace(/`([^`\n]+)`/g, (_, c) => stash(/^https?:\/\/\S+$/.test(c.trim()) ? linkHtml(c.trim(), '<code>' + esc(c) + '</code>') : '<code>' + esc(c) + '</code>'));
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => stash('<a href="' + esc(url) + '">' + esc(label) + '</a>'));
  t = t.replace(/<(https?:\/\/[^>\s]+)>/g, (_, url) => stash(linkHtml(url)));
  t = t.replace(URL_RE, (url) => stash(linkHtml(url)));
  t = esc(t).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/→|-&gt;/g, '<span class="arr">→</span>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
}

// 마크다운 일부: 제목·목록(들여쓰기 중첩)·번호 목록·인용·표·코드 블록·구분선·문단
function markdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = []; let i = 0;
  const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const special = (k) => /^\s*(```|#{1,6}\s|>|---+\s*$|\*\*\*+\s*$)/.test(lines[k]) || listRe.test(lines[k]) || (lines[k].includes('|') && isTableSep(lines[k + 1] || ''));
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = l.match(/^\s*```\s*([\w+-]*)/))) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(codeBlock(buf.join('\n'), m[1])); continue;
    }
    if ((m = l.match(/^\s*(#{1,6})\s+(.*)$/))) { const n = Math.min(m[1].length + 1, 5); out.push(`<h${n}>${inline(m[2].replace(/\s#+\s*$/, ''))}</h${n}>`); i++; continue; }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.includes('|') && isTableSep(lines[i + 1] || '')) {
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push('<div class="tblwrap"><table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + r.map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (/^\s*>/.test(l)) {
      const buf = []; while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + markdown(buf.join('\n')) + '</blockquote>'); continue;
    }
    if (listRe.test(l)) {
      // 들여쓰기 깊이로 중첩 목록을 만든다. 항목 다음의 들여쓴 이어지는 줄은 같은 항목에 붙인다
      const stack = []; let html = '';
      const open = (indent, ol) => { stack.push({ indent, ol }); html += ol ? '<ol>' : '<ul>'; };
      const close = () => { const s = stack.pop(); html += '</li>' + (s.ol ? '</ol>' : '</ul>'); };
      let first = true;
      while (i < lines.length) {
        const cur = lines[i]; const lm = cur.match(listRe);
        if (!lm) {
          if (cur.trim() && /^\s+\S/.test(cur) && !special(i)) { html += '<br>' + inline(cur.trim()); i++; continue; }
          break;
        }
        const indent = lm[1].replace(/\t/g, '    ').length, ol = /\d/.test(lm[2]);
        if (!first && indent <= stack[0].indent && ol !== stack[0].ol) break; // 글머리 ↔ 번호 목록이 바뀌면 새 목록
        if (first || indent > stack[stack.length - 1].indent) { open(indent, ol); first = false; }
        else {
          while (stack.length > 1 && indent < stack[stack.length - 1].indent) close();
          html += '</li>';
        }
        html += '<li>' + inline(lm[3]); i++;
        if (i < lines.length && !lines[i].trim() && lines[i + 1] && listRe.test(lines[i + 1])) i++; // 항목 사이 빈 줄 허용
      }
      while (stack.length) close();
      out.push(html); continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !special(i)) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    out.push('<p>' + buf.map(x => inline(x.trim())).join('<br>') + '</p>');
  }
  return out.join('\n');
}

// 요청 칸: 글(2줄까지, 넘치면 '… 더 보기') + 첨부(앱 첨부 폴더의 이미지는 미리보기, 나머지는 이름) + 터미널에 붙여 넣은 이미지
// 폼 응답으로 시작한 요청(formatAnswers의 첫 줄) — 머리 문장은 떼고 '폼 응답' 칩 + [보낸 폼 보기](읽기 전용 폼, 2026-11 사용자 요청)
const FORM_ANSWER_HEAD = /^아래는 사용자가 입력 폼에 채워 보낸 응답입니다\.[^\n]*\n*/;
function promptHtml(prompt, images, attachDir, when, meta = {}) {
  if (meta.formId) prompt = String(prompt || '').replace(FORM_ANSWER_HEAD, '');
  const { text, files } = splitAttach(prompt || '');
  const base = attachDir ? path.resolve(attachDir) + path.sep : null;
  const own = files.filter(f => base && path.resolve(f).startsWith(base));
  const thumbs = (images || []).map(src => `<img class="pimg" src="${esc(src)}" alt="첨부 이미지">`)
    .concat(own.map(f => IMAGE_EXT.test(f) ? `<img class="pimg" data-open="${esc(f)}" src="${esc('file://' + encodeURI(f))}" alt="${esc(path.basename(f))}" title="${esc(path.basename(f))}">`
      : `<span class="pfile" data-open="${esc(f)}">📄 ${esc(path.basename(f).replace(/^\d{6}-[a-z0-9]{4}-/, ''))}</span>`));
  const body = text ? linkText(text.length > 4000 ? text.slice(0, 4000) + '…' : text) : '';
  if (!body && !thumbs.length && !meta.formId) return '';
  const chip = meta.formId ? '폼 응답' : '요청';
  const from = meta.from ? `<span class="pfrom" title="다른 Claude 세션이 보낸 메시지">${esc(meta.from)} 세션에서</span>` : '';
  const fbtn = meta.formId ? `<span class="grow"></span><button class="fview" type="button" data-form="${esc(meta.formId)}">보낸 폼 보기</button>` : '';
  return `<section class="ask"><div class="chiprow"><span class="chip">${chip}</span>${from}${when ? `<span class="askwhen">${esc(when)}</span>` : ''}${fbtn}</div>` +
    (body ? `<div class="prompt clamp">${body}</div><button class="pmore" type="button" hidden>… 더 보기</button>` : '') +
    (thumbs.length ? `<div class="pthumbs">${thumbs.join('')}</div>` : '') + '</section>';
}
// 걸린 시간 · 보낸 뒤 지난 시간(중간 과정 줄 오른쪽)
const dur = (ms) => { if (!(ms >= 0)) return ''; const s = Math.round(ms / 1000); if (s < 60) return s + '초'; const m = Math.floor(s / 60); if (m < 60) return m + '분' + (s % 60 ? ' ' + (s % 60) + '초' : ''); return Math.floor(m / 60) + '시간' + (m % 60 ? ' ' + (m % 60) + '분' : ''); };
const MAX_STEPS = 200; // 아주 긴 턴은 마지막 200줄만(앞은 'N개 생략')
// 중간 과정 줄 하나 — 도구 줄은 한 줄, 중간 글은 2줄까지(누르면 전부). 지난 줄 = 점, 진행 중인 마지막 줄 = 화면 스크립트가 로딩으로
function stepRow(st, askMs) {
  const t = askMs && st.at ? dur(st.at - askMs) : '';
  const body = st.k === 'say' ? `<div class="lbl md">${markdown(st.t)}</div>` : `<div class="lbl">${esc(st.t)}</div>`;
  return `<li class="step ${st.k === 'say' ? 'say' : 'tool'}"><span class="ic" aria-hidden="true"><i></i></span>${body}<span class="t">${esc(t)}</span></li>`;
}
function stepsList(steps, askMs) {
  const cut = steps.length > MAX_STEPS ? steps.length - MAX_STEPS : 0;
  return (cut ? `<li class="step cut"><span class="ic" aria-hidden="true"></span><div class="lbl">앞의 ${cut}개는 생략했어요</div><span class="t"></span></li>` : '') + steps.slice(cut).map(x => stepRow(x, askMs)).join('');
}
// 끝난 턴: '중간 과정 N개 · 걸린 시간'으로 접힘(2026-11 사용자 요청: 작업 중엔 한 줄씩 쌓이고, 끝나면 접힌다)
// 📌로 시작하는 중간 글 = 세션이 '사용자가 꼭 봐야 할 중간 내용'으로 표시한 글(2026-12 사용자 선택: 자동 판정 없이 표시로만).
// 폼 모드 지시문(main.js FORM_INSTR)이 그렇게 쓰라고 안내한다. 접힌 중간 과정 사이에 답변처럼 펼친 카드로 끼운다
const PIN_RE = /^\s*📌\uFE0F?\s*/;
const isPinText = (t) => PIN_RE.test(String(t || ''));
const pinBodyHtml = (t) => '<div class="chiprow"><span class="chip">📌 중간에 확인할 내용</span></div>' + markdown(String(t).replace(PIN_RE, ''));
const pinHtml = (t) => `<article class="pin">${pinBodyHtml(t)}</article>`;
// 끝난 턴: '중간 과정 N개 · 걸린 시간'으로 접힘(2026-11 사용자 요청: 작업 중엔 한 줄씩 쌓이고, 끝나면 접힌다)
// 📌 글이 있으면 그 자리에서 나눠 '중간 과정 → 📌 카드 → 중간 과정 → 답변' 순서로(사용자 요청)
function stepsHtml(t) {
  const steps = t.steps || [];
  if (!steps.length) return midsHtml(t.mids);
  const took = t.askMs && t.tsMs && t.tsMs > t.askMs ? ' · ' + dur(t.tsMs - t.askMs) : '';
  const fold = (seg, tail) => `<details class="mids"><summary>중간 과정 ${seg.length}개${tail}</summary><ol class="steps">${stepsList(seg, t.askMs)}</ol></details>`;
  if (!steps.some(x => x.k === 'say' && isPinText(x.t))) return fold(steps, took);
  const parts = []; let seg = [];
  for (const x of steps) {
    if (x.k === 'say' && isPinText(x.t)) { if (seg.length) parts.push(seg); parts.push(x); seg = []; } else seg.push(x);
  }
  if (seg.length) parts.push(seg);
  const lastSeg = parts.map(Array.isArray).lastIndexOf(true);
  return parts.map((p, i) => Array.isArray(p) ? fold(p, i === lastSeg ? took : '') : pinHtml(p.t)).join('');
}
// 턴 중간 글: 흐리게 접어 둔다(펼치면 보임, 사용자 선택) — 줄 정보가 없는 옛 형식용
const midsHtml = (mids) => mids && mids.length ? `<details class="mids"><summary>중간 과정 ${mids.length}개</summary><div class="midbody">${mids.map(markdown).join('<hr>')}</div></details>` : '';
const whenOf = (tsMs) => tsMs ? new Date(tsMs).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const shortWhen = (tsMs) => tsMs ? new Date(tsMs).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
// 턴 하나 = 요청 + 중간 과정 + 답변 카드. 화면엔 한 번에 하나만(나머지는 hidden), 오른쪽 점·목록이 data-first·data-when을 쓴다
function turnHtml(t, attachDir, opt = {}) {
  const ptext = t.formId ? String(t.prompt || '').replace(FORM_ANSWER_HEAD, '') : (t.prompt || ''); // 폼 응답은 머리 문장 대신 첫 질문
  const first = (t.formId ? '📋 ' : '') + (splitAttach(ptext).text.split('\n').find(l => l.trim()) || (t.prompt ? '(첨부만 보냄)' : '(요청 없음)')).trim().replace(/^■\s*/, '').slice(0, 120);
  // 답변 오른쪽 위 책갈피(2026-11 사용자 요청) — 켜짐은 화면 스크립트가 MARKS로 칠한다. saved = 기록에서 못 찾아 저장해 둔 사본
  const bm = t.tsMs ? `<button class="bm" type="button" aria-label="책갈피" title="책갈피에 넣기" aria-pressed="false"><svg width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg></button>` : '';
  const answer = opt.pending ? '' : `<article class="answer"><div class="chiprow"><span class="chip dark">답변</span>${opt.saved ? '<span class="savednote">기록에서 찾지 못해 책갈피에 저장해 둔 사본이에요</span>' : opt.found ? '<span class="savednote">오래된 대화라 검색 결과에서 이 턴만 따로 불러왔어요</span>' : ''}<span class="grow"></span>${bm}</div>${t.text ? markdown(t.text) : `<p class="empty">${esc(opt.emptyText || '(답변 없음)')}</p>`}</article>`;
  return `<section class="turn" data-first="${esc(first)}" data-when="${esc(opt.pending ? '방금' : shortWhen(t.tsMs))}" data-ts="${esc(t.tsMs || '')}" data-ask="${esc(t.askMs || '')}"${opt.latest ? ' data-latest' : ''}${!opt.pending && (t.task || t.from) ? ' data-auto' : ''}${opt.found ? ' data-found' : ''} hidden>` +
    promptHtml(t.prompt, t.images, attachDir, opt.pending ? '방금 보냄' : whenOf(t.tsMs), opt.pending ? {} : { from: t.from, formId: t.formId }) + (opt.pending ? '' : stepsHtml(t)) + answer + (opt.extra || '') + '</section>';
}
// 이전 턴들 — 오래된 것이 앞
function renderTurnsHtml(turns, attachDir) { return (turns || []).map(t => turnHtml(t, attachDir)).join(''); }

// pending: 방금 보낸 요청(문자열) — 있으면 요청 칸을 그 글로 바꾸고 본문 자리에 '답변을 기다리는 중'(2026-10 사용자 요청).
// draftKey: 입력칸 초안 저장 키(세션마다). 창을 닫거나 다른 세션으로 옮겨도 쓰던 글이 남는다
// history: 이전 턴들(오래된 것이 위), more: 더 위에 턴이 있음, shown: 화면에 보인 기록 턴 수(더 불러올 때 기준), mids·images: 이번 턴
// marks: 책갈피 단 턴 시각들 · gotoTs: 열자마자 갈 턴(책갈피 목록에서 고름) · gotoSaved: 그 턴을 기록에서 못 찾으면 보여 줄 저장본 { prompt, text }
function renderReportHtml({ title, cwd, provider, prompt, text, tsMs, task, from, formId, nonce, pending, draftKey, clearDraft, history, more, shown, mids, steps, askMs, images, attachDir, marks, gotoTs, gotoSaved }) {
  if (pending) { prompt = pending; text = null; mids = null; steps = null; images = null; askMs = null; task = from = formId = undefined; }
  const who = provider === 'codex' ? 'Codex' : 'Claude';
  const when = tsMs ? new Date(tsMs).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const meta = [provider === 'codex' ? 'Codex' : 'Claude', cwd || '', when].filter(Boolean).map(esc).join(' · ');
  // 보낸 직후엔 본문 대신 아래 진행 줄만('답변을 기다리는 중…' → 세션이 일을 시작하면 '작업 중 · 지금 하는 일', 사용자 요청)
  // 작업 중엔 중간 과정이 한 줄씩 쌓인다(#livesteps, 화면 스크립트가 report-status의 steps로 그림). 마지막 줄에서 로딩이 돈다
  const live = `<div class="live" id="live" role="status" ${pending ? '' : 'hidden'}><ol class="steps" id="livesteps"></ol><div class="lnow"><span class="spin" aria-hidden="true"></span><span id="livetext">${pending ? '답변을 기다리는 중…' : '작업 중'}</span><button id="gofocus" type="button" hidden>터미널 창으로 이동</button></div></div>`;
  const latest = turnHtml({ prompt, images, text, mids, steps, askMs, tsMs, task, from, formId }, attachDir, { latest: true, pending: !!pending, extra: live, emptyText: '이 세션의 최종 보고를 찾지 못했어요.' });
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: file: blob:; script-src 'nonce-${esc(nonce || 'none')}'">
<title>${esc(title || '최종 보고')}</title>
<style>
  /* 세션 창 A 정돈형(2026-10): 본문 최대 768px 가운데, 아래 채팅식 입력칸. 세션 이름·경로는 세션 창 위 머리줄이 보여 준다. macOS 다크/라이트를 따른다 */
  :root{color-scheme:light dark;--ask-bg:#fcefe7;--ask-line:#f1cdb7;--ask-ink:#3a2a20;--ask-sub:#8a4a2c;--accent-solid:#b4532a;--card:#ffffff;--card-line:#ded9d2;--dot:#d6d0c8;--bg:#ffffff;--panel:#ffffff;--panel2:#f7f6f4;--ink:#1d1b19;--body:#3f3a35;--muted:#7b756e;--accent:#b4532a;--accent-line:#d9774b;--line:#ebe8e4;--line2:#e0dcd6;--ok:#2b7a49;--bad:#b3261e;--code-bg:#f3efea;--code-ink:#8a3a18;--btn:#1d1b19;--btn-ink:#fff}
  @media (prefers-color-scheme: dark){:root{--ask-bg:#3a2a21;--ask-line:#5b3a28;--ask-ink:#f1dccf;--ask-sub:#d9a789;--accent-solid:#c4612f;--card:#252321;--card-line:#423f3b;--dot:#4a4642;--bg:#1c1b1a;--panel:#252321;--panel2:#252321;--ink:#ecebe8;--body:#d6d2cc;--muted:#a19b93;--accent:#f0a37c;--accent-line:#e08a5c;--line:#33312e;--line2:#423f3b;--ok:#6fd496;--bad:#f2948a;--code-bg:#2e2c2a;--code-ink:#f3b896;--btn:#e08a5c;--btn-ink:#1c1b1a}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Segoe UI",sans-serif;line-height:1.72;font-size:14.5px;-webkit-font-smoothing:antialiased}
  .wrap{max-width:768px;margin:0 auto;padding:0 24px}
  /* 오른쪽 점(48px) 자리만큼 좌우 여백 — 글 폭은 768 그대로 */
  main.wrap{max-width:864px;padding:24px 48px 140px}
  /* 요청-답변 한 세트(2026-11 사용자 선택 시안 D): 요청 = 주황 바탕 + '요청' 칩, 답변 = 테두리·그림자 카드 + '답변' 칩 */
  .turn{display:flex;flex-direction:column;gap:14px}
  .turn[hidden]{display:none}
  .turn.in-up{animation:tinUp .24s ease} .turn.in-down{animation:tinDown .24s ease}
  @keyframes tinUp{from{opacity:0;transform:translateY(-28px)}to{opacity:1;transform:none}}
  @keyframes tinDown{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:none}}
  .chiprow{display:flex;align-items:center;gap:8px}
  .chip{font-size:11.5px;font-weight:700;line-height:1.5;color:#fff;background:var(--accent-solid);border-radius:6px;padding:1px 8px}
  .chip.dark{background:var(--ink);color:var(--bg)}
  .askwhen{font-size:12px;color:var(--ask-sub)}
  .pfrom{font-size:12px;font-weight:600;color:var(--ask-sub);padding:1px 8px;border:1px solid currentColor;border-radius:999px;opacity:.85}
  .fview{border:1px solid var(--accent);background:none;color:var(--accent);border-radius:8px;padding:3px 10px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
  .fview:hover{background:var(--accent);color:#fff}
  .ask{display:flex;flex-direction:column;gap:6px;background:var(--ask-bg);border:1px solid var(--ask-line);border-radius:14px;padding:12px 16px}
  .prompt{color:var(--ask-ink);font-size:14px;line-height:1.6;white-space:pre-line;overflow-wrap:anywhere}
  .prompt.clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .pmore{align-self:flex-start;border:0;background:none;padding:0;font:inherit;font-size:12.5px;font-weight:600;color:var(--accent);cursor:pointer}
  .pmore[hidden]{display:none}
  .answer{background:var(--card);border:1px solid var(--card-line);border-radius:14px;padding:16px 22px 18px;box-shadow:0 1px 3px rgba(0,0,0,.06);color:var(--body);overflow-wrap:anywhere}
  article.pin{background:var(--card);border:1.5px solid var(--accent-line);border-radius:14px;padding:12px 20px 14px;margin:10px 0;box-shadow:0 1px 3px rgba(0,0,0,.06);color:var(--body);overflow-wrap:anywhere}
  article.pin .chiprow{margin-bottom:6px} article.pin>:last-child{margin-bottom:0}
  .step.pin{display:block;padding:6px 0} .step.pin .ic,.step.pin .t{display:none}
  .step.pin .lbl{max-height:none;border:1.5px solid var(--accent-line);border-radius:12px;padding:10px 16px;background:var(--card);color:var(--body);font-size:14px;cursor:auto}
  .step.pin .lbl>:first-child{margin-top:0} .step.pin .lbl>:last-child{margin-bottom:0}
  .answer>.chiprow{margin-bottom:6px}
  article{color:var(--body);overflow-wrap:anywhere}
  article>:first-child,.answer>.chiprow+*{margin-top:0}
  h2,h3,h4,h5{color:var(--ink);line-height:1.4;margin:1.3em 0 .45em;letter-spacing:-.01em}
  article>h2:first-child{font-size:22px}
  h2{font-size:18px} h3{font-size:16px} h4,h5{font-size:15px}
  p{margin:.55em 0} ul,ol{margin:.4em 0;padding-left:1.4em} li{margin:.18em 0} li::marker{color:var(--muted)}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.86em;background:var(--code-bg);border-radius:5px;padding:1px 5px;color:var(--code-ink)}
  pre{background:#1f1d1b;color:#f3eee9;border-radius:10px;padding:14px 16px;overflow:auto;line-height:1.5}
  pre code{background:none;color:inherit;padding:0;font-size:13px}
  blockquote{margin:.6em 0;padding:2px 14px;border-left:3px solid var(--line2);color:var(--muted)}
  hr{border:0;border-top:1px solid var(--line);margin:1.4em 0}
  .tblwrap{overflow:auto;margin:.7em 0}
  table{border-collapse:collapse;font-size:13.5px;width:100%}
  th,td{border-bottom:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
  th{font-size:12px;color:var(--muted);font-weight:600}
  a{color:var(--accent);text-underline-offset:2px} b{color:var(--ink)} .arr{color:var(--accent);font-weight:700}
  .empty{color:var(--muted)}
  /* 책갈피 단추: 비었으면 회색 선, 켜지면 주황으로 채움 */
  .grow{flex:1}
  .bm{flex:none;width:30px;height:30px;margin:-4px -8px -4px 0;border:0;border-radius:8px;background:none;color:var(--muted);fill:none;display:flex;align-items:center;justify-content:center;cursor:pointer;opacity:.7}
  .bm:hover{opacity:1;color:var(--ink);background:var(--panel2)}
  .bm.on{opacity:1;color:var(--accent-solid);background:var(--ask-bg)} .bm.on svg{fill:currentColor}
  .savednote{font-size:12px;color:var(--muted)}
  /* 진행 표시: 본문 아래(보낸 직후엔 본문 자리) 한 줄 — '답변을 기다리는 중…' / '작업 중 · 지금 하는 일' */
  .live{display:flex;flex-direction:column;gap:0;padding:2px 2px;color:var(--muted);font-size:14px}
  .live[hidden]{display:none}
  .lnow{display:flex;align-items:center;gap:10px;min-height:30px}
  .live.hasrows .lnow .spin{display:none} .live.hasrows .lnow{padding-left:32px;font-size:12.5px;min-height:24px} .live.hasrows .lnow #livetext:empty{display:none}
  /* 중간 과정 줄(작업 중 쌓임 · 끝나면 접힌 곳 안): 왼쪽 점·세로 선, 가운데 글, 오른쪽 보낸 뒤 지난 시간 */
  .steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
  .step{display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:10px;align-items:start;padding:4px 0}
  .step .ic{width:22px;height:22px;display:flex;align-items:center;justify-content:center;position:relative}
  .step .ic i{width:7px;height:7px;border-radius:50%;background:var(--dot)}
  .step:not(:last-child) .ic::after{content:"";position:absolute;left:10.5px;top:20px;width:1px;height:calc(100% + 8px);background:var(--line2)}
  .step .lbl{min-width:0;color:var(--muted);font-size:13.5px;line-height:1.55;padding-top:1px;overflow-wrap:anywhere}
  .step.tool .lbl{color:var(--body)}
  .step.say .lbl{border-left:2px solid var(--line2);padding-left:10px;max-height:3.1em;overflow:hidden;cursor:pointer}
  .step.say.full .lbl{max-height:none;cursor:auto}
  .step.say .lbl>:first-child{margin-top:0} .step.say .lbl>:last-child{margin-bottom:0} .step.say .lbl p{margin:0}
  .step .t{font-size:11.5px;color:var(--muted);opacity:.8;font-variant-numeric:tabular-nums;padding-top:3px;white-space:nowrap}
  .step.cut .lbl{font-size:12.5px}
  .step.now .ic i{display:none} .step.now .ic::before{content:"";width:13px;height:13px;border-radius:50%;border:2px solid var(--line2);border-top-color:var(--accent-line);animation:spin .8s linear infinite}
  .step.now .lbl{color:var(--ink)} .step.now.tool .lbl{font-weight:600}
  .step.wait .ic i{background:var(--accent-line)}
  .step.new{animation:rise .35s cubic-bezier(.3,.7,.2,1) both}
  @keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
  /* 진행 중 턴: 그새 쓴 글(답변 자리)과 접힌 줄은 숨기고 쌓이는 줄만 */
  section.turn.inprog>.mids,section.turn.inprog>.pin,section.turn.inprog>.answer{display:none}
  .mids .steps{margin-top:8px}
  .mids.folding{overflow:hidden;transition:height .45s cubic-bezier(.3,.7,.2,1)}
  .answer.arrive{animation:rise .4s .15s both}
  @media (prefers-reduced-motion:reduce){.step.new,.answer.arrive{animation:none}.mids.folding{transition:none}}
  #livetext{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
  /* 입력 대기(권한 승인·질문) 때만: 그 세션 터미널로 바로 가는 버튼 */
  #gofocus{flex:none;height:30px;padding:0 12px;border:1px solid var(--accent-line);border-radius:8px;background:var(--panel);color:var(--accent);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
  #gofocus[hidden]{display:none}
  .spin{flex:none;width:14px;height:14px;border-radius:50%;border:2px solid var(--line2);border-top-color:var(--accent-line);animation:spin .8s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
  /* 중간 과정: 흐린 알약으로 접힘 */
  .mids{color:var(--muted);font-size:13.5px}
  .mids summary{cursor:pointer;font-size:12.5px;user-select:none;width:max-content;list-style:none;height:28px;line-height:26px;padding:0 12px;border:1px solid var(--line);border-radius:14px;background:var(--panel2)}
  .mids summary::-webkit-details-marker{display:none}
  .mids summary::before{content:'▸ '} .mids[open] summary::before{content:'▾ '}
  .mids .midbody{margin-top:8px;padding-left:12px;border-left:2px solid var(--line2);opacity:.85}
  /* 오른쪽 점(턴마다 하나, 최대 15개): 누르면 이동, 왼쪽으로 당기면 턴 목록. 목록은 오른쪽으로 밀거나 본문을 누르면 닫힘 */
  #side{position:fixed;top:0;right:0;bottom:var(--foot,90px);width:48px;z-index:20;touch-action:none;user-select:none;overflow:hidden}
  #side.open,#side.dragging{background:var(--panel);border-left:1px solid var(--line2);box-shadow:-8px 0 24px rgba(0,0,0,.10)}
  #side:not(.dragging){transition:width .2s ease}
  #dots{height:100%;display:flex;align-items:center;justify-content:center;gap:6px;cursor:grab}
  #dots .grip{width:3px;height:34px;border-radius:2px;background:var(--line2)}
  /* 크라운식 점(2026-11 사용자 요청 '시계 크라운 돌리듯'): 보는 턴의 점은 늘 가운데, 점 기둥이 위아래로 미끄러진다.
     칸 22px × 9칸만 보이고 위아래 끝은 흐려짐 */
  #dots .win{position:relative;width:24px;height:198px;overflow:hidden;-webkit-mask-image:linear-gradient(transparent 0,#000 30px,#000 168px,transparent 198px)}
  #dots .col{position:absolute;left:0;top:0;width:24px;transition:transform .26s cubic-bezier(.2,.8,.3,1)}
  #dots .col.instant{transition:none}
  #dots .slot{height:22px;display:flex;align-items:center;justify-content:center}
  .dot{width:10px;height:10px;border:0;padding:0;border-radius:5px;background:var(--dot);cursor:pointer;transition:height .2s cubic-bezier(.2,.8,.3,1),width .2s ease,background-color .2s ease,opacity .2s ease,box-shadow .2s ease}
  #side.scrubbing #dots{cursor:grabbing} #side.scrubbing .dot.on{box-shadow:0 0 0 4px color-mix(in srgb,var(--accent-solid) 22%,transparent)}
  .turn.in-quick{animation:tinQuick .14s ease}
  @keyframes tinQuick{from{opacity:.35}to{opacity:1}}
  /* 훑는 동안 점 왼쪽에 뜨는 그 턴의 시각·요청 첫 줄 */
  #peek{position:fixed;right:56px;z-index:21;transform:translate(8px,-50%);max-width:320px;display:flex;flex-direction:column;gap:1px;padding:7px 12px;border-radius:10px;background:var(--ink);color:var(--bg);font-size:12.5px;line-height:1.4;box-shadow:0 6px 18px rgba(0,0,0,.18);opacity:0;pointer-events:none;transition:opacity .15s ease,transform .15s ease,top .12s ease}
  #peek.on{opacity:1;transform:translate(0,-50%)}
  #peek b{font-size:11px;opacity:.7;font-weight:600;color:inherit} #peek span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dot.on{height:20px;background:var(--accent-solid)}
  .dot.busy:not(.on){background:var(--accent-line);animation:pulse 1.4s ease-in-out infinite}
  @keyframes pulse{50%{opacity:.35}}
  .dot.near{width:8px;height:8px;opacity:.75} .dot.far{width:5px;height:5px;opacity:.55} /* 그 너머에 더 있음 */
  .rloading{padding:6px 10px;font-size:12px;color:var(--muted)}
  #rail{height:100%;display:flex;flex-direction:column;gap:4px;padding:14px 10px;min-width:260px;overflow-y:auto;overflow-x:hidden} /* 긴 경로·해시가 든 요청 첫 줄이 목록을 옆으로 밀어 가로 스크롤이 생겼다(2026-12 실측) */
  #rail[hidden],#dots[hidden]{display:none}
  #rail .rhead{display:flex;justify-content:space-between;align-items:center;padding:0 6px 6px;font-size:12px;color:var(--muted)}
  .ritem{display:flex;flex-direction:column;gap:3px;width:100%;min-width:0;flex:none;padding:9px 10px;border-radius:10px;border:1px solid transparent;background:none;font:inherit;text-align:left;cursor:pointer;color:var(--body)}
  .ritem:hover{background:var(--panel2)}
  .ritem.on{background:var(--ask-bg);border-color:var(--ask-line)}
  .ritem .rmeta{display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted)} .ritem.on .rmeta b{color:var(--accent)}
  .ritem .rfirst{overflow-wrap:anywhere;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12.5px;line-height:1.45}
  /* 끝에서 한 번 더: 안내 + 게이지 */
  #edge{position:fixed;left:50%;transform:translateX(-50%);z-index:15;display:flex;flex-direction:column;gap:6px;align-items:center;min-width:240px;padding:8px 14px;border-radius:12px;background:var(--panel);border:1px solid var(--ask-line);box-shadow:0 4px 14px rgba(0,0,0,.10);font-size:12.5px;color:var(--ask-sub);font-weight:600;pointer-events:none}
  #edge[hidden]{display:none}
  #edge .g{display:block;width:100%;height:3px;border-radius:2px;background:var(--line);overflow:hidden} #edge .g i{display:block;height:100%;width:0;background:var(--accent-solid)}
  .endnote{text-align:center;font-size:12px;color:var(--muted)}
  /* 최신이 아닐 때 본문 우하단: 최신 대화로(사용자 요청) — 오른쪽 점 자리 왼쪽, 입력칸 위 */
  #tolatest{position:fixed;right:60px;bottom:calc(var(--foot, 90px) + 16px);z-index:16;width:40px;height:40px;border-radius:50%;border:1px solid var(--line2);background:var(--panel);color:var(--ink);box-shadow:0 4px 14px rgba(0,0,0,.12);display:flex;align-items:center;justify-content:center;cursor:pointer}
  #tolatest:hover{border-color:var(--accent-line);color:var(--accent)}
  #tolatest[hidden]{display:none}
  /* 옛 턴을 보는 사이 작업 알림 등으로 새 턴이 생김 — 최신으로 가는 단추를 반짝여 알린다 */
  #tolatest.flash{border-color:var(--accent);color:var(--accent);animation:tl-flash 1.4s ease-in-out infinite}
  @keyframes tl-flash{0%,100%{box-shadow:0 0 0 0 var(--accent-line),0 4px 14px rgba(0,0,0,.12)}50%{box-shadow:0 0 0 9px transparent,0 4px 14px rgba(0,0,0,.12);background:var(--ask-bg)}}
  @media (prefers-reduced-motion: reduce){#tolatest.flash{animation:none;background:var(--ask-bg)}}
  .pthumbs{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
  .pimg{max-width:180px;max-height:120px;border-radius:8px;border:1px solid var(--line2);cursor:zoom-in;display:block}
  .pfile{display:inline-flex;align-items:center;height:30px;padding:0 10px;border:1px solid var(--line2);border-radius:8px;font-size:12.5px;cursor:pointer;background:var(--panel)}
${ATTACH_CSS}
${HL_CSS}
  footer{position:fixed;left:0;right:0;bottom:0;background:var(--bg);border-top:1px solid var(--line)}
  footer .wrap{padding-top:12px;padding-bottom:16px;display:flex;flex-direction:column;gap:8px}
  .crow{display:flex;align-items:flex-end;gap:10px}
  /* [닫기]는 입력칸 밖, 창 오른쪽 끝(폼 화면 버튼 줄과 같은 28px 여백, 사용자 요청). 좁은 창에선 입력칸이 비켜 준다 */
  #close{position:absolute;right:28px;bottom:16px} /* 높이·모서리는 한 줄 입력칸(52px)과 같게, 아래끝 정렬 */
  @media (max-width: 980px){ footer .wrap{padding-right:112px} }
  .composer{flex:1;min-width:0;display:flex;align-items:flex-end;gap:8px;padding:6px 6px 6px 14px;border:1px solid var(--line2);border-radius:14px;background:var(--panel)}
  .composer:focus-within{border-color:var(--accent-line)}
  textarea{flex:1;height:38px;min-height:38px;max-height:180px;resize:none;overflow-y:hidden;font:inherit;font-size:14.5px;line-height:22px;color:var(--ink);background:none;border:0;padding:8px 0;outline:none} /* 한 줄=22+16=38px. 넘칠 때만 스크롤(사용자 실측: 한 줄인데 스크롤 막대) */
  textarea::placeholder{color:var(--muted);opacity:.8}
  /* 전송 진행: 막대 + 한 줄 상태 (폼 화면과 같은 모양) */
  .status{display:flex;align-items:center;gap:10px;min-width:0;font-size:13px;color:var(--muted)}
  .status[hidden]{display:none}
  .bangout{margin:0 0 8px;border:1px solid var(--line);border-radius:8px;overflow:hidden}
  .bangout[hidden]{display:none}
  .bangout .bhead{display:flex;align-items:center;gap:8px;padding:4px 6px 4px 10px;font-size:12px;color:var(--muted);border-bottom:1px solid var(--line)}
  .bangout .bhead span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:ui-monospace,Menlo,monospace}
  .bangout .bhead button{border:0;background:none;color:var(--muted);font-size:16px;line-height:1;cursor:pointer;padding:2px 6px}
  .bangout pre{margin:0;padding:8px 10px;max-height:28vh;overflow:auto;font:12px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all}
  .pbar{flex:1;height:4px;border-radius:2px;background:var(--line);overflow:hidden;position:relative;max-width:260px}
  .pbar i{position:absolute;top:0;bottom:0;left:0;width:35%;border-radius:2px;background:var(--accent-line);animation:slide 1.1s ease-in-out infinite}
  .status.ok .pbar i{width:100%;animation:none;background:var(--ok)} .status.bad .pbar i{width:100%;animation:none;background:var(--bad)}
  .status.ok span{color:var(--ok)} .status.bad span{color:var(--bad)}
  .status span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  @keyframes slide{0%{left:-35%}100%{left:100%}}
  #send{flex:none;width:38px;height:38px;border:0;border-radius:10px;background:var(--btn);color:var(--btn-ink);display:flex;align-items:center;justify-content:center;cursor:pointer}
  #send:disabled{opacity:.45;cursor:default}
  #close{flex:none;height:52px;padding:0 24px;border:1px solid var(--line2);border-radius:14px;background:var(--panel);color:var(--ink);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  /* 세션 안 전체 검색(2026-11 사용자 요청): ⌘F·오른쪽 위 돋보기 → 검색칸 + 결과 목록, ↑↓·Enter로 차례로 이동 */
  #sbtn{position:fixed;top:12px;right:60px;z-index:17;width:34px;height:34px;border-radius:50%;border:1px solid var(--line2);background:var(--panel);color:var(--muted);display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.08)}
  #sbtn:hover{color:var(--accent);border-color:var(--accent-line)} #sbtn[hidden]{display:none}
  #sbar{position:fixed;top:10px;right:60px;z-index:18;width:min(520px,calc(100vw - 140px));display:flex;flex-direction:column;border:1px solid var(--line2);border-radius:12px;background:var(--panel);box-shadow:0 8px 24px rgba(0,0,0,.14)}
  #sbar[hidden]{display:none}
  #sbar .srow{display:flex;align-items:center;gap:4px;padding:5px 6px 5px 12px}
  #sbar .srow svg{flex:none;color:var(--muted)}
  #sq{flex:1;min-width:0;height:30px;border:0;outline:none;background:none;color:var(--ink);font:inherit;font-size:14px;padding:0 4px}
  #scount{flex:none;font-size:12px;color:var(--muted);padding:0 6px;cursor:pointer;white-space:nowrap}
  #sbar .sb{flex:none;width:28px;height:28px;border:0;border-radius:7px;background:none;color:var(--ink);display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:16px;line-height:1}
  #sbar .sb:hover:not(:disabled){background:var(--panel2)} #sbar .sb:disabled{opacity:.35;cursor:default}
  #sres{max-height:min(55vh,460px);overflow-y:auto;border-top:1px solid var(--line);padding:4px}
  #sres[hidden]{display:none}
  #sres .shint{padding:10px 10px;font-size:12.5px;color:var(--muted)}
  .sitem{display:flex;flex-direction:column;gap:2px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
  .sitem:hover{background:var(--panel2)} .sitem.on{background:var(--ask-bg)}
  .sitem .smeta{display:flex;gap:6px;align-items:center;font-size:11.5px;color:var(--muted);min-width:0}
  .sitem .smeta .sw{flex:none;font-weight:700;color:var(--accent)}
  .sitem .smeta .sf{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sitem .ssnip{font-size:13px;line-height:1.45;color:var(--body);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-all}
  .sitem .ssnip mark,mark.hit{background:#ffe08a;color:#1d1b19;border-radius:3px;padding:0 1px}
  mark.hit.cur{background:#ffb648;box-shadow:0 0 0 2px #ffb648}
  @media (prefers-color-scheme: dark){.sitem .ssnip mark,mark.hit{background:#8a6a12;color:#fff}mark.hit.cur{background:#c4841a;box-shadow:0 0 0 2px #c4841a}}
  /* 대화 글을 골라 우클릭 → 복사 · 새 메모로 추가(2026-11 사용자 요청) */
  #ctx{position:fixed;z-index:40;min-width:168px;padding:5px;border:1px solid var(--line2);border-radius:10px;background:var(--panel);box-shadow:0 6px 18px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.08);display:flex;flex-direction:column}
  #ctx[hidden]{display:none}
  #ctx button{display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:7px;background:none;color:var(--ink);font:inherit;font-size:13px;text-align:left;cursor:pointer}
  #ctx button:hover,#ctx button:focus-visible{background:var(--panel2);outline:none}
  #ctx button svg{color:var(--muted);flex:none}
</style></head><body>
<main class="wrap"><h1 class="sr">${esc(title || '최종 보고')} — ${meta}</h1><div id="turns">${renderTurnsHtml(history, attachDir)}${latest}</div><p class="endnote" id="endnote"></p></main>
<div id="side" title="눌러서 이동 · 왼쪽으로 당기면 목록"><nav id="dots" aria-label="대화 턴 (왼쪽으로 당기면 목록)"><span class="grip" aria-hidden="true"></span><div class="win"><div class="col"></div></div></nav><nav id="rail" aria-label="대화 턴 목록" hidden></nav></div>
<button id="tolatest" type="button" aria-label="최신 대화로" title="최신 대화로" hidden><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M6 13l6 6 6-6"/></svg></button>
<div id="peek" aria-hidden="true"></div>
<button id="sbtn" type="button" aria-label="이 세션에서 찾기" title="이 세션에서 찾기 (⌘F)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg></button>
<div id="sbar" role="search" hidden><div class="srow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>
  <input id="sq" type="text" autocomplete="off" spellcheck="false" placeholder="이 세션의 요청·답변에서 찾기 (&quot;따옴표&quot;는 그대로 일치)" aria-label="이 세션에서 찾기">
  <span id="scount" role="status" title="결과 목록 열기·닫기"></span>
  <button class="sb" id="sprev" type="button" aria-label="이전 결과 (더 최근)" title="이전 결과 (⇧↩)" disabled>↑</button><button class="sb" id="snext" type="button" aria-label="다음 결과 (더 예전)" title="다음 결과 (↩)" disabled>↓</button><button class="sb" id="sx" type="button" aria-label="검색 닫기" title="닫기 (Esc)">×</button></div>
  <div id="sres" hidden></div></div>
<div id="ctx" role="menu" aria-label="고른 글" hidden><button type="button" role="menuitem" data-act="copy"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/></svg>복사</button><button type="button" role="menuitem" data-act="memo"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14v12l-4 4H5z"/><path d="M12 8v6M9 11h6"/></svg>새 메모로 추가</button></div>
<div id="edge" role="status" hidden><span id="edgetext"></span><span class="g"><i></i></span></div>
<footer><div class="wrap">
  <div class="status" id="status" hidden><div class="pbar"><i></i></div><span id="smsg"></span></div>
  <div class="atts" id="atts" hidden></div>
  <div class="bangout" id="bangout" hidden><div class="bhead"><span id="banghead"></span><button type="button" id="bangx" aria-label="결과 닫기">×</button></div><pre id="bangpre"></pre></div>
  <div class="crow"><div class="composer"><label for="cmd" class="sr">${esc(title || '이 세션')}에 이어서 시킬 일</label><textarea id="cmd" rows="1" autocomplete="off" placeholder="${esc(title || who)}에 이어서 시킬 일… (⌘↩ 보내기 · !로 시작하면 셸 명령 바로 실행 · 이미지·파일은 ⌘V나 끌어다 놓기)"></textarea>
    <button id="send" aria-label="보내기"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg></button></div><button id="close" type="button">닫기</button></div>
</div></footer>
<script nonce="${esc(nonce || 'none')}">
${COPY_JS}
${ATTACH_JS}
  const cmd = document.getElementById('cmd'), send = document.getElementById('send'), status = document.getElementById('status');
  const say = (t, cls) => { status.hidden = false; document.getElementById('smsg').textContent = t; status.className = 'status' + (cls ? ' ' + cls : ''); };
  const DKEY = ${JSON.stringify(draftKey ? 'rdraft:' + draftKey : '').replace(/</g, '\\u003c')};
  const grow = () => { cmd.style.height = '38px'; const h = Math.min(cmd.scrollHeight, 180); cmd.style.height = h + 'px'; cmd.style.overflowY = cmd.scrollHeight > 180 ? 'auto' : 'hidden'; }; // 적는 만큼 늘어남
  const saveDraft = () => { if (!DKEY) return; try { cmd.value.trim() ? localStorage.setItem(DKEY, cmd.value) : localStorage.removeItem(DKEY); } catch (e) {} };
  // 방금 보낸 뒤 다시 그린 화면이면 초안을 지운다(사용자 실측: 보낸 글이 입력칸에 되살아남 — 새 화면이 지우기 전 값을 읽었음). 아니면 복원
  const CLEAR = ${clearDraft ? 'true' : 'false'};
  // ⚠️ 같은 파일을 다시 불러오면 Chromium이 입력칸 값을 되살린다(실측: 이게 '보낸 글이 남는' 진짜 원인) → 값은 늘 여기서 정한다
  let d0 = ''; try { if (CLEAR) { if (DKEY) localStorage.removeItem(DKEY); } else if (DKEY) d0 = localStorage.getItem(DKEY) || ''; } catch (e) {}
  cmd.value = d0; grow();
  // 첨부(⌘V·끌어다 놓기) — 초안처럼 세션별로 남는다
  try { if (CLEAR && DKEY) localStorage.removeItem(DKEY + ':att'); } catch (e) {}
  const att = setupAttach({ api: (f) => window.report.attach(f), tray: document.getElementById('atts'), zone: document, storeKey: DKEY ? DKEY + ':att' : 'rdraft-att', say, onChange: () => padFoot() });
  // ── 요청-답변 한 세트씩 넘겨 보기(2026-11, 사용자 선택 시안 D) ──
  //  · 본문 맨 위/맨 아래에 '이미 닿은 채로' 새로 한 번 더 스크롤하면 이전/다음 턴(끝까지 굴러온 같은 손짓은 안 셈)
  //  · 오른쪽 점: 누르면 이동, 왼쪽으로 당기면 턴 목록. 목록은 오른쪽으로 밀거나 본문을 누르면 닫힘. 점은 최대 15개(보는 턴 주변)
  let SHOWN = ${Number(shown) || 0}, MORE = ${more ? 'true' : 'false'}, loading = false, cur = 0, busyNow = false;
  const turnsEl = document.getElementById('turns'), side = document.getElementById('side'), dotsEl = document.getElementById('dots'), rail = document.getElementById('rail');
  const edge = document.getElementById('edge'), edgeText = document.getElementById('edgetext'), edgeBar = edge.querySelector('i');
  const list = () => [...turnsEl.querySelectorAll('section.turn')];
  const VKEY = DKEY ? 'rturn:' + DKEY : '';
  const MAXDOTS = 9, PRELOAD_AT = 3, RAIL_W = 280; // 점은 9개(사용자 요청), 위로 3턴 남으면 이전 대화를 미리 불러 둔다
  function measure(sec) { // 요청이 2줄을 넘을 때만 '… 더 보기'
    const p = sec.querySelector('.prompt'), b = sec.querySelector('.pmore'); if (!p || !b) return;
    p.classList.add('clamp'); b.textContent = '… 더 보기'; b.hidden = p.scrollHeight <= p.clientHeight + 2;
  }
  function show(i, dir, quick) {
    const all = list(); i = Math.max(0, Math.min(all.length - 1, i)); cur = i;
    all.forEach((t, k) => { t.hidden = k !== i; t.classList.remove('in-up', 'in-down', 'in-quick'); });
    const sec = all[i]; measure(sec);
    if (dir) { void sec.offsetWidth; sec.classList.add(quick ? 'in-quick' : dir === 'up' ? 'in-up' : 'in-down'); }
    window.scrollTo(0, 0); // 어느 쪽으로 넘겨도 그 턴의 맨 위부터(사용자 요청)
    const last = i === all.length - 1;
    // 번호는 이전 대화를 불러올 때마다 바뀌어 의미가 없어 뺀다(사용자 요청)
    document.getElementById('endnote').textContent = last ? '최신 대화' : '아래로 한 번 더 스크롤하면 다음 대화';
    document.getElementById('tolatest').hidden = last;
    if (last) document.getElementById('tolatest').classList.remove('flash');
    try { if (VKEY) last ? sessionStorage.removeItem(VKEY) : sessionStorage.setItem(VKEY, sec.dataset.ts || ''); } catch (e) {}
    drawSide(); hideEdge();
    if (i < PRELOAD_AT && MORE) preload();
  }
  // 위로 3턴 남으면 미리 불러 둔다(누르지 않아도) — 보던 화면은 그대로, 점·목록만 다시 그림
  async function preload() { if (await loadMore()) drawSide(); }
  async function loadMore() {
    if (!MORE || loading) return 0; loading = true;
    let r; try { r = await window.report.more(SHOWN); } catch (e) { r = null; }
    loading = false;
    if (!r || !r.count) { MORE = false; return 0; }
    turnsEl.insertAdjacentHTML('afterbegin', r.html); SHOWN += r.count; MORE = !!r.more; cur += r.count;
    if (drag && drag.axis === 'y') drag.from += r.count; // 훑는 중이면 기준점도 같이 밀어 손가락 아래 턴이 안 튀게
    drawSide(); placeCol(drag && drag.axis === 'y' ? drag.from - drag.dy / SCRUB_PX : cur, true); // 앞에 칸이 붙은 만큼 순간 이동(미끄러지지 않게)
    return r.count;
  }
  async function goTurn(i, dir) {
    if (i < 0) { const n = await loadMore(); if (!n) return; i = cur - 1; } // 미리 불러 두기가 아직 안 끝났을 때
    if (i === cur || i >= list().length) return;
    show(i, dir || (i < cur ? 'up' : 'down'));
  }
  let sideDrawn = false;
  const SLOT = 22, WIN_H = 198; // 칸 높이·창 높이(CSS와 같게)
  // 점 기둥 위치: idx 턴(소수 가능 — 끄는 중)이 창 가운데에 오게
  function placeCol(idx, instant) {
    const col = dotsEl.querySelector('.col');
    col.classList.toggle('instant', !!instant);
    col.style.transform = 'translateY(' + Math.round(WIN_H / 2 - (idx * SLOT + SLOT / 2)) + 'px)';
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function drawSide() {
    const all = list(), n = all.length;
    const col = dotsEl.querySelector('.col');
    // 불러온 턴마다 칸 하나. 보는 턴이 가운데(9칸 창), 창 끝 두 칸은 그 너머에 더 있으면(안 보이는 점·아직 안 불러온 이전 대화) 작게
    while (col.children.length > n) col.lastChild.remove();
    while (col.children.length < n) { const sl = el('div', 'slot'); const d = el('button', 'dot'); d.type = 'button'; sl.appendChild(d); col.appendChild(sl); }
    const half = Math.floor(MAXDOTS / 2);
    for (let k = 0; k < n; k++) {
      const off = k - cur, beyond = off < 0 ? (k - 1 >= 0 || MORE) : k + 1 < n;
      const edgeCls = Math.abs(off) === half && beyond ? ' far' : Math.abs(off) === half - 1 && (off < 0 ? (k - 2 >= 0 || MORE) : k + 2 < n) ? ' near' : '';
      const d = col.children[k].firstChild;
      d.className = 'dot' + (k === cur ? ' on' : edgeCls) + (busyNow && k === n - 1 ? ' busy' : ''); d.dataset.go = String(k);
      d.setAttribute('aria-label', (all[k].dataset.when || '') + (k === n - 1 ? ' 최신' : '') + ' · ' + all[k].dataset.first); d.title = all[k].dataset.first;
    }
    if (!(drag && drag.axis === 'y')) { placeCol(cur, !sideDrawn); sideDrawn = true; } // 처음엔 미끄러지지 않고 바로 그 자리
    rail.textContent = '';
    const head = el('div', 'rhead'); head.appendChild(el('b', '', '대화 목록')); head.appendChild(el('span', '', '오른쪽으로 밀면 닫힘 →')); rail.appendChild(head);
    all.forEach((t, k) => {
      const it = el('button', 'ritem' + (k === cur ? ' on' : '')); it.type = 'button'; it.dataset.go = String(k);
      const meta = el('span', 'rmeta'); meta.appendChild(el('span', '', t.dataset.when || '')); if (k === n - 1) meta.appendChild(el('b', '', '최신'));
      it.appendChild(meta); it.appendChild(el('span', 'rfirst', t.dataset.first)); rail.appendChild(it);
    });
    if (MORE) rail.insertBefore(el('div', 'rloading', '더 이전 대화가 있어요'), head.nextSibling);
    const on = rail.querySelector('.ritem.on'); if (on && !rail.hidden) on.scrollIntoView({ block: 'nearest' });
  }
  // 목록을 맨 위 근처까지 올리면 이전 대화를 불러온다(보던 위치 유지)
  rail.addEventListener('scroll', async () => {
    if (rail.scrollTop > 60 || !MORE || loading) return;
    const h0 = rail.scrollHeight, y0 = rail.scrollTop;
    if (await loadMore()) { drawSide(); rail.scrollTop = y0 + rail.scrollHeight - h0; }
  });
  document.getElementById('tolatest').addEventListener('click', () => goTurn(list().length - 1, 'down'));
  // 점·목록 누르기(끌기 직후의 클릭은 무시)
  let justDragged = false;
  side.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-go]'); if (!t || justDragged) return; goTurn(Number(t.dataset.go)); });
  // 당기기·밀기: 6px 넘게 움직이면 끌기로 본다
  let drag = null, railOpen = false;
  const setW = (w) => { side.style.width = (w > 0 ? Math.max(48, w) : 48) + 'px'; const showRail = w > 48; rail.hidden = !showRail; dotsEl.hidden = showRail; if (showRail) { clearTimeout(peekTimer); peek.classList.remove('on'); } }; // 목록을 당기면 점 옆 미리보기는 걷는다
  const setRail = (open) => { railOpen = open; side.classList.toggle('open', open); setW(open ? RAIL_W : 0); if (open) drawSide(); };
  // 끌기: 6px 넘게 움직이면 방향을 정한다 — 가로 = 목록 당기기·밀기, 세로(점일 때) = 턴 훑기(사용자 요청: 잡고 위아래로 움직이면 바로바로)
  const SCRUB_PX = 22; // 칸 하나만큼 움직일 때마다 한 턴
  side.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, id: e.pointerId, base: railOpen ? RAIL_W : 0, from: cur, axis: '', dy: 0 }; });
  side.addEventListener('pointermove', (e) => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 6) {
      drag.axis = Math.abs(dx) >= Math.abs(dy) || railOpen ? 'x' : 'y';
      side.classList.add(drag.axis === 'x' ? 'dragging' : 'scrubbing'); try { side.setPointerCapture(drag.id); } catch (err) {}
    }
    if (drag.axis === 'x') setW(Math.max(0, Math.min(RAIL_W, drag.base - dx)));
    else if (drag.axis === 'y') {
      // 시계 크라운처럼: 기둥이 손가락을 그대로 따라가고(아래로 당기면 위쪽 = 이전 턴이 가운데로), 가운데에 온 칸의 턴을 보여 준다
      const n = list().length, pos = Math.max(-0.4, Math.min(n - 0.6, drag.from - dy / SCRUB_PX));
      drag.dy = (drag.from - pos) * SCRUB_PX; placeCol(pos, true);
      scrubTo(Math.round(pos));
    }
  });
  const endDrag = () => {
    const d = drag; drag = null; if (!d || !d.axis) return;
    justDragged = true; setTimeout(() => { justDragged = false; }, 0);
    if (d.axis === 'x') { side.classList.remove('dragging'); setRail(parseFloat(side.style.width) > 120); }
    else { side.classList.remove('scrubbing'); placeCol(cur); hidePeek(600); } // 놓으면 가운데 칸으로 착 붙는다
  };
  // 훑기: 끝 대기 없이 바로 그 턴으로(짧은 페이드) + 점 옆에 그 턴의 시각·요청 첫 줄
  const peek = document.getElementById('peek'); let peekTimer = null;
  function hidePeek(ms) { clearTimeout(peekTimer); peekTimer = setTimeout(() => { peek.classList.remove('on'); }, ms); }
  function showPeek() {
    const t = list()[cur], d = dotsEl.querySelector('.dot.on'); if (!t || !d) return;
    peek.textContent = ''; peek.appendChild(el('b', '', t.dataset.when || '')); peek.appendChild(el('span', '', t.dataset.first || ''));
    const r = dotsEl.querySelector('.win').getBoundingClientRect(); peek.style.top = Math.round(r.top + r.height / 2) + 'px'; peek.classList.add('on'); clearTimeout(peekTimer); // 늘 가운데
    if (!(drag && drag.axis === 'y')) hidePeek(800); // 이전 대화를 불러오느라 늦게 뜬 미리보기가 손을 뗀 뒤에도 남던 문제(2026-12 실측)
  }
  async function scrubTo(i) {
    if (i < 0 && MORE) i += await loadMore();
    i = Math.max(0, Math.min(list().length - 1, i)); if (i === cur) return;
    show(i, i < cur ? 'up' : 'down', true); showPeek();
  }
  // 점 위에서 휠·트랙패드: 끝에서 한 번 더 기다리지 않고 바로 넘김 — 위로 스크롤 = 이전, 아래로 = 이후(사용자 요청).
  // 40px 모이면 한 턴, 넘긴 뒤 90ms는 쉼(트랙패드 관성으로 여러 턴이 휙 지나가지 않게), 방향이 바뀌면 다시 셈
  let sideAcc = 0, sideLast = 0;
  side.addEventListener('wheel', (e) => {
    if (railOpen || e.ctrlKey) return; // 목록이 열려 있으면 목록 스크롤
    e.preventDefault();
    const now = Date.now(); if (now - sideLast < 90) return;
    if (sideAcc && Math.sign(sideAcc) !== Math.sign(e.deltaY)) sideAcc = 0;
    sideAcc += e.deltaY;
    if (Math.abs(sideAcc) >= 40) { const step = sideAcc > 0 ? 1 : -1; sideAcc = 0; sideLast = now; scrubTo(cur + step); }
    hidePeek(800);
  }, { passive: false });
  side.addEventListener('pointerup', endDrag); side.addEventListener('pointercancel', endDrag);
  // 목록이 열린 채 본문 쪽을 누르면 닫는다(그 클릭은 본문에 전달하지 않음, 사용자 요청)
  document.addEventListener('click', (e) => { if (railOpen && !side.contains(e.target)) { e.preventDefault(); e.stopPropagation(); setRail(false); } }, true);
  // 끝에서 한 번 더 스크롤
  let lastWheel = 0, lastAbs = 0, decay = 0, armed = '', acc = 0, edgeTimer = null;
  const EDGE_PX = 80; // 끝에서 더 굴려야 넘어가는 양(처음 140 → 98 → '여전히 잘 안 넘어간다'로 80)
  function hideEdge() { edge.hidden = true; acc = 0; armed = ''; }
  window.addEventListener('wheel', (e) => {
    if (side.contains(e.target) || e.ctrlKey || (e.target.closest && e.target.closest('#sbar'))) return; // 목록·검색 결과 안 스크롤·확대 제스처는 제외
    const now = Date.now(), gap = now - lastWheel, abs = Math.abs(e.deltaY); lastWheel = now;
    // 새 손짓 = 잠깐 멈췄다 다시 굴림(120ms) 또는 관성으로 줄어들던 양이 다시 커짐(손가락으로 새로 밀었음).
    // 예전엔 220ms 멈춤만 봐서, 트랙패드 관성이 끝날 때까지(1초 넘게) 기다려야 넘어갔다(사용자 '너무 안 넘어간다')
    // 커짐 판정은 관성(연달아 3번 넘게 줄어듦) 중일 때만 — 손가락으로 굴리는 중의 들쭉날쭉은 새 손짓으로 안 본다(끝까지 굴러온 같은 손짓으로 넘어가지 않게)
    const fresh = gap > 120 || (decay >= 3 && abs > lastAbs * 1.6 + 4 && abs >= 6);
    decay = gap > 120 ? 0 : abs < lastAbs ? decay + 1 : abs > lastAbs ? 0 : decay; lastAbs = abs;
    const d = document.documentElement, atTop = window.scrollY <= 0, atBottom = window.innerHeight + window.scrollY >= d.scrollHeight - 2;
    const want = e.deltaY < 0 ? 'up' : e.deltaY > 0 ? 'down' : '';
    const n = list().length;
    if (fresh && armed !== want) { armed = (want === 'up' && atTop && (cur > 0 || MORE)) ? 'up' : (want === 'down' && atBottom && cur < n - 1) ? 'down' : ''; acc = 0; }
    if (!armed || armed !== want) return;
    acc += Math.min(60, Math.abs(e.deltaY));
    const prog = Math.min(1, acc / EDGE_PX);
    edge.hidden = false;
    edge.style.top = want === 'up' ? '12px' : ''; edge.style.bottom = want === 'down' ? 'calc(var(--foot, 90px) + 12px)' : '';
    edgeText.textContent = want === 'up' ? '↑ 한 번 더 올리면 이전 대화' : '↓ 한 번 더 내리면 다음 대화';
    edgeBar.style.width = Math.round(prog * 100) + '%';
    clearTimeout(edgeTimer); edgeTimer = setTimeout(hideEdge, 900);
    if (prog >= 1) { const w = armed; hideEdge(); lastWheel = now; goTurn(w === 'up' ? cur - 1 : cur + 1, w); }
  }, { passive: true });
  // 요청 '… 더 보기' / '접기'
  turnsEl.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.pmore'); if (!b) return; const p = b.parentElement.querySelector('.prompt'); const open = p.classList.toggle('clamp') === false; b.textContent = open ? '접기' : '… 더 보기'; });
  // 처음: 최신 턴(보던 옛 턴이 있으면 그 턴 — 새 답으로 화면을 다시 불러와도 보던 자리 유지)
  let RESTORE = 0; // 보던 옛 턴이 최근 10턴 밖이면 아래에서 거기까지 불러온다(최신을 그리면 기억이 지워지므로 먼저 잡아 둔다)
  // 옛 턴을 보는 사이 새 턴이 생겼으면(2026-11 사용자 요청): 내가 친 채팅(터미널·이 화면·패널·폼)이면 그 새 턴으로 넘어가고,
  // 백그라운드 작업 알림·다른 Claude 세션이 보낸 것(data-auto)이면 보던 턴에 두고 '최신 대화로' 단추만 반짝인다. 마지막으로 본 최신 턴은 rlat:<키>
  const LATKEY = DKEY ? 'rlat:' + DKEY : '';
  let flashLatest = false;
  { let k = list().length - 1; const lat = list()[k], latId = lat ? (lat.dataset.ask || lat.dataset.ts || 'pending') : '';
    let seen = ''; try { seen = (LATKEY && sessionStorage.getItem(LATKEY)) || ''; if (LATKEY && latId) sessionStorage.setItem(LATKEY, latId); } catch (e) {}
    const fresh = !!(seen && latId && seen !== latId);
    try { const v = VKEY && sessionStorage.getItem(VKEY);
      if (v && fresh && !lat.hasAttribute('data-auto')) sessionStorage.removeItem(VKEY); // 새 채팅 → 최신으로
      else if (v) { const i = list().findIndex(t => t.dataset.ts === v); if (i >= 0) k = i; else RESTORE = Number(v) || 0; if (fresh) flashLatest = true; }
    } catch (e) {}
    show(k); if (flashLatest && k !== list().length - 1) document.getElementById('tolatest').classList.add('flash'); }
  // ── 책갈피(2026-11 사용자 요청): 답변 오른쪽 위 단추로 넣고 빼기, 머리줄 목록에서 고르면 그 턴으로 ──
  const MARKS = new Set(${JSON.stringify((marks || []).filter(Number.isFinite))});
  function paintMarks() { for (const b of turnsEl.querySelectorAll('.bm')) { const on = MARKS.has(Number(b.closest('section.turn').dataset.ts)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.title = on ? '책갈피 빼기' : '책갈피에 넣기'; } }
  paintMarks();
  turnsEl.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('.bm'); if (!b) return;
    const ts = Number(b.closest('section.turn').dataset.ts); if (!ts) return;
    const on = !MARKS.has(ts);
    let r; try { r = await window.report.bookmark(ts, on, SHOWN); } catch (err) { r = null; }
    if (r && r.ok) { on ? MARKS.add(ts) : MARKS.delete(ts); paintMarks(); } else say('책갈피를 바꾸지 못했어요', 'bad');
  });
  new MutationObserver(paintMarks).observe(turnsEl, { childList: true }); // 이전 대화를 불러오면 그 턴들도 칠한다
  const GOTO0 = ${Number.isFinite(gotoTs) ? gotoTs : 0}, GOTO_SAVED = ${JSON.stringify(gotoTs && gotoSaved ? turnHtml({ prompt: gotoSaved.prompt, text: gotoSaved.text, tsMs: gotoTs }, attachDir, { saved: true }) : '').replace(/</g, '\\u003c')};
  // 갈 턴: 책갈피에서 고른 턴, 없으면 보던 옛 턴(sessionStorage)이 최근 10턴 밖이라 처음에 못 찾은 경우 — 둘 다 거기까지 불러온다
  let GOTO = GOTO0;
  if (!GOTO) GOTO = RESTORE;
  (async () => {
    if (!GOTO) return;
    const find = () => list().findIndex(t => Number(t.dataset.ts) === GOTO);
    let i = find();
    for (let n = 0; i < 0 && MORE && n < 20; n++) { if (!(await loadMore())) break; i = find(); } // 오래된 턴이면 거기까지 불러온다
    if (i < 0 && GOTO0 && GOTO_SAVED) { turnsEl.insertAdjacentHTML('afterbegin', GOTO_SAVED); cur += 1; i = 0; } // 기록에서 못 찾으면 저장해 둔 사본
    if (i >= 0) show(i, i < cur ? 'up' : 'down');
  })();
  window.addEventListener('resize', () => measure(list()[cur]));
  // 요청 칸의 첨부를 누르면 기본 앱으로 연다
  document.addEventListener('click', (e) => { const el = e.target.closest && e.target.closest('[data-open]'); if (el) window.report.openFile(el.dataset.open); });
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('.fview'); if (b && window.report.viewForm) window.report.viewForm(b.dataset.form); });
  // 적는 중(입력칸에 커서)·보내는 중이면 세션 창에 알린다 → 그동안 새 답이 와도 화면을 다시 불러오지 않음
  let sending = false;
  const typing = () => { try { window.report.typing(sending || document.activeElement === cmd || !document.getElementById('sbar').hidden); } catch (e) {} }; // 검색 중에도 화면을 다시 불러오지 않음
  cmd.addEventListener('focus', typing); cmd.addEventListener('blur', typing);
  // "! 명령" = Hoo가 그 세션 작업 폴더에서 직접 실행하고 결과를 세션에 알린다(터미널 ! 모드처럼). 되돌리기 어려운 명령은 [보내기]를 한 번 더
  let bangArm = null;
  const bangOut = document.getElementById('bangout');
  document.getElementById('bangx').addEventListener('click', () => { bangOut.hidden = true; padFoot(); });
  function showBang(head, out) { document.getElementById('banghead').textContent = head; document.getElementById('bangpre').textContent = out || '(출력 없음)'; bangOut.hidden = false; padFoot(); }
  async function goBang(text) {
    const confirmed = !!(bangArm && bangArm.text === text && Date.now() < bangArm.until); bangArm = null;
    send.disabled = true; sending = true; typing(); say('명령 실행 중…');
    let r; try { r = await window.report.bang(text, confirmed); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    sending = false; typing(); send.disabled = false;
    if (r && r.confirm) { bangArm = { text, until: Date.now() + 20000 }; say('⚠️ 되돌리기 어려운 명령이에요 (' + r.confirm + ') — 실행하려면 보내기를 한 번 더 누르세요', 'bad'); return; }
    if (!r || !r.ran) { say('실행 실패: ' + ((r && r.error) || '알 수 없음'), 'bad'); return; }
    const st = r.timedOut ? '시간 초과로 중단' : (r.code === 0 ? '완료' : '종료 코드 ' + r.code);
    try { if (DKEY) localStorage.removeItem(DKEY); } catch (e) {}
    cmd.value = ''; grow();
    showBang('$ ' + r.cmd + ' — ' + st, r.out);
    say(r.notified ? '실행 ' + st + ' · 세션에 결과를 알렸어요' : '실행 ' + st + ' · 세션에 알리지 못했어요' + (r.error ? ' (' + r.error + ')' : ''), r.code === 0 && r.notified ? 'ok' : 'bad');
  }
  async function go() {
    const text = cmd.value.trim(); if (!text && !att.count()) { cmd.focus(); return; }
    if (!att.count() && /^!(?!!)[ \\t]*[^ \\t\\n]/.test(text)) return goBang(text);
    send.disabled = true; sending = true; typing(); say('세션에 전달하는 중…');
    // 옛 턴을 보다가 보내면 최신 턴으로 넘어간다(사용자 요청) — 보낸 뒤 다시 그리는 화면도 최신부터 열리게 기억한 턴도 지움
    try { if (VKEY) sessionStorage.removeItem(VKEY); } catch (e) {}
    if (cur !== list().length - 1) show(list().length - 1, 'down');
    // 초안은 성공한 뒤에 지운다(성공하면 세션 창이 clearDraft로 다시 그려 지운다) — 보내는 사이 화면이 바뀌어 응답을 못 받아도 글이 남게
    let r; try { r = await window.report.send(text, att.paths()); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    sending = false; typing();
    if (r && r.ok) { try { if (DKEY) localStorage.removeItem(DKEY); } catch (e) {} say('전달했어요', 'ok'); cmd.value = ''; grow(); att.clear(); send.disabled = false; }
    else { saveDraft(); send.disabled = false; say('전송 실패: ' + ((r && r.error) || '알 수 없음'), 'bad'); }
  }
  // 세션이 일하는 동안 위에 '작업 중 · 지금 하는 일'
  const padFoot = () => { const h = document.querySelector('footer').offsetHeight; document.querySelector('main').style.paddingBottom = (h + 32) + 'px'; document.documentElement.style.setProperty('--foot', h + 'px'); };
  padFoot(); window.addEventListener('resize', padFoot);
  // 작업 중 진행 표시(2026-11 사용자 요청): 중간 과정(도구 줄·중간 글)이 한 줄씩 아래로 쌓이고 마지막 줄에서 로딩이 돈다.
  // 끝나면 세션 창이 보고를 다시 불러오고, 그 화면이 쌓였던 줄을 '중간 과정 N개'로 접으며 답변을 보여 준다(아래 FOLD)
  const liveSteps = document.getElementById('livesteps'); let liveAsk = null, liveN = 0;
  const LKEY = DKEY ? 'rlive:' + DKEY : '';
  const durTxt = (ms) => { if (!(ms >= 0)) return ''; const s = Math.round(ms / 1000); if (s < 60) return s + '초'; const m = Math.floor(s / 60); if (m < 60) return m + '분' + (s % 60 ? ' ' + (s % 60) + '초' : ''); return Math.floor(m / 60) + '시간' + (m % 60 ? ' ' + (m % 60) + '분' : ''); };
  function liveRow(st, ask, anim) {
    const li = document.createElement('li'); li.className = 'step ' + (st.k === 'say' ? 'say' : 'tool') + (anim ? ' new' : '');
    const ic = document.createElement('span'); ic.className = 'ic'; ic.appendChild(document.createElement('i'));
    const l = document.createElement('div'); l.className = 'lbl'; l.textContent = st.t;
    // 📌 중간 내용은 크게 카드로(본문은 메인이 escape 뒤 마크다운으로 만든 h)
    if (st.pin && st.h) { li.className = 'step pin' + (anim ? ' new' : ''); l.innerHTML = st.h; }
    const t = document.createElement('span'); t.className = 't'; t.textContent = ask && st.at ? durTxt(st.at - ask) : '';
    li.append(ic, l, t); return li;
  }
  function drawLive(d) {
    const steps = (d && d.busy && d.steps) || [], ask = (d && d.askMs) || null;
    if (ask !== liveAsk || steps.length < liveN) { liveSteps.textContent = ''; liveN = 0; liveAsk = ask; }
    const nearEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
    for (let i = liveN; i < steps.length; i++) liveSteps.appendChild(liveRow(steps[i], ask, liveN > 0));
    liveN = steps.length;
    liveSteps.querySelectorAll('.step.now,.step.wait').forEach(r => r.classList.remove('now', 'wait'));
    const lastRow = liveSteps.lastElementChild;
    if (lastRow) lastRow.classList.add(d && d.waiting ? 'wait' : 'now');
    document.getElementById('live').classList.toggle('hasrows', !!lastRow);
    if (lastRow && nearEnd && steps.length) lastRow.scrollIntoView({ block: 'nearest' });
    try { if (LKEY) { if (ask && steps.length) sessionStorage.setItem(LKEY, String(ask)); } } catch (e) {}
  }
  window.report.onStatus((d) => {
    const live = document.getElementById('live'); live.hidden = !(d && d.busy);
    const rows = !!(d && d.busy && d.steps && d.steps.length);
    document.getElementById('livetext').textContent = !d || !d.busy ? '' : rows ? (d.waiting ? '입력을 기다리는 중 — 터미널에서 답해 주세요' : '')
      : d.started ? (d.waiting ? '입력을 기다리는 중 — 터미널에서 답해 주세요' : d.task === '대화 압축 중' ? '대화 압축 중… 끝나면 그대로 이어져요' : '작업 중' + (d.task ? ' · ' + d.task : '')) : '답변을 기다리는 중…';
    document.getElementById('gofocus').hidden = !(d && d.waiting);
    // 지금 보이는 최신 턴이 진행 중인 그 턴이면 그새 쓴 글(답변 자리)은 숨기고 쌓이는 줄만
    const all = list(), lat = all[all.length - 1];
    if (lat) lat.classList.toggle('inprog', !!(d && d.busy && rows && (lat.dataset.ask === String(d.askMs) || !lat.dataset.ask)));
    drawLive(d);
    padFoot(); busyNow = !!(d && d.busy); drawSide();
  });
  // 중간 글 줄은 2줄까지 — 누르면 전부(다시 누르면 접힘)
  turnsEl.addEventListener('click', (e) => { const r = e.target.closest('.step.say'); if (r && !String(window.getSelection() || '')) r.classList.toggle('full'); });
  // FOLD: 방금까지 이 화면에서 줄이 쌓이던 턴이 끝나 다시 불러온 화면이면, 펼친 채로 시작해 접으며 답변을 보여 준다
  (function fold() {
    let v = ''; try { v = LKEY ? sessionStorage.getItem(LKEY) || '' : ''; } catch (e) {}
    const all = list(), lat = all[all.length - 1];
    if (!v || !lat || lat.dataset.ask !== v || lat.hidden) return;
    try { sessionStorage.removeItem(LKEY); } catch (e) {}
    const det = lat.querySelector(':scope > details.mids'), ans = lat.querySelector(':scope > .answer');
    if (ans) ans.classList.add('arrive');
    if (!det || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    det.open = true; const full = det.scrollHeight, closed = det.querySelector('summary').offsetHeight;
    det.classList.add('folding'); det.style.height = full + 'px'; void det.offsetHeight;
    setTimeout(() => { det.style.height = closed + 'px'; }, 350);
    det.addEventListener('transitionend', function end() { det.removeEventListener('transitionend', end); det.open = false; det.classList.remove('folding'); det.style.height = ''; }, { once: true });
  })();
  document.getElementById('gofocus').addEventListener('click', () => window.report.focus());
  send.addEventListener('click', go);
  document.getElementById('close').addEventListener('click', () => window.report.close());
  cmd.addEventListener('input', () => { grow(); saveDraft(); });
  cmd.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); go(); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ctx.hidden) { e.stopImmediatePropagation(); hideCtx(); return; } if (e.key === 'Escape' && !sbar.hidden) { e.stopImmediatePropagation(); closeSearch(); return; } if (e.key === 'Escape' && !cmd.value.trim() && !att.count()) window.report.close(); }, true);
  // ── 대화 글을 골라 우클릭 → 복사 · 새 메모로 추가(2026-11 사용자 요청). 고른 글이 대화 안에 있을 때만 ──
  const ctx = document.getElementById('ctx'); let ctxText = '', ctxCode = false; const FENCE = String.fromCharCode(96).repeat(3);
  function hideCtx() { ctx.hidden = true; ctxText = ''; }
  document.addEventListener('contextmenu', (e) => {
    const s = window.getSelection(), text = s ? s.toString() : '';
    if (!text.trim() || !s.rangeCount || !turnsEl.contains(s.getRangeAt(0).commonAncestorContainer)) { hideCtx(); return; }
    // 코드 블록 안에서 고른 글은 메모에 코드 펜스(백틱 셋)로 감싸 넣는다 → 메모에서 블록 통째로 빠른 복사(사용자 선택 A)
    const anc = s.getRangeAt(0).commonAncestorContainer, inCode = (anc.nodeType === 1 ? anc : anc.parentElement).closest('pre');
    e.preventDefault(); ctxText = text; ctxCode = !!inCode; ctx.hidden = false;
    const w = ctx.offsetWidth, h = ctx.offsetHeight;
    ctx.style.left = Math.max(4, Math.min(e.clientX, innerWidth - w - 4)) + 'px'; ctx.style.top = Math.max(4, Math.min(e.clientY, innerHeight - h - 4)) + 'px';
  });
  ctx.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const text = ctxText, code = ctxCode; hideCtx(); if (!text) return;
    const brief = (t, cls) => { say(t, cls); clearTimeout(hideCtx.t); hideCtx.t = setTimeout(() => { if (!sending) status.hidden = true; }, 1600); };
    if (b.dataset.act === 'copy') { window.report.copy(text); brief('복사했어요', 'ok'); }
    else { let r; try { r = await window.report.addMemo(code ? FENCE + '\\n' + text.replace(/\\n+$/, '') + '\\n' + FENCE : text); } catch (err) { r = null; } brief(r && r.ok ? '새 메모로 넣었어요' : '메모에 넣지 못했어요', r && r.ok ? 'ok' : 'bad'); }
  });
  document.addEventListener('mousedown', (e) => { if (!ctx.hidden && !ctx.contains(e.target)) hideCtx(); });
  window.addEventListener('blur', hideCtx); window.addEventListener('scroll', hideCtx, { passive: true }); window.addEventListener('wheel', () => { if (!ctx.hidden) hideCtx(); }, { passive: true });
  // ── 세션 안 전체 검색(2026-11 사용자 요청) ── 범위 = 요청·답변, 단어는 모두 포함(대소문자 무시)·"따옴표"는 그대로.
  //  결과 목록(최신부터) + ↑↓·Enter로 차례로. 고르면 그 턴으로 가서 찾은 글자에 형광 표시. 화면이 못 불러오는 오래된 턴은 그 턴만 따로
  const sbar = document.getElementById('sbar'), sq = document.getElementById('sq'), sres = document.getElementById('sres'), scount = document.getElementById('scount');
  const sprev = document.getElementById('sprev'), snext = document.getElementById('snext'), sbtn = document.getElementById('sbtn');
  let SR = null, sel = -1, sseq = 0, stimer = null;
  function openSearch() { sbar.hidden = false; sbtn.hidden = true; sq.focus(); sq.select(); if (SR && SR.results.length) sres.hidden = false; typing(); }
  function closeSearch() { sbar.hidden = true; sbtn.hidden = false; sres.hidden = true; clearHits(); typing(); }
  function setCount() {
    const n = SR ? SR.results.length : 0;
    scount.textContent = !SR ? '' : !n ? '결과 없음' : (sel >= 0 ? (sel + 1) + ' / ' : '') + (SR.total > n ? n + '+' : n) + '개';
    sprev.disabled = !n || sel <= 0; snext.disabled = !n || sel >= n - 1;
  }
  function drawResults() {
    sres.textContent = '';
    if (!SR) return;
    if (!SR.results.length) { sres.appendChild(el('div', 'shint', SR.error ? '찾지 못했어요: ' + SR.error : '맞는 요청·답변이 없어요')); }
    if (SR.total > SR.results.length) sres.appendChild(el('div', 'shint', '최근 ' + SR.results.length + '개만 보여요 — 단어를 더 넣어 좁혀 보세요'));
    SR.results.forEach((r, k) => {
      const b = el('button', 'sitem' + (k === sel ? ' on' : '')); b.type = 'button'; b.dataset.k = String(k);
      const m = el('span', 'smeta'); m.appendChild(el('span', 'sw', r.where === 'ask' ? '요청' : '답변')); m.appendChild(el('span', '', r.when)); if (r.where !== 'ask' && r.first) m.appendChild(el('span', 'sf', '· ' + r.first));
      const sn = el('span', 'ssnip'); sn.appendChild(document.createTextNode(r.before)); sn.appendChild(el('mark', '', r.hit)); sn.appendChild(document.createTextNode(r.after));
      b.appendChild(m); b.appendChild(sn); sres.appendChild(b);
    });
    sres.hidden = false; setCount();
  }
  async function runSearch() {
    const q = sq.value.trim(), my = ++sseq;
    if (!q) { SR = null; sel = -1; sres.hidden = true; sres.textContent = ''; setCount(); clearHits(); return; }
    scount.textContent = '찾는 중…';
    let r; try { r = await window.report.search(q); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    if (my !== sseq) return; // 그사이 더 쳤음
    SR = r && r.ok ? r : { results: [], total: 0, words: [], phrases: [], error: (r && r.error) || '알 수 없음' }; sel = -1;
    drawResults();
  }
  sq.addEventListener('input', () => { clearTimeout(stimer); stimer = setTimeout(() => { stimer = null; runSearch(); }, 250); });
  sq.addEventListener('focus', () => { if (SR) sres.hidden = false; });
  sq.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (e.isComposing) return; // 한글 조합 중 Enter는 글자 확정용
      e.preventDefault();
      const d = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1;
      if (stimer) { clearTimeout(stimer); stimer = null; runSearch().then(() => step(d)); return; } // 치자마자 Enter — 찾은 뒤 바로 첫 결과로
      step(d);
    }
  });
  function step(d) { if (!SR || !SR.results.length) return; pick(sel < 0 ? (d > 0 ? 0 : SR.results.length - 1) : Math.max(0, Math.min(SR.results.length - 1, sel + d)), true); }
  sprev.addEventListener('click', () => step(-1)); snext.addEventListener('click', () => step(1));
  document.getElementById('sx').addEventListener('click', closeSearch);
  sbtn.addEventListener('click', openSearch);
  scount.addEventListener('click', () => { if (SR) sres.hidden = !sres.hidden; });
  sres.addEventListener('click', (e) => { const b = e.target.closest('.sitem'); if (!b) return; pick(Number(b.dataset.k), false); sres.hidden = true; }); // 목록에서 고르면 목록은 접고 본문을 보여 줌(↑↓·개수 누르면 다시)
  document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); openSearch(); } });
  async function pick(k, keepList) {
    sel = k; setCount();
    for (const b of sres.querySelectorAll('.sitem')) b.classList.toggle('on', Number(b.dataset.k) === k);
    const on = sres.querySelector('.sitem.on'); if (on && !sres.hidden) on.scrollIntoView({ block: 'nearest' });
    const r = SR.results[k], my = sseq;
    const find = () => list().findIndex(t => Number(t.dataset.ts) === r.ts);
    let i = find();
    // 화면에 아직 없으면: 몇 번 불러와 닿을 만하면 이전 대화를 불러오고, 너무 멀거나(최근 64MB 밖) 못 찾으면 그 턴만 따로
    const need = Math.ceil((r.back + 1 - list().length) / 10);
    for (let n = 0; i < 0 && MORE && need <= 5 && n < 6; n++) { if (!(await loadMore())) break; i = find(); }
    if (i < 0) {
      let x; try { x = await window.report.searchTurn(r.ts); } catch (e) { x = null; }
      if (my !== sseq || sel !== k) return;
      if (!x || !x.ok) { say('그 대화를 불러오지 못했어요', 'bad'); return; }
      const old = turnsEl.querySelector('section.turn[data-found]');
      if (old) { const oi = list().indexOf(old); old.remove(); if (oi >= 0 && oi < cur) cur -= 1; }
      turnsEl.insertAdjacentHTML('afterbegin', x.html); cur += 1; i = 0; drawSide();
    }
    if (my !== sseq || sel !== k) return;
    if (i !== cur) show(i, i < cur ? 'up' : 'down', true);
    markHits(list()[i], r);
  }
  function clearHits() {
    for (const m of [...document.querySelectorAll('mark.hit')]) { const p = m.parentNode; p.replaceChild(document.createTextNode(m.textContent), m); p.normalize(); }
  }
  // 그 턴의 요청·답변 글에서 찾은 글자마다 형광(단어는 대소문자 무시, 따옴표 구절은 그대로). 결과 줄의 자리(요청/답변)에 있는 첫 표시로 스크롤
  function markHits(sec, r) {
    clearHits(); if (!sec || !SR) return;
    const toks = SR.phrases.map(t => ({ t, ci: false })).concat(SR.words.map(t => ({ t, ci: true }))).filter(x => x.t);
    const roots = [sec.querySelector('.ask'), sec.querySelector(':scope > .answer')].filter(Boolean);
    for (const tok of toks) for (const root of roots) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest('mark.hit,button,.chiprow,svg,.askwhen,.pfile') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
      const nodes = []; while (walk.nextNode()) nodes.push(walk.currentNode);
      for (let node of nodes) {
        for (;;) {
          const hay = tok.ci ? node.data.toLowerCase() : node.data, at = hay.indexOf(tok.t); if (at < 0) break;
          const mid = node.splitText(at), rest = mid.splitText(tok.t.length);
          const m = document.createElement('mark'); m.className = 'hit'; mid.parentNode.replaceChild(m, mid); m.appendChild(mid); node = rest;
        }
      }
    }
    const area = r.where === 'ask' ? roots[0] : roots[roots.length - 1];
    const first = (area && area.querySelector('mark.hit')) || sec.querySelector('mark.hit');
    if (!first) return;
    first.classList.add('cur');
    const p = first.closest('.prompt'); if (p && p.classList.contains('clamp')) { p.classList.remove('clamp'); const b = sec.querySelector('.pmore'); if (b) b.textContent = '접기'; } // 접힌 요청 안이면 펼친다
    const det = first.closest('details'); if (det) det.open = true;
    first.scrollIntoView({ block: 'center' });
  }
</script>
</body></html>`;
}

// 검색 결과로 고른 턴이 보고 화면이 불러올 수 있는 범위(최근 64MB) 밖일 때 그 턴만 따로
const renderFoundTurnHtml = (t, attachDir) => turnHtml(t, attachDir, { found: true });
module.exports = { HOO_TAIL, HOO_APP_TAIL, isPinText, pinBodyHtml, claudeReport, codexReport, readTurns, markdown, renderReportHtml, renderTurnsHtml, renderFoundTurnHtml, claudeTurnsIn, codexTurnsIn };
