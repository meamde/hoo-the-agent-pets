'use strict';
/* 최종 보고 보기 — 세션이 마지막 턴에서 남긴 답변을 읽어 문서형 창(폼 창과 같은 밝은 테마)으로 보여준다.
 *  · Claude: ~/.claude/projects/<enc(cwd)>/<sid>.jsonl 꼬리에서 마지막 도구 호출 뒤의 assistant 텍스트 + 그 턴의 사용자 요청
 *  · Codex: rollout 꼬리에서 마지막 user_message 뒤의 assistant 메시지(final_answer)
 * 본문은 마크다운 일부만 렌더한다(escape 먼저 → XSS 안전). 창에는 스크립트를 넣지 않는다(CSP script-src 없음).
 */
const fs = require('fs');

function readTail(file, max = 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try { const size = fs.fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, size - len); return b.toString('utf8'); }
  finally { fs.closeSync(fd); }
}
const blocksOf = (c) => typeof c === 'string' ? [{ type: 'text', text: c }] : (Array.isArray(c) ? c.filter(Boolean) : []);
// 사람이 친 프롬프트인지 (명령 출력·시스템 알림·메타 항목 제외)
const isHumanPrompt = (o, texts) => !o.isMeta && texts.length && !/^\s*<(command-|local-command|system-reminder|task-notification|bash-)/.test(texts[0]);

// Claude 트랜스크립트 → { text, prompt, tsMs } (못 찾으면 text '')
function claudeReport(file) {
  const lines = readTail(file).split('\n');
  const finals = [], earlier = []; let prompt = '', tsMs = null, finalDone = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    let o; try { o = JSON.parse(lines[i]); } catch { continue; }
    const msg = o && o.message; if (!msg || typeof msg !== 'object' || o.isSidechain) continue;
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
      i++; out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>'); continue;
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

function renderReportHtml({ title, cwd, provider, prompt, text, tsMs }) {
  const when = tsMs ? new Date(tsMs).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const meta = [provider === 'codex' ? 'Codex' : 'Claude', cwd || '', when].filter(Boolean).map(esc).join(' · ');
  const body = text ? markdown(text) : '<p class="empty">이 세션의 최종 보고를 찾지 못했어요.</p>';
  const ask = prompt ? `<section class="ask"><div class="label">요청</div><div class="prompt">${esc(prompt.length > 600 ? prompt.slice(0, 600) + '…' : prompt).replace(/\n/g, '<br>')}</div></section>` : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(title || '최종 보고')}</title>
<style>
  :root{color-scheme:light;--bg:#f7f5f2;--panel:#fff;--panel2:#faf7f3;--ink:#1c1a18;--body:#3a3531;--muted:#756c63;--accent:#c4552f;--line:#e9e3dc;--line2:#d8cfc5}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Segoe UI",sans-serif;line-height:1.72;font-size:15.5px;-webkit-font-smoothing:antialiased}
  header{position:sticky;top:0;z-index:2;background:rgba(247,245,242,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
  .wrap{max-width:920px;margin:0 auto;padding:0 32px}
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
  table{border-collapse:collapse;font-size:14px;min-width:60%}
  th,td{border-bottom:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
  th{font-size:12.5px;color:var(--muted);font-weight:700;background:var(--panel2)}
  a{color:var(--accent)} b{color:var(--ink)} .arr{color:var(--accent);font-weight:700}
  .empty{color:var(--muted)}
</style></head><body>
<header><div class="wrap"><h1 class="title">📝 ${esc(title || '최종 보고')}</h1><p>${meta}</p></div></header>
<main class="wrap">${ask}<article class="card">${body}</article></main>
</body></html>`;
}

module.exports = { claudeReport, codexReport, markdown, renderReportHtml };
