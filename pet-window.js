/* Hoo — 세션펫 창 렌더러 (펫 하나 = 창 하나)
 * 이전엔 화면 전체를 덮는 창 하나에 모든 펫을 그렸는데(pet.js), 그 창이 스크린샷 창 선택·다른 앱 클릭을 막아
 * 펫마다 독립된 작은 투명 창으로 바꿨다(사용자 요청). 이 파일은 옛 SessionPet 클래스의 이식판:
 *  · 위치는 스크린 좌표(작업 영역 wa 기준)로 계산하고, 창 이동은 메인에 요청(petMove) — 창이 펫을 따라다닌다
 *  · 상태(작업 중/완료/입력 필요/유휴/종료)는 메인(lib/petwins.js)이 훅·트랜스크립트로 판정해 pet-event로 보낸다
 *  · 헤일로 링·우클릭 메뉴는 별도 창(메인이 관리), 이 창은 요청만 한다
 * 창 크기 280×200: .spet(72×110 = 스프라이트 90 + 이름표 20)를 하단 중앙에 두고 위 90px은 말풍선 자리.
 */
const $ = (s) => document.querySelector(s);
const W = 280, H = 200, PAD_X = 104, PAD_TOP = 90; // 창 안에서 .spet의 위치
const SPET_SIZE = 72, SPET_H = 90, SLABEL_H = 20, SPET_HH = SPET_H + SLABEL_H;
const SPET_SPEED = 1.2, GRAVITY = 1.1;
const IDLE_MIN_MS = 60000, IDLE_MAX_MS = 120000; // 산책 간격 1~2분
const MOVE_MIN_MS = 33; // 걷는 동안 창 이동은 초당 30번까지
const ID = new URLSearchParams(location.search).get('id');
let wa = { x: 0, y: 0, width: 1440, height: 900 };
let settings = { haloOn: true };

function clampX(ax) { return Math.max(wa.x, Math.min(wa.x + wa.width - SPET_SIZE, ax)); }
function groundY() { return wa.y + wa.height - SPET_HH; }

