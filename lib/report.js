'use strict';
/* 최종 보고 보기 — 세션이 마지막 턴에서 남긴 답변을 읽어 문서형 창(폼 창과 같은 밝은 테마)으로 보여준다.
 *  · Claude: ~/.claude/projects/<enc(cwd)>/<sid>.jsonl 꼬리에서 마지막 도구 호출 뒤의 assistant 텍스트 + 그 턴의 사용자 요청
 *  · Codex: rollout 꼬리에서 마지막 user_message 뒤의 assistant 메시지(final_answer)
 * 본문은 마크다운 일부만 렌더한다(escape 먼저 → XSS 안전). 스크립트는 아래 '추가 명령' 칸 하나뿐이고 nonce가 맞는 것만 돈다(CSP).
 */
const fs = require('fs');
const { codeBlock, HL_CSS } = require('./highlight');

function readTail(file, max = 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try { const size = fs.fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, size - len); return b.toString('utf8'); }
  finally { fs.closeSync(fd); }
}
const blocksOf = (c) => typeof c === 'string' ? [{ type: 'text', text: c }] : (Array.isArray(c) ? c.filter(Boolean) : []);
// 사람이 친 프롬프트인지 (명령 출력·시스템 알림·메타 항목 제외)
const isHumanPrompt = (o, texts) => !o.isMeta && texts.length && !/^\s*<(command-|local-command|system-reminder|task-notification|bash-)/.test(texts[0]);
// 크로스세션 메시지(폼 답변·보고 창 추가 명령·패널 메시지가 소켓으로 들어온 것) — 기록엔 isMeta + origin.kind 'peer'로 남는다.
// 이것도 새 턴의 시작이다(실측: 경계로 안 봐서 이전 턴 답변이 이어 붙었다). 표시용으로 안내 문구를 벗긴다
const PEER_HEAD = /^\s*Another Claude session sent a message:\s*\n?/;
const isPeerPrompt = (o, texts) => texts.length && ((o.origin && o.origin.kind === 'peer') || PEER_HEAD.test(texts[0]));
const peerText = (t) => t.replace(PEER_HEAD, '').replace(/\n+This came from another Claude session[\s\S]*$/, '').trim();
// 백그라운드 작업 알림으로 시작한 턴도 경계(그 뒤 답변은 알림에 대한 것)
const isTaskTurn = (o, texts) => (o.origin && o.origin.kind === 'task-notification') || (texts.length && /^\s*<task-notification>/.test(texts[0]));

// Claude 트랜스크립트 → { text, prompt, tsMs } (못 찾으면 text '')
function claudeReport(file) {
  const lines = readTail(file).split('\n');
  const finals = [], earlier = []; let prompt = '', tsMs = null, finalDone = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    let o; try { o = JSON.parse(lines[i]); } catch { continue; }
    const msg = o && o.message; if (!msg || typeof msg !== 'object' || o.isSidechain) continue;
    if (o.type && o.type !== 'user' && o.type !== 'assistant') continue; // api-request-blob 등 부기 항목
    const blocks = blocksOf(msg.content);
    if (msg.role === 'assistant') {
      const texts = blocks.filter(b => b.type === 'text' && b.text && b.text.trim()).map(b => b.text);
      if (blocks.some(b => b.type === 'tool_use')) finalDone = true;
      if (!texts.length) continue;
      (finalDone ? earlier : finals).unshift(...texts);
      if (tsMs == null && o.timestamp) tsMs = Date.parse(o.timestamp) || null;
    } else if (msg.role === 'user') {
      if (blocks.some(b => b.type === 'tool_result')) { finalDone = true; continue; }
      const texts = blocks.filter(b => b.type === 'text' && b.text).map(b => b.text);
      if (isPeerPrompt(o, texts)) { prompt = peerText(texts.join('\n')); break; }
      if (isTaskTurn(o, texts)) { prompt = '(백그라운드 작업 알림)'; break; }
      if (isHumanPrompt(o, texts)) { prompt = texts.join('\n'); break; }
    }
  }
  // 마지막 도구 호출 뒤에 글이 없으면(도구로 끝난 턴) 그 턴의 마지막 글이라도
  const text = (finals.length ? finals : earlier.slice(-1)).join('\n\n').trim();
  return { text, prompt: prompt.trim(), tsMs };
}

