'use strict';
/* Hoo — 펫별 독립 창 관리자 (메인 프로세스)
 * 이전엔 화면 전체를 덮는 투명 창 하나(pet.html)에 모든 펫을 그렸다. 그 창이 스크린샷 창 선택·다른 앱 클릭을 막아
 * 펫마다 작은 투명 창으로 바꿨다(사용자 결정 2026-09). 여기서 하는 일:
 *  · 세션 감지 루프(1초): 메인의 listSessions()로 세션 행을 받아 상태(작업 중/완료/입력 필요/유휴)를 판정(pet.js detectEvents 이식)
 *  · 세션마다 PetWindow(pet-window.html, 280×200)를 만들고 pet-event로 상태를 보낸다. 창 위치는 펫 창이 요청(pet-move)
 *  · 메인펫 창(main-pet.html), 패널 창(panel.html, 메인펫 클릭으로 토글), 헤일로 링 창(halo.html, 알림 중 펫 발 근처),
 *    스포트라이트 딤 창(dim.html, 알림 오래 미확인 시, 펫보다 한 레벨 아래), 우클릭 메뉴 창(menu.html)
 * 창은 전부 transparent·frameless·alwaysOnTop('screen-saver')·모든 스페이스 표시. 펫/헤일로/딤은 focusable:false.
 */
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const HOOK_TTL = 1800, MIDTURN_STALE = 50, CPU_EPS = 0.02, QUIET_MS = 25000, DONE_DEBOUNCE_MS = 3000, ESCALATE_MS = 22000;
const PET_W = 280, PET_H = 200;
const MAIN_W = 360;
const PANEL_W = 460, PANEL_H = 520;
const HALO = 600;

// 세션 상태 판정 (순수 함수 — test/state.test.cjs). 우선순위:
//  ① 최근 훅(30분 이내): waiting까지 구분되는 가장 정확한 신호
//  ② 세션 등록 파일 status(busy|idle|shell|waiting): Claude Code가 직접 쓰는 값(훅보다 나중에 바뀌었으면 ①보다 우선). 'shell' = 턴은 끝났고 백그라운드 셸 작업만 도는 중 → 쉬는 중
//  ③ 오래된 훅이라도 'idle'이면 쉬는 중(쉬는 상태는 시간이 지나도 바뀌지 않는다)
//  ④ 트랜스크립트 → ⑤ CPU 폴백
// 실측(2026-10): 훅 기록이 2시간 전 idle이라 무시되고 트랜스크립트도 못 찾은 세션이, 쉬는 동안의 미세한 CPU 사용으로 "작업 중"에 고착됐다.
function decideSessionState(p, t, now) {
  if (p.disconnected) return t.mode;
  if (p.provider === 'codex') return p.state || 'idle';
  if (p.hookState === 'working' && p.tstale) return 'idle';
  // 중간에 멈춘 세션(2026-10 실측): Stop 훅이 없어 훅은 working/waiting에 남는다 → 훅보다 나중의 '멈춤' 기록이나 등록 파일 idle을 믿는다
  if ((p.hookState === 'working' || p.hookState === 'waiting') && p.hookTs) {
    if (p.interruptedAt && p.interruptedAt > p.hookTs) return 'idle';
    if (p.reg && (p.reg.status === 'idle' || p.reg.status === 'shell') && p.reg.statusAt > p.hookTs + 1000) return 'idle';
  }
  // 훅보다 나중에 바뀐 등록 파일 상태를 따른다: 승인 직후 busy(PostToolUse 전), 훅이 안 잡는 대기(sandbox request·dialog open 등 = waiting)
  if (p.hookState && p.hookTs && p.reg && p.reg.statusAt > p.hookTs + 1000) {
    if (p.reg.status === 'busy') return 'working';
    if (p.reg.status === 'waiting') return 'waiting';
  }
  if (p.hookState && p.hookAge < HOOK_TTL) return p.hookState === 'working' ? 'working' : p.hookState === 'waiting' ? 'waiting' : 'idle';
  const reg = p.reg && p.reg.status;
  if (reg === 'busy') return 'working';
  if (reg === 'idle' || reg === 'shell') return 'idle';
  if (reg === 'waiting') return 'waiting'; // 권한 승인·질문 등 대기(훅 파일이 청소된 오래된 대기도)
  if (p.hookState === 'idle') return 'idle';
  if (p.tstate === 'ended') return 'idle';
  if (p.tstate === 'midturn') return p.tage < MIDTURN_STALE ? 'working' : 'idle';
  const advanced = p.cpusec - t.cpusec > CPU_EPS; if (advanced) t.lastAdvance = now;
  return now - t.lastAdvance < QUIET_MS ? 'working' : 'idle';
}

