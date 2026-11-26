'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { createNotesStore, quickItems, titleOf, memoTitle } = require('../lib/notes');
const { renderReportHtml } = require('../lib/report');

test('책갈피는 요청·답변 글과 함께 세션별로 남고, 빼면 사라진다', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json');
  const st = createNotesStore(file);
  assert.ok(st.add('claude:s1', { tsMs: 1000, prompt: '배포 어디서 해?\n두 번째 줄', text: '`./deploy.sh` 를 **루트**에서' }));
  st.add('claude:s1', { tsMs: 2000, prompt: '[첨부 파일 1개 — …]\n', text: '네' });
  const again = createNotesStore(file);
  assert.deepEqual(again.marks('claude:s1').map(b => b.ts).sort(), [1000, 2000]);
  assert.equal(again.get('claude:s1', 1000).title, '배포 어디서 해?');
  assert.equal(again.get('claude:s1', 1000).text, '`./deploy.sh` 를 **루트**에서', '본문은 그대로 저장(사본으로 다시 그림)');
  assert.equal(titleOf('[첨부 파일 1개 — …]'), '(요청 없음)');
  again.remove('claude:s1', 1000); again.remove('claude:s1', 2000);
  assert.deepEqual(createNotesStore(file).marks('claude:s1'), []);
});

test('메모는 작업 폴더별 여러 개: 새 메모가 위, 고쳐 쓰기·지우기, 빈 메모도 지우기 전까진 남음', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json');
  const st = createNotesStore(file);
  const a = st.addMemo('/w/myorg/api', '배포 순서\n실행: npm run dev');
  assert.ok(st.saveMemo('/w/myorg/api', 'mNew', ''));
  assert.deepEqual(createNotesStore(file).memos('/w/myorg/api').map(m => m.id), ['mNew', a]);
  assert.equal(createNotesStore(file).memo('/w/myorg/api'), '배포 순서\n실행: npm run dev', '빈 메모는 이은 글에서 빠짐');
  st.saveMemo('/w/myorg/api', 'mNew', 'DB 접속');
  assert.equal(createNotesStore(file).memos('/w/myorg/api')[0].text, 'DB 접속');
  assert.equal(memoTitle('\n  첫 줄  \n둘'), '첫 줄');
  st.removeMemo('/w/myorg/api', a); st.removeMemo('/w/myorg/api', 'mNew');
  assert.deepEqual(createNotesStore(file).memos('/w/myorg/api'), []);
  assert.equal(createNotesStore(file).memo('/w/myorg/api'), '');
  assert.equal(st.saveMemo('/w/x', '', 't'), false, 'id 없으면 거부');
});

test('옛 형식 메모(폴더당 글 하나)는 메모 하나짜리 목록으로 읽는다', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'notes-')), 'n.json');
  fs.writeFileSync(file, JSON.stringify({ memos: { '/w/a': { text: 'hello', at: 5 }, '/w/b': { text: '  ', at: 1 } } }));
  const st = createNotesStore(file);
  assert.deepEqual(st.memos('/w/a'), [{ id: 'm0', text: 'hello', at: 5 }]);
  assert.deepEqual(st.memos('/w/b'), []);
});

test('빠른 복사: 주소·백틱·실행:/$ 명령을 순서대로 중복 없이', () => {
  const q = quickItems('스테이징: http://localhost:5173/admin.\n실행: npm run dev -- --port 5173\n$ make test\n`kubectl get pods` 그리고 (https://example.com/d/abc)\nhttp://localhost:5173/admin');
  assert.deepEqual(q.map(x => [x.kind, x.value]), [
    ['url', 'http://localhost:5173/admin'], ['cmd', 'npm run dev -- --port 5173'], ['cmd', 'make test'], ['code', 'kubectl get pods'], ['url', 'https://example.com/d/abc']]);
});

test('보고 화면: 답변마다 책갈피 단추, 책갈피 목록·갈 턴·저장본이 스크립트에 실린다', () => {
  const html = renderReportHtml({ title: 't', prompt: '요청', text: '답</script><b>', tsMs: 5000, nonce: 'n', history: [{ prompt: 'p0', text: 'a0', tsMs: 4000 }], marks: [4000], gotoTs: 3000, gotoSaved: { prompt: '옛 요청', text: '옛 답 </script>' } });
  assert.equal((html.match(/class="bm"/g) || []).length, 2);
  assert.match(html, /const MARKS = new Set\(\[4000\]\)/);
  assert.match(html, /const GOTO0 = 3000/);
  assert.ok(!/옛 답 <\/script>/.test(html), '저장본의 </script>가 스크립트를 끊지 않게');
  const pend = renderReportHtml({ title: 't', pending: '보냄', nonce: 'n' });
  assert.equal((pend.match(/class="bm"/g) || []).length, 0, '기다리는 중인 턴엔 단추 없음');
  assert.match(html, /id="ctx"[^>]*hidden/, '글을 골라 우클릭하는 메뉴(복사·새 메모로 추가)');
  assert.match(html, /data-act="memo"/);
});

test('메모 속 ``` 코드 블록은 통째로 빠른 복사 한 줄, 제목은 펜스를 건너뜀', () => {
  const t = '```\ncd app\nnpm run dev -- --port 5173\n```\n실행: make test\n```sh\n$ echo 안쪽은 따로 안 잡힘\n```';
  const q = quickItems(t);
  assert.deepEqual(q.map(x => x.kind), ['block', 'cmd', 'block']);
  assert.equal(q[0].value, 'cd app\nnpm run dev -- --port 5173');
  assert.equal(q[2].value, '$ echo 안쪽은 따로 안 잡힘');
  assert.equal(memoTitle(t), 'cd app');
  assert.deepEqual(quickItems('```\n닫지 않은 블록\n둘째 줄').map(x => x.value), ['닫지 않은 블록\n둘째 줄']);
});

test('한 줄에 붙여 쓴 ```명령``` · 펜스에 붙은 첫 줄·끝 줄도 코드 블록', () => {
  const one = '```gh auth switch -u a && git push; gh auth switch -u b```';
  assert.deepEqual(quickItems(one).map(x => [x.kind, x.value]), [['block', 'gh auth switch -u a && git push; gh auth switch -u b']]);
  assert.equal(memoTitle(one), 'gh auth switch -u a && git push; gh auth switch -u b');
  assert.deepEqual(quickItems('```cd app\nnpm run dev```').map(x => x.value), ['cd app\nnpm run dev']);
  assert.deepEqual(quickItems('```sh\nls\n```').map(x => x.value), ['ls']);
});