class SessionPet {
  constructor(meta) {
    Object.assign(this, { id: meta.id, provider: meta.provider, transport: meta.transport, pid: meta.pid, cwd: meta.cwd, tty: meta.tty, name: meta.name, sessionId: meta.sessionId || null });
    this.key = (this.provider === 'codex' ? 'codex:' : '') + (this.cwd || ('pid:' + this.pid));
    this.ax = clampX(wa.x + Math.random() * wa.width); this.ay = groundY(); this.vy = 0;
    this.dir = Math.random() < 0.5 ? 1 : -1;
    this.state = 'idle'; this.stateUntil = performance.now() + 1000 + Math.random() * 2000; this.targetX = null;
    this.sticky = null; this.working = false; this.workTask = null; this.workTaskKind = null;
    this.cx = 0.5; this.cy = 1; this.pendingForm = null; this.alertKind = null;
    this.lastWin = null; this.dot = null;

    const el = document.createElement('div');
    el.className = 'spet interactive anim-idle';
    el.innerHTML = '<div class="sbubble"></div><div class="swrap"><span class="sbody"><span class="sbounce"><canvas class="ssprite dot"></canvas></span></span></div><div class="session-caption"><div class="slabel"></div></div>';
    el.dataset.provider = this.provider; el.dataset.desktop = String(this.isDesktop());
    const badge = document.createElement('span'); badge.className = 'desktop-badge'; badge.innerHTML = '<span class="monitor-screen"></span>';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'desktop-close'; close.textContent = '×'; close.title = '펫 숨기기 (작업은 계속됩니다)';
    close.addEventListener('mousedown', e => e.stopPropagation()); close.addEventListener('click', e => { e.stopPropagation(); window.pet.petAction(ID, 'hide-desktop'); });
    el.append(badge, close);
    this.el = el; this.dotEl = el.querySelector('canvas.ssprite');
    this.bodyEl = el.querySelector('.sbody'); this.bubbleEl = el.querySelector('.sbubble'); this.labelEl = el.querySelector('.slabel');
    const icon = document.createElement('img'); icon.className = 'provider-icon'; icon.src = this.provider === 'codex' ? 'assets/codex.png' : 'assets/claude.png';
    this.nameEl = document.createElement('span'); this.nameEl.className = 'session-name'; this.nameEl.textContent = this.name;
    this.labelEl.append(this.nameEl); el.querySelector('.session-caption').prepend(icon);
    document.body.appendChild(el);
    this.bindPointer(); this.useDot(); this.render();
  }
  isDesktop() { return this.provider === 'codex' && this.transport === 'desktop'; }
  // 모습 = 도트 아기 부엉이(커스텀 이미지 기능은 2026-11 사용자 요청으로 제거)
  useDot() {
    this.el.classList.add('is-dot');
    if (!this.dot) this.dot = new DotSprites.DotSprite(this.dotEl, 'chick', this.provider === 'codex' ? 'codex' : 'claude', 3);
    this.dot.setTraits(this.name); // 세션 이름으로 정해지는 액세서리(같은 이름 = 같은 모습)
    this.dot.setState(this.state); this.cx = 0.5; this.cy = 1; this.render();
  }
  flash(text, ms = 2200) { this.showBubble(text); setTimeout(() => this.restoreBubble(), ms); }
  async focusWindow() {
    let r;
    try { r = this.provider === 'codex' && this.transport !== 'cli' ? await window.pet.focusAgentSession({ provider: this.provider, sessionId: this.sessionId }) : await window.pet.focusSession(this.pid, this.tty, this.cwd); }
    catch { this.flash('앞으로 못 가져왔어요 😿'); return; }
    if (r.ok) this.flash('여기예요! 👀');
    else if (r.error === 'automation') this.flash('자동화 권한이 필요해요 ⚙️');
    else if (r.error === 'accessibility') this.flash('손쉬운 사용 권한을 켜주세요 ⚙️ 설정을 열었어요 — 목록에 없으면 + 로 앱 추가');
    else if (r.error === 'nohost') this.flash('창을 찾지 못했어요 🤔');
    else this.flash('앞으로 못 가져왔어요 😿');
  }
  // 최종 보고(마지막 턴의 답변)를 문서형 창으로
  async openReport(quiet) {
    let r; try { r = await window.pet.openReport({ provider: this.provider, sessionId: this.sessionId, cwd: this.cwd, name: this.name }); } catch { r = { ok: false }; }
    if ((!r || !r.ok) && !quiet) this.flash(r && r.error === 'empty' ? '아직 보고할 내용이 없어요 🤔' : '보고를 찾지 못했어요 😿', 1800);
  }
  async openFolder() {
    if (!this.cwd) { this.flash('작업 폴더를 몰라요 🤔', 1800); return; }
    let r; try { r = await window.pet.openFolder(this.cwd); } catch { r = { ok: false }; }
    this.flash(r && r.ok ? '📁 폴더 열었어요' : '폴더를 못 열었어요 😿', 1600);
  }
  menuItems() {
    // icon = menu.html의 선 아이콘 이름(앱의 다른 창과 같은 모양)
    const items = [{ id: 'report', icon: 'doc', label: '최종 보고 보기' }, { id: 'focus', icon: 'window', label: '창 앞으로 가져오기' }, { id: 'folder', icon: 'folder', label: 'Finder에서 작업 폴더 열기' }];
    if (this.provider === 'codex' || this.isDesktop()) items.push({ sep: true });
    if (this.provider === 'codex') items.push({ id: 'form-mode', icon: 'form', label: '폼 모드 켜기/끄기' });
    if (this.isDesktop()) items.push({ id: 'hide-desktop', icon: 'eye-off', label: '펫 숨기기 (작업 유지)' });
    if (this.cwd) items.push({ sep: true }, { id: 'move-folder', icon: 'folder-move', label: '폴더로 옮기기…' }); // 세션 창 목록의 프로젝트 폴더
    return items;
  }
  openMenu(x, y) { this._menuAt = { x, y }; window.pet.petMenu(ID, this.menuItems(), x, y); }
  async menuAction(action) {
    if (action === 'report') this.openReport();
    else if (action === 'focus') this.focusWindow();
    else if (action === 'folder') this.openFolder();
    else if (action === 'form-mode') { const r = await window.pet.codexFormMode(this.sessionId); this.flash(!r.ok ? ('오류: ' + r.error) : r.on ? '📋 폼 모드 ON (다음 메시지부터)' : '폼 모드 OFF', 2500); }
    else if (action === 'hide-desktop') window.pet.petAction(ID, 'hide-desktop');
    else if (action === 'move-folder' && this._menuAt) window.pet.folderMenu(ID, this._menuAt.x, this._menuAt.y); // 메뉴를 연 자리에 폴더 목록
  }

