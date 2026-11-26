const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const { parseBang, danger, run, sessionNote } = require('../lib/bang');

test('! 명령 뽑기', () => {
  assert.strictEqual(parseBang('! git push origin master'), 'git push origin master');
  assert.strictEqual(parseBang('!ls -la'), 'ls -la');
  assert.strictEqual(parseBang('  !  pwd  '), 'pwd');
  assert.strictEqual(parseBang('!'), null);
  assert.strictEqual(parseBang('!!'), null);
  assert.strictEqual(parseBang('그냥 부탁 !ls'), null);
});

test('되돌리기 어려운 명령만 확인', () => {
  for (const c of ['git push origin master', 'git status', 'ls -la', 'npm test', 'git push -u origin feature', 'git commit -m "rm -rf 금지"'.replace('rm -rf', 'rm'), 'git checkout main'])
    assert.strictEqual(danger(c), null, c);
  for (const c of ['rm -rf build', 'rm -f a.txt', 'git push --force', 'git push -f origin master', 'git push origin +master', 'git push origin --delete old',
    'git reset --hard HEAD~1', 'git clean -fd', 'git checkout -- .', 'git restore .', 'git branch -D x', 'sudo ls', 'echo hi && rm -r tmp', 'kill -9 123'])
    assert.ok(danger(c), c);
});

test('작업 폴더에서 실행하고 출력·종료 코드를 돌려줌', async () => {
  const r = await run('pwd; echo err 1>&2; exit 3', { cwd: os.tmpdir(), shell: '/bin/sh' });
  assert.strictEqual(r.code, 3);
  assert.match(r.out, /err/);
  assert.ok(r.out.includes(require('fs').realpathSync(os.tmpdir())));
  const t = await run('sleep 5', { cwd: os.tmpdir(), shell: '/bin/sh', timeoutMs: 200 });
  assert.ok(t.timedOut);
});

test('세션에 알리는 글', () => {
  const n = sessionNote('git push', { code: 0, out: 'done\n' });
  assert.match(n, /다시 실행하지 말고/); assert.match(n, /\$ git push/); assert.match(n, /종료 코드 0/); assert.match(n, /done/);
  assert.match(sessionNote('x', { code: 0, out: '' }), /출력 없음/);
  assert.match(sessionNote('x', { code: 0, out: 'a'.repeat(9000) }), /생략/);
});
