const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const S = require('../lib/search'), R = require('../lib/report');

const T0 = Date.UTC(2026, 10, 1, 3, 0);
const iso = (k) => new Date(T0 + k * 60000).toISOString();
const ask = (k, text) => JSON.stringify({ type: 'user', timestamp: iso(k), message: { role: 'user', content: text } });
const say = (k, text) => JSON.stringify({ type: 'assistant', timestamp: iso(k), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const tool = (k) => JSON.stringify({ type: 'assistant', timestamp: iso(k), message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { description: '빌드 확인', command: 'npm test' } }] } })
  + '\n' + JSON.stringify({ type: 'user', timestamp: iso(k), message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(3000) }] } });
function lines(n, from = 0) {
  const out = [];
  for (let i = from; i < from + n; i++) out.push(ask(i * 3, `요청 ${i}: Hoo 업데이터 dmg 확인 번호${i}`), tool(i * 3 + 1), say(i * 3 + 2, `답변 ${i}: 고쳤어요 "보낸 폼 보기" 버튼 #${i}`));
  return out.join('\n') + '\n';
}

test('검색어: 단어는 소문자·중복 제거, 따옴표 구절은 그대로', () => {
  assert.deepEqual(S.parseQuery('  DMG 업데이터 dmg "보낸 폼 보기" “Hoo App” '), { words: ['dmg', '업데이터'], phrases: ['보낸 폼 보기', 'Hoo App'] });
  assert.deepEqual(S.parseQuery('""'), { words: [], phrases: [] });
});

test('턴 일치: 단어 모두(요청·답변 어디든, 대소문자 무시) + 구절은 대소문자까지 그대로', () => {
  const t = { prompt: 'DMG 설치로 바꿔줘', text: '업데이터도 dmg를 받아요. Hoo App 확인' };
  assert.ok(S.matchTurn(t, S.parseQuery('dmg 업데이터')));
  assert.equal(S.matchTurn(t, S.parseQuery('dmg 없는말')), null);
  assert.ok(S.matchTurn(t, S.parseQuery('"Hoo App"')));
  assert.equal(S.matchTurn(t, S.parseQuery('"hoo app"')), null);
  assert.deepEqual(S.matchTurn(t, S.parseQuery('dmg')), { where: 'ask', idx: 0, len: 3 }); // 요청 쪽이 먼저
  assert.equal(S.matchTurn(t, S.parseQuery('dmg "Hoo App"')).where, 'answer'); // 구절 자리가 결과 줄에 우선
});

test('색인: 덩어리로 나눠 읽어도 한 번에 읽은 것과 같고, 덧붙은 부분만 다시 읽는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-search-')), f = path.join(dir, 's.jsonl');
  fs.writeFileSync(f, lines(30));
  const ix = S.createSearchIndex({ chunk: 16 * 1024 }); // 턴 하나 ~3KB → 여러 덩어리
  const a = ix.turnsOf(f, 'claude');
  const full = R.claudeTurnsIn(fs.readFileSync(f, 'utf8'), true);
  assert.equal(a.length, 30);
  assert.deepEqual(a.map(t => [t.prompt, t.text, t.tsMs]), full.map(t => [t.prompt, t.text, t.tsMs]));
  // 진행 중인 마지막 턴에 답변이 덧붙고, 새 턴도 생김(줄 중간에서 끊긴 상태도 한 번 거친다)
  const more = lines(3, 30), cutAt = Math.floor(more.length / 2);
  fs.appendFileSync(f, more.slice(0, cutAt)); const b = ix.turnsOf(f, 'claude');
  assert.ok(b.length >= 31);
  fs.appendFileSync(f, more.slice(cutAt)); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  const c = ix.turnsOf(f, 'claude');
  const full2 = R.claudeTurnsIn(fs.readFileSync(f, 'utf8'), true);
  assert.deepEqual(c.map(t => [t.prompt, t.text, t.tsMs]), full2.map(t => [t.prompt, t.text, t.tsMs]));
  // 결과는 최신부터, back = 뒤에 있는 턴 수, 스니펫에 찾은 글자
  const r = S.search(c, '번호5 dmg');
  assert.equal(r.total, 1); assert.equal(r.results[0].back, 32 - 5); assert.equal(r.results[0].where, 'ask');
  assert.equal(r.results[0].hit.toLowerCase(), 'dmg');
  const all = S.search(c, '"보낸 폼 보기"');
  assert.equal(all.total, 33); assert.ok(all.results[0].ts > all.results[1].ts);
  // 파일이 줄면(새 파일) 처음부터
  fs.writeFileSync(f, lines(2)); assert.equal(ix.turnsOf(f, 'claude').length, 2);
});

test('오래된 결과 턴 따로 그리기: data-found + 안내, 보고 화면 스크립트에 검색 UI', () => {
  const html = R.renderFoundTurnHtml({ prompt: '요청', text: '답변', tsMs: T0 }, '/tmp/x');
  assert.match(html, /data-found/); assert.match(html, /검색 결과에서 이 턴만 따로/);
  const page = R.renderReportHtml({ title: 't', text: '답', prompt: '요', tsMs: T0, nonce: 'n', history: [], draftKey: 'k' });
  assert.match(page, /id="sbar"/); assert.match(page, /id="sbtn"/);
  for (const m of page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new Function(m[1]);
});
