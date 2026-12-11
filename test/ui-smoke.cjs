// 새 구조(펫별 독립 창) UI 스모크: pet-window.html / main-pet.html / panel.html을 스텁 preload로 띄워 상태 전이·렌더를 확인
const { app, BrowserWindow } = require('electron'); const path = require('path'), fs = require('fs'), os = require('os');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'pets-ui-')));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const wa = { x: 0, y: 0, width: 1200, height: 700 };
async function open(file, query, w, h) {
  const win = new BrowserWindow({ width: w, height: h, show: false, webPreferences: { preload: path.join(__dirname, 'ui-preload.cjs'), contextIsolation: true, nodeIntegration: false } });
  const errors = []; win.webContents.on('console-message', (_e, level, message) => { if (level === 3) errors.push(message); });
  await win.loadFile(path.join(__dirname, '..', file), { query }); await sleep(400);
  return { win, errors, js: (code) => win.webContents.executeJavaScript(code) };
}
app.whenReady().then(async () => {
  try {
    // 1) 세션펫 창
    const meta = { id: 'codex:22222222-2222-2222-2222-222222222222', provider: 'codex', transport: 'desktop', pid: null, cwd: '/tmp/shared-project', tty: null, name: 'codex demo', sessionId: '2222' };
    const p = await open('pet-window.html', { id: meta.id }, 280, 200);
    await p.js(`window.smoke.fire(${JSON.stringify({ type: 'init', meta, wa, settings: { haloOn: true }, state: 'working', task: '테스트 작업', taskKind: 'tool' })})`); await sleep(300);
    const s1 = await p.js(`({ has: !!document.querySelector('.spet'), work: document.querySelector('.spet').classList.contains('anim-work'), bubble: document.querySelector('.sbubble').textContent, badge: getComputedStyle(document.querySelector('.desktop-badge')).display !== 'none', ready: window.smoke.sent().some(s => s[0] === 'ready'), moved: window.smoke.sent().some(s => s[0] === 'move') })`);
    if (!s1.has || !s1.work || !/테스트 작업/.test(s1.bubble) || !s1.badge || !s1.ready || !s1.moved) throw Error('pet init failed ' + JSON.stringify(s1));
    await p.js(`window.smoke.fire({ type: 'waiting' })`); await sleep(50);
    const s2 = await p.js(`({ wait: document.querySelector('.spet').classList.contains('anim-wait'), alert: document.querySelector('.spet').classList.contains('alerting'), sentAlert: window.smoke.sent().some(s => s[0] === 'alert' && s[2] && s[2].kind === 'wait') })`);
    if (!s2.wait || !s2.alert || !s2.sentAlert) throw Error('waiting failed ' + JSON.stringify(s2));
    await p.js(`window.smoke.fire({ type: 'working', task: 't2' }); window.smoke.fire({ type: 'done' })`); await sleep(50);
    const s3 = await p.js(`({ done: document.querySelector('.spet').classList.contains('anim-done'), bubble: document.querySelector('.sbubble').textContent, cleared: window.smoke.sent().some(s => s[0] === 'alert' && s[2] === null) })`);
    if (!s3.done || !/완료/.test(s3.bubble) || !s3.cleared) throw Error('done failed ' + JSON.stringify(s3));
    const s4 = await p.js(`(() => { const sp = document.querySelector('.spet'); sp.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, screenX: 10, screenY: 10 })); const m = window.smoke.sent().filter(s => s[0] === 'menu').pop(); return { items: m ? m[2].map(i => i.id).filter(Boolean) : [] }; })()`);
    if (!s4.items.includes('form-mode') || !s4.items.includes('hide-desktop') || s4.items.includes('flip')) throw Error('menu failed ' + JSON.stringify(s4));
    // 세션 창 목록 우클릭 → 메인이 펫 창에 action 'menu'(화면 좌표)를 보내면 펫이 자기 메뉴를 그 자리에 연다
    const sNav = await p.js(`(() => { const n = window.smoke.sent().length; window.smoke.fire({ type: 'action', action: 'menu', x: 500, y: 300 }); const m = window.smoke.sent().slice(n).find(s => s[0] === 'menu'); return { items: m ? m[2].map(i => i.id).filter(Boolean) : [] }; })()`);
    if (!sNav.items.includes('report') || !sNav.items.includes('focus')) throw Error('nav menu failed ' + JSON.stringify(sNav));
    await p.js(`window.smoke.fire({ type: 'farewell' })`); await sleep(50);
    const s5 = await p.js(`document.querySelector('.sbubble').textContent`); if (!/안녕/.test(s5)) throw Error('farewell failed ' + s5);
    if (p.errors.length) throw Error('pet console errors: ' + p.errors.join(' | '));
    // 2) 메인펫 창
    const m = await open('main-pet.html', {}, 360, 258);
    await m.js(`window.smoke.fire(${JSON.stringify({ type: 'init', wa })})`); await sleep(700);
    const m1 = await m.js(`({ dot: !document.getElementById('dot-sprite').hidden, hp: document.getElementById('hp-session-pct').textContent, moved: window.smoke.sent().some(s => s[0] === 'move' && s[1] === 'main'), resized: window.smoke.sent().some(s => s[0] === 'resize') })`);
    if (!m1.dot || m1.hp !== '42%' || !m1.moved || !m1.resized) throw Error('main pet failed ' + JSON.stringify(m1));
    // 새 버전 알림: 말풍선이 뜨고, 그동안 메인펫 클릭 = 설치(패널 토글 아님)
    await m.js(`window.smoke.fire({ type: 'update', version: '9.9.9' })`); await sleep(300);
    await m.js(`window.smoke.fire({ type: 'say', text: '끼어든 말풍선', ms: 200 })`); await sleep(600); // 다른 말풍선이 끝나면 업데이트 알림이 돌아와야 함
    const m2 = await m.js(`(() => { const p = document.getElementById('pet'); p.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, screenX: 10, screenY: 10 })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, screenX: 10, screenY: 10 }));
      return { bubble: document.getElementById('bubble').textContent, install: window.smoke.sent().some(s => s[0] === 'install-update') }; })()`);
    if (!/9\.9\.9/.test(m2.bubble) || !m2.install) throw Error('update notice failed ' + JSON.stringify(m2));
    // 설치 진행: 말풍선 안 별도 칸에 진행 막대, 제자리 갱신 → 검사(진행률 모름) → 취소면 진행 칸 사라짐
    const mp = await m.js(`(async () => { const L = { version: '9.9.9' }, f = (st) => window.smoke.fire({ type: 'update-status', status: st }), w = (ms) => new Promise(r => setTimeout(r, ms));
      f({ state: 'downloading', got: 0, total: 1048576 * 10, latest: L }); await w(100); f({ state: 'downloading', got: 1048576 * 4, total: 1048576 * 10, latest: L }); await w(100);
      const b = document.getElementById('bubble'), d = { text: b.querySelector('.btext').textContent, width: b.querySelector('.bprog-bar i').style.width, meta: b.querySelector('.bprog-meta').textContent };
      f({ state: 'verifying', latest: L }); await w(50); const ind = b.querySelector('.bprog-bar').classList.contains('ind');
      f({ state: 'downloading', got: 1, total: 10, latest: L }); f({ state: 'available', latest: L }); await w(50);
      return { ...d, ind, cancelled: !b.querySelector('.bprog') && /취소/.test(b.textContent) }; })()`);
    if (!/받는 중/.test(mp.text) || mp.width !== '40%' || !/4\.0 \/ 10\.0MB/.test(mp.meta) || !mp.ind || !mp.cancelled) throw Error('update progress bubble failed ' + JSON.stringify(mp));
    // 사용량 초기화 연출: 직전 기록(97%)보다 크게 줄면(42%) 기 모으기 + 말풍선
    const m3 = await m.js(`(async () => { localStorage.setItem('usageLast:claude:session', JSON.stringify({ pct: 97 })); localStorage.setItem('usageLast:claude:week', JSON.stringify({ pct: 27 }));
      await refreshUsage(true); const charging = document.getElementById('pet').classList.contains('charging'), dots = document.querySelectorAll('.charge-dot').length;
      await new Promise(r => setTimeout(r, 2100)); const bubble = document.getElementById('bubble').textContent;
      await refreshUsage(true); const again = document.querySelectorAll('.charge-dot').length; return { charging, dots, bubble, again }; })()`);
    if (!m3.charging || m3.dots < 10 || !/초기화/.test(m3.bubble)) throw Error('usage reset effect failed ' + JSON.stringify(m3));
    // 응답에서 5h 줄이 빠져도(초기화 전) 막대를 비우지 않고 직전 값을 흐리게 유지, 초기화 연출도 안 띄움
    const m4 = await m.js(`(async () => { window.smoke.setUsage({ session: { pct: 61, resets: 'x', resetAt: Date.now() + 3600000 }, weekAll: { pct: 30, resets: 'y' } }); await refreshUsage(true);
      window.smoke.setUsage({ session: null, weekAll: { pct: 31, resets: 'y' } }); const before = document.querySelectorAll('.charge-dot').length; await refreshUsage(true);
      const r = { pct: document.getElementById('hp-session-pct').textContent, stale: document.getElementById('hp-session-pct').closest('.hprow').classList.contains('stale'), charged: document.querySelectorAll('.charge-dot').length > before };
      window.smoke.setUsage(null); return r; })()`);
    if (m4.pct !== '61%' || !m4.stale || m4.charged) throw Error('missing usage line handling failed ' + JSON.stringify(m4));
    if (m.errors.length) throw Error('main console errors: ' + m.errors.join(' | '));
    // 3) 패널
    const pn = await open('panel.html', {}, 460, 520);
    // 홈: 첫 줄은 완료 알림(보고 보기 버튼 → 펫 창에 open 부탁), 나머지는 진행 중. 카드를 누르면 펼침(데스크톱 Codex는 펫 숨기기)
    await pn.js(`(async () => { window.smoke.setRows((await window.pet.listSessionsView()).map((r, i) => i === 0 ? { ...r, alert: 'done', alertSince: Date.now() - 120000 } : r)); document.querySelector('.tab[data-tab="home"]').click(); })()`); await sleep(400);
    const pn1 = await pn.js(`(async () => {
      const cards = document.querySelectorAll('.card.proc'), sub = document.getElementById('head-sub').textContent, badge = document.getElementById('home-badge').textContent;
      const primary = cards[0] && cards[0].querySelector('.card-main .btn'); const pLabel = primary && primary.textContent; if (primary) primary.click();
      document.querySelectorAll('.card.proc')[1].querySelector('.card-main').click(); await new Promise(r => setTimeout(r, 50));
      const hideBtn = [...document.querySelectorAll('.card-more button')].some(b => b.textContent === '펫 숨기기');
      return { rows: cards.length, sub, badge, pLabel, sentOpen: window.smoke.sent().some(s => s[0] === 'action' && s[2] === 'open'), hideBtn, mini: document.querySelectorAll('.umini').length };
    })()`);
    if (pn1.rows !== 3 || pn1.badge !== '1' || !/확인할 게 1개/.test(pn1.sub) || pn1.pLabel !== '보고 보기' || !pn1.sentOpen || !pn1.hideBtn || pn1.mini !== 2) throw Error('panel home failed ' + JSON.stringify(pn1));
    await pn.js(`setProvider('codex'); document.querySelector('.tab[data-tab="usage"]').click()`); await sleep(400);
    const pn2 = await pn.js(`({ gauges: document.querySelectorAll('.ugauge').length, caption: document.getElementById('usage-caption').textContent })`);
    if (pn2.gauges < 1 || !/Codex/.test(pn2.caption)) throw Error('panel usage failed ' + JSON.stringify(pn2));
    // 설정 탭 업데이트: [업데이트 확인] → 최신, 다운로드 상태면 막대·[취소]
    const pu = await pn.js(`(async () => { document.querySelector('.tab[data-tab=settings]').click(); await new Promise(r => setTimeout(r, 100)); document.getElementById('upd-btn').click(); await new Promise(r => setTimeout(r, 150));
      const latest = document.getElementById('upd-sub').textContent;
      window.smoke.fire({ type: 'update-status', status: { state: 'downloading', current: '1.1.3', got: 5242880, total: 10485760, latest: { version: '9.9.9' } } }); await new Promise(r => setTimeout(r, 50));
      const r = { latest, btn: document.getElementById('upd-btn').textContent, prog: !document.getElementById('upd-prog').hidden, fill: document.getElementById('upd-fill').style.width, now: document.querySelector('.upd-phases .now')?.textContent };
      document.getElementById('upd-btn').click(); await new Promise(r => setTimeout(r, 50)); r.cancel = window.smoke.sent().some(s => s[0] === 'cancel-update'); return r; })()`);
    if (!/최신/.test(pu.latest) || pu.btn !== '취소' || !pu.prog || pu.fill !== '50%' || pu.now !== '다운로드' || !pu.cancel) throw Error('panel update section failed ' + JSON.stringify(pu));
    if (pn.errors.length) throw Error('panel console errors: ' + pn.errors.join(' | '));
    console.log('UI_PASS', JSON.stringify({ upd: true, s1, s2, s3, s4, sNav, m1, pn1, pn2 }));
    app.exit(0);
  } catch (e) { console.error('UI_FAIL', e.message); app.exit(1); }
});