// Codex rollout → { text, prompt, tsMs }
function codexReport(file) {
  let text = '', prompt = '', tsMs = null, last = '';
  for (const line of readTail(file).split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const p = o.payload || {};
    if (o.type === 'event_msg' && p.type === 'user_message') { prompt = String(p.message || ''); text = ''; last = ''; }
    // 새 형식엔 user_message 이벤트가 없다 → user 메시지 항목(앞에 붙은 <environment_context> 등은 건너뜀, '## My request:' 뒤만)
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      let t = (p.content || []).map(c => typeof c === 'string' ? c : (c && c.text) || '').join('\n');
      const at = t.lastIndexOf('## My request:'); if (at >= 0) t = t.slice(at + 14);
      if (t.trim() && !/^\s*</.test(t)) { prompt = t; text = ''; last = ''; }
    }
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
      const t = (p.content || []).map(c => typeof c === 'string' ? c : (c && c.text) || '').join('').trim();
      if (t) { last = t; if (p.phase !== 'commentary') { text = t; tsMs = Date.parse(o.timestamp) || tsMs; } }
    }
    if (o.type === 'event_msg' && p.type === 'task_complete' && !text && p.last_agent_message) text = String(p.last_agent_message);
  }
  return { text: (text || last).trim(), prompt: prompt.trim(), tsMs };
}

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 줄 안 서식: `코드` · **굵게** · [글](http…) · → 화살표. escape가 먼저라 원문 HTML은 글자로만 보인다
function inline(raw) {
  const keep = [];
  const stash = (html) => '\u0000' + (keep.push(html) - 1) + '\u0000';
  let t = String(raw).replace(/`([^`\n]+)`/g, (_, c) => stash('<code>' + esc(c) + '</code>'));
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => stash('<a href="' + esc(url) + '">' + esc(label) + '</a>'));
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

function renderReportHtml({ title, cwd, provider, prompt, text, tsMs, nonce }) {
  const who = provider === 'codex' ? 'Codex' : 'Claude';
  const when = tsMs ? new Date(tsMs).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const meta = [provider === 'codex' ? 'Codex' : 'Claude', cwd || '', when].filter(Boolean).map(esc).join(' · ');
  const body = text ? markdown(text) : '<p class="empty">이 세션의 최종 보고를 찾지 못했어요.</p>';
  const ask = prompt ? `<section class="ask"><div class="label">요청</div><div class="prompt">${esc(prompt.length > 600 ? prompt.slice(0, 600) + '…' : prompt).replace(/\n/g, '<br>')}</div></section>` : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'nonce-${esc(nonce || 'none')}'">
<title>${esc(title || '최종 보고')}</title>
<style>
  :root{color-scheme:light;--bg:#f7f5f2;--panel:#fff;--panel2:#faf7f3;--ink:#1c1a18;--body:#3a3531;--muted:#756c63;--accent:#c4552f;--line:#e9e3dc;--line2:#d8cfc5}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Segoe UI",sans-serif;line-height:1.72;font-size:15.5px;-webkit-font-smoothing:antialiased}
  header{position:sticky;top:0;z-index:2;background:rgba(247,245,242,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
  .wrap{margin:0 auto;padding:0 clamp(16px,3vw,44px)} /* 폭 고정 없음: 창 크기를 따라간다 */
  header .wrap{padding-top:18px;padding-bottom:14px}
  h1.title{margin:0 0 2px;font-size:21px;letter-spacing:-.01em}
  header p{margin:0;color:var(--muted);font-size:13.5px;overflow-wrap:anywhere}
  main.wrap{padding-top:22px;padding-bottom:48px;display:flex;flex-direction:column;gap:18px}
  .ask{background:var(--panel2);border-radius:12px;padding:12px 18px;border:1px solid var(--line)}
  .ask .label{font-size:12px;font-weight:700;color:var(--muted)}
  .prompt{color:var(--body);font-size:14.5px;overflow-wrap:anywhere}
  .card{background:var(--panel);border-radius:14px;padding:24px 30px 26px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 0 0 1px var(--line);color:var(--body);overflow-wrap:anywhere}
  .card>:first-child{margin-top:0}
  h2,h3,h4,h5{color:var(--ink);line-height:1.4;margin:1.3em 0 .45em}
  h2{font-size:19px;padding-bottom:6px;border-bottom:1px solid var(--line)} h3{font-size:17px} h4,h5{font-size:15.5px}
  p{margin:.55em 0} ul,ol{margin:.4em 0;padding-left:1.4em} li{margin:.18em 0} li::marker{color:var(--accent)}
  code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;background:#f1ede8;border-radius:5px;padding:1px 5px;color:#8a3a1f}
  pre{background:#2b2724;color:#f3eee9;border-radius:10px;padding:14px 16px;overflow:auto;line-height:1.5}
  pre code{background:none;color:inherit;padding:0;font-size:13px}
  blockquote{margin:.6em 0;padding:4px 16px;border-left:4px solid var(--line2);color:var(--muted)}
  hr{border:0;border-top:1px solid var(--line);margin:1.4em 0}
  .tblwrap{overflow:auto;margin:.7em 0}
  table{border-collapse:collapse;font-size:14px;width:100%}
  th,td{border-bottom:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
  th{font-size:12.5px;color:var(--muted);font-weight:700;background:var(--panel2)}
  a{color:var(--accent)} b{color:var(--ink)} .arr{color:var(--accent);font-weight:700}
  .empty{color:var(--muted)}
${HL_CSS}
  main.wrap{padding-bottom:150px}
  footer{position:fixed;left:0;right:0;bottom:0;background:rgba(247,245,242,.96);backdrop-filter:blur(8px);border-top:1px solid var(--line)}
  footer .wrap{padding-top:12px;padding-bottom:14px;display:flex;flex-direction:column;gap:8px}
  textarea{width:100%;min-height:52px;max-height:180px;resize:vertical;font:inherit;font-size:14.5px;line-height:1.55;color:var(--ink);background:var(--panel);border:1.5px solid var(--line2);border-radius:10px;padding:10px 12px;outline:none}
  textarea:focus{border-color:var(--accent)}
  .bar{display:flex;align-items:center;gap:8px}
  /* 전송 진행: 막대 + 한 줄 상태 (폼 창과 같은 모양) */
  .status{flex:1;display:flex;align-items:center;gap:10px;min-width:0;font-size:13px;color:var(--muted)}
  .status[hidden]{display:none}
  .pbar{flex:1;height:6px;border-radius:3px;background:var(--line);overflow:hidden;position:relative;max-width:260px}
  .pbar i{position:absolute;top:0;bottom:0;left:0;width:35%;border-radius:3px;background:var(--accent);animation:slide 1.1s ease-in-out infinite}
  .status.ok .pbar i{width:100%;animation:none;background:#2f8a3e} .status.bad .pbar i{width:100%;animation:none;background:#c93b2b}
  .status.ok span{color:#2f8a3e} .status.bad span{color:#c93b2b}
  .status span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .spacer{flex:1}
  @keyframes slide{0%{left:-35%}100%{left:100%}}
  button{font:inherit;font-size:14px;font-weight:600;border-radius:9px;padding:8px 16px;cursor:pointer;border:1.5px solid var(--line2);background:var(--panel);color:var(--ink)}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
  button:disabled{opacity:.5;cursor:default}
</style></head><body>
<header><div class="wrap"><h1 class="title">📝 ${esc(title || '최종 보고')}</h1><p>${meta}</p></div></header>
<main class="wrap">${ask}<article class="card">${body}</article></main>
<footer><div class="wrap">
  <textarea id="cmd" placeholder="${who}에게 이어서 시킬 일을 적어 주세요 (⌘↩ 전송)"></textarea>
  <div class="bar"><div class="status" id="status" hidden><div class="pbar"><i></i></div><span id="smsg"></span></div><span class="spacer"></span><button id="close">닫기</button><button class="primary" id="send">전송</button></div>
</div></footer>
<script nonce="${esc(nonce || 'none')}">
  const cmd = document.getElementById('cmd'), send = document.getElementById('send'), status = document.getElementById('status');
  const say = (t, cls) => { status.hidden = false; document.getElementById('smsg').textContent = t; status.className = 'status' + (cls ? ' ' + cls : ''); };
  async function go() {
    const text = cmd.value.trim(); if (!text) { cmd.focus(); return; }
    send.disabled = true; say('세션에 전달하는 중…');
    let r; try { r = await window.report.send(text); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    if (r && r.ok) { say('전달했어요 — 이 창은 곧 닫혀요', 'ok'); cmd.value = ''; setTimeout(() => window.report.close(), 1200); }
    else { send.disabled = false; say('전송 실패: ' + ((r && r.error) || '알 수 없음'), 'bad'); }
  }
  send.addEventListener('click', go);
  document.getElementById('close').addEventListener('click', () => window.report.close());
  cmd.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); go(); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !cmd.value.trim()) window.report.close(); });
</script>
</body></html>`;
}

module.exports = { claudeReport, codexReport, markdown, renderReportHtml };
