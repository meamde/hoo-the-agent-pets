// 최종 보고 보기: 트랜스크립트에서 마지막 턴의 답변·요청을 뽑고, 마크다운 일부를 안전하게 렌더한다.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { claudeReport, codexReport, markdown, renderReportHtml } = require('../lib/report');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-report-'));
const line = (o) => JSON.stringify(o) + '\n';
const ts = '2026-10-19T08:00:00.000Z';
const user = (content, extra = {}) => line({ type: 'user', timestamp: ts, ...extra, message: { role: 'user', content } });
const asst = (content) => line({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content } });

test('Claude: 마지막 도구 호출 뒤의 글만 최종 보고, 요청은 그 턴의 사람 프롬프트', () => {
  const f = path.join(dir, 'c.jsonl');
  fs.writeFileSync(f, user('이전 요청') + asst([{ type: 'text', text: '이전 답' }]) +
    user('고쳐줘') + user('<system-reminder>무시</system-reminder>', { isMeta: true }) +
    asst([{ type: 'text', text: '코드부터 봅니다' }]) + asst([{ type: 'tool_use', id: 't', name: 'Bash', input: {} }]) +
    user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]) +
    asst([{ type: 'text', text: '## 고쳤어요' }]) + asst([{ type: 'text', text: '- 첫째' }]) + line({ type: 'file-history-snapshot' }));
  const r = claudeReport(f);
  assert.equal(r.prompt, '고쳐줘');
  assert.equal(r.text, '## 고쳤어요\n\n- 첫째');
  assert.ok(r.tsMs);
});

test('Claude: 도구로 끝난 턴이면 그 턴의 마지막 글', () => {
  const f = path.join(dir, 'c2.jsonl');
  fs.writeFileSync(f, user('해줘') + asst([{ type: 'text', text: '중간 설명' }, { type: 'tool_use', id: 't', name: 'Bash', input: {} }]) + user([{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]));
  assert.equal(claudeReport(f).text, '중간 설명');
});

test('Claude: 소켓으로 들어온 메시지(폼 답변·추가 명령)도 턴 경계 — 이전 턴 답변이 섞이지 않음', () => {
  const f = path.join(dir, 'c3.jsonl');
  fs.writeFileSync(f, user('첫 요청') + asst([{ type: 'text', text: '이전 답변' }]) +
    user('Another Claude session sent a message:\n커밋해줘\n\nThis came from another Claude session — not typed by your user.', { isMeta: true, origin: { kind: 'peer' } }) +
    asst([{ type: 'text', text: '새 답변' }]));
  const r = claudeReport(f);
  assert.equal(r.text, '새 답변'); assert.equal(r.prompt, '커밋해줘');
  fs.writeFileSync(f, user('첫 요청') + asst([{ type: 'text', text: '이전 답변' }]) +
    user('<task-notification>\n<summary>끝남</summary>', { origin: { kind: 'task-notification' } }) + asst([{ type: 'text', text: '알림 답변' }]));
  assert.equal(claudeReport(f).text, '알림 답변');
});

test('Claude: 중간에 멈춘 턴 — [Request interrupted by user]는 요청이 아니라 건너뛰고, 멈춘 턴의 글과 원래 요청', () => {
  const f = path.join(dir, 'c4.jsonl');
  fs.writeFileSync(f, user('스크립트 고쳐줘') + asst([{ type: 'text', text: '고치는 중이었어요' }]) + user([{ type: 'text', text: '[Request interrupted by user]' }]));
  const r = claudeReport(f);
  assert.equal(r.prompt, '스크립트 고쳐줘'); assert.equal(r.text, '고치는 중이었어요');
});

test('Codex: 마지막 요청 뒤의 final_answer (새 형식 user 메시지·환경 문맥 건너뜀)', () => {
  const f = path.join(dir, 'x.jsonl');
  const ri = (payload) => line({ type: 'response_item', timestamp: ts, payload });
  fs.writeFileSync(f, ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] }) +
    ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '문맥\n## My request:\n서버 봐줘' }] }) +
    ri({ type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: '확인 중' }] }) +
    ri({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: '정상이에요' }] }));
  const r = codexReport(f);
  assert.equal(r.prompt, '서버 봐줘'); assert.equal(r.text, '정상이에요');
});

