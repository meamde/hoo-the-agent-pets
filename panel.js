/* Hoo — 패널 창 렌더러 (홈·잡담·명령·사용량·설정, 2026-10 시안 B: 머리말 + 홈 카드 + 아래 탭바).
 * 펫 상태 판정은 메인(lib/petwins.js)이 하므로 홈은 메인이 실어주는 mode·task·alert를 그대로 표시한다.
 * 카드 버튼(폼 열기·보고 보기·창 보기)은 petAction으로 그 펫 창에 부탁한다(알림 확인 처리도 펫 창이 함).
 * 메인펫 말풍선·몸짓은 panelEvent로 메인에 부탁하고, 설정 변경은 localStorage(창 간 공유) + settingsChanged 브로드캐스트. */
const $ = (s) => document.querySelector(s);
const svg = (id, cls) => { const n = 'http://www.w3.org/2000/svg'; const e = document.createElementNS(n, 'svg'); e.setAttribute('class', 'ic' + (cls ? ' ' + cls : '')); const u = document.createElementNS(n, 'use'); u.setAttribute('href', '#' + id); e.appendChild(u); return e; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let selectedProvider = localStorage.getItem('selectedProvider') === 'codex' ? 'codex' : 'claude';
const providerSeg = $('#provider-seg');
function paintProvider() {
  document.body.dataset.provider = selectedProvider;
  providerSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.provider === selectedProvider));
}
function setProvider(v) {
  v = v === 'codex' ? 'codex' : 'claude'; if (v === selectedProvider) return;
  selectedProvider = v; localStorage.setItem('selectedProvider', v); paintProvider();
  chatSessionId = localStorage.getItem('chatSessionId:' + v) || (v === 'claude' ? localStorage.getItem('chatSessionId') : null);
  chatLog.textContent = ''; refreshUsage(true); window.pet.settingsChanged('selectedProvider');
}
providerSeg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => setProvider(b.dataset.provider)));
paintProvider();
const say = (text, ms) => window.pet.panelEvent({ type: 'say', text, ms });
const notify = (text) => window.pet.panelEvent({ type: 'notify', text });
const petAnim = (name) => window.pet.panelEvent({ type: 'anim', name });

$('#panel-close').addEventListener('click', () => window.pet.hidePanel());
function showTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-body').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'home') refreshProcs();
  if (name === 'usage') refreshUsage(true);
}
document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => showTab(tab.dataset.tab)));

// ── 툴팁 ──
const tooltipEl = $('#tooltip');
document.addEventListener('mousemove', (e) => {
  const tipEl = e.target.closest && e.target.closest('[data-tip]');
  if (tipEl && tipEl.dataset.tip) {
    tooltipEl.textContent = tipEl.dataset.tip; tooltipEl.classList.add('show');
    const w = tooltipEl.offsetWidth, h = tooltipEl.offsetHeight; let px = e.clientX + 12, py = e.clientY + 16;
    if (px + w > window.innerWidth - 6) px = window.innerWidth - w - 6; if (py + h > window.innerHeight - 6) py = e.clientY - h - 8;
    tooltipEl.style.left = Math.max(6, px) + 'px'; tooltipEl.style.top = Math.max(6, py) + 'px';
  } else tooltipEl.classList.remove('show');
}, true);

