'use strict';
/* 세션 창 — 입력 폼과 최종 보고를 한 창에서 (2026-10, 사용자 요청: "폼과 최종답변 창도 하나로 합쳐서 세션목록으로")
 *  · 창 하나 = 바탕 뷰(session-nav.html: 왼쪽 세션 목록 + 위 탭) + 오른쪽 내용 뷰 둘(폼 = form-preload, 보고 = report-preload) 중 하나.
 *    폼·보고 화면은 예전 창의 HTML을 그대로 싣는다(렌더·CSP·preload 그대로).
 *  · 목록 순서: 답할 폼 → 확인 필요(완료) → 진행 중 → 쉬는 중. 폼이 있는 세션은 폼 탭이 먼저.
 *  · 폼을 보내면 그 세션으로 가고(기존 submit-form), 다음 폼으로 넘어간다. 남은 폼이 없으면 그 세션의 보고로(창은 닫지 않음, 사용자 결정).
 *  · 보고 탭의 추가 명령은 지금 고른 세션으로 간다.
 */
const path = require('path');
const { quickItems, memoTitle } = require('./notes');

const NAV_W = 272, TAB_H = 64; // session-nav.html의 #side 너비·#top 높이와 같게
const MEMO_W = 330; // 메모 칸 너비(session-nav.html #memo와 같게) — 열면 내용 뷰가 그만큼 비켜 준다
const RANK_LABEL = ['답할 폼', '확인 필요', '작업 중', '최근 보고', '보고 없음'];

// 살아있는 세션 행 + 세션별 폼 → 목록 항목(정렬됨). 폼만 남고 세션이 꺼진 경우도 한 줄(답하면 백그라운드로 이어감)
// 순서: 답할 폼 → 확인 필요(완료 확인 전·입력 대기) → 작업 중 → 보고가 있는 세션(마지막 답변이 최근인 순) → 보고 없이 쉬는 세션(접힘)
//  (2026-11 사용자 요청: 일하는 세션이 쉬는 세션 아래로 묻히지 않게 작업 중·입력 대기·확인 대기를 맨 위로)
// reportInfo(item) → { has, tsMs } (마지막 턴 답변이 있는지, 그 시각)
function buildItems(sessions, forms, reportInfo = () => ({ has: false, tsMs: 0 })) {
  const keyOf = (provider, sid, id) => (provider || 'claude') + ':' + (sid || id);
  const byKey = new Map();
  for (const s of sessions || []) {
    const key = keyOf(s.provider, s.sessionId, s.id);
    if (byKey.has(key)) continue;
    byKey.set(key, { key, petId: s.id, provider: s.provider || 'claude', sessionId: s.sessionId || null, cwd: s.cwd || '', name: s.sessionName || s.name || (s.cwd ? path.basename(s.cwd) : '세션'),
      mode: s.mode || 'idle', task: s.task || null, alert: s.alert || null, alertSince: s.alertSince || 0, forms: [], live: true, hidden: !!s.hidden });
  }
  for (const f of forms || []) {
    const key = keyOf(f.provider, f.sessionId, f.id);
    let it = byKey.get(key);
    if (!it) { it = { key, petId: null, provider: f.provider || 'claude', sessionId: f.sessionId || null, cwd: f.cwd || '', name: f.sessionName || (f.cwd ? path.basename(f.cwd) : '세션'), mode: 'idle', alert: null, alertSince: 0, forms: [], live: false }; byKey.set(key, it); }
    it.forms.push({ id: f.id, title: f.title || f.id, mtimeMs: f.mtimeMs || 0 });
  }
  // '펫 숨기기'한 세션은 목록에서도 뺀다 — 답할 폼이 남아 있을 때만 보인다(새 턴·입력 대기면 펫 관리자가 숨김을 풀어 다시 나타남)
  const items = [...byKey.values()].filter(it => !it.hidden || it.forms.length);
  for (const it of items) {
    it.forms.sort((a, b) => a.mtimeMs - b.mtimeMs); // 먼저 온 폼부터
    let rep = { has: false, tsMs: 0 }; try { rep = reportInfo(it) || rep; } catch {}
    const needsYou = it.alert === 'done' || it.alert === 'wait' || it.mode === 'waiting';
    it.rank = it.forms.length ? 0 : needsYou ? 1 : it.mode === 'working' ? 2 : rep.has ? 3 : 4;
    it.group = RANK_LABEL[it.rank];
    // 폼·확인 필요는 기다린 시각, 작업 중·보고는 마지막 답변 시각(작업 중인데 답변이 아직 없으면 지금)
    it.at = it.forms.length ? it.forms[0].mtimeMs : it.rank === 1 ? (it.alertSince || rep.tsMs || Date.now()) : (rep.tsMs || (it.rank === 2 ? Date.now() : 0));
  }
  // 폼·확인 필요는 오래 기다린 것부터, 작업 중·보고는 최근 것부터, 보고 없음은 이름순
  return items.sort((a, b) => a.rank - b.rank || (a.rank <= 1 ? a.at - b.at : a.rank <= 3 ? b.at - a.at : a.name.localeCompare(b.name)));
}