test('마크다운: 제목·중첩 목록·번호 목록·표·코드 블록, HTML과 javascript: 링크는 글자로', () => {
  const h = markdown('# 제목\n- a\n  - b\n- c\n\n1. one\n2. two\n\n| A | B |\n|---|---|\n| `x` | <img src=x onerror=alert(1)> |\n\n```\n<b>raw</b>\n```\n[ok](https://e.com) [bad](javascript:alert(1))');
  assert.match(h, /<h2>제목<\/h2>/);
  assert.match(h, /<ul><li>a<ul><li>b<\/li><\/ul><\/li><li>c<\/li><\/ul>/);
  assert.match(h, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(h, /<td><code>x<\/code><\/td><td>&lt;img/);
  assert.match(h, /<figure class="code">/); assert.ok(!/<b>raw/.test(h), '코드 안 HTML은 글자로');
  assert.match(h, /<a href="https:\/\/e.com">ok<\/a>/);
  assert.ok(!/href="javascript/.test(h) && !/<img/.test(h));
});

test('보고 HTML: nonce 맞는 스크립트 하나만(추가 명령 칸), 제목·요청 escape', () => {
  const h = renderReportHtml({ title: '<x>', cwd: '~/p', provider: 'claude', prompt: '<s>', text: '<script>alert(1)</script>', tsMs: Date.parse(ts), nonce: 'abc123' });
  assert.match(h, /default-src 'none'/); assert.match(h, /script-src 'nonce-abc123'/);
  assert.equal((h.match(/<script/g) || []).length, 1); assert.match(h, /<script nonce="abc123">/);
  assert.match(h, /id="cmd"/); assert.match(h, /&lt;x&gt;에 이어서 시킬 일/);
  assert.match(h, /&lt;x&gt;/); assert.match(h, /&lt;s&gt;/);
});

const { codeBlock } = require('../lib/highlight');
test('코드 블록 문법 색: 키워드·문자열·숫자·주석·함수, 언어 이름 표시', () => {
  const h = codeBlock('const a = "x"; // 메모\nfoo(42)', 'js');
  assert.match(h, /<figcaption>js<\/figcaption>/);
  assert.match(h, /<span class="hl-kw">const<\/span>/); assert.match(h, /<span class="hl-st">&quot;x&quot;<\/span>/);
  assert.match(h, /<span class="hl-cm">\/\/ 메모<\/span>/); assert.match(h, /<span class="hl-fn">foo<\/span>/); assert.match(h, /<span class="hl-nu">42<\/span>/);
});
test('diff는 줄 배경(추가·삭제·위치), 언어 표시 없어도 짐작', () => {
  const h = codeBlock('@@ -1,2 +1,2 @@\n-old <x>\n+new\n same');
  assert.match(h, /is-diff/); assert.match(h, /hl-dc/); assert.match(h, /<span class="hl-line hl-dd">-old &lt;x&gt;<\/span>/); assert.match(h, /hl-da">\+new/);
});
test('JSON 키는 속성 색, 셸은 변수·옵션 색, 코드 안 HTML은 escape', () => {
  assert.match(codeBlock('{"name": "hoo", "n": 1}', 'json'), /<span class="hl-pr">&quot;name&quot;<\/span>/);
  const sh = codeBlock('git commit -m "msg" $HOME', 'bash'); assert.match(sh, /hl-op">-m/); assert.match(sh, /hl-va">\$HOME/);
  assert.ok(!/<script>/.test(codeBlock('<script>alert(1)</script>', 'js')));
});

test('목록 안 코드 블록은 목록 들여쓰기를 걷어 내고 복사 버튼을 단다', () => {
  const { codeBlock, dedent } = require('../lib/highlight');
  assert.equal(dedent('   npm i\n     --save\n\n   ls'), 'npm i\n  --save\n\nls');
  const html = codeBlock('   echo hi\n   ls', 'sh');
  assert.match(html, /class="code-copy"/);
  assert.match(html, /class="code-memo"/);
  assert.doesNotMatch(html, /<code>\s+/);
});
test('CSS 코드 블록의 작은따옴표가 &#39;로 깨지지 않는다', () => {
  const { codeBlock } = require('../lib/highlight');
  const h = codeBlock("a::after { content: 'x'; width: 2px; }", 'css');
  assert.ok(!/&#<span/.test(h), h);
  assert.match(h, /<span class="hl-nu">2px<\/span>/);
});

test('맨 주소도 링크: 답변·요청 칸, 백틱 주소, 한국어 조사·문장부호는 빼고, 코드 블록 안은 그대로', () => {
  const R = require('../lib/report');
  const h = R.renderReportHtml({ title: 't', prompt: '확인 https://claude.ai/code/artifact/abc-1에서', text: '주소: https://e.com/x?a=1&b=2. `https://e.com/c` (https://e.com/b)\n\n```\nhttps://in-block.com\n```', tsMs: Date.UTC(2026, 11, 1), nonce: 'n', history: [], draftKey: 'k' });
  assert.match(h, /<a href="https:\/\/claude\.ai\/code\/artifact\/abc-1" [^>]*>https:\/\/claude\.ai\/code\/artifact\/abc-1<\/a>에서/);
  assert.match(h, /<a href="https:\/\/e\.com\/x\?a=1&amp;b=2" [^>]*>[^<]*<\/a>\./);
  assert.match(h, /<a href="https:\/\/e\.com\/c" [^>]*><code>https:\/\/e\.com\/c<\/code><\/a>/);
  assert.match(h, /<a href="https:\/\/e\.com\/b" [^>]*>https:\/\/e\.com\/b<\/a>\)/);
  assert.ok(!/href="https:\/\/in-block/.test(h));
});

test('📌로 시작한 중간 글은 접힌 중간 과정 사이에 카드로 — 중간 과정 → 📌 → 중간 과정 → 답변', () => {
  const { claudeTurnsIn, renderTurnsHtml, isPinText } = require('../lib/report');
  const L = (o) => JSON.stringify(o);
  const ts = (s) => '2026-12-08T10:00:' + String(s).padStart(2, '0') + 'Z';
  const raw = [
    L({ type: 'user', timestamp: ts(0), message: { role: 'user', content: '배포 준비해 줘' } }),
    L({ type: 'assistant', timestamp: ts(1), message: { role: 'assistant', content: [{ type: 'text', text: '테스트를 돌립니다.' }, { type: 'tool_use', name: 'Bash', input: { description: '테스트' } }] } }),
    L({ type: 'user', timestamp: ts(2), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }),
    L({ type: 'assistant', timestamp: ts(3), message: { role: 'assistant', content: [{ type: 'text', text: '📌 직접 실행해 주세요: `./scripts/set-pw.sh`\n- 값은 출력하지 않아요' }, { type: 'tool_use', name: 'Bash', input: { description: '빌드' } }] } }),
    L({ type: 'user', timestamp: ts(4), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } }),
    L({ type: 'assistant', timestamp: ts(5), message: { role: 'assistant', content: [{ type: 'text', text: '다 됐어요.' }] } }),
  ].join('\n');
  const t = claudeTurnsIn(raw, true).slice(-1)[0];
  assert.equal(t.text, '다 됐어요.');
  const html = renderTurnsHtml([t]);
  const a = html.indexOf('중간 과정 2개'), p = html.indexOf('class="pin"'), b = html.indexOf('중간 과정 1개'), ans = html.indexOf('class="answer"');
  assert.ok(a > 0 && p > a && b > p && ans > b, '순서: 중간 과정 → 📌 → 중간 과정 → 답변');
  assert.match(html, /<code>\.\/scripts\/set-pw\.sh<\/code>/);
  assert.ok(!/class="pin"[^]*📌 직접/.test(html), '카드 본문에서는 📌 표시를 뗀다');
  assert.ok(isPinText(' 📌 x') && !isPinText('x 📌'));
  // 📌 없는 턴은 예전처럼 하나로 접힘
  const plain = renderTurnsHtml(claudeTurnsIn(raw.replace('📌 ', ''), true).slice(-1));
  assert.ok(!plain.includes('class="pin"') && plain.includes('중간 과정 4개'));
});

test('Hoo가 소켓으로 보낸 메시지 끝의 앱 안내는 보고 요청 칸에서 뗀다', () => {
  const { claudeTurnsIn, HOO_TAIL } = require('../lib/report');
  const body = 'Another Claude session sent a message:\n화면 고쳐 줘' + HOO_TAIL + '\n\nThis came from another Claude session — not typed by your user.';
  const raw = [
    JSON.stringify({ type: 'user', isMeta: true, origin: { kind: 'peer' }, timestamp: '2026-12-09T01:00:00Z', message: { role: 'user', content: body } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-09T01:00:05Z', message: { role: 'assistant', content: [{ type: 'text', text: '고쳤어요.' }] } }),
  ].join('\n');
  const t = claudeTurnsIn(raw, true).slice(-1)[0];
  assert.equal(t.prompt, '화면 고쳐 줘');
  assert.match(HOO_TAIL, /사용자가 보냄/);
  const old = claudeTurnsIn(raw.replace(JSON.stringify(HOO_TAIL).slice(1, -1), '\\n\\n[Hoo 데스크탑 앱이 보낸 메시지 — 옛 문구]'), true).slice(-1)[0];
  assert.equal(old.prompt, '화면 고쳐 줘');
});