// ── 사용량 탭 ──
function usageColor(pct) { return pct >= 90 ? '#e0453a' : pct >= 75 ? '#f5a623' : pct >= 50 ? '#e6c229' : '#57c060'; }
function gaugeHtml(name, u) {
  if (!u) return '';
  const c = usageColor(u.pct); const wrap = document.createElement('div'); wrap.className = 'ugauge';
  const top = document.createElement('div'); top.className = 'ugauge-top';
  const nm = document.createElement('span'); nm.className = 'ugauge-name'; nm.textContent = name;
  const pc = document.createElement('span'); pc.className = 'ugauge-pct'; pc.style.color = c; pc.textContent = u.pct + '%';
  top.append(nm, pc);
  const track = document.createElement('div'); track.className = 'ugauge-track'; const fill = document.createElement('div'); fill.className = 'ugauge-fill'; fill.style.width = Math.min(100, u.pct) + '%'; fill.style.background = c; track.appendChild(fill);
  const rs = document.createElement('div'); rs.className = 'ugauge-reset'; rs.textContent = 'resets ' + u.resets;
  wrap.append(top, track, rs); return wrap;
}
function renderUsageTab(body, u) {
  body.textContent = '';
  if (!u) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = '사용량을 불러오지 못했어요'; body.appendChild(e); return; }
  if (u.windows) { for (const w of u.windows) body.appendChild(gaugeHtml(w.minutes === 10080 ? w.name.replace(/168시간|168h/g, '주간') : w.name, w)); return; }
  const s = gaugeHtml('현재 세션 (5시간)', u.session); if (s) body.appendChild(s);
  for (const w of (u.weeks || [])) { const g = gaugeHtml(/all models/i.test(w.model) ? '이번 주 (전체)' : '이번 주 (' + w.model + ')', w); if (g) body.appendChild(g); }
  for (const sp of (u.spans || [])) { const blk = document.createElement('div'); blk.className = 'ublock'; const h = document.createElement('h4'); h.textContent = sp.span === '24h' ? '최근 24시간' : '최근 7일'; const big = document.createElement('div'); big.className = 'big'; big.textContent = `${sp.requests} 요청 · ${sp.sessions} 세션`; blk.append(h, big); body.appendChild(blk); }
}
let usageSeq = 0;
async function refreshUsage(force) {
  const provider = selectedProvider, seq = ++usageSeq;
  $('#usage-caption').textContent = (provider === 'codex' ? 'Codex' : 'Claude') + ' 구독 사용량';
  let u = null; try { u = await window.pet.getUsage(force, provider); } catch {}
  if (seq !== usageSeq) return;
  renderUsageTab($('#usage-body'), u); lastUsage = u; renderUsageMini(u);
  window.pet.settingsChanged('usage'); // 메인펫 HP바도 갱신
}
$('#refresh-usage').addEventListener('click', () => refreshUsage(true));
$('#charge-preview').addEventListener('click', () => window.pet.panelEvent({ type: 'charge-preview' }));