function createSessionWindow({ BrowserWindow, WebContentsView, screen, shell, dirname, deps }) {
  let win = null, nav = null, formView = null, reportView = null;
  let items = [], sel = null, lastSig = '', timer = null, lastSent = null;
  // 프로젝트 폴더(lib/folders.js) · 확인하러 고른 급한 세션(보는 동안 '지금 볼 것'에 남김 — 사용자 요청 '방금 보고 들어와 확인 중일 땐 폴더로 옮기지 말고')
  let folders = [], hold = null;
  let memoFocus = null; // { root, id } — 다음 화면 갱신 때 고를 메모
  let memoOpen = false; // 오른쪽 메모 칸(작업 폴더별 메모, 2026-11 사용자 요청)
  // 목록에 없는 세션으로 연 보고(방금 끝남 등) — refresh가 목록을 새로 만들어도 남게 따로 들고 있다
  const extra = new Map();
  let typingNow = false; // 보고 화면이 알려 준 '입력칸에 커서·보내는 중'
  // 보낸 뒤 답을 기다리는 세션(key → { since, prompt }) · 지금 보이는 보고의 답변 시각 · 보고 화면에 마지막으로 보낸 진행 상태
  const pend = new Map(); let shownTs = null, shownAsk = null, lastStatus = '';
  // 보낸 글을 초안에서 지울 세션 — 보낼 때 그 화면에 없었으면 다음에 그 세션 보고를 그릴 때 지운다(pend와 따로: 답이 먼저 와 pend가 풀려도 남게)
  const clearDraftKeys = new Set();
  const busy = (it) => it.mode === 'working' || it.mode === 'waiting';
  const live = (it) => { try { return deps.liveTurn ? deps.liveTurn(it) : null; } catch { return null; } }; // 진행 중인 마지막 턴 { askMs, steps }
  const info = (it) => { try { return (deps.reportInfo && deps.reportInfo(it)) || { has: false, tsMs: 0 }; } catch { return { has: false, tsMs: 0 }; } };
  const alive = (w) => w && !w.isDestroyed();
  // 화면이 그려지기 전 바탕색(다크 모드에서 흰 번쩍임 방지) — 페이지 CSS와 같은 색
  const nativeBg = () => { try { return deps.dark && deps.dark() ? '#1c1b1a' : '#ffffff'; } catch { return '#ffffff'; } };
  const viewAlive = (v) => v && v.webContents && !v.webContents.isDestroyed();

  function lockLinks(wc) {
    wc.on('will-navigate', (e, url) => { if (/^file:/.test(url)) return; e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); });
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  }
  function layout() {
    if (!alive(win)) return;
    const [w, h] = win.getContentSize();
    nav.setBounds({ x: 0, y: 0, width: w, height: h });
    const r = { x: NAV_W, y: TAB_H, width: Math.max(0, w - NAV_W - (memoOpen ? MEMO_W : 0)), height: Math.max(0, h - TAB_H) };
    if (viewAlive(formView)) formView.setBounds(r);
    if (viewAlive(reportView)) reportView.setBounds(r);
  }
  function ensure() {
    if (alive(win)) return;
    let wa = { width: 1400, height: 1000 }; try { wa = screen.getPrimaryDisplay().workArea; } catch {}
    win = new BrowserWindow({ width: Math.min(1400, wa.width - 60), height: Math.min(1000, wa.height - 40), minWidth: 820, minHeight: 480, center: true,
      title: 'Hoo — 세션', backgroundColor: nativeBg(), show: false });
    nav = new WebContentsView({ webPreferences: { preload: path.join(dirname, 'nav-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    formView = new WebContentsView({ webPreferences: { preload: path.join(dirname, 'form-preload.js'), contextIsolation: true, nodeIntegration: false } });
    reportView = new WebContentsView({ webPreferences: { preload: path.join(dirname, 'report-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    for (const v of [nav, formView, reportView]) { v.setBackgroundColor(nativeBg()); win.contentView.addChildView(v); }
    lockLinks(nav.webContents); lockLinks(formView.webContents); lockLinks(reportView.webContents);
    formView.setVisible(false); reportView.setVisible(false);
    nav.webContents.loadFile(path.join(dirname, 'session-nav.html'));
    nav.webContents.on('did-finish-load', () => { lastSig = ''; push(); });
    win.on('resize', layout);
    win.on('closed', () => {
      // WebContentsView의 화면은 창이 닫혀도 저절로 없어지지 않는다 → 닫을 때마다 렌더러 셋이 남지 않게 직접 닫는다
      for (const v of [nav, formView, reportView]) { try { if (viewAlive(v)) v.webContents.close(); } catch {} }
      win = nav = formView = reportView = null; sel = null; lastSig = ''; extra.clear(); clearInterval(timer); timer = null;
    });
    layout();
    // 폼이 생기거나 다른 곳(펫)에서 답해 사라지는 것, 세션 상태 변화를 따라간다 — 창이 열려 있을 때만
    timer = setInterval(() => { if (alive(win) && win.isVisible()) refresh(); }, 2000);
    if (timer.unref) timer.unref();
  }
  function refresh() {
    const prev = sel && items.find(it => it.key === sel.key);
    try { items = buildItems(deps.sessions(), deps.forms(), deps.reportInfo); } catch { items = []; }
    for (const [k, x] of extra) { if (items.some(it => it.key === k)) extra.delete(k); else if (sel && sel.key === k) items.push(x); else extra.delete(k); }
    regroup();
    // 보던 보고의 세션이 목록에서 빠졌다 — 나중에 sessionId가 생겨 key가 바뀐 거면 새 key로 옮기고, 꺼진 거면 그 줄을 '꺼짐'으로 남긴다
    if (sel && sel.kind === 'report' && prev && !items.some(it => it.key === sel.key)) {
      const moved = prev.petId && items.find(it => it.petId === prev.petId);
      if (moved) {
        if (pend.has(sel.key)) { pend.set(moved.key, pend.get(sel.key)); pend.delete(sel.key); }
        if (clearDraftKeys.delete(sel.key)) clearDraftKeys.add(moved.key);
        sel = { ...sel, key: moved.key };
      } else {
        const x = { ...prev, petId: null, mode: 'idle', task: null, alert: null, forms: [], live: false };
        items.push(x); extra.set(x.key, x); pend.delete(x.key);
      }
    }
    // 보던 폼이 사라졌으면(답함) 같은 세션의 다음 폼 → 그 세션 보고 → (꺼진 세션이라 목록에서 빠졌으면) 다른 폼 → 빈 화면
    if (sel && sel.kind === 'form' && !items.some(it => it.forms.some(f => f.id === sel.formId))) {
      const it = items.find(x => x.key === sel.key);
      if (it && it.forms.length) select({ key: it.key, kind: 'form', formId: it.forms[0].id });
      else if (it) select({ key: it.key, kind: 'report' });
      else leave();
    }
    // 보낸 뒤 답이 왔는지(2026-10 사용자 요청): 새 폼이 생겼거나, 일을 마쳤고 보낸 뒤의 답변이 있으면 끝
    for (const [key, p] of pend) {
      const it = items.find(x => x.key === key);
      // 세션이 사라졌거나, 살아 있어도 보낸 글이 끝내 턴이 되지 않으면(대기열에 남는 등) 30분 뒤 기다림을 접는다
      const age = Date.now() - p.since;
      if (!it) { if (age > 3600000) pend.delete(key); continue; }
      if (age > 1800000 && !busy(it)) { pend.delete(key); if (sel && sel.key === key && sel.kind === 'report') select({ key, kind: 'report' }); continue; }
      const newForm = it.forms.find(f => f.mtimeMs > p.since - 2000);
      const answered = !busy(it) && info(it).tsMs > p.since;
      if (!newForm && !answered) continue;
      pend.delete(key);
      // 보고를 보는 중일 때만 넘긴다 — 같은 세션의 다른 폼을 채우는 중이면 그대로 둔다
      if (sel && sel.key === key && sel.kind === 'report') { if (newForm) select({ key, kind: 'form', formId: newForm.id }); else select({ key, kind: 'report' }); }
    }
    // 보고를 보는 중 그 세션이 스스로 새 답을 냈으면 다시 불러온다(입력 중인 글은 초안으로 남음)
    if (sel && sel.kind === 'report' && !pend.has(sel.key)) {
      const it = items.find(x => x.key === sel.key);
      // 입력칸에 커서가 있으면(적는 중·보내는 중) 다시 불러오지 않고 미룬다 — 포커스가 빠지면 다음 점검 때 불러옴
      const typing = typingNow && viewAlive(reportView) && reportView.webContents.isFocused();
      if (it && !busy(it) && !typing) { const t = info(it).tsMs || 0; if (shownTs != null && t && t !== shownTs) select({ key: it.key, kind: 'report' }); }
      // 일하는 중 새 요청이 시작됐는데(터미널에서 친 것 등) 화면은 이전 턴이면 다시 불러와 그 턴에 줄을 쌓는다
      else if (it && busy(it) && !typing && shownTs != null) { const lt = live(it); if (lt && lt.askMs && shownAsk && lt.askMs > shownAsk) select({ key: it.key, kind: 'report' }); }
    }
    sendStatus();
    push();
  }
  function push() {
    if (!viewAlive(nav)) return;
    const N = deps.notes, rootOf = (it) => it.root || it.cwd || '';
    const data = { items: items.map((it) => { const { key, name, provider, cwd, mode, task, alert, forms, group, rank, at, live, folder } = it; return { key, name, provider, cwd: deps.tilde(cwd), mode, task, alert, forms, group, rank, at, live, folder, memo: !!(N && N.memo(rootOf(it))) }; }), sel, folders, hold: sel && hold === sel.key ? hold : null };
    // 고른 세션의 책갈피 목록·메모(작업 폴더 기준)
    const cur = sel && items.find(x => x.key === sel.key);
    if (N && cur) {
      data.marks = N.marks(cur.key).length; const root = rootOf(cur);
      data.memo = { open: memoOpen, root, list: N.memos(root).map(m => ({ id: m.id, text: m.text, at: m.at, title: memoTitle(m.text), quick: quickItems(m.text) })), focus: memoFocus && memoFocus.root === root ? memoFocus.id : null };
    } else data.memo = { open: memoOpen, root: '', list: [] };
    const sig = JSON.stringify(data); if (sig === lastSig) return; lastSig = sig;
    memoFocus = null; // 한 번만 전한다(보고 화면에서 '새 메모로 추가'한 메모를 고르게)
    nav.webContents.send('nav-data', data);
  }
  // 볼 것이 없어졌다(꺼진 세션의 마지막 폼을 보냄 등) → 남은 폼이 있으면 거기로, 없으면 빈 화면
  function leave() {
    const next = items.find(it => it.forms.length);
    if (next) { select({ key: next.key, kind: 'form', formId: next.forms[0].id }); return; }
    sel = null; if (viewAlive(formView)) show(null); lastSig = ''; push();
  }
  function show(kind) {
    formView.setVisible(kind === 'form'); reportView.setVisible(kind === 'report');
  }
  function select(next) {
    ensure();
    const it = items.find(x => x.key === next.key); if (!it) return false;
    if (next.kind === 'form' && !it.forms.some(f => f.id === next.formId)) next = it.forms.length ? { key: it.key, kind: 'form', formId: it.forms[0].id } : { key: it.key, kind: 'report' };
    if (!sel || sel.key !== it.key || hold !== it.key) hold = it.rank <= 2 ? it.key : null; // 급한 세션을 골랐으면 보는 동안 그 자리에
    sel = { key: it.key, kind: next.kind, formId: next.kind === 'form' ? next.formId : null };
    if (sel.kind === 'form') {
      const r = deps.formHtml(sel.formId);
      if (!r.ok) { sel = { key: it.key, kind: 'report', formId: null }; return select(sel); }
      formView.webContents.loadFile(r.htmlPath); show('form');
      win.setTitle((r.title || '입력 폼') + ' — ' + it.name);
    } else {
      const p = pend.get(it.key);
      // 보내는 사이 다른 화면으로 옮겨 성공 응답을 못 받았으면 초안이 남아 있다 → 그 세션을 처음 다시 그릴 때 한 번 지운다
      const clear = clearDraftKeys.delete(it.key) || !!next.clearDraft;
      typingNow = false;
      const goTs = Number.isFinite(next.goTs) ? next.goTs : null; // 책갈피 목록에서 고른 턴
      const N = deps.notes, saved = goTs && N ? N.get(it.key, goTs) : null;
      const r = deps.reportHtml({ provider: it.provider, sessionId: it.sessionId, cwd: it.cwd, name: it.name, pending: p ? p.prompt : null, pendingSince: p ? p.since : null, draftKey: it.key, clearDraft: clear,
        marks: N ? N.marks(it.key).map(b => b.ts) : [], gotoTs: p ? null : goTs, gotoSaved: saved && { prompt: saved.prompt, text: saved.text } });
      shownTs = p ? null : (r.tsMs || info(it).tsMs || 0); shownAsk = p ? null : (r.askMs || null); lastStatus = '';
      reportView.webContents.loadFile(r.htmlPath); show('report');
      // 불러오는 사이 보낸 진행 상태는 아직 듣는 쪽이 없어 사라진다 → 다 불러온 뒤 '같은 내용'이어도 다시 보낸다
      reportView.webContents.once('did-finish-load', () => { lastStatus = ''; sendStatus(); });
      win.setTitle('최종 보고 — ' + it.name);
      if (it.alert === 'done' && it.petId) deps.ackPet(it.petId); // 보고를 봤으면 그 펫의 '작업 완료' 알림도 확인한 것으로
    }
    lastSig = ''; push();
    return true;
  }
  function openWith(target) {
    ensure(); refresh();
    let ok = false;
    if (target.formId) {
      const it = items.find(x => x.forms.some(f => f.id === target.formId));
      if (it) ok = select({ key: it.key, kind: 'form', formId: target.formId });
    } else if (target.report) {
      const t = target.report;
      const it = items.find(x => (t.sessionId && x.sessionId === t.sessionId) || (!t.sessionId && x.cwd === t.cwd && x.provider === (t.provider || 'claude')));
      if (it) ok = select({ key: it.key, kind: 'report' });
      else { // 목록에 없는 세션(방금 끝남 등) — 한 줄로 끼워 넣는다
        const key = (t.provider || 'claude') + ':' + (t.sessionId || t.cwd);
        const x = { key, petId: null, provider: t.provider || 'claude', sessionId: t.sessionId || null, cwd: t.cwd || '', name: t.name || '세션', mode: 'idle', alert: null, forms: [], rank: 4, group: RANK_LABEL[4], at: 0, live: false };
        items.push(x); extra.set(key, x);
        ok = select({ key, kind: 'report' });
      }
    }
    if (!ok) return { ok: false, error: 'notfound' };
    win.show(); win.focus();
    return { ok: true };
  }
  // 보고 화면 위 '작업 중 · 지금 하는 일' (바뀔 때만 보냄)
  function sendStatus() {
    if (!viewAlive(reportView) || !sel || sel.kind !== 'report') return;
    const it = items.find(x => x.key === sel.key); if (!it) return;
    const st = { busy: busy(it) || pend.has(it.key), started: busy(it), waiting: it.mode === 'waiting', task: it.task || null }; // started=세션이 실제로 일을 시작함
    // 진행 중인 턴의 중간 과정 줄(2026-11) — 보낸 직후면 보낸 뒤에 시작한 턴만(아직 이전 턴이 마지막이면 줄 없음)
    // 이미 끝난 턴(대화 압축처럼 턴 밖에서 바쁜 동안)은 줄을 안 보낸다 → 화면은 답변을 그대로 두고 아래 로딩 줄만
    if (st.busy) { const lt = live(it), p = pend.get(it.key); if (lt && !lt.ended && (!p || (lt.askMs && lt.askMs >= p.since - 5000))) { st.askMs = lt.askMs; st.steps = lt.steps; } }
    const sig = JSON.stringify(st); if (sig === lastStatus) return; lastStatus = sig;
    reportView.webContents.send('report-status', st);
  }
  // 보고 탭에서 추가 명령을 보냈다 → 요청을 그 글로 바꾸고 '기다리는 중'으로 다시 그림, 답이 오면 refresh가 넘긴다
  // key = 보내기 시작할 때의 대상(그사이 다른 세션을 골랐으면 그 화면은 건드리지 않는다)
  function markSent(key, text) {
    if (!key) return; pend.set(key, { since: Date.now(), prompt: String(text || '') });
    clearDraftKeys.add(key); // 보낸 글은 초안에서 지운다(지금 보고 있으면 바로, 아니면 다음에 그릴 때)
    if (sel && sel.key === key && sel.kind === 'report') select({ key, kind: 'report' });
  }
  // 지금 보고 있는 세션(보고 탭 추가 명령의 대상)
  function current() { const it = sel && items.find(x => x.key === sel.key); return it ? { key: it.key, provider: it.provider, sessionId: it.sessionId, cwd: it.cwd, name: it.name } : null; }
  // 폼 전송이 끝났다(성공). 폼 화면이 1.2초 뒤 닫기를 부르면 다음 폼으로 넘어간다
  // since = 보내기 시작한 시각(헤드리스는 턴이 끝난 뒤에야 성공이 오므로, 그때를 기준으로 하면 답변이 '보내기 전'으로 보인다)
  function formSent(id, since = Date.now()) {
    const it = items.find(x => x.forms.some(f => f.id === id));
    lastSent = { id, at: Date.now(), key: it ? it.key : (sel && sel.key) }; // 그 세션은 답을 기다리는 중 → 보고로 넘어가면 '기다리는 중', 답이 오면 갱신
    if (it) { const f = it.forms.find(x => x.id === id); pend.set(it.key, { since, prompt: '📋 폼 응답 — ' + (f ? f.title : '입력 폼') }); }
  }
  // opts.auto = 보낸 뒤 폼 화면이 스스로 부른 것(id = 그 폼). 사용자의 [닫기]는 늘 창을 닫는다
  function closeFromForm(opts = {}) {
    if (!alive(win)) return;
    // 읽기 전용으로 띄운 '보낸 폼'의 [최종 보고로 돌아가기] — 보던 보고로(보던 턴은 화면이 sessionStorage로 되살림)
    if (opts.back) { if (sel && sel.kind === 'answered') select({ key: sel.key, kind: 'report' }); return; }
    if (opts.auto) {
      // 그사이 다른 화면으로 옮겼거나(숨은 폼 화면의 타이머) 다른 폼의 성공이면 건드리지 않는다
      if (!sel || sel.kind !== 'form' || sel.formId !== opts.id || !lastSent || lastSent.id !== opts.id || Date.now() - lastSent.at >= 15000) return;
      const sentId = lastSent.id, sentKey = lastSent.key; lastSent = null;
      refresh();
      const next = items.find(it => it.forms.some(f => f.id !== sentId));
      if (next) { const f = next.forms.find(x => x.id !== sentId); select({ key: next.key, kind: 'form', formId: f.id }); return; }
      // 남은 폼이 없어도 창은 닫지 않는다(2026-10 사용자 요청 '자동닫기 하지 말고') → 방금 답한 세션의 보고로
      if (sentKey && items.some(x => x.key === sentKey)) { select({ key: sentKey, kind: 'report' }); return; }
      leave(); return;
    }
    win.close();
  }
  // 보고 요청 칸 '보낸 폼 보기'(2026-11 사용자 요청): 답한 폼을 읽기 전용으로 폼 자리에. 목록·머리줄은 그 세션 그대로
  function viewAnswered(htmlPath, title) {
    if (!alive(win) || !sel || !viewAlive(formView)) return;
    const it = items.find(x => x.key === sel.key);
    sel = { key: sel.key, kind: 'answered', formId: null };
    formView.webContents.loadFile(htmlPath); show('form');
    win.setTitle('보낸 폼 — ' + (title || '') + (it ? ' — ' + it.name : ''));
    lastSig = ''; push();
  }
  function setTyping(sender, on) { if (viewAlive(reportView) && sender === reportView.webContents) typingNow = !!on; }
  function close() { if (alive(win)) win.close(); }
  function formContents(id) { return viewAlive(formView) && sel && sel.kind === 'form' && sel.formId === id ? formView.webContents : null; }
  function focusCurrent() { if (sel) focusKey(sel.key); }
  function focusKey(key) { const it = items.find(x => x.key === key); if (it && it.petId) deps.focusPet(it.petId); }
  // ── 프로젝트 폴더 ──
  function regroup() { if (!deps.folders) { folders = []; return; } try { folders = deps.folders.group(items).folders; } catch { folders = []; } }
  // 목록(nav)에서 온 폴더 조작. sessKey는 세션 줄의 키 → 그 세션의 저장소 루트로 기억
  function folderOp(op) {
    const F = deps.folders; if (!F || !op || typeof op !== 'object') return null;
    const rootOfKey = (k) => { const it = items.find(x => x.key === k); return it && it.root; };
    let out = null;
    if (op.type === 'move') F.move(rootOfKey(op.sessKey), typeof op.folder === 'string' && op.folder ? op.folder : null);
    else if (op.type === 'create') { out = F.create(op.name); if (out && op.sessKey) F.move(rootOfKey(op.sessKey), out); }
    else if (op.type === 'rename') F.rename(op.folder, op.name);
    else if (op.type === 'remove') F.remove(op.folder);
    else if (op.type === 'order') F.setOrder(op.keys);
    regroup(); lastSig = ''; push();
    return out;
  }
  // 펫 우클릭 '폴더로 옮기기…' — 창이 닫혀 있어도 쓴다(그때그때 목록을 만들어 묶음)
  function folderChoices(cwd) {
    const F = deps.folders; if (!F || !cwd) return null;
    let list = []; try { list = buildItems(deps.sessions(), deps.forms(), deps.reportInfo); } catch {}
    const g = F.group(list); const root = F.rootOf(cwd);
    const mine = g.items.find(x => x.root === root);
    return { folders: g.folders, current: mine ? mine.folder : null, root };
  }
  function moveCwd(cwd, key) { const F = deps.folders; if (!F || !cwd) return; F.move(F.rootOf(cwd), key || null); if (alive(win)) { regroup(); lastSig = ''; push(); } }
  function menuKey(key, x, y) { const it = items.find(x => x.key === key); if (it && it.petId && deps.menuPet) deps.menuPet(it.petId, x, y); }
  // ── 책갈피 · 메모 ──
  function notesChanged() { lastSig = ''; push(); }
  // 책갈피 목록에서 고른 턴 → 그 세션 보고에서 그 턴으로(폼을 보고 있었어도)
  function gotoBookmark(key, ts) { if (!Number.isFinite(ts) || !items.some(x => x.key === key)) return; select({ key, kind: 'report', goTs: ts }); if (alive(win)) win.focus(); }
  function setMemoOpen(on) { memoOpen = !!on; layout(); lastSig = ''; push(); }
  // 화면에 보낸 메모 키(작업 폴더)로만 저장 — 그 사이 다른 세션을 골라도 쓰던 폴더에 저장된다
  function saveMemo(root, id, text) { if (!deps.notes || typeof root !== 'string' || !root || typeof id !== 'string' || typeof text !== 'string') return; deps.notes.saveMemo(root, id, text); notesChanged(); }
  function deleteMemo(root, id) { if (!deps.notes || typeof root !== 'string' || !root || typeof id !== 'string') return; deps.notes.removeMemo(root, id); notesChanged(); }
  // 보고 화면에서 고른 글 → 지금 세션 작업 폴더에 새 메모(메모 칸을 열고 그 메모를 고른다)
  function addMemoText(text) {
    const cur = sel && items.find(x => x.key === sel.key), root = cur && (cur.root || cur.cwd);
    if (!deps.notes || !root || typeof text !== 'string' || !text.trim()) return false;
    const id = deps.notes.addMemo(root, text); if (!id) return false;
    memoFocus = { root, id }; memoOpen = true; layout(); notesChanged(); return true;
  }
  // 머리줄 책갈피 단추의 화면 좌표(nav 안 좌표 + 창 내용 위치)
  function screenPoint(x, y) { if (!alive(win)) return null; const b = win.getContentBounds(); return { x: Math.round(b.x + x), y: Math.round(b.y + y) }; }
  function pick(next) { if (!next || typeof next.key !== 'string') return; select({ key: next.key, kind: next.kind === 'form' ? 'form' : 'report', formId: next.formId }); }

  return { openWith, viewAnswered, current, notesChanged, gotoBookmark, setMemoOpen, saveMemo, deleteMemo, addMemoText, screenPoint, formSent, markSent, setTyping, closeFromForm, close, formContents, pick, focusKey, focusCurrent, menuKey, folderOp, folderChoices, moveCwd };
}

module.exports = { createSessionWindow, buildItems, NAV_W, TAB_H, MEMO_W };
