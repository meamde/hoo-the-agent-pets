// 이전 대화(위로 스크롤하면 10턴씩) · 첨부(⌘V·끌어다 놓기 → 앱 폴더 복사 → 메시지 끝 경로 목록)
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { readTurns, claudeReport, renderReportHtml, renderTurnsHtml } = require('../lib/report');
const attach = require('../lib/attach');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-hist-'));
const line = (o) => JSON.stringify(o) + '\n';
const ts = (i) => new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
const user = (content, i, extra = {}) => line({ type: 'user', timestamp: ts(i), ...extra, message: { role: 'user', content } });
const asst = (content, i) => line({ type: 'assistant', timestamp: ts(i), message: { role: 'assistant', content } });
const turn = (i) => user('요청 ' + i, i) + asst([{ type: 'text', text: '보겠습니다 ' + i }, { type: 'tool_use', id: 't' + i, name: 'Bash', input: {} }], i) +
  user([{ type: 'tool_result', tool_use_id: 't' + i, content: 'ok' }], i) + asst([{ type: 'text', text: '답변 ' + i }], i);

test('턴 나누기: 마지막 N턴, 중간 글은 mids, 더 있는지', () => {
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, Array.from({ length: 25 }, (_, i) => turn(i)).join(''));
  const r = readTurns(f, 'claude', 10);
  assert.equal(r.turns.length, 10); assert.equal(r.more, true);
  assert.deepEqual(r.turns.map(t => t.prompt).slice(-2), ['요청 23', '요청 24']);
  const last = r.turns[9];
  assert.equal(last.text, '답변 24'); assert.deepEqual(last.mids, ['보겠습니다 24']);
  const all = readTurns(f, 'claude', 40);
  assert.equal(all.turns.length, 25); assert.equal(all.more, false);
  // 마지막 턴 = 최종 보고와 같다
  const rep = claudeReport(f); assert.equal(rep.text, '답변 24'); assert.equal(rep.prompt, '요청 24');
});
test('창 앞에서 잘린 턴은 빼고, 넓혀 읽어 모자란 턴을 채운다', () => {
  const f = path.join(dir, 'b.jsonl');
  const big = 'x'.repeat(300 * 1024); // 턴 하나가 300KB → 1MB 창엔 3턴 남짓
  fs.writeFileSync(f, Array.from({ length: 8 }, (_, i) => user('요청 ' + i, i) + asst([{ type: 'text', text: '답변 ' + i + big }], i)).join(''));
  const r = readTurns(f, 'claude', 6);
  assert.equal(r.turns.length, 6); assert.ok(r.turns.every(t => t.prompt.startsWith('요청 ')));
  assert.equal(r.turns[0].prompt, '요청 2');
});
test('사람 요청에 붙은 이미지(붙여 넣은 스크린샷)는 data: 미리보기', () => {
  const f = path.join(dir, 'c.jsonl');
  fs.writeFileSync(f, user([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' } }, { type: 'text', text: '이거 봐줘' }], 1) + asst([{ type: 'text', text: '봤어요' }], 1));
  const t = readTurns(f, 'claude', 1).turns[0];
  assert.deepEqual(t.images, ['data:image/png;base64,iVBORw0K']);
  assert.match(renderTurnsHtml([t]), /<img class="pimg" src="data:image\/png;base64,iVBORw0K"/);
});
test('Codex 턴: commentary는 중간 글, 같은 요청이 이벤트·메시지로 두 번 남아도 한 턴', () => {
  const f = path.join(dir, 'x.jsonl');
  const ev = (type, payload) => line({ type, timestamp: ts(1), payload });
  fs.writeFileSync(f, ev('event_msg', { type: 'user_message', message: '첫 요청' }) + ev('response_item', { type: 'message', role: 'user', content: [{ text: '첫 요청' }] }) +
    ev('response_item', { type: 'message', role: 'assistant', phase: 'commentary', content: [{ text: '살펴볼게요' }] }) +
    ev('response_item', { type: 'message', role: 'assistant', content: [{ text: '첫 답' }] }) +
    ev('event_msg', { type: 'user_message', message: '둘째 요청' }) + ev('response_item', { type: 'message', role: 'assistant', content: [{ text: '둘째 답' }] }));
  const r = readTurns(f, 'codex', 5);
  assert.equal(r.turns.length, 2);
  const { steps, live, askMs, ...rest } = r.turns[0];
  assert.deepEqual(rest, { prompt: '첫 요청', images: [], text: '첫 답', mids: ['살펴볼게요'], tsMs: Date.parse(ts(1)), partial: false });
  assert.deepEqual(steps.map(x => x.t), ['살펴볼게요']); assert.deepEqual(live.map(x => x.t), ['살펴볼게요', '첫 답']); // 답변 글은 중간 과정에서 뺀다(진행 중 화면엔 다)
});
test('중간 과정 줄: 도구 호출은 무엇을 했는지 짧게, 중간 글은 그대로, 답변 글은 뺀다', () => {
  const f = path.join(dir, 'steps.jsonl');
  const a = (content, s) => line({ type: 'assistant', timestamp: ts(s), message: { role: 'assistant', content } });
  const res = (s) => line({ type: 'user', timestamp: ts(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } });
  fs.writeFileSync(f, line({ type: 'user', timestamp: ts(1), message: { role: 'user', content: '고쳐 줘' } }) +
    a([{ type: 'tool_use', name: 'Read', input: { file_path: '/a/b/menu.sh' } }], 2) + res(3) +
    a([{ type: 'text', text: '원인을 찾았어요' }], 4) + a([{ type: 'tool_use', name: 'Bash', input: { command: 'git commit', description: '커밋' } }], 5) + res(6) +
    a([{ type: 'tool_use', name: 'ToolSearch', input: {} }], 7) + res(8) +
    a([{ type: 'text', text: '고쳤어요' }], 9));
  const t = readTurns(f, 'claude', 1).turns[0];
  assert.deepEqual(t.steps.map(x => [x.k, x.t]), [['tool', 'menu.sh 읽기'], ['say', '원인을 찾았어요'], ['tool', '커밋']]);
  assert.equal(t.text, '고쳤어요'); assert.equal(t.askMs, Date.parse(ts(1)));
  assert.equal(t.live.length, 4);
});
test('보고 화면: 턴마다 한 세트(최신만 보임)·요청 2줄 접기·중간 과정 접힘, 첨부 미리보기는 첨부 폴더 안만', () => {
  const adir = path.join(dir, 'att');
  const own = path.join(adir, '2026-11-09', '101010-abcd-shot.png');
  const prompt = attach.joinAttach('이 화면 봐줘', [own, '/etc/passwd']);
  const html = renderReportHtml({ title: 't', prompt, text: '답', tsMs: Date.parse(ts(9)), nonce: 'n', history: [{ prompt: '옛 요청\n둘째 줄', text: '옛 답', mids: ['중간'], images: [], tsMs: Date.parse(ts(1)) }], more: true, shown: 2, mids: ['과정'], attachDir: adir });
  const secs = html.match(/<section class="turn"[^>]*>/g);
  assert.equal(secs.length, 2);
  assert.match(secs[0], /data-first="옛 요청"/); assert.match(secs[0], / hidden>$/);
  assert.match(secs[1], /data-first="이 화면 봐줘"/); assert.match(secs[1], /data-latest/);
  assert.match(html, /<span class="chip">요청<\/span>/); assert.match(html, /<span class="chip dark">답변<\/span>/);
  assert.match(html, /<div class="prompt clamp">옛 요청\n둘째 줄<\/div><button class="pmore" type="button" hidden>/);
  assert.match(html, /<details class="mids"><summary>중간 과정 1개<\/summary><div class="midbody"><p>과정<\/p>/);
  assert.match(html, /data-open="[^"]*shot\.png"/);
  assert.ok(!/passwd/.test(html.split('<footer')[0]), '첨부 폴더 밖 경로는 보여 주지 않는다');
  assert.match(html, /img-src data: file: blob:/);
  assert.match(html, /let SHOWN = 2, MORE = true/);
  assert.match(html, /<div id="side"/);
  // 보낸 직후: 마지막 턴 = 보낸 글 + 진행 줄(답변 카드 없음)
  const pend = renderReportHtml({ title: 't', prompt: 'x', text: 'y', nonce: 'n', pending: '새 요청', history: [], shown: 0 });
  assert.match(pend, /data-first="새 요청" data-when="방금"/);
  assert.ok(!/class="answer"/.test(pend)); assert.match(pend, /답변을 기다리는 중…/);
});
test('첨부: 이름 정리·저장·경로 검사·메시지 붙이기/떼기·오래된 것 정리', () => {
  const root = path.join(dir, 'root');
  assert.equal(attach.safeName('image.png', 'image/png'), '붙여넣은-이미지.png');
  assert.equal(attach.safeName('../../a b?.pdf'), 'a-b.pdf');
  assert.equal(attach.safeName('', 'image/jpeg'), '붙여넣은-이미지.jpg');
  const r = attach.saveAttachment(root, { name: '보고서 최종.pdf', type: 'application/pdf', data: new Uint8Array([1, 2, 3]) });
  assert.ok(r.ok && r.path.startsWith(root) && /보고서-최종\.pdf$/.test(r.path) && !r.image);
  assert.deepEqual([...fs.readFileSync(r.path)], [1, 2, 3]);
  assert.equal(attach.saveAttachment(root, { name: 'a', data: 'not bytes' }).ok, false);
  assert.deepEqual(attach.cleanPaths(root, [r.path, '/etc/hosts', path.join(root, '..', 'x'), 5]), [r.path]);
  const msg = attach.joinAttach('  고쳐줘 ', [r.path]);
  assert.equal(msg, '고쳐줘\n\n[첨부 파일 1개 — 아래 경로의 파일을 Read 도구로 열어 확인하세요]\n- ' + r.path);
  assert.deepEqual(attach.splitAttach(msg), { text: '고쳐줘', files: [r.path] });
  assert.equal(attach.joinAttach('', []), '');
  const old = path.join(root, '2020-01-01'); fs.mkdirSync(old); fs.writeFileSync(path.join(old, 'f'), 'x');
  attach.pruneOld(root);
  assert.ok(!fs.existsSync(old) && fs.existsSync(r.path));
});

test('답변 글이 없는 턴(도구로 끝남·진행 중)도 요청 시각을 턴 시각으로 — 비면 책갈피·보던 턴 기억이 안 되고 보고가 계속 다시 불렸다', () => {
  const f = path.join(dir, 'notext.jsonl');
  fs.writeFileSync(f, turn(1) + user('도구만 쓰고 끝난 요청', 5) + asst([{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }], 6));
  const t = readTurns(f, 'claude', 10).turns;
  assert.equal(t[0].tsMs, Date.parse(ts(1)), '글이 있으면 마지막 글 시각 그대로(기존 책갈피 유지)');
  assert.equal(t[1].tsMs, Date.parse(ts(5)), '글이 없으면 요청 시각');
  assert.equal(claudeReport(f).tsMs, Date.parse(ts(5)));
});
test('턴 끝 표시(turn_duration) → ended, 그 뒤 새 글이 오면 다시 진행 중 — 대화 압축 중에 끝난 턴을 진행 중으로 그리지 않게', () => {
  const f = path.join(dir, 'ended.jsonl');
  const end = line({ type: 'system', subtype: 'turn_duration', timestamp: ts(3) });
  fs.writeFileSync(f, turn(1) + end + line({ type: 'system', subtype: 'compact_boundary', timestamp: ts(4) }));
  assert.equal(readTurns(f, 'claude', 1).turns[0].ended, true);
  fs.writeFileSync(f, turn(1) + end + user('다음', 5) + asst([{ type: 'text', text: '보는 중' }, { type: 'tool_use', id: 'x', name: 'Bash', input: {} }], 5));
  assert.equal(readTurns(f, 'claude', 1).turns[0].ended, false);
});
test('다른 Claude 세션이 보낸 메시지: 태그·안내를 떼고 보낸 세션 이름만 따로, 폼 응답은 칩·[보낸 폼 보기]', () => {
  const f = path.join(dir, 'peer.jsonl');
  const body = '<cross-session-message from="uds:/tmp/cc-socks/1.sock" from-name="other-sess" from-mode="prompting">\n함정 알려 주세요\n</cross-session-message>\n\n<artifact-content-authored-by-others/>\nThe session that sent this message has handled Artifact content…';
  fs.writeFileSync(f, user('Another Claude session sent a message:\n' + body + '\n\nThis came from another Claude session — not typed', 1, { isMeta: true, origin: { kind: 'peer' } }) + asst([{ type: 'text', text: '답' }], 1));
  const t = readTurns(f, 'claude', 1).turns[0];
  assert.equal(t.prompt, '함정 알려 주세요'); assert.equal(t.from, 'other-sess');
  const html = renderTurnsHtml([{ ...t, prompt: '아래는 사용자가 입력 폼에 채워 보낸 응답입니다. 이 결정에 따라 진행해주세요.\n\n■ 질문', formId: 'f1' }, t], null);
  assert.match(html, /class="pfrom"[^>]*>other-sess 세션에서/);
  assert.match(html, /<span class="chip">폼 응답<\/span>/); assert.match(html, /data-form="f1"/);
  assert.ok(!/아래는 사용자가/.test(html), '폼 응답 머리 문장은 뗌');
});
test('작업 알림·다른 세션 메시지 턴은 data-auto(옛 턴을 보는 중이면 넘어가지 않고 단추만 반짝), 내 채팅은 없음', () => {
  const html = renderTurnsHtml([{ prompt: '(백그라운드 작업 알림)', task: true, text: 'a', tsMs: 1 }, { prompt: 'x', from: 'other', text: 'b', tsMs: 2 }, { prompt: '내 요청', text: 'c', tsMs: 3 }], null);
  assert.equal((html.match(/data-auto/g) || []).length, 2);
  const page = renderReportHtml({ title: 't', prompt: 'p', text: 'a', nonce: 'n', history: [], draftKey: 'k' });
  for (const m of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new Function(m[1]);
  assert.match(page, /rlat:/);
});