  bindPointer() {
    const el = this.el;
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this._down = { x: e.screenX, y: e.screenY }; this._grab = { x: e.screenX - this.ax, y: e.screenY - this.ay }; this._moved = false; this._dragging = true;
      clearTimeout(this._holdTimer);
      if (this.isDesktop()) this._holdTimer = setTimeout(() => { if (!this._dragging || this._moved) return; this._dragging = false; document.body.classList.add('pet-editing'); wakeLoop(); }, 600);
    });
    document.addEventListener('mousemove', (e) => {
      if (!this._dragging) return;
      if (!this._moved && Math.hypot(e.screenX - this._down.x, e.screenY - this._down.y) > 6) { clearTimeout(this._holdTimer); this._moved = true; el.classList.add('grabbing'); this.enter('drag', 0); }
      if (this._moved) { this.ax = e.screenX - this._grab.x; this.ay = e.screenY - this._grab.y; this.render(); }
    });
    document.addEventListener('mouseup', () => {
      if (!this._dragging) return;
      clearTimeout(this._holdTimer); this._dragging = false; el.classList.remove('grabbing');
      if (this._moved) { this.ax = clampX(this.ax); this.vy = 0; if (this.ay < groundY()) this.enter('fall', 0); else { this.ay = groundY(); this.landRestore(); } this.render(); }
      else this.onClick();
    });
    el.addEventListener('dblclick', () => { clearTimeout(this._clickTimer); this.focusWindow(); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.openMenu(e.screenX, e.screenY); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { document.body.classList.remove('pet-editing'); wakeLoop(); } });
  }

  setAnim(a) { for (const n of [...this.el.classList]) if (n.startsWith('anim-')) this.el.classList.remove(n); this.el.classList.add('anim-' + a); }
  enter(state, dur) {
    this.state = state; this.stateUntil = performance.now() + (dur || 0); wakeLoop();
    this.setAnim(['walk', 'work', 'done', 'wait', 'drag', 'fall'].includes(state) ? state : 'idle');
    if (this.dot) this.dot.setState(state);
  }
  landRestore() { const back = this.sticky === 'form' ? 'wait' : this.sticky === 'done' ? 'done' : this.sticky === 'wait' ? 'wait' : this.working ? 'work' : 'idle'; this.enter(back, back === 'idle' ? 1500 : 0); }
  setName(n) { if (this.dot) this.dot.setTraits(n); if (n && n !== this.name) { this.name = n; this.nameEl.textContent = n; } }
  // 말풍선은 창(280×200) 위쪽 여유 ~78px 안에 들어가야 한다 → 안쪽 span에서 줄 수 제한(.sbtext, 3줄/큰 말풍선 2줄) 후 …
  showBubble(text, big = false) { this.bubbleEl.textContent = ''; const t = document.createElement('span'); t.className = 'sbtext'; t.textContent = text; this.bubbleEl.appendChild(t); this.bubbleEl.classList.toggle('big', big); this.bubbleEl.classList.remove('show'); void this.bubbleEl.offsetWidth; this.bubbleEl.classList.add('show'); }
  hideBubble() { this.bubbleEl.classList.remove('show'); }
  restoreBubble() {
    if (this.state === 'bye') return;
    if (this.sticky === 'form') this.showBubble('📋 입력이 필요해요! (클릭)', true);
    else if (this.sticky === 'done') this.showBubble('🎉 작업 완료! (클릭)', true);
    else if (this.sticky === 'wait') this.showBubble('🙋 입력 필요!', true);
    else if (this.working) this.showBubble(this.workBubbleText());
    else this.hideBubble();
  }
  async checkForms() {
    if (this.state === 'bye' || !this.sessionId) return;
    let forms = []; try { forms = await window.pet.listForms(this.sessionId, this.provider); } catch { return; }
    const f = forms && forms[0];
    if (f) {
      if (!this.pendingForm || this.pendingForm.id !== f.id || this.sticky !== 'form') {
        this.pendingForm = f; this.sticky = 'form'; this.working = false;
        if (!this.inAir()) this.enter('wait', 0);
        this.showBubble('📋 입력이 필요해요! (클릭)', true); this.setAlert('wait');
      }
    } else if (this.pendingForm) { this.pendingForm = null; if (this.sticky === 'form') this.goIdle(); }
  }
  workBubbleText() {
    let t = this.workTask ? String(this.workTask).replace(/\s+/g, ' ').trim() : '';
    // 폼 응답이 프롬프트로 들어오면 전문 대신 '📋 폼 응답 반영: 첫 항목 제목'
    if (this.workTaskKind === 'prompt' && /^아래는 사용자가 입력 폼에 채워 보낸 응답입니다/.test(t)) {
      const m = t.match(/■\s*([^■→]+?)(?:\s+제안:|\s+→|■|$)/); return '📋 폼 응답 반영' + (m ? ': ' + m[1].trim() : '');
    }
    if (this.workTaskKind === 'prompt' && /^사용자가 이 입력 폼을 검토한 뒤 '작업 취소'/.test(t)) return '📋 작업 취소 전달됨';
    return (this.workTaskKind === 'prompt' ? '>_' : '🏃') + ' ' + (t || '작업 중…');
  }
  inAir() { return this.state === 'drag' || this.state === 'fall'; }
  setAlert(kind) {
    this.el.classList.add('alerting'); this.el.classList.toggle('alert-done', kind === 'done'); this.el.classList.toggle('alert-wait', kind !== 'done');
    this.alertKind = kind; window.pet.petAlert(ID, { kind, form: !!this.pendingForm, cx: Math.round(this.ax + SPET_SIZE / 2), cy: Math.round(this.ay + 60) });
  }
  clearAlert() { this.el.classList.remove('alerting', 'alert-done', 'alert-wait'); if (this.alertKind) { this.alertKind = null; window.pet.petAlert(ID, null); } }
  setWorking(task, kind) { if (this.state === 'bye') return; this.sticky = null; this.working = true; this.workTask = task || null; this.workTaskKind = kind || null; this.clearAlert(); if (!this.inAir()) this.enter('work', 0); this.showBubble(this.workBubbleText()); }
  setDone() { if (this.state === 'bye' || this.pendingForm) return; this.sticky = 'done'; this.working = false; if (!this.inAir()) this.enter('done', 0); this.showBubble('🎉 작업 완료! (클릭)', true); this.setAlert('done'); }
  setWaiting() { if (this.state === 'bye' || this.pendingForm) return; this.sticky = 'wait'; this.working = false; if (!this.inAir()) this.enter('wait', 0); this.showBubble('🙋 입력 필요!', true); this.setAlert('wait'); }
  goIdle() { if (this.state === 'bye') return; this.sticky = null; this.working = false; this.clearAlert(); this.hideBubble(); if (!this.inAir()) this.enter('idle', 800); }
  onClick() {
    if (this.state === 'bye') return;
    if (this.pendingForm) { window.pet.openForm(this.pendingForm.id); return; }
    // 보고 창은 폼 모드 세션만(설정 '폼 모드' 연동). 폼 모드 끈 세션은 예전처럼 알림 확인만
    const report = (quiet) => window.pet.formModeOn({ provider: this.provider, sessionId: this.sessionId, cwd: this.cwd }).then(on => { if (on) this.openReport(quiet); }).catch(() => {});
    // 완료 알림 클릭 = 확인 처리 + 최종 보고 창
    if (this.sticky === 'done') { report(false); this.goIdle(); return; }
    // 입력 대기(권한 승인·질문)는 클릭으로 끄지 않는다 — 세션이 실제로 다시 움직이거나(승인·거절) 끝날 때만 꺼진다(2026-11 실측:
    // 더블클릭의 첫 클릭이 알림을 지워, 승인 전까지 펫이 조용했다). 한 번 클릭 = 터미널 창 앞으로(더블클릭과 겹치지 않게 잠깐 기다림)
    if (this.sticky === 'wait') { clearTimeout(this._clickTimer); this._clickTimer = setTimeout(() => this.focusWindow(), 280); return; }
    if (this.sticky) { this.goIdle(); return; }
    // 그 밖의 한 번 클릭(쉬는 중·작업 중, 2026-10 사용자 요청) = 보고할 답변이 있으면 세션 창. 없으면 조용히 넘어간다.
    // 더블클릭(터미널 창 앞으로)과 겹치지 않게 잠깐 기다렸다가 연다
    clearTimeout(this._clickTimer);
    this._clickTimer = setTimeout(() => report(true), 280);
  }
  farewell() { clearTimeout(this._clickTimer); this._dragging = false; this.sticky = null; this.working = false; this.clearAlert(); this.enter('bye', 0); this.showBubble('👋 안녕~'); this.render(); }

  update(dt, now) {
    if (this.isDesktop() && document.body.classList.contains('pet-editing') && !['drag', 'fall', 'bye'].includes(this.state)) { this.render(); return; }
    if (this.state === 'drag') { this.render(); return; }
    if (this.state === 'bye') { this.ay = groundY(); this.render(); return; }
    if (this.state === 'fall') {
      this.vy += GRAVITY * dt; this.ay += this.vy * dt;
      if (this.ay >= groundY()) { this.ay = groundY(); this.vy = 0; this.landRestore(); }
      this.render(); return;
    }
    if (this.state === 'walk') {
      const dx = this.targetX - this.ax; this.dir = dx >= 0 ? 1 : -1; this.ax += this.dir * SPET_SPEED * dt;
      if (Math.abs(dx) < SPET_SPEED * 2) { this.ax = this.targetX; this.enter('idle', IDLE_MIN_MS + Math.random() * (IDLE_MAX_MS - IDLE_MIN_MS)); }
    } else if (this.state === 'idle' && now > this.stateUntil) {
      // 쉬는 펫: 1~2분에 한 번 80~240px만 짧게 산책(사용자 선택, 발열 최적화). 걷기 = 창 이동이라 가장 비싸다
      const step = (80 + Math.random() * 160) * (Math.random() < 0.5 ? -1 : 1);
      this.targetX = clampX(this.ax + step); if (Math.abs(this.targetX - this.ax) < 20) this.targetX = clampX(this.ax - step);
      this.enter('walk', 0);
    }
    this.ay = groundY(); this.render();
  }
  render(force) {
    const facing = this.dir === 1 ? 1 : -1;
    this.dotEl.style.transform = `scaleX(${facing})`;
    const ox = facing === -1 ? (1 - this.cx) : this.cx;
    this.bodyEl.style.transformOrigin = (ox * 100).toFixed(2) + '% ' + (this.cy * 100).toFixed(2) + '%';
    // 창 이동 (변했을 때만)
    const wx = Math.round(this.ax - PAD_X), wy = Math.round(this.ay - PAD_TOP);
    if (!this.lastWin || this.lastWin.x !== wx || this.lastWin.y !== wy) {
      const nowMs = performance.now();
      if (!force && this.state === 'walk' && this.lastMoveAt && nowMs - this.lastMoveAt < MOVE_MIN_MS) return;
      this.lastMoveAt = nowMs;
      this.lastWin = { x: wx, y: wy };
      window.pet.petMove(ID, wx, wy, this.alertKind ? { cx: Math.round(this.ax + SPET_SIZE / 2), cy: Math.round(this.ay + 60) } : null);
    }
  }
}