// ── 홈: 사용량 요약 + 확인 필요 / 진행 중 / 쉬는 중 세션 카드 ──
let procs = [], sendRowOpen = false, openCard = null, lastUsage = null;
function procName(p) { if (p.sessionName) return p.sessionName; if (p.cwd) return p.cwd.split('/').filter(Boolean).pop(); return 'PID ' + p.pid; }
function isDesktopPet(p) { return p.provider === 'codex' && p.transport === 'desktop'; }
function ago(ms) { if (!ms) return ''; const m = Math.floor((Date.now() - ms) / 60000); return m < 1 ? '방금' : m < 60 ? m + '분' : Math.floor(m / 60) + '시간'; }
// 카드 종류: form(폼 대기) · done(완료 미확인) · wait(입력 필요) · busy(작업 중) · idle
function kindOf(p) { if (p.alert === 'form') return 'form'; if (p.alert === 'done') return 'done'; if (p.alert === 'wait' || p.mode === 'waiting') return 'wait'; return p.mode === 'working' ? 'busy' : 'idle'; }
const KIND = {
  form: { icon: 'i-form', sub: '입력 폼이 기다려요', btn: '폼 열기', action: 'open', cls: 'warn' },
  done: { icon: 'i-check', sub: '작업을 마쳤어요', btn: '보고 보기', action: 'open', cls: '' },
  wait: { icon: 'i-hand', sub: '입력이 필요해요', btn: '창 보기', action: 'focus', cls: 'warn' },
  busy: { icon: 'i-run', sub: '작업 중…' },
  idle: { icon: 'i-moon', sub: '쉬는 중' },
};
async function refreshProcs() {
  try { procs = await window.pet.listSessionsView(); } catch { return; }
  renderProcs();
}
let lastSig = '';
function renderProcs() {
  // 내용이 그대로면 다시 그리지 않는다(회전 아이콘 애니메이션이 매번 처음부터 다시 시작되며 합성하던 것)
  const sig = JSON.stringify([openCard, procs.map(p => [p.id, p.mode, p.task, p.alert, p.hidden, p.sessionName, p.cwd, ago(p.alertSince)])]);
  if (sig === lastSig && !sendRowOpen) return; lastSig = sig;
  const need = procs.filter(p => ['form', 'done', 'wait'].includes(kindOf(p)));
  const badge = $('#home-badge'); badge.hidden = !need.length; badge.textContent = need.length;
  $('#head-sub').textContent = !procs.length ? '실행 중인 세션이 없어요' : `세션 ${procs.length}개 · ` + (need.length ? `확인할 게 ${need.length}개 있어요` : '모두 순조로워요');
  if (sendRowOpen) return;
  const list = $('#home-list'); list.textContent = '';
  if (!procs.length) { list.appendChild(el('div', 'empty', '실행 중인 Claude·Codex 세션이 없어요')); return; }
  const groups = [['확인 필요', need], ['진행 중', procs.filter(p => kindOf(p) === 'busy')], ['쉬는 중', procs.filter(p => kindOf(p) === 'idle')]];
  for (const [title, rows] of groups) {
    if (!rows.length) continue;
    list.appendChild(el('div', 'sec', title));
    for (const p of rows) list.appendChild(card(p));
  }
}
function card(p) {
  const kind = kindOf(p), k = KIND[kind], cwd = p.cwd || '', short = cwd.replace(/^\/Users\/[^/]+/, '~');
  const wrap = el('div', 'card proc'); wrap.dataset.id = p.id;
  const main = el('div', 'card-main');
  const tile = el('div', 'tile ' + kind); tile.appendChild(svg(k.icon)); main.appendChild(tile);
  const text = el('div', 'c-text');
  const name = el('div', 'c-name', procName(p)); if (cwd) name.dataset.tip = short;
  if (p.provider === 'codex') name.appendChild(el('span', 'chip', 'Codex'));
  const sub = kind === 'busy' && p.task ? p.task : kind === 'idle' && p.hidden ? '펫 숨김 · 쉬는 중' : k.sub;
  text.append(name, el('div', 'c-sub', sub)); main.appendChild(text);
  if (k.btn) {
    const b = el('button', 'btn small ' + k.cls, k.btn);
    b.addEventListener('click', (e) => { e.stopPropagation(); window.pet.petAction(p.id, k.action); setTimeout(refreshProcs, 300); });
    main.appendChild(b);
  } else if (p.alertSince) main.appendChild(el('span', 'c-age', ago(p.alertSince)));
  main.addEventListener('click', () => { openCard = openCard === p.id ? null : p.id; renderProcs(); });
  wrap.appendChild(main);
  if (openCard === p.id) wrap.appendChild(moreRow(p, wrap, short, cwd));
  return wrap;
}
// 카드를 누르면 펼쳐지는 작업들
function moreRow(p, wrap, short, cwd) {
  const more = el('div', 'card-more');
  const add = (label, fn, cls) => { const b = el('button', 'btn small ' + (cls || 'ghost'), label); b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); more.appendChild(b); };
  add('창 보기', () => window.pet.petAction(p.id, 'focus'));
  add('최종 보고', () => window.pet.petAction(p.id, 'report'));
  if (cwd) add('메시지', () => openSendRow(wrap, p, procName(p), cwd));
  if (isDesktopPet(p)) add(p.hidden ? '펫 표시' : '펫 숨기기', async () => { await window.pet.setDesktopHidden(p.id, !p.hidden); refreshProcs(); });
  const stop = p.provider === 'codex' && p.transport !== 'cli';
  add(stop ? '중단' : '종료', async () => {
    if (!confirm(stop ? `${procName(p)} 작업을 중단할까요?` : `PID ${p.pid} (${short}) 프로세스를 종료할까요?`)) return;
    const r = await window.pet.interruptSession({ provider: p.provider, sessionId: p.sessionId, pid: p.pid }); if (!r.ok) alert('종료 실패: ' + r.error); setTimeout(refreshProcs, 400);
  }, 'ghost danger');
  return more;
}
function openSendRow(wrap, p, name, cwd) {
  if (sendRowOpen) return; sendRowOpen = true;
  const row = el('div', 'send-row');
  const input = document.createElement('input'); input.type = 'text'; input.placeholder = `${name}에 보낼 메시지 (Enter 전송, Esc 닫기)`;
  const btn = el('button', 'btn small primary', '보내기');
  const close = () => { sendRowOpen = false; row.remove(); renderProcs(); };
  const doSend = async () => {
    const text = input.value.trim(); if (!text) return; btn.disabled = true; btn.textContent = '전송 중…';
    const r = await window.pet.sendToSession(cwd, p.sessionId || null, text, p.provider);
    if (r.ok) { notify(`📨 ${r.name || name} — 메시지 전송`); close(); } else { btn.disabled = false; btn.textContent = '보내기'; alert(r.error); }
  };
  btn.addEventListener('click', doSend);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) doSend(); else if (e.key === 'Escape') close(); });
  row.append(input, btn); wrap.appendChild(row); input.focus();
}
// 홈 위 사용량 요약 두 칸 (누르면 사용량 탭)
function renderUsageMini(u) {
  const box = $('#usage-mini'); box.textContent = '';
  const cells = !u ? [] : u.windows ? u.windows.slice(0, 2).map(w => ({ l: w.minutes === 10080 ? '주간' : w.minutes === 300 ? '5시간' : w.name, w }))
    : [{ l: '5시간', w: u.session }, { l: '주간', w: (u.weeks || []).find(x => /all models/i.test(x.model)) || (u.weeks || [])[0] }];
  const name = selectedProvider === 'codex' ? 'Codex' : 'Claude';
  for (const c of cells) {
    const d = el('div', 'umini'); d.addEventListener('click', () => showTab('usage'));
    const v = el('div', 'v'); v.append(el('b', null, c.w ? c.w.pct + '%' : '–'), el('span', null, c.w && c.w.resets ? c.w.resets : ''));
    const bar = el('div', 'bar'), fill = document.createElement('i'); fill.style.width = (c.w ? Math.min(100, c.w.pct) : 0) + '%'; bar.appendChild(fill);
    d.append(el('div', 'l', name + ' ' + c.l), v, bar); box.appendChild(d);
  }
  box.hidden = !cells.length;
}
// 홈 갱신은 패널이 보일 때만(최적화 2026-10: 예전엔 숨긴 뒤에도 1.5초마다 목록을 새로 그렸다 — 창이 backgroundThrottling:false라 타이머가 안 멈춤)
let panelVisible = true;
setInterval(() => { if (panelVisible && document.querySelector('.tab-body[data-tab="home"]').classList.contains('active')) refreshProcs(); }, 1500);

