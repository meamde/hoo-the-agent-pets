'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildItems } = require('../lib/sessionwin');

test('세션 창 목록: 답할 폼 → 확인 필요(완료·입력 대기) → 작업 중 → 쉬는 중, 폼은 먼저 온 것부터', () => {
  const sessions = [
    { id: 'p1', provider: 'claude', sessionId: 's1', cwd: '/x/idle', name: 'idle', mode: 'idle' },
    { id: 'p2', provider: 'claude', sessionId: 's2', cwd: '/x/work', name: 'work', mode: 'working' },
    { id: 'p3', provider: 'claude', sessionId: 's3', cwd: '/x/done', name: 'done', mode: 'idle', alert: 'done', alertSince: 5 },
    { id: 'p4', provider: 'codex', sessionId: 's4', cwd: '/x/form', name: 'form', mode: 'idle', alert: 'form' },
    { id: 'p5', provider: 'claude', sessionId: 's5', cwd: '/x/wait', name: 'wait', mode: 'waiting', alert: 'wait', alertSince: 9 },
  ];
  const forms = [
    { id: 'f-new', sessionId: 's4', provider: 'codex', title: '새 폼', mtimeMs: 20 },
    { id: 'f-old', sessionId: 's4', provider: 'codex', title: '옛 폼', mtimeMs: 10 },
    { id: 'f-dead', sessionId: 's9', provider: 'claude', sessionName: 'gone', cwd: '/x/gone', title: '꺼진 세션 폼', mtimeMs: 30 },
  ];
  const items = buildItems(sessions, forms);
  assert.deepEqual(items.map(i => i.name), ['form', 'gone', 'done', 'wait', 'work', 'idle']);
  assert.deepEqual(items.map(i => i.group), ['답할 폼', '답할 폼', '확인 필요', '확인 필요', '작업 중', '보고 없음']);
  assert.equal(items.find(i => i.name === 'idle').group, '보고 없음');
  assert.deepEqual(items[0].forms.map(f => f.id), ['f-old', 'f-new']);
  assert.equal(items[1].live, false); // 세션이 꺼져도 폼은 남는다
  assert.equal(items[0].petId, 'p4');
});

test('세션 창 목록: 같은 세션은 한 줄(provider+sessionId)', () => {
  const items = buildItems([{ id: 'a', sessionId: 's1', name: 'a' }, { id: 'b', sessionId: 's1', name: 'b' }], []);
  assert.equal(items.length, 1);
});

test('세션 창 목록: 펫을 숨긴 세션은 빼고, 답할 폼이 있으면 남긴다', () => {
  const sessions = [{ id: 'a', sessionId: 's1', name: 'a', hidden: true }, { id: 'b', sessionId: 's2', name: 'b', hidden: true }, { id: 'c', sessionId: 's3', name: 'c' }];
  const items = buildItems(sessions, [{ id: 'f1', sessionId: 's2', title: '폼', mtimeMs: 1 }]);
  assert.deepEqual(items.map(i => i.name), ['b', 'c']);
  assert.equal(items[0].live, true);
});

test('세션 창 목록: 보고가 있으면 마지막 답변이 최근인 순, 보고 없이 쉬면 맨 뒤(접힘 묶음)', () => {
  const sessions = ['old', 'new', 'none', 'mid'].map((n, i) => ({ id: 'p' + i, sessionId: n, name: n, mode: 'idle' }));
  const ts = { old: 100, new: 300, mid: 200 };
  const items = buildItems(sessions, [], (it) => ts[it.sessionId] ? { has: true, tsMs: ts[it.sessionId] } : { has: false, tsMs: 0 });
  assert.deepEqual(items.map(i => i.name), ['new', 'mid', 'old', 'none']);
  assert.deepEqual(items.map(i => i.rank), [3, 3, 3, 4]);
});