let spet = null; // ⚠️ 'pet'은 preload(window.pet)와 이름이 겹쳐 SyntaxError — 다른 이름 사용
window.pet.onPetEvent((ev) => {
  if (ev.type === 'init') {
    wa = ev.wa; settings = Object.assign(settings, ev.settings || {});
    spet = new SessionPet(ev.meta);
    if (spet.state === 'idle') spet.stateUntil = performance.now() + 5000 + Math.random() * 55000; // 첫 산책은 5~60초 뒤
    spet.render(true); wakeLoop(); spet.checkForms(); // 루프가 상시 돌지 않으므로 첫 위치는 직접 옮긴다
    if (ev.state === 'working') spet.setWorking(ev.task, ev.taskKind); else if (ev.state === 'waiting') spet.setWaiting();
    return;
  }
  if (!spet) return;
  if (ev.type === 'action') { // 패널 홈 카드 버튼
    if (ev.action === 'open') { if (spet.pendingForm || spet.sticky) spet.onClick(); else spet.openReport(); }
    else if (ev.action === 'report') { spet.openReport(); if (spet.sticky === 'done') spet.goIdle(); }
    else if (ev.action === 'focus') spet.focusWindow(); // 입력 대기 알림은 끄지 않는다(세션이 움직이면 꺼짐)
    else if (ev.action === 'ack') { if (spet.sticky === 'done') spet.goIdle(); } // 세션 창에서 보고를 봄
    else if (ev.action === 'menu' && Number.isFinite(ev.x) && Number.isFinite(ev.y)) spet.openMenu(ev.x, ev.y); // 세션 창 목록 우클릭
    return;
  }
  if (ev.type === 'workarea') { wa = ev.wa; spet.ax = clampX(spet.ax); if (!spet.inAir()) spet.ay = groundY(); spet.render(); }
  else if (ev.type === 'meta') { const { name, ...rest } = ev.meta; Object.assign(spet, rest); spet.setName(name); spet.el.dataset.desktop = String(spet.isDesktop()); } // 이름은 setName이 바꾼다(먼저 덮으면 이름표가 안 바뀜)
  else if (ev.type === 'working') spet.setWorking(ev.task, ev.taskKind);
  else if (ev.type === 'done') spet.setDone();
  else if (ev.type === 'waiting') spet.setWaiting();
  else if (ev.type === 'idle') spet.goIdle();
  else if (ev.type === 'farewell') spet.farewell();
  else if (ev.type === 'menu-action') spet.menuAction(ev.action);
  else if (ev.type === 'settings') { settings = Object.assign(settings, ev.settings || {}); }
  else if (ev.type === 'power') setPowerPaused(ev.paused);
  else if (ev.type === 'forms-changed') spet.checkForms();
});