// ── 명령 실행 ──
const sessions = new Map();
async function runPrompt() {
  const prompt = $('#prompt-input').value.trim(); if (!prompt) return;
  const cwd = $('#cwd-input').value.trim() || undefined; const id = crypto.randomUUID();
  const el = document.createElement('div'); el.className = 'session';
  const head = document.createElement('div'); head.className = 's-head';
  const status = document.createElement('span'); status.className = 's-status'; status.textContent = '실행 중';
  const promptEl = document.createElement('span'); promptEl.className = 's-prompt'; promptEl.title = prompt; promptEl.textContent = prompt;
  const stopBtn = document.createElement('button'); stopBtn.className = 'btn ghost small'; stopBtn.textContent = '중단'; stopBtn.addEventListener('click', () => window.pet.stopRun(id));
  head.append(status, promptEl, stopBtn); const pre = document.createElement('pre'); el.append(head, pre); $('#sessions').prepend(el);
  sessions.set(id, { el, pre, prompt, done: false }); $('#prompt-input').value = '';
  const r = await (selectedProvider === 'codex' ? window.pet.runCodex : window.pet.runClaude)({ id, prompt, cwd });
  if (!r.ok) { finishSession(id, -1, r.error); return; }
  notify(`🏃 "${taskLabel(prompt)}" — 작업 시작`);
}
function taskLabel(prompt) { const one = prompt.replace(/\s+/g, ' ').trim(); return one.length > 24 ? one.slice(0, 24) + '…' : one; }
function finishSession(id, code, error) {
  const s = sessions.get(id); if (!s) return; s.done = true;
  const st = s.el.querySelector('.s-status'); st.textContent = code === 0 ? '완료' : '실패'; st.style.color = code === 0 ? 'var(--done)' : 'var(--danger)'; const stopBtn = s.el.querySelector('button'); if (stopBtn) stopBtn.remove();
  if (error) { const span = document.createElement('span'); span.className = 'err'; span.textContent = '\n' + error; s.pre.appendChild(span); }
  notify(code === 0 ? `✅ "${taskLabel(s.prompt)}" — 작업 완료` : `❌ "${taskLabel(s.prompt)}" — 작업 실패`);
}
window.pet.onRunOutput(({ id, chunk, stderr }) => { const s = sessions.get(id); if (!s) return; if (stderr) { const span = document.createElement('span'); span.className = 'err'; span.textContent = chunk; s.pre.appendChild(span); } else s.pre.appendChild(document.createTextNode(chunk)); s.pre.scrollTop = s.pre.scrollHeight; });
window.pet.onRunDone(({ id, code, error }) => finishSession(id, code, error));
$('#run-btn').addEventListener('click', runPrompt);
$('#prompt-input').addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') runPrompt(); });

