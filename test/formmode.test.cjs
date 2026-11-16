// 폼 모드 판단 규칙: 가장 가까운 켜기(<enc>)/끄기(<enc>.off) 표시 → 없으면 전체 기본값(.default-on). /session-form 명령 동작도 확인
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { harness } = require('./main-harness.cjs');
const h = harness();
const HELPER = h.context.HELPER_SRC || require('vm').runInContext('HELPER_SRC', h.context);
const CMD = require('vm').runInContext('FORM_COMMAND_SRC', h.context);
const enc = (p) => p.replace(/[^A-Za-z0-9]/g, '-');
function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-home-')), proj = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm-proj-')));
  const sub = path.join(proj, 'sub'); fs.mkdirSync(sub); fs.mkdirSync(path.join(home, '.claude', 'session-pets-formmode'), { recursive: true });
  const hook = path.join(home, 'hook.py'); fs.writeFileSync(hook, HELPER);
  return { home, proj, sub, fm: path.join(home, '.claude', 'session-pets-formmode'), hook };
}
const injected = (e, cwd) => execFileSync('python3', [e.hook, 'working'], { env: { ...process.env, HOME: e.home }, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'sid-1', cwd, prompt: 'hi' }) }).toString().includes('additionalContext');
const runCmd = (e, arg, cwd) => { const body = CMD.split('\n').filter(l => l.startsWith('    ')).map(l => l.slice(4)).join('\n').replace(/\$ARGUMENTS/g, arg); return execFileSync('bash', ['-c', body], { cwd, env: { ...process.env, HOME: e.home } }).toString(); };

test('표시 없으면 전체 기본값을 따른다', () => {
  const e = setup();
  assert.equal(injected(e, e.proj), false);
  fs.writeFileSync(path.join(e.fm, '.default-on'), 'on');
  assert.equal(injected(e, e.proj), true);
  assert.equal(injected(e, e.sub), true);
});
test('가장 가까운 표시가 이긴다 (.off는 기본값을 끈다, 하위 폴더 켜기는 상위 끄기를 이긴다)', () => {
  const e = setup(); fs.writeFileSync(path.join(e.fm, '.default-on'), 'on');
  fs.writeFileSync(path.join(e.fm, enc(e.proj) + '.off'), '');
  assert.equal(injected(e, e.proj), false);
  assert.equal(injected(e, e.sub), false);
  fs.writeFileSync(path.join(e.fm, enc(e.sub)), '');
  assert.equal(injected(e, e.sub), true);
});
test('/session-form: 기본값 켜짐에서 off는 .off 표시, on은 표시 복구, 토글', () => {
  const e = setup(); fs.writeFileSync(path.join(e.fm, '.default-on'), 'on');
  assert.match(runCmd(e, 'off', e.proj), /OFF/);
  assert.ok(fs.existsSync(path.join(e.fm, enc(e.proj) + '.off')));
  assert.equal(injected(e, e.proj), false);
  assert.match(runCmd(e, '', e.proj), /ON/);
  assert.ok(!fs.existsSync(path.join(e.fm, enc(e.proj) + '.off')));
  assert.equal(injected(e, e.proj), true);
  fs.unlinkSync(path.join(e.fm, '.default-on'));
  assert.match(runCmd(e, 'off', e.proj), /OFF/);
  assert.ok(!fs.existsSync(path.join(e.fm, enc(e.proj) + '.off')), '기본값이 꺼져 있으면 .off를 만들 필요 없음');
  assert.equal(injected(e, e.proj), false);
});

test('앱 쪽 formModeOn(완료 펫 클릭 → 보고 창 여부)은 훅과 같은 결론', () => {
  const e = setup(), formModeOn = require('vm').runInContext('formModeOn', h.context);
  const prev = process.env.HOME; process.env.HOME = e.home;
  try {
    const same = (cwd) => assert.equal(formModeOn({ provider: 'claude', cwd }), injected(e, cwd), cwd);
    same(e.proj); same(e.sub);
    fs.writeFileSync(path.join(e.fm, '.default-on'), 'on'); same(e.proj); same(e.sub);
    fs.writeFileSync(path.join(e.fm, enc(e.proj) + '.off'), ''); same(e.proj); same(e.sub);
    fs.writeFileSync(path.join(e.fm, enc(e.sub)), ''); same(e.proj); same(e.sub);
    // Codex: 세션 id 표시 → 없으면 공용 기본값
    const cfm = path.join(e.home, '.codex', 'session-pets-formmode'); fs.mkdirSync(cfm, { recursive: true });
    assert.equal(formModeOn({ provider: 'codex', sessionId: 'abc-1' }), true);
    fs.writeFileSync(path.join(cfm, 'abc-1.off'), ''); assert.equal(formModeOn({ provider: 'codex', sessionId: 'abc-1' }), false);
  } finally { process.env.HOME = prev; }
});
test('상태 훅: Esc로 멈춘 도구 실패는 working으로 안 되돌리고, Agent 도구·이상한 입력도 기록한다', () => {
  const e = setup();
  const run = (state, payload) => execFileSync('python3', [e.hook, state], { env: { ...process.env, HOME: e.home }, input: JSON.stringify({ session_id: 'sid-2', cwd: e.proj, ...payload }) });
  const st = () => JSON.parse(fs.readFileSync(path.join(e.home, '.claude', 'session-pets-status', 'sid-2.json'), 'utf8'));
  run('idle', { hook_event_name: 'Stop' });
  run('working', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', is_interrupt: true });
  assert.equal(st().state, 'idle');
  run('working', { hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: '코드 조사' } });
  assert.equal(st().task, '코드 조사 (에이전트)');
  run('working', { hook_event_name: 'PreToolUse', tool_name: 'TodoWrite', tool_input: { todos: null } });
  assert.equal(st().state, 'working');
  run('working', { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: 'oops' });
  assert.equal(st().task, '파일 읽는 중');
});
