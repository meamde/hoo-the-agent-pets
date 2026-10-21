// 세션 상태 판정 우선순위: 최근 훅 → 등록 파일 status → 오래된 idle 훅 → 트랜스크립트 → CPU
const test = require('node:test'), assert = require('node:assert/strict');
const { decideSessionState: S } = require('../lib/petwins');
const t0 = () => ({ mode: 'idle', cpusec: 10, lastAdvance: 0 });
const NOW = 1e9;
test('실측 재현: 오래된 idle 훅·트랜스크립트 없음·CPU 미세 증가 → 등록 파일 idle이면 쉬는 중', () => {
  const p = { hookState: 'idle', hookAge: 7246, tstate: 'unknown', cpusec: 10.5, reg: { status: 'idle' } };
  assert.equal(S(p, t0(), NOW), 'idle');
});
test('등록 파일이 없어도 오래된 훅이 idle이면 CPU로 작업 중이라 하지 않는다', () => {
  assert.equal(S({ hookState: 'idle', hookAge: 7246, tstate: 'unknown', cpusec: 10.5 }, t0(), NOW), 'idle');
});
test('최근 훅이 등록 파일보다 우선 (입력 필요 구분)', () => {
  assert.equal(S({ hookState: 'waiting', hookAge: 5, reg: { status: 'busy' } }, t0(), NOW), 'waiting');
  assert.equal(S({ hookState: 'working', hookAge: 5, reg: { status: 'idle' } }, t0(), NOW), 'working');
});
test('훅이 없거나 오래되면 등록 파일 busy = 작업 중', () => {
  assert.equal(S({ reg: { status: 'busy' }, cpusec: 10 }, t0(), NOW), 'working');
  assert.equal(S({ hookState: 'working', hookAge: 9999, reg: { status: 'busy' } }, t0(), NOW), 'working');
});
test('대기열 프롬프트로 훅 working이 고착돼도 트랜스크립트가 stale이면 쉬는 중 (기존 규칙 유지)', () => {
  assert.equal(S({ hookState: 'working', hookAge: 5, tstale: true, reg: { status: 'busy' } }, t0(), NOW), 'idle');
});
test('아무 신호도 없으면 CPU 폴백', () => {
  const t = t0();
  assert.equal(S({ cpusec: 10.5 }, t, NOW), 'working');
  assert.equal(S({ cpusec: 10 }, { mode: 'idle', cpusec: 10, lastAdvance: 0 }, NOW), 'idle');
});

test('사용량: 초기화 시각 해석(날짜 있음/없음), 주간 전체 줄 파싱', () => {
  const { harness } = require('./main-harness.cjs'); const ctx = harness().context; const vm = require('vm');
  const parseResetAt = vm.runInContext('parseResetAt', ctx), parseUsage = vm.runInContext('parseUsage', ctx);
  const now = new Date(2026, 9, 19, 19, 40).getTime();
  assert.equal(new Date(parseResetAt('Oct 20 at 1:10am (Asia/Seoul)', now)).toISOString(), new Date(2026, 9, 20, 1, 10).toISOString());
  assert.equal(new Date(parseResetAt('5pm (Asia/Seoul)', now)).toISOString(), new Date(2026, 9, 20, 17, 0).toISOString()); // 이미 지난 시각 → 다음 날
  assert.equal(new Date(parseResetAt('Jan 2 at 9am', now)).getFullYear(), 2027); // 해 넘김
  assert.equal(parseResetAt('곧', now), null);
  const u = parseUsage('Current session: 17% used · resets Oct 20 at 1:10am (Asia/Seoul)\nCurrent week (all models): 24% used · resets Oct 23 at 6am (Asia/Seoul)\n');
  assert.equal(u.weekAll.pct, 24); assert.ok(u.session.resetAt > 0 && u.weekAll.resetAt > u.session.resetAt);
  // 새 5h 구간이 아직 시작 안 됐으면 초기화 시각 없이 '0% used'만 온다(실측) → 빠진 줄로 보지 말고 0%
  const z = parseUsage('Current session: 0% used\nCurrent week (all models): 59% used · resets Oct 23 at 6am (Asia/Seoul)\n');
  assert.equal(z.session.pct, 0); assert.equal(z.session.resetAt, null); assert.equal(z.weekAll.pct, 59);
});