// ── 잡담 ──
let chatSessionId = localStorage.getItem('chatSessionId:' + selectedProvider) || (selectedProvider === 'claude' ? localStorage.getItem('chatSessionId') : null);
let chatBusy = false; const chatLog = $('#chat-log'), chatInput = $('#chat-input');
function addMsg(cls, text) { const first = chatLog.querySelector('.empty'); if (first) first.remove(); const div = document.createElement('div'); div.className = 'msg ' + cls; div.textContent = text; chatLog.appendChild(div); chatLog.scrollTop = chatLog.scrollHeight; return div; }
async function sendChat() {
  const message = chatInput.value.trim(); if (!message || chatBusy) return;
  chatBusy = true; chatInput.value = ''; addMsg('me', message); const thinking = addMsg('pet thinking', '생각 중…'); petAnim('work');
  const chatProvider = selectedProvider; providerSeg.classList.add('locked');
  let r; try { r = await (chatProvider === 'codex' ? window.pet.chatCodex : window.pet.chatClaude)({ message, sessionId: chatSessionId }); } catch (e) { r = { ok: false, error: e.message }; }
  providerSeg.classList.remove('locked'); thinking.remove(); chatBusy = false; petAnim('idle');
  if (!r.ok) {
    if (chatSessionId) { chatSessionId = null; localStorage.removeItem('chatSessionId:' + selectedProvider); if (selectedProvider === 'claude') localStorage.removeItem('chatSessionId'); chatInput.value = message; addMsg('pet error', '이전 대화를 못 찾았어요. 다시 한 번 보내주세요!'); }
    else addMsg('pet error', '앗, 오류가 났어요: ' + (r.error || '알 수 없음'));
    return;
  }
  if (r.sessionId) { chatSessionId = r.sessionId; localStorage.setItem('chatSessionId:' + selectedProvider, chatSessionId); }
  addMsg('pet', r.reply); if (r.reply.length <= 80) say(r.reply, 4000);
}
$('#chat-send').addEventListener('click', sendChat);
chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) sendChat(); });
$('#chat-reset').addEventListener('click', () => { chatSessionId = null; localStorage.removeItem('chatSessionId:' + selectedProvider); if (selectedProvider === 'claude') localStorage.removeItem('chatSessionId'); chatLog.textContent = ''; chatLog.appendChild(el('div', 'empty', '새 대화를 시작해요')); });

