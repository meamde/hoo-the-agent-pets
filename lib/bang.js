// 세션 창 입력칸의 `! 명령` — 터미널의 `!` 모드처럼 Hoo가 그 세션의 작업 폴더에서 직접 실행한다(2026-11 사용자 결정).
// 소켓으로 넘기면 세션에는 '다른 세션이 보낸 부탁'으로 들어가 Claude가 push 같은 일을 망설인다 → 사용자가 직접 친 명령은 사용자 권한으로 직접 돌리고,
// 결과만 세션에 알린다(세션도 무슨 일이 있었는지 알게). 되돌리기 어려운 명령은 한 번 확인(`danger`).
const { spawn } = require('child_process');

// `!`로 시작하면 그 뒤가 명령. `!`만 있거나 `!!…`는 명령으로 안 본다
function parseBang(text) {
  const m = String(text || '').match(/^\s*!(?!!)\s*([\s\S]+)$/);
  const cmd = m ? m[1].trim() : '';
  return cmd || null;
}

// 되돌리기 어려운 명령 → 이유(한국어), 아니면 null. 완벽한 판정이 아니라 흔한 실수를 한 번 더 묻는 용도
const DANGER = [
  [/(^|[\s;&|(])(sudo)\s/, '관리자 권한(sudo)'],
  [/(^|[\s;&|(])rm\s+(-[a-zA-Z]*[rRf][a-zA-Z]*|--recursive|--force)\b/, '파일 삭제(rm -r/-f)'],
  [/(^|[\s;&|(])git\s+push\b[^;&|]*(\s(-f|--force|--force-with-lease|--mirror|--delete|-d)\b|\s\+\S)/, '강제 푸시·원격 삭제'],
  [/(^|[\s;&|(])git\s+reset\b[^;&|]*--hard\b/, 'git reset --hard'],
  [/(^|[\s;&|(])git\s+clean\b[^;&|]*\s-[a-zA-Z]*f/, 'git clean -f'],
  [/(^|[\s;&|(])git\s+(checkout|restore)\b[^;&|]*\s(--\s+)?\.(\s|$)/, '작업 중인 변경 되돌리기'],
  [/(^|[\s;&|(])git\s+branch\b[^;&|]*\s-D\b/, '브랜치 강제 삭제'],
  [/(^|[\s;&|(])git\s+(stash\s+(drop|clear)|filter-branch|update-ref\s+-d)\b/, '되돌리기 어려운 git 작업'],
  [/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i, 'DB 삭제'],
  [/(^|[\s;&|(])(mkfs\S*|diskutil\s+erase\S*|dd\s+[^;&|]*of=)/, '디스크 지우기'],
  [/(^|[\s;&|(])(shutdown|reboot|halt|poweroff)\b/, '컴퓨터 끄기·재시작'],
  [/(^|[\s;&|(])(chmod|chown)\s+-R\b/, '권한 일괄 변경'],
  [/(^|[\s;&|(])(kill|pkill|killall)\s/, '프로세스 종료'],
];
function danger(cmd) {
  const s = String(cmd || '');
  for (const [re, why] of DANGER) if (re.test(s)) return why;
  return null;
}

const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*\x07/g;
const MAX_OUT = 64 * 1024;

// 로그인 셸(-l)로 실행 — 앱은 Finder에서 떠서 PATH가 짧다. 입력은 막고(대화형 명령이 기다리지 않게) 시간 제한
function run(cmd, { cwd, timeoutMs = 5 * 60 * 1000, shell = process.env.SHELL || '/bin/zsh' } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '', cut = false, done = false;
    let child;
    try { child = spawn(shell, ['-lc', cmd], { cwd, env: { ...process.env, TERM: 'dumb', GIT_TERMINAL_PROMPT: '0', PAGER: 'cat', GIT_PAGER: 'cat' }, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (err) { return resolve({ code: -1, out: String(err.message || err), ms: 0, cut: false }); }
    const add = (b) => { if (out.length >= MAX_OUT) { cut = true; return; } out += b.toString(); if (out.length > MAX_OUT) { out = out.slice(0, MAX_OUT); cut = true; } };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch {} finish(null, true); }, timeoutMs);
    function finish(code, timedOut) {
      if (done) return; done = true; clearTimeout(timer);
      resolve({ code, out: out.replace(ANSI, '').replace(/\r(?!\n)/g, '\n'), ms: Date.now() - t0, cut, timedOut: !!timedOut });
    }
    child.on('close', (code) => finish(code));
    child.on('error', (err) => { add(Buffer.from(String(err.message || err))); finish(-1); });
  });
}

// 세션에 알릴 글. 터미널 `!` 모드가 결과를 대화에 남기는 것과 같은 목적 — 이미 실행했으니 다시 돌리지 말라고 분명히 적는다
function sessionNote(cmd, r, max = 8000) {
  let out = (r.out || '').trimEnd();
  if (out.length > max) out = out.slice(0, max) + '\n… (뒤 ' + (out.length - max) + '자 생략)';
  const status = r.timedOut ? '시간 초과로 중단' : '종료 코드 ' + r.code;
  return '[사용자가 Hoo 세션 창에서 직접 실행한 셸 명령 — 이미 실행됐으니 다시 실행하지 말고, 결과만 참고해 짧게 확인해 주세요]\n'
    + '$ ' + cmd + '\n(' + status + ')\n' + (out ? '```\n' + out.replace(/```/g, '`​``') + '\n```' : '(출력 없음)');
}

module.exports = { parseBang, danger, run, sessionNote };