function createPetManager({ app, BrowserWindow, screen, ipcMain, deps }) {
  const ROOT = path.join(__dirname, '..');
  const PRELOAD = path.join(ROOT, 'preload.js');
  const SETTINGS_PATH = path.join(app.getPath('userData'), 'pets-settings.json');
  let settings = { haloOn: true, spotlightOn: true, hiddenDesktop: {} };
  try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'))); } catch {}
  // 상태 변화 기록(2026-11, 사용자 요청 '놓치면 원인을 바로 찾게'): 펫 모드가 바뀔 때·알림이 켜지고 꺼질 때 한 줄씩.
  // 판정 입력(훅·등록 파일·트랜스크립트)을 같이 남겨 '감지 문제'와 '표시 문제'를 가른다. 이 맥에만, 256KB 넘으면 뒤 절반만 남김
  const STATE_LOG = path.join(app.getPath('userData'), 'state-transitions.log');
  function stateLog(msg) {
    try {
      const d = new Date(), z = (n) => String(n).padStart(2, '0');
      const ts = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
      fs.appendFileSync(STATE_LOG, ts + ' ' + msg + '\n');
      const st = fs.statSync(STATE_LOG);
      if (st.size > 256 * 1024) { const t = fs.readFileSync(STATE_LOG, 'utf8'); fs.writeFileSync(STATE_LOG, t.slice(t.indexOf('\n', t.length / 2) + 1)); }
    } catch {}
  }
  const inputsOf = (p) => `hook=${p.hookState || '-'}${p.hookEvent ? '(' + p.hookEvent + ')' : ''}@${isFinite(p.hookAge) ? Math.round(p.hookAge) + 's' : '-'} reg=${(p.reg && p.reg.status) || '-'}${p.reg && p.reg.statusAt ? '@' + Math.round((Date.now() - p.reg.statusAt) / 1000) + 's' : ''} tr=${p.tstate || '-'}`;
  const tag = (p, t) => `[${(t && t.name) || procName(p)} ${String(p.sessionId || p.id).slice(0, 8)}]`;
  const saveSettings = () => { try { fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings)); } catch {} };

  const workArea = () => screen.getPrimaryDisplay().workArea;
  const baseOpts = (w, h, extra) => Object.assign({ width: w, height: h, show: false, transparent: true, frame: false, hasShadow: false, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }, extra || {});
  // 디버그(SESSION_PETS_DEBUG): 렌더러 콘솔 에러를 메인 stderr로
  const watchConsole = (w, tag) => { if (process.env.SESSION_PETS_DEBUG) w.webContents.on('console-message', (e, level, msg) => { if (level >= 2) console.error('[' + tag + ']', msg); }); return w; };
  const topmost = (w) => { try { w.setAlwaysOnTop(true, 'screen-saver'); w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {} };
  const alive = (w) => w && !w.isDestroyed();
  const send = (w, ev) => { if (alive(w)) w.webContents.send('pet-event', ev); };

  // ── 창 풀: 펫·헤일로 창은 숨은 호스트 페이지(host.html)의 window.open 자식으로 연다 ──
  // 창마다 렌더러 프로세스가 생기면 창 18개에 RSS ~1.9GB. 같은 렌더러를 쓰게 하려고 process-per-site 스위치를 썼더니
  // 투명 창이 무작위로 흰 배경이 됐다(실측: 같은 옵션 창 10개 중 대부분 흰색). window.open 자식은 오프너와 렌더러를 공유하면서 투명이 유지된다.
  let hostWin = null, hostLoaded = null, openSeq = 0;
  const pendingOpen = new Map(); // frameName → { opts, cb }
  function ensureHost() {
    if (alive(hostWin)) return hostLoaded;
    hostWin = new BrowserWindow(baseOpts(1, 1));
    hostWin.webContents.setWindowOpenHandler(({ frameName }) => {
      const p = pendingOpen.get(frameName); if (!p) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: p.opts };
    });
    hostWin.webContents.on('did-create-window', (w, { frameName }) => {
      const p = pendingOpen.get(frameName); if (!p) return; pendingOpen.delete(frameName);
      try { p.cb(w); } catch (e) { console.error('[pets] open child', e); }
    });
    hostWin.on('closed', () => { hostWin = null; hostLoaded = null; });
    hostLoaded = hostWin.loadFile(path.join(ROOT, 'host.html')).catch(() => {});
    return hostLoaded;
  }
  function openChild(page, query, opts, cb) {
    const name = 'w' + (++openSeq);
    pendingOpen.set(name, { opts, cb });
    const url = pathToFileURL(path.join(ROOT, page)).href + '?' + new URLSearchParams(query).toString();
    ensureHost().then(() => {
      if (!alive(hostWin)) { pendingOpen.delete(name); return; }
      hostWin.webContents.executeJavaScript('window.open(' + JSON.stringify(url) + ',' + JSON.stringify(name) + '); void 0').catch(() => pendingOpen.delete(name));
    });
  }

  // ── 펫 창들 ──
  const pets = new Map();      // id → { win, meta, ready, halo, alert, alertSince }
  const byWc = new Map();      // webContents.id → pet id ('main' 포함)
  let mainWin = null, panelWin = null, dimWin = null, menuWin = null, menuFor = null;
  const tracked = new Map();   // id → { mode, task, taskKind, cpusec, lastAdvance, idleSince, quiet, name }
  let lastRows = [];

  const sessionState = decideSessionState;
  function procName(p) { if (p.sessionName) return p.sessionName; if (p.cwd) return p.cwd.split('/').filter(Boolean).pop(); return 'PID ' + p.pid; }
  const isDesktop = (p) => p.provider === 'codex' && p.transport === 'desktop';
  const hiddenDesktop = (p) => isDesktop(p) && !!(settings.hiddenDesktop[p.id] && settings.hiddenDesktop[p.id].hidden);
  function wakeHiddenDesktop(p) { // pet.js wakeHiddenDesktopPet 이식: 새 턴/재개/입력 필요면 자동으로 다시 보인다
    if (p.disconnected) return false;
    const h = settings.hiddenDesktop[p.id]; const cur = { state: p.state || 'idle', turnId: p.turnId || null }; const prev = h && h.activity;
    const newTurn = prev && prev.turnId && cur.turnId && prev.turnId !== cur.turnId; const resumed = prev && prev.state !== 'working' && cur.state === 'working'; const needsInput = prev && prev.state === 'idle' && cur.state === 'waiting';
    if (newTurn || resumed || needsInput) { delete settings.hiddenDesktop[p.id]; saveSettings(); return true; }
    // 바뀐 게 있을 때만 저장(예전: 점검마다 설정 파일을 썼다). seen = 마지막으로 본 날 — 오래 안 보인 항목 정리용
    const day = Math.floor(Date.now() / 86400000);
    if (!prev || prev.state !== cur.state || prev.turnId !== cur.turnId || h.seen !== day) { settings.hiddenDesktop[p.id] = { hidden: true, activity: cur, seen: day }; saveSettings(); }
    return false;
  }
  function setDesktopHidden(id, hidden) {
    const p = lastRows.find(r => r.id === id); if (!p) return;
    if (hidden) { settings.hiddenDesktop[id] = { hidden: true, activity: { state: p.state || 'idle', turnId: p.turnId || null } }; saveSettings(); removePet(id, false); }
    else { delete settings.hiddenDesktop[id]; saveSettings(); }
  }
  const metaOf = (p) => ({ id: p.id, provider: p.provider, transport: p.transport, pid: p.pid, cwd: p.cwd, tty: p.tty, name: procName(p), sessionId: p.sessionId || null });

  function createPet(p, t, st) {
    const rec = { win: null, dead: false, meta: metaOf(p), ready: false, halo: null, alert: null, alertSince: 0, initState: st, initTask: t.task, initKind: t.taskKind };
    pets.set(p.id, rec);
    openChild('pet-window.html', { id: p.id }, baseOpts(PET_W, PET_H), (win) => {
      if (rec.dead) { try { win.close(); } catch {} return; } // 창이 열리는 사이에 세션이 끝남
      rec.win = watchConsole(win, 'pet ' + p.id);
      topmost(win); win.setIgnoreMouseEvents(true, { forward: true });
      const wcId = win.webContents.id; byWc.set(wcId, p.id);
      win.on('closed', () => { if (pets.get(p.id) === rec) pets.delete(p.id); byWc.delete(wcId); }); // ⚠️ closed 이후 webContents 접근 금지(Object has been destroyed)
    });
    return rec;
  }
  function removePet(id, farewell) {
    const rec = pets.get(id); if (!rec) return;
    rec.dead = true;
    if (farewell && rec.ready && alive(rec.win)) { send(rec.win, { type: 'farewell' }); setAlert(id, null); pets.delete(id); setTimeout(() => { try { if (alive(rec.win)) rec.win.close(); } catch {} }, 2300); }
    else { setAlert(id, null); pets.delete(id); try { if (alive(rec.win)) rec.win.close(); } catch {} }
  }

  // 폴링 중복 방지: 이벤트(파일 변화)와 주기 점검이 겹쳐도 한 번에 하나만, 도는 중에 요청이 오면 끝난 뒤 한 번 더
  let polling = false, pollAgain = false, pollAgainLight = false, doneTimer = null;
  // light: 훅 상태 파일만 바뀐 경우 — ps·lsof 없이 마지막 목록으로 상태만 다시 판정(deps.listSessionsLight)
  async function poll(light) {
    if (polling) { if (light) pollAgainLight = true; else pollAgain = true; return; }
    polling = true;
    try { await pollOnce(light === true); } finally {
      polling = false;
      if (pollAgain) { pollAgain = false; pollAgainLight = false; setTimeout(poll, 0); }
      else if (pollAgainLight) { pollAgainLight = false; setTimeout(() => poll(true), 0); }
    }
  }
  async function pollOnce(light) {
    let rows;
    try { rows = await (light && deps.listSessionsLight ? deps.listSessionsLight() : deps.listSessions()); } catch { return; }
    lastRows = rows;
    // 숨긴 데스크톱 펫 기록 정리: 7일 넘게 안 보인 스레드는 지운다(설정 파일이 끝없이 커지지 않게)
    if (!light) { const today = Math.floor(Date.now() / 86400000); let pruned = false; for (const [id, h] of Object.entries(settings.hiddenDesktop)) if (h && h.seen != null && today - h.seen > 7) { delete settings.hiddenDesktop[id]; pruned = true; } if (pruned) saveSettings(); }
    const seen = new Set(); const now = Date.now();
    for (const p of rows) {
      seen.add(p.id);
      if (hiddenDesktop(p) && !wakeHiddenDesktop(p)) { removePet(p.id, false); tracked.delete(p.id); continue; }
      const name = procName(p); const quiet = deps.isQuiet(p);
      let t = tracked.get(p.id);
      if (!t) {
        t = { name, mode: 'idle', task: null, taskKind: null, cpusec: p.cpusec, lastAdvance: 0, idleSince: 0, quiet };
        tracked.set(p.id, t);
        if (!quiet) {
          const st = sessionState(p, t, now);
          if (st === 'working') { t.mode = 'working'; t.task = p.task || p.hookTask || null; t.taskKind = p.taskKind || p.hookTaskKind || null; }
          else if (st === 'waiting') t.mode = 'waiting';
          stateLog(`${tag(p, t)} new ${t.mode} ${inputsOf(p)}`);
          createPet(p, t, t.mode);
        }
        continue;
      }
      t.name = name; t.quiet = t.quiet || quiet;
      const rec = pets.get(p.id);
      if (quiet && rec) removePet(p.id, false);
      if (rec && !quiet) { const m = metaOf(p); const changed = JSON.stringify(m) !== JSON.stringify(rec.meta); rec.meta = m; if (changed) send(rec.win, { type: 'meta', meta: m }); }
      const st = sessionState(p, t, now); t.cpusec = p.cpusec;
      if (st === 'working') {
        t.idleSince = 0; const task = p.task || p.hookTask || null, kind = p.taskKind || p.hookTaskKind || null;
        if (t.mode !== 'working' || t.task !== task || t.taskKind !== kind) { if (t.mode !== 'working') { send(mainWin, { type: 'activity' }); stateLog(`${tag(p, t)} ${t.mode}→working ${inputsOf(p)}${rec ? '' : ' (펫 없음)'}`); } t.mode = 'working'; t.task = task; t.taskKind = kind; if (rec) send(rec.win, { type: 'working', task, taskKind: kind }); }
      } else if (st === 'waiting') { t.idleSince = 0; if (t.mode !== 'waiting') { stateLog(`${tag(p, t)} ${t.mode}→waiting ${inputsOf(p)}${rec ? '' : ' (펫 없음)'}`); t.mode = 'waiting'; if (rec) send(rec.win, { type: 'waiting' }); } }
      else if (t.mode !== 'idle') {
        if (!t.idleSince) t.idleSince = now;
        if (now - t.idleSince < DONE_DEBOUNCE_MS && !doneTimer) doneTimer = setTimeout(() => { doneTimer = null; poll(); }, DONE_DEBOUNCE_MS - (now - t.idleSince) + 50); // 완료 판정 시각에 맞춰 한 번 더
        if (now - t.idleSince >= DONE_DEBOUNCE_MS) { const wasWorking = t.mode === 'working' && p.hookEvent !== 'PostCompact'; /* 쉬는 중 대화 압축이 끝난 것 — 작업 완료가 아니다 */ stateLog(`${tag(p, t)} ${t.mode}→idle${wasWorking && !p.runtimeError ? '(done)' : ''} ${inputsOf(p)}${rec ? '' : ' (펫 없음)'}`); t.mode = 'idle'; t.idleSince = 0; if (rec) send(rec.win, { type: wasWorking && !p.runtimeError ? 'done' : 'idle' }); }
      }
    }
    for (const [id, t] of tracked) if (!seen.has(id)) { stateLog(`[${t.name} ${String(id).slice(0, 8)}] 세션 사라짐(${t.mode})`); tracked.delete(id); removePet(id, true); }
    // 메인펫 몸짓: 우리가 띄운 실행이 있으면 work
    send(mainWin, { type: 'main-state', working: deps.runningCount() > 0, procBusy: [...tracked.values()].some(t => t.mode === 'working') });
    updateDim();
  }

  // ── 헤일로 / 딤 ──
  function setAlert(id, info) {
    const rec = pets.get(id); if (!rec) return;
    const was = rec.alert ? (rec.alert.form ? 'form' : rec.alert.kind) : null, now = info ? (info.form ? 'form' : info.kind) : null;
    if (was !== now) { const t = tracked.get(id); stateLog(`[${(t && t.name) || id}] 펫 알림 ${was || '없음'}→${now || '없음'}`); }
    rec.alert = info;
    // 알림 시작 시각·폼 여부는 헤일로 설정과 무관(스포트라이트 딤·목록 '오래 기다린 순'이 쓴다 — 헤일로를 끄면 같이 꺼지던 버그)
    if (info) { if (!rec.alertSince) rec.alertSince = Date.now(); rec.alertForm = !!info.form; }
    if (info && settings.haloOn) {
      rec.haloCenter = { cx: info.cx, cy: info.cy };
      if (rec.haloKind !== info.kind) {
        if (alive(rec.halo)) rec.halo.close(); rec.halo = null;
        const kind = info.kind; rec.haloKind = kind;
        const seq = rec.haloSeq = (rec.haloSeq || 0) + 1; // 열리는 사이 해제→다시 알림이면 먼저 연 창은 버린다(안 그러면 덮어써져 링이 영구히 남음)
        openChild('halo.html', { kind }, baseOpts(HALO, HALO), (h) => {
          if (rec.dead || rec.haloSeq !== seq || rec.haloKind !== kind || !rec.alert) { try { h.close(); } catch {} return; } // 열리는 사이에 알림이 바뀜/해제
          rec.halo = h; topmost(h); h.setIgnoreMouseEvents(true);
          h.on('closed', () => { if (rec.halo === h) { rec.halo = null; rec.haloKind = null; } });
          h.on('move', () => { if (rec.halo === h) sendHaloCenter(rec); });
          const show = () => { if (!alive(h) || h.isVisible()) return; placeHalo(rec); h.showInactive(); if (alive(rec.win)) rec.win.moveTop(); };
          h.webContents.once('did-finish-load', show); setTimeout(show, 800);
        });
      }
      placeHalo(rec);
    } else {
      if (alive(rec.halo)) rec.halo.close(); rec.halo = null; rec.haloKind = null; rec.haloSeq = (rec.haloSeq || 0) + 1;
      if (!info) { rec.alertSince = 0; rec.alertForm = false; }
    }
    updateDim();
  }
  // 헤일로 창은 작업 영역(Dock·메뉴 막대 제외) 안으로 넣어 배치하고, 링 중심은 창 안 좌표로 보낸다.
  // (펫은 화면 맨 아래라 600×600 창을 발 중심에 두면 창이 Dock 아래로 삐져나가고, macOS가 창을 Dock 위로 밀어 올려 링이 펫에서 벗어났다.
  //  밀어 올리기는 setPosition 직후가 아니라 조금 뒤에 일어나므로 'move' 이벤트에서도 중심을 다시 보낸다)
  function sendHaloCenter(rec) {
    const h = rec.halo, c = rec.haloCenter; if (!alive(h) || !c) return;
    const a = h.getBounds();
    send(h, { type: 'center', x: Math.round(c.cx - a.x), y: Math.round(c.cy - a.y) });
  }
  function placeHalo(rec) {
    const h = rec.halo, c = rec.haloCenter; if (!alive(h) || !c) return;
    const b = screen.getDisplayNearestPoint({ x: Math.round(c.cx), y: Math.round(c.cy) }).workArea;
    const wx = Math.round(Math.max(b.x, Math.min(b.x + b.width - HALO, c.cx - HALO / 2)));
    const wy = Math.round(Math.max(b.y, Math.min(b.y + b.height - HALO, c.cy - HALO / 2)));
    try { h.setPosition(wx, wy); } catch {}
    sendHaloCenter(rec);
  }
  // 보고·폼 창을 열면(펫 하나를 눌러 확인하러 감) 딤을 바로 걷는다 — 나머지 알림을 다 누를 필요 없이. 그 뒤 새로 생긴 알림만 다시 22초를 센다
  let dimClearedAt = 0;
  function clearDim() { dimClearedAt = Date.now(); updateDim(); }
  function updateDim() {
    const now = Date.now();
    const escalate = settings.spotlightOn && [...pets.values()].some(r => r.alertSince && r.alertSince > dimClearedAt && !r.alertForm && now - r.alertSince > ESCALATE_MS);
    if (escalate && !alive(dimWin)) {
      const wa = workArea();
      dimWin = new BrowserWindow(baseOpts(wa.width, wa.height, { x: wa.x, y: wa.y }));
      try { dimWin.setAlwaysOnTop(true, 'screen-saver', -1); dimWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
      dimWin.setIgnoreMouseEvents(true); dimWin.loadFile(path.join(ROOT, 'dim.html'));
      dimWin.once('ready-to-show', () => { if (alive(dimWin)) dimWin.showInactive(); });
    } else if (!escalate && alive(dimWin)) { dimWin.close(); dimWin = null; }
  }

  // ── 메인펫 / 패널 ──
  function createMain() {
    mainWin = watchConsole(new BrowserWindow(baseOpts(MAIN_W, 258)), 'main'); topmost(mainWin); mainWin.setIgnoreMouseEvents(true, { forward: true });
    const wcId = mainWin.webContents.id; byWc.set(wcId, 'main');
    mainWin.loadFile(path.join(ROOT, 'main-pet.html'));
    mainWin.on('closed', () => { mainWin = null; byWc.delete(wcId); });
    return mainWin;
  }
  function ensurePanel() {
    if (alive(panelWin)) return panelWin;
    panelWin = watchConsole(new BrowserWindow(baseOpts(PANEL_W, PANEL_H, { focusable: true })), 'panel');
    topmost(panelWin); const wcId = panelWin.webContents.id; byWc.set(wcId, 'panel');
    panelWin.loadFile(path.join(ROOT, 'panel.html'));
    panelWin.on('blur', () => { if (panelWin && !panelWin.suppressBlur) hidePanel(); });
    panelWin.on('closed', () => { panelWin = null; byWc.delete(wcId); });
    return panelWin;
  }
  function positionPanel() {
    if (!alive(mainWin) || !alive(panelWin)) return;
    const b = mainWin.getBounds(), wa = workArea();
    let px = Math.round(b.x + b.width / 2 - PANEL_W / 2), py = Math.round(b.y + 40 - PANEL_H);
    px = Math.max(wa.x + 8, Math.min(wa.x + wa.width - PANEL_W - 8, px));
    if (py < wa.y + 8) py = Math.min(wa.y + wa.height - PANEL_H - 8, b.y + b.height + 8);
    panelWin.setPosition(px, py);
  }
  function showPanel() { const w = ensurePanel(); positionPanel(); w.show(); w.focus(); send(w, { type: 'shown' }); send(mainWin, { type: 'panel', open: true }); }
  function hidePanel() { if (alive(panelWin) && panelWin.isVisible()) { panelWin.hide(); send(panelWin, { type: 'hidden' }); } send(mainWin, { type: 'panel', open: false }); }
  function togglePanel() { alive(panelWin) && panelWin.isVisible() ? hidePanel() : showPanel(); }
  const say = (text, ms) => send(mainWin, { type: 'say', text, ms });
  const notify = (text) => send(mainWin, { type: 'notify', text });
  const panelSend = (ch, data) => { if (alive(panelWin)) panelWin.webContents.send(ch, data); };
  const broadcast = (ev) => { send(mainWin, ev); for (const r of pets.values()) send(r.win, ev); if (alive(panelWin)) send(panelWin, ev); };

  // ── 메뉴 창 ──
  function closeMenu() { if (alive(menuWin)) { const m = menuWin; menuWin = null; menuFor = null; try { m.close(); } catch {} } }
  let menuPick = null; // 펫이 아닌 곳(세션 창 책갈피 목록 등)에서 연 메뉴의 처리 함수
  // 펫과 무관한 메뉴(같은 모양·키 조작): 고르면 onPick(id)
  function popupMenu(items, sx, sy, { provider = 'claude', onPick } = {}) { openMenu(null, items, sx, sy, provider); menuPick = onPick || null; }
  function openMenu(petId, items, sx, sy, providerOverride) {
    closeMenu(); menuPick = null;
    const m = new BrowserWindow(baseOpts(220, 300, { focusable: true, x: sx - 14, y: sy - 10 })); // 창 안 여백(menu.html)만큼 당겨 메뉴 모서리가 커서에 오게
    topmost(m); menuWin = m; menuFor = petId; const wcId = m.webContents.id; byWc.set(wcId, 'menu');
    const rec = petId ? pets.get(petId) : null, provider = providerOverride || (rec && rec.meta && rec.meta.provider) || 'claude';
    m.loadFile(path.join(ROOT, 'menu.html'), { query: { items: JSON.stringify(items), provider } });
    m.once('ready-to-show', () => { if (alive(m)) { m.show(); m.focus(); } });
    m.on('blur', () => { if (menuWin === m) closeMenu(); });
    m.on('closed', () => { byWc.delete(wcId); if (menuWin === m) { menuWin = null; menuFor = null; } });
  }

  // ── IPC ──
  const petOf = (e) => byWc.get(e.sender.id);
  const dbg = (...a) => { if (process.env.SESSION_PETS_DEBUG) console.error('[pets]', ...a); };
  ipcMain.on('pet-ready', (e, id) => {
    const wa = workArea(); dbg('ready', id);
    if (id === 'main') { send(mainWin, { type: 'init', wa }); if (alive(mainWin)) mainWin.showInactive(); return; }
    const rec = pets.get(id); if (!rec || !alive(rec.win)) return;
    rec.ready = true;
    send(rec.win, { type: 'init', meta: rec.meta, wa, settings: { haloOn: settings.haloOn }, state: rec.initState, task: rec.initTask, taskKind: rec.initKind });
    rec.win.showInactive();
  });
  ipcMain.on('pet-move', (e, id, x, y, haloCenter) => {
    const w = id === 'main' ? mainWin : (pets.get(id) || {}).win; if (!alive(w)) return;
    try { w.setPosition(Math.round(x), Math.round(y)); } catch {}
    if (!w.__movedOnce) { w.__movedOnce = true; dbg('first move', id, Math.round(x), Math.round(y));
      if (process.env.SESSION_PETS_DEBUG) setTimeout(() => { if (alive(w)) w.webContents.capturePage().then(img => fs.writeFileSync('/tmp/petwin-' + String(id).replace(/[^a-z0-9]/gi, '_') + '.png', img.toPNG())).catch(() => {}); }, 1500); } // 디버그: 펫 창 자가 캡처
    if (id !== 'main' && haloCenter) { const rec = pets.get(id); if (rec) { rec.haloCenter = haloCenter; placeHalo(rec); } }
  });
  ipcMain.on('main-pet-resize', (e, w, h) => { if (!alive(mainWin)) return; const b = mainWin.getBounds(); mainWin.setBounds({ x: b.x, y: b.y + b.height - h, width: w, height: h }); });
  ipcMain.on('pet-alert', (e, id, info) => setAlert(id, info));
  ipcMain.on('pet-menu', (e, id, items, sx, sy) => openMenu(id, items, Math.round(sx), Math.round(sy)));
  ipcMain.on('menu-size', (e, w, h) => { if (alive(menuWin)) { const b = menuWin.getBounds(), wa = workArea(); menuWin.setBounds({ x: Math.min(b.x, wa.x + wa.width - w - 8), y: Math.min(b.y, wa.y + wa.height - h - 8), width: w, height: h }); } });
  ipcMain.on('menu-pick', (e, action) => {
    const id = menuFor, fn = menuPick; closeMenu(); menuPick = null;
    if (fn) { if (action) { try { fn(action); } catch {} } return; }
    if (!action || !id) return;
    const rec = pets.get(id); if (!rec) return;
    // 폴더 목록 메뉴('폴더로 옮기기…' 다음 단계)는 메인이 처리 — 'mvf:' 뒤가 폴더 키(빈 값 = 자동 폴더로 되돌리기)
    if (typeof action === 'string' && action.startsWith('mvf:')) { if (deps.moveFolder) deps.moveFolder(rec.meta.cwd, action.slice(4)); return; }
    send(rec.win, { type: 'menu-action', action });
  });
  // 펫 메뉴 '폴더로 옮기기…' → 같은 자리에 폴더 목록 메뉴
  ipcMain.on('pet-folder-menu', (e, id, sx, sy) => {
    const rec = pets.get(id); if (!rec || !deps.folderMenuItems || !Number.isFinite(sx) || !Number.isFinite(sy)) return;
    let items = null; try { items = deps.folderMenuItems(rec.meta.cwd); } catch {}
    if (items && items.length) openMenu(id, items, Math.round(sx), Math.round(sy));
  });
  // 패널 카드 버튼 → 해당 펫 창이 직접 처리(폼 열기·보고 보기·창 앞으로). 확인 처리(알림 해제)도 펫 창이 한다
  const PANEL_PET_ACTIONS = new Set(['open', 'report', 'focus']);
  ipcMain.on('pet-action', (e, id, action) => {
    if (action === 'hide-desktop') setDesktopHidden(id, true);
    else if (PANEL_PET_ACTIONS.has(action)) { const rec = pets.get(id); if (rec) send(rec.win, { type: 'action', action }); }
  });
  ipcMain.on('set-ignore-mouse', (e, ignore) => { const w = BrowserWindow.fromWebContents(e.sender); if (alive(w)) w.setIgnoreMouseEvents(ignore, { forward: true }); });
  ipcMain.on('toggle-panel', () => togglePanel());
  ipcMain.on('hide-panel', () => hidePanel());
  ipcMain.on('panel-event', (e, ev) => { if (ev.type === 'say') say(ev.text, ev.ms); else if (ev.type === 'notify') notify(ev.text); else if (ev.type === 'anim') send(mainWin, { type: 'anim', name: ev.name }); else if (ev.type === 'charge-preview') send(mainWin, { type: 'charge-preview' }); });
  ipcMain.on('settings-changed', (e, key, value) => {
    if (key === 'alertHalo') {
      settings.haloOn = value !== false; saveSettings();
      for (const [id, r] of pets) { if (!settings.haloOn) { if (alive(r.halo)) r.halo.close(); r.halo = null; r.haloKind = null; } else if (r.alert) setAlert(id, r.alert); }
    }
    if (key === 'alertSpotlight') { settings.spotlightOn = value !== false; saveSettings(); updateDim(); }
    broadcast({ type: 'settings', key });
  });
  // 패널 홈: 모드·현재 작업·알림(완료/입력 필요/폼)까지 실어 보낸다
  const listView = () => lastRows.filter(p => !(tracked.get(p.id) || {}).quiet && !deps.isQuiet(p)).map(p => {
    const t = tracked.get(p.id) || {}, rec = pets.get(p.id), al = rec && rec.alert;
    return { ...p, mode: t.mode || (p.provider === 'codex' ? p.state : null) || 'idle', task: t.mode === 'working' ? (t.task || null) : null, hidden: hiddenDesktop(p),
      alert: al ? (al.form ? 'form' : al.kind) : null, alertSince: (rec && rec.alertSince) || 0 };
  });
  ipcMain.handle('list-sessions-view', () => listView());
  // 세션 창에서 그 세션 보고를 봤다 → 펫의 '작업 완료' 알림 확인 처리(펫 창이 한다)
  const petAction = (id, action, extra) => { const rec = pets.get(id); if (rec) send(rec.win, { ...(extra || {}), type: 'action', action }); };
  ipcMain.handle('set-desktop-hidden', (e, id, hidden) => { setDesktopHidden(id, hidden); return true; });
  ipcMain.on('panel-dialog', (e, on) => { if (alive(panelWin)) panelWin.suppressBlur = !!on; });

  screen.on('display-metrics-changed', () => { const wa = workArea(); broadcast({ type: 'workarea', wa }); if (alive(dimWin)) dimWin.setBounds(wa); });

  let timer = null;
  // ── 이벤트 기반 감지 (발열 최적화 2026-10) ──
  // 예전: 1초마다 ps·lsof·트랜스크립트. 지금: 세션 등록·상태 파일이 바뀌면 즉시(250ms 묶음) + 5초마다 점검(CPU 폴백·Codex·누락 대비)
  const POLL_MS = 5000;
  const watchers = []; let kickTimer = null;
  const kick = () => { if (powerPaused) return; clearTimeout(kickTimer); kickTimer = setTimeout(() => poll(), 250); };
  let lightTimer = null;
  const kickLight = () => { if (powerPaused) return; clearTimeout(lightTimer); lightTimer = setTimeout(() => poll(true), 250); };
  let stopped = false;
  // 폴더가 지워지는 등으로 감시가 오류를 내면 닫고 5초 뒤 다시 건다(안 그러면 그 폴더 감시가 영영 죽는다)
  function watchDir(dir, fn) {
    if (stopped) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const w = fs.watch(dir, { persistent: false }, fn); watchers.push(w);
      w.on('error', () => { try { w.close(); } catch {} const i = watchers.indexOf(w); if (i >= 0) watchers.splice(i, 1); const t = setTimeout(() => watchDir(dir, fn), 5000); if (t.unref) t.unref(); });
    } catch {}
  }
  function watchDirs() {
    for (const dir of (deps.watchDirs || [])) watchDir(dir, kick);
    for (const dir of (deps.lightWatchDirs || [])) watchDir(dir, kickLight);
    // 폼 수신함: 바뀌면 펫들에게 바로 알림(펫마다 2초 폴링 대신)
    if (deps.formsDir) watchDir(deps.formsDir, () => { for (const r of pets.values()) send(r.win, { type: 'forms-changed' }); });
  }
  // 잠자기·화면 잠금: 모든 창의 그리기와 감지를 멈추고, 깨어나면 한 번에 갱신
  let powerPaused = false;
  function setPower(paused) {
    if (paused === powerPaused) return; powerPaused = paused;
    const ev = { type: 'power', paused };
    send(mainWin, ev); for (const r of pets.values()) { send(r.win, ev); if (alive(r.halo)) send(r.halo, ev); }
    if (!paused) poll();
  }
  try {
    const { powerMonitor } = require('electron');
    powerMonitor.on('suspend', () => setPower(true)); powerMonitor.on('lock-screen', () => setPower(true));
    // 화면 잠금 → 잠자기 → 깨어남(아직 잠금 화면)이면 resume만 오고 잠금은 그대로 → 잠긴 동안 다시 돌지 않게 실제 잠금 여부를 본다
    powerMonitor.on('resume', () => { let locked = false; try { locked = powerMonitor.getSystemIdleState(1) === 'locked'; } catch {} if (!locked) setPower(false); });
    powerMonitor.on('unlock-screen', () => setPower(false));
  } catch {}
  function start() { createMain(); poll(); timer = setInterval(() => { if (!powerPaused) poll(); }, POLL_MS); watchDirs(); }
  function stop() { stopped = true; clearInterval(timer); clearTimeout(kickTimer); clearTimeout(lightTimer); clearTimeout(doneTimer); for (const w of watchers) { try { w.close(); } catch {} } for (const id of [...pets.keys()]) removePet(id, false); closeMenu(); if (alive(dimWin)) dimWin.close(); if (alive(hostWin)) hostWin.close(); if (alive(panelWin)) panelWin.close(); if (alive(mainWin)) mainWin.close(); }
  function toggleVisible() { const vis = alive(mainWin) && mainWin.isVisible(); for (const w of [mainWin, ...[...pets.values()].map(r => r.win)]) { if (!alive(w)) continue; vis ? w.hide() : w.showInactive(); } }

  const chargePreview = () => send(mainWin, { type: 'charge-preview' });
  return { start, stop, clearDim, popupMenu, say, notify, panelSend, chargePreview, listView, petAction, get mainWin() { return mainWin; }, get panelWin() { return panelWin; }, showPanel, hidePanel, togglePanel, toggleVisible, broadcast, setAlert, pets, tracked, get settings() { return settings; } };
}

module.exports = { createPetManager, decideSessionState };