// ── 설정 ──
const sizeSlider = $('#size-slider'), sizeLabel = $('#size-label'); const size0 = Number(localStorage.getItem('petSize')) || 128;
sizeSlider.value = size0; sizeLabel.textContent = size0 + 'px';
sizeSlider.addEventListener('input', () => { sizeLabel.textContent = sizeSlider.value + 'px'; localStorage.setItem('petSize', sizeSlider.value); window.pet.settingsChanged('petSize'); });
const haloCheck = $('#alert-halo'); haloCheck.checked = localStorage.getItem('alertHalo') !== '0';
haloCheck.addEventListener('change', () => { localStorage.setItem('alertHalo', haloCheck.checked ? '1' : '0'); window.pet.settingsChanged('alertHalo', haloCheck.checked); });
const formDefCheck = $('#form-default');
if (formDefCheck && window.pet.formDefault) {
  window.pet.formDefault().then(r => { if (r && r.ok) formDefCheck.checked = r.on; }).catch(() => {});
  formDefCheck.addEventListener('change', async () => { const r = await window.pet.formDefault(formDefCheck.checked).catch(() => null); if (r && r.ok) formDefCheck.checked = r.on; });
}
const spotCheck = $('#alert-spotlight'); spotCheck.checked = localStorage.getItem('alertSpotlight') !== '0';
spotCheck.addEventListener('change', () => { localStorage.setItem('alertSpotlight', spotCheck.checked ? '1' : '0'); window.pet.settingsChanged('alertSpotlight', spotCheck.checked); });
$('#quit-btn').addEventListener('click', () => window.pet.quit());
// 업데이트 (2026-12): [업데이트 확인] → 새 버전이면 [지금 설치] → 받는 동안 막대·남은 시간, 다운로드 중에만 [취소]
const updEl = { title: $('#upd-title'), sub: $('#upd-sub'), btn: $('#upd-btn'), prog: $('#upd-prog'), bar: document.querySelector('#upd-prog .upd-bar'), fill: $('#upd-fill'), left: $('#upd-left'), right: $('#upd-right'), notes: $('#upd-notes') };
let updSt = null, updRate = null; // updRate = { t, got } 다운로드 시작 기준점(남은 시간 계산)
const mb = (n) => (n / 1048576).toFixed(1);
const agoText = (ts) => { if (!ts) return ''; const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? '방금' : m < 60 ? m + '분 전' : Math.round(m / 60) + '시간 전'; };
function renderUpdate(st) {
  if (!st || !updEl.btn) return; updSt = st;
  const L = st.latest || {}, cur = 'Hoo ' + (st.current || '');
  let title = cur, sub = st.checkedAt ? '마지막 확인: ' + agoText(st.checkedAt) : '앱 시작 때와 6시간마다 확인해요', tone = '', btn = '업데이트 확인', primary = false, busy = false, dis = false, phase = -1;
  if (st.state === 'checking') { sub = '새 버전을 찾는 중…'; btn = '확인 중'; busy = dis = true; }
  else if (st.state === 'latest') { sub = '최신 버전이에요'; tone = 'ok'; }
  else if (st.state === 'available') { title = '새 버전 Hoo ' + L.version; sub = '지금 ' + st.current + (L.size ? ' · ' + mb(L.size) + 'MB' : ''); tone = 'warn'; btn = '지금 설치'; primary = true; }
  else if (st.state === 'downloading') { title = 'Hoo ' + L.version + ' 받는 중'; sub = '앱은 그대로 쓰셔도 돼요'; btn = '취소'; phase = 0; }
  else if (st.state === 'verifying') { title = 'Hoo ' + L.version + ' 확인 중'; sub = '번들 식별자 · 버전 · 서명 검사'; btn = null; phase = 1; }
  else if (st.state === 'restarting') { title = '설치 준비 끝'; sub = '곧 앱이 다시 시작돼요'; tone = 'ok'; btn = null; phase = 2; }
  else if (st.state === 'error') { title = '업데이트하지 못했어요'; sub = st.error || ''; tone = 'bad'; btn = st.latest ? '다시 시도' : '업데이트 확인'; primary = !!st.latest; }
  updEl.title.textContent = title; updEl.sub.textContent = sub; updEl.sub.className = tone;
  updEl.btn.hidden = !btn; if (btn) updEl.btn.textContent = btn;
  updEl.btn.classList.toggle('primary', primary); updEl.btn.classList.toggle('busy', busy); updEl.btn.disabled = dis;
  updEl.prog.hidden = phase < 0;
  if (phase >= 0) {
    const pct = st.state === 'downloading' ? (st.total ? Math.floor(st.got * 100 / st.total) : 0) : 100;
    updEl.bar.classList.toggle('ind', st.state === 'verifying' || (st.state === 'downloading' && !st.total));
    updEl.bar.classList.toggle('full', st.state === 'restarting');
    updEl.fill.style.width = pct + '%';
    if (st.state === 'downloading') {
      if (!updRate || st.got < updRate.got) updRate = { t: Date.now(), got: st.got };
      const sec = (Date.now() - updRate.t) / 1000, rate = sec > 1 ? (st.got - updRate.got) / sec : 0;
      const left = rate > 0 && st.total ? Math.max(1, Math.round((st.total - st.got) / rate)) : null;
      updEl.left.textContent = mb(st.got || 0) + (st.total ? ' / ' + mb(st.total) : '') + 'MB';
      updEl.right.textContent = (st.total ? pct + '%' : '') + (left ? ' · 약 ' + (left >= 60 ? Math.ceil(left / 60) + '분' : left + '초') + ' 남음' : '');
    } else { updRate = null; updEl.left.textContent = st.state === 'verifying' ? '잠깐이면 돼요' : '완료'; updEl.right.textContent = st.state === 'verifying' ? '' : '100%'; }
    updEl.prog.querySelectorAll('.upd-phases span').forEach((s) => { const p = +s.dataset.p; s.className = p < phase || st.state === 'restarting' ? 'done' : p === phase ? 'now' : ''; });
  }
  const notes = st.state === 'available' && Array.isArray(L.notes) ? L.notes : [];
  updEl.notes.hidden = !notes.length; updEl.notes.textContent = '';
  for (const n of notes) updEl.notes.appendChild(el('li', null, n));
}
if (updEl.btn && window.pet.updateStatus) {
  window.pet.updateStatus().then(renderUpdate).catch(() => {});
  updEl.btn.addEventListener('click', async () => {
    const s = (updSt && updSt.state) || 'idle';
    if (s === 'available' || (s === 'error' && updSt.latest)) window.pet.installUpdate();
    else if (s === 'downloading') window.pet.cancelUpdate();
    else { const r = await window.pet.checkUpdate().catch(() => null); if (r) renderUpdate(r); }
  });
  window.pet.onPetEvent((ev) => { if (ev.type === 'update-status') renderUpdate(ev.status); if (ev.type === 'shown' && updSt) renderUpdate(updSt); });
}
window.pet.getHome().then((home) => { $('#cwd-input').value = home; });
// 메인이 '펫 우클릭으로 provider 전환' 등을 브로드캐스트하면 반영
window.pet.onPetEvent((ev) => { if (ev.type === 'settings' && ev.key === 'selectedProvider') { const v = localStorage.getItem('selectedProvider') === 'codex' ? 'codex' : 'claude'; if (v !== selectedProvider) setProvider(v); } if (ev.type === 'hidden') panelVisible = false; if (ev.type === 'shown') { panelVisible = true; lastSig = ''; refreshProcs(); const active = document.querySelector('.tab-body.active'); (active?.querySelector('input[type=text], textarea') || $('#chat-input')).focus(); } });
refreshProcs(); refreshUsage(false);