// 마우스 통과: 펫(.interactive) 위에서만 마우스를 받는다 — 투명한 나머지 영역은 아래 앱으로 통과
let ignoring = true;
document.addEventListener('mousemove', (e) => {
  if (spet && spet._dragging) return; // init 전엔 spet이 null
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const should = !(el && el.closest('.interactive'));
  if (should !== ignoring) { ignoring = should; window.pet.setIgnoreMouse(should); }
});

// ── 필요할 때만 도는 루프 (발열 최적화 2026-10) ──
// 예전: 펫 창마다 초당 60번 계속 계산. 지금: 걷기·낙하·드래그·작별·편집 중에만 rAF, 쉬는 동안엔 다음 행동 시각에 타이머 하나.
// 도트 그림은 sprites.js 자체 시계가 그린다. 잠자기·화면 잠금 땐 전부 멈춤(power 이벤트).
let lastT = performance.now(), rafOn = false, idleTimer = null, powerPaused = false;
const MOVING = new Set(['walk', 'fall', 'drag', 'bye']);
function needsFrames() { return !!spet && (MOVING.has(spet.state) || document.body.classList.contains('pet-editing')); }
function loop(t) {
  if (powerPaused || !spet) { rafOn = false; return; }
  const dt = Math.min((t - lastT) / 16.67, 3); lastT = t;
  spet.update(dt, t);
  if (needsFrames()) requestAnimationFrame(loop);
  else { rafOn = false; spet.render(true); scheduleIdle(); }
}
function wakeLoop() {
  if (powerPaused || !spet) return;
  clearTimeout(idleTimer); idleTimer = null;
  if (needsFrames()) { if (!rafOn) { rafOn = true; lastT = performance.now(); requestAnimationFrame(loop); } }
  else scheduleIdle();
}
function scheduleIdle() {
  clearTimeout(idleTimer); idleTimer = null;
  if (powerPaused || !spet || spet.state !== 'idle') return; // 작업 중·완료·입력 필요는 이벤트로만 바뀐다 → 타이머 불필요
  const ms = Math.max(200, spet.stateUntil - performance.now());
  idleTimer = setTimeout(() => { idleTimer = null; if (!spet) return; spet.update(1, performance.now()); wakeLoop(); }, ms);
}
function setPowerPaused(p) {
  powerPaused = !!p; document.body.classList.toggle('power-paused', powerPaused);
  DotSprites.DotSprite.setPaused(powerPaused);
  if (powerPaused) { clearTimeout(idleTimer); idleTimer = null; } else wakeLoop();
}
// 폼: 폼 폴더가 바뀌면 메인이 'forms-changed'로 알려 준다. 15초 점검은 Codex 프로젝트 폴더 폼 등 알림이 없는 경우 대비
setInterval(() => { if (spet && !powerPaused) spet.checkForms(); }, 15000);
window.pet.petReady(ID);
