// 세션 창 바탕: 메인이 보내는 목록(nav-data)을 그리고, 고르면 sess-nav-pick으로 알린다. DOM API로만 그린다(이름·폴더·작업 내용은 외부 값)
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let query = '';
function ago(ms) {
  if (!ms) return '';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return '방금'; if (s < 3600) return Math.floor(s / 60) + '분'; if (s < 86400) return Math.floor(s / 3600) + '시간';
  return Math.floor(s / 86400) + '일';
}
const busy = (it) => it.mode === 'working' || it.mode === 'waiting';
const status = (it) => it.rank === 0 ? 'form' : it.alert === 'done' ? 'done' : busy(it) ? 'work' : 'idle';
// 두 번째 줄: 폼 제목 / 완료 / 작업 내용 / 쉬는 중
function subline(it) {
  if (it.forms.length) return it.forms.length > 1 ? it.forms[0].title + ' 외 ' + (it.forms.length - 1) + '개' : it.forms[0].title;
  if (it.alert === 'done') return '완료 · 확인 전';
  if (it.mode === 'waiting') return '입력 대기';
  if (it.mode === 'working') return it.task ? '작업 중 · ' + it.task : '작업 중';
  return it.live ? '쉬는 중' : '꺼짐';
}
// 펫 정면 모습: 펫 창과 같은 규칙(공급자 팔레트 + 세션 이름으로 정해지는 액세서리). 같은 모습은 한 번만 그린다
const faceCache = new Map();
// 상태별 그림(2026-10 사용자 요청): 쉬는 중 = 눈 감음 · 작업 중 = 노트북 · 폼/입력 대기 = 물음표 · 완료 = 평소 얼굴. t는 눈을 뜬 순간으로 고정
const FACE_STATE = { idle: ['sleep', 0], work: ['work', 1], form: ['wait', 1], wait: ['wait', 1], done: ['idle', 1] };
// 작업 중인 펫은 정지 그림 대신 노트북 치는 애니메이션(2026-10 사용자 요청). 목록을 다시 그려도 같은 캔버스를 옮겨 붙여 계속 돈다
const liveFaces = new Map(); // key → { cv, sp }
function liveFace(it) {
  const D = window.DotSprites; if (!D) return null;
  let f = liveFaces.get(it.key);
  if (!f) { const cv = document.createElement('canvas'); cv.className = 'dot'; const sp = new D.DotSprite(cv, 'chick', it.provider === 'codex' ? 'codex' : 'claude', 1); f = { cv, sp }; liveFaces.set(it.key, f); }
  f.sp.setPalette(it.provider === 'codex' ? 'codex' : 'claude'); f.sp.setTraits(it.name); f.sp.setState('work');
  f.cv.style.width = '36px'; f.cv.style.height = '45px';
  return f.cv;
}
function pruneLive(keys) { for (const [k, f] of liveFaces) if (!keys.has(k)) { f.sp.destroy(); liveFaces.delete(k); } }
function face(it, st) {
  if (st === 'work' && it.mode !== 'waiting') { const cv = liveFace(it); if (cv) return cv; }
  const [state, t] = FACE_STATE[st === 'work' && it.mode === 'waiting' ? 'wait' : st] || FACE_STATE.done;
  const pal = it.provider === 'codex' ? 'codex' : 'claude', k = pal + '|' + it.name + '|' + state;
  let url = faceCache.get(k);
  if (!url && window.DotSprites) {
    try {
      const D = window.DotSprites, g = D.DotSprite.frame('chick', state, t), tr = D.traitsFor(it.name);
      if (tr) D.accessorize(g, tr, false);
      const cv = document.createElement('canvas'); D.paint(cv, g, tr ? D.tinted(pal, tr) : D.PAL[pal], 1);
      url = cv.toDataURL(); faceCache.set(k, url);
    } catch {}
  }
  if (!url) return el('span');
  const im = el('img'); im.src = url; im.alt = ''; im.className = 'dot';
  return im;
}
let data = { items: [], sel: null, folders: [], hold: null };
function row(it, sel, chip) {
  const st = status(it);
  const b = el('button', 'row st-' + st + (sel && sel.key === it.key ? ' on' : '') + (it.rank === 4 ? ' none' : '')); b.type = 'button'; b.title = it.cwd;
  const av = el('span', 'av'); av.setAttribute('aria-hidden', 'true'); const fc = el('span', 'face'); fc.append(face(it, st)); av.append(fc, el('b'));
  const held = data.hold === it.key && it.rank > 2; // 확인하러 고른 세션: 보는 동안 '지금 볼 것'에 남음
  const nm = el('span', 'nmrow'); nm.append(el('span', 'nm', it.name));
  if (it.memo) { const mi = el('span', 'memomark'); mi.innerHTML = ICON_MEMO_S; mi.title = '메모 있음'; nm.append(mi); } // 작업 폴더 메모가 있는 세션
  if (chip) nm.append(el('span', 'chip', chip)); // 급한 줄에는 소속 폴더 꼬리표
  const tx = el('span', 'tx'); tx.append(nm, el('span', 'sub' + (held ? ' held' : ''), (held ? '확인 중 · ' : '') + subline(it) + (it.live || !it.forms.length ? '' : ' · 꺼짐')));
  b.append(av, tx, el('span', 'tm', it.rank <= 3 ? ago(it.at) : ''));
  b.addEventListener('click', () => window.sessNav.pick(it.forms.length ? { key: it.key, kind: 'form', formId: it.forms[0].id } : { key: it.key, kind: 'report' }));
  // 우클릭 = 그 세션 펫을 우클릭한 것과 같은 메뉴(사용자 요청). 펫이 없는 줄(꺼진 세션)은 메뉴 없음
  b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (it.live) window.sessNav.menu(it.key, e.screenX, e.screenY); });
  // 다른 폴더 머리로 끌어 옮기기
  b.draggable = true;
  b.addEventListener('dragstart', (e) => { dragging = { kind: 'sess', key: it.key }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key); });
  b.addEventListener('dragend', () => { dragging = null; clearDrop(); renderList(); });
  return b;
}
// ── 목록: 맨 위 '지금 볼 것'(답할 폼·확인 필요·작업 중 + 확인하러 고른 세션) → 아래 프로젝트 폴더(2026-11 사용자 요청, 시안 승인) ──
// 폴더 접힘은 이 창에서 기억. 이름 바꾸기·새 폴더 입력 중·끄는 중에는 2초 갱신이 목록을 다시 그리지 않는다(입력이 날아가지 않게)
let closed = {}; try { closed = JSON.parse(localStorage.getItem('sessNav.closed') || '{}') || {}; } catch {}
const saveClosed = () => { try { localStorage.setItem('sessNav.closed', JSON.stringify(closed)); } catch {} };
let editing = null, dragging = null; // editing: 폴더 키 | 'new' · dragging: { kind: 'folder'|'sess', key }
const SVG = (d, w = 12, sw = 2.4) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_CHEV = SVG('<path d="M9 6l6 6-6 6"/>'), ICON_FOLDER = SVG('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', 15, 2);
const RECENT_N = 5;
const ICON_MEMO_S = SVG('<path d="M5 4h14v12l-4 4H5z"/>', 11, 2.2);
const ICON_BM = SVG('<path d="M6 3h12v18l-6-4.5L6 21z"/>', 14, 2), ICON_DOWN = SVG('<path d="M6 9l6 6 6-6"/>', 10, 2.6);
const ICON_COPY = SVG('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>', 14, 2);
const ICON_OPEN = SVG('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', 14, 2);
const isUrgent = (it) => it.rank <= 2 || (data.hold && data.hold === it.key);
const op = async (o) => { try { return await window.sessNav.folder(o); } catch { return null; } };
function nameInput(value, done) {
  const inp = el('input', 'fname'); inp.type = 'text'; inp.value = value || ''; inp.maxLength = 40; inp.setAttribute('aria-label', '폴더 이름');
  let fin = false; const end = (ok) => { if (fin) return; fin = true; editing = null; done(ok ? inp.value.trim() : null); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); end(false); } e.stopPropagation(); });
  inp.addEventListener('blur', () => end(true));
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  return inp;
}
// 폴더 머리 우클릭 메뉴(목록 안에 띄움)
function closeFMenu() { const m = $('#fmenu'); if (m) m.remove(); }
function folderMenu(f, x, y) {
  closeFMenu();
  const m = el('div', 'fmenu'); m.id = 'fmenu'; m.setAttribute('role', 'menu');
  const add = (label, icon, fn, cls) => { const b = el('button', 'fmi' + (cls ? ' ' + cls : '')); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.innerHTML = SVG(icon, 15, 1.9); b.append(label); b.addEventListener('click', () => { closeFMenu(); fn(); }); m.append(b); };
  add('이름 바꾸기', '<path d="M4 20h4L19 9l-4-4L4 16z"/>', () => { editing = f.key; renderList(); });
  add('새 폴더', '<path d="M12 5v14M5 12h14"/>', () => { editing = 'new'; renderList(); });
  if (f.manual) { m.append(el('div', 'fsep')); add('폴더 풀기', '<path d="M6 6l12 12M18 6L6 18"/>', () => op({ type: 'remove', folder: f.key }), 'danger'); }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px'; m.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
  m.querySelector('button').focus();
}
document.addEventListener('mousedown', (e) => { const m = $('#fmenu'); if (m && !m.contains(e.target)) closeFMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFMenu(); });
function folderHead(f, all, open, q) {
  const h = el('div', 'fh'); h.dataset.key = f.key; h.draggable = !editing && !q;
  const b = el('button', 'fbtn'); b.type = 'button'; b.setAttribute('aria-expanded', String(open));
  b.innerHTML = ICON_CHEV + ICON_FOLDER;
  if (editing === f.key) b.append(nameInput(f.name, (n) => { if (n && n !== f.name) op({ type: 'rename', folder: f.key, name: n }); renderList(); }));
  else b.append(el('span', 'fnm', f.name));
  b.append(el('span', 'fct', String(all.length)));
  const badge = all.filter(it => it.rank <= 1).length; // 그 폴더에서 답할 폼·확인 필요(작업 중은 세지 않음)
  if (badge) { const n = el('span', 'fbadge', String(badge)); n.title = '확인할 세션 ' + badge + '개'; b.append(n); }
  b.addEventListener('click', (e) => { if (editing === f.key || q) return; if (e.detail > 1) return; closed[f.key] = !closed[f.key]; saveClosed(); renderList(); });
  b.addEventListener('dblclick', (e) => { e.preventDefault(); if (q) return; closed[f.key] = false; saveClosed(); editing = f.key; renderList(); });
  h.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!editing) folderMenu(f, e.clientX, e.clientY); });
  // 끌기: 폴더 머리끼리 = 순서 바꾸기, 세션 줄을 머리에 놓기 = 그 폴더로 옮기기
  h.addEventListener('dragstart', (e) => { dragging = { kind: 'folder', key: f.key }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', f.key); h.classList.add('dragging'); });
  h.addEventListener('dragend', () => { dragging = null; renderList(); });
  h.addEventListener('dragover', (e) => {
    if (!dragging || (dragging.kind === 'folder' && dragging.key === f.key)) return;
    e.preventDefault(); clearDrop();
    if (dragging.kind === 'sess') h.classList.add('drop-in');
    else h.classList.add(e.offsetY > h.offsetHeight / 2 ? 'drop-after' : 'drop-before');
  });
  h.addEventListener('dragleave', () => h.classList.remove('drop-in', 'drop-before', 'drop-after'));
  h.addEventListener('drop', (e) => {
    e.preventDefault(); const d = dragging, after = h.classList.contains('drop-after'); clearDrop(); dragging = null; if (!d) return;
    if (d.kind === 'sess') op({ type: 'move', sessKey: d.key, folder: f.key });
    else { const keys = data.folders.map(x => x.key).filter(k => k !== d.key); const i = keys.indexOf(f.key); keys.splice(after ? i + 1 : i, 0, d.key); op({ type: 'order', keys }); }
  });
  h.append(b);
  return h;
}
function clearDrop() { for (const n of document.querySelectorAll('.drop-in,.drop-before,.drop-after')) n.classList.remove('drop-in', 'drop-before', 'drop-after'); }
function renderList() {
  const { sel } = data;
  const q = query.trim().toLowerCase();
  const items = q ? data.items.filter(it => (it.name + ' ' + it.cwd).toLowerCase().includes(q)) : data.items;
  const list = $('#list'); const top = list.scrollTop; list.replaceChildren();
  pruneLive(new Set(items.filter(it => status(it) === 'work' && it.mode !== 'waiting').map(it => it.key)));
  if (!items.length && !(data.folders || []).length) list.append(el('div', 'empty', q ? '찾는 세션이 없어요' : '살아있는 세션이 없어요'));
  const fname = new Map((data.folders || []).map(f => [f.key, f.name]));
  const urgent = items.filter(isUrgent);
  if (urgent.length) {
    list.append(el('div', 'grp', '지금 볼 것 · ' + urgent.length));
    for (const it of urgent) list.append(row(it, sel, fname.get(it.folder)));
  }
  // 최근 작업(2026-11 사용자 요청 '폴더로 자꾸 돌아가 버려 일하기 힘들다'): 지금 볼 것이 아닌 세션 중 마지막 답변이 최근인 5개를 바로 아래에도 둔다(폴더에도 그대로 있음)
  const recent = items.filter(it => !isUrgent(it) && it.rank === 3 && it.at).sort((a, b) => b.at - a.at).slice(0, RECENT_N);
  if (recent.length) {
    list.append(el('div', 'grp', '최근 작업'));
    for (const it of recent) list.append(row(it, sel, fname.get(it.folder)));
  }
  for (const f of data.folders || []) {
    const all = data.items.filter(it => it.folder === f.key), rows = items.filter(it => it.folder === f.key && !isUrgent(it));
    if (q && !rows.length) continue;
    const open = !!q || !closed[f.key];
    const box = el('div', 'fold-box'); box.append(folderHead(f, all, open, q));
    if (open) {
      for (const it of rows) box.append(row(it, sel));
      if (!all.length && !q) box.append(el('div', 'fempty', '비어 있음 — 세션을 여기로 끌어 오세요'));
    }
    list.append(box);
  }
  if (!q) {
    if (editing === 'new') { const r = el('div', 'fnew'); r.innerHTML = ICON_FOLDER; r.append(nameInput('', (n) => { if (n) op({ type: 'create', name: n }); renderList(); })); list.append(r); }
    else { const nb = el('button', 'fadd'); nb.type = 'button'; nb.innerHTML = SVG('<path d="M12 5v14M5 12h14"/>', 14, 2.2); nb.append('새 폴더'); nb.addEventListener('click', () => { editing = 'new'; renderList(); }); list.append(nb); }
  }
  list.scrollTop = top;
}
function render() { if (!editing && !dragging) renderList(); renderTop(); renderMemo(); }
function renderTop() {
  const { sel } = data;
  // 위 머리줄: 세션 이름 · 경로 · 공급자 / 폼·보고 전환 / 터미널 앞으로
  const cur = sel && data.items.find(x => x.key === sel.key);
  $('#who-t').textContent = cur ? cur.name : '';
  $('#who-m').textContent = cur ? [cur.cwd, cur.provider === 'codex' ? 'Codex' : 'Claude', cur.live ? '' : '꺼짐'].filter(Boolean).join(' · ') : '';
  $('#focus').hidden = !(cur && cur.live);
  const seg = $('#seg'); seg.replaceChildren();
  if (!cur) return;
  const tab = (label, on, pickSel, badge) => {
    const t = el('button', null, label); t.type = 'button'; t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(on)); t.title = label;
    if (badge) t.append(el('span', 'n', badge));
    t.addEventListener('click', () => window.sessNav.pick(pickSel)); seg.append(t);
  };
  if (cur.forms.length === 1) tab('입력 폼', sel.kind === 'form', { key: cur.key, kind: 'form', formId: cur.forms[0].id }, '1');
  else for (const f of cur.forms) tab(f.title, sel.kind === 'form' && sel.formId === f.id, { key: cur.key, kind: 'form', formId: f.id });
  tab('최종 보고', sel.kind === 'report' || sel.kind === 'answered', { key: cur.key, kind: 'report' }); // answered = 보고에서 연 '보낸 폼'(읽기 전용)
  // 책갈피 목록(2026-11 사용자 요청): 책갈피가 있을 때만. 누르면 단추 아래에 목록 메뉴 → 고르면 그 대화로
  if (data.marks > 0) {
    const b = el('button', 'bmk'); b.type = 'button'; b.title = '책갈피 목록'; b.setAttribute('aria-label', '책갈피 목록 ' + data.marks + '개');
    b.innerHTML = ICON_BM + '<span>' + Number(data.marks) + '</span>' + ICON_DOWN;
    b.addEventListener('click', () => { const r = b.getBoundingClientRect(); window.sessNav.bookmarks({ x: r.left, y: r.bottom + 4 }); });
    seg.append(b);
  }
}
// ── 세션 메모(2026-11 사용자 요청): 오른쪽 칸, 작업 폴더별 메모 여러 개(시안 B: 목록 → 아래에서 편집), 적는 대로 저장 + 주소·명령 빠른 복사 ──
const ICON_TRASH = SVG('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', 14, 2);
let memoRoot = null, memoId = null, memoTimer = null, memoWant = null, memoAsk = null, memoOpenRow = null;
const memoPick = {}; // 폴더별로 고른 메모 id(창이 떠 있는 동안)
try { const v = localStorage.getItem('sessNav.memo'); memoWant = v == null ? null : v === '1'; } catch {}
const newMemoId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function renderMemo() {
  const m = data.memo || { open: false, root: '', list: [] }, cur = data.sel && data.items.find(x => x.key === data.sel.key);
  // 창을 다시 열면 지난번 열림 상태로(메인은 창을 닫으면 잊는다)
  if (memoWant != null && cur && !m.focus) { const w = memoWant; memoWant = null; if (w !== !!m.open) { window.sessNav.memoOpen(w); return; } }
  if (m.focus) { memoWant = null; try { localStorage.setItem('sessNav.memo', '1'); } catch {} }
  $('#memobtn').hidden = !cur; $('#memobtn').setAttribute('aria-pressed', String(!!m.open)); $('#memobtn').classList.toggle('on', !!m.open);
  const box = $('#memo'); box.hidden = !(m.open && cur && m.root);
  if (box.hidden) return;
  const list = m.list || [], ta = $('#memotext');
  $('#memowhere').textContent = m.root.replace(/^\/(Users|home)\/[^/]+/, '~');
  // 펼친 메모(2026-11 사용자 요청: 누른 메모가 그 자리에서 편집칸으로 펼쳐짐, 다시 누르면 접힘): 방금 넣은 메모(focus) → 이 폴더에서 펼쳤던 것.
  // 아직 저장 전인 새 메모(id만 정함)는 목록에 없어도 빈 메모로 그려 둔다
  if (m.focus) memoPick[m.root] = m.focus;
  let id = memoPick[m.root] || null;
  const pendingNew = id && memoId === id && memoRoot === m.root && !list.some(x => x.id === id);
  if (id && !list.some(x => x.id === id) && !pendingNew) id = null;
  memoPick[m.root] = id;
  const rows = pendingNew ? [{ id, text: ta.value, quick: [] }].concat(list) : list;
  const mm = rows.find(x => x.id === id) || { id, text: '', quick: [] };
  // 목록 — 펼친 줄(입력칸이 든 줄)은 옮기지 않는다: 옮기면 입력칸 포커스·한글 조합이 끊긴다
  const L = $('#memolist'), ed = $('#memoed');
  if (!memoOpenRow || memoOpenRow.dataset.id !== (id || '')) {
    memoOpenRow = null;
    if (id) { memoOpenRow = el('div', 'mrow open'); memoOpenRow.dataset.id = id; memoOpenRow.setAttribute('role', 'listitem'); memoOpenRow.append(el('div', 'mhead')); }
  }
  for (const c of [...L.children]) if (c !== memoOpenRow) c.remove();
  const want = [];
  for (const x of rows) {
    const live = x.id === memoId && memoRoot === m.root ? ta.value : x.text; // 적는 중인 메모는 화면 글로
    const lines = live.split('\n').filter(l => l.trim() && !/^\s*(```|~~~)[\w+-]*\s*$/.test(l)).map(l => l.replace(/^\s*(```|~~~)/, '').replace(/(```|~~~)\s*$/, '')).filter(l => l.trim()), title = lines[0] ? lines[0].trim() : '';
    const d = el('button', 'mdel'); d.type = 'button'; d.innerHTML = ICON_TRASH; d.setAttribute('aria-label', '메모 삭제'); d.title = '삭제';
    // 빈 메모는 바로, 내용이 있으면 한 번 확인(사용자 선택)
    d.addEventListener('click', (e) => { e.stopPropagation(); if (!live.trim()) dropMemo(m.root, x.id); else { memoAsk = x.id; renderMemo(); } });
    if (memoAsk === x.id) {
      const r = x.id === id ? memoOpenRow : el('div', 'mrow ask');
      const t = el('div', 'mt'); t.append(el('b', '', '이 메모를 지울까요?'), el('span', '', title || '(빈 메모)'));
      const no = el('button', 'mbtn', '취소'); no.type = 'button'; no.addEventListener('click', (e) => { e.stopPropagation(); memoAsk = null; renderMemo(); });
      const yes = el('button', 'mbtn del', '삭제'); yes.type = 'button'; yes.addEventListener('click', (e) => { e.stopPropagation(); memoAsk = null; dropMemo(m.root, x.id); });
      if (r === memoOpenRow) { const h = r.querySelector('.mhead'); h.className = 'mhead ask'; h.replaceChildren(t, no, yes); }
      else { r.setAttribute('role', 'listitem'); r.append(t, no, yes); }
      want.push(r); setTimeout(() => yes.focus(), 0); continue;
    }
    const t = el('div', 'mt');
    if (x.id === id) {
      // 펼친 줄: 머리(제목·삭제, 누르면 접기) + 입력칸·빠른 복사
      t.append(el('b', title ? '' : 'none', title || '새 메모'));
      const h = memoOpenRow.querySelector('.mhead'); h.className = 'mhead'; h.title = '접기'; h.replaceChildren(t, d);
      h.onclick = () => { flushMemo(); memoPick[m.root] = null; memoAsk = null; renderMemo(); };
      want.push(memoOpenRow); continue;
    }
    const r = el('div', 'mrow'); r.setAttribute('role', 'listitem');
    t.append(el('b', title ? '' : 'none', title || '(빈 메모)'), ...(lines.length > 1 ? [el('span', '', lines.slice(1).join(' · ').slice(0, 120))] : []));
    r.addEventListener('click', () => { flushMemo(); memoPick[m.root] = x.id; memoAsk = null; renderMemo(); setTimeout(() => ta.focus(), 30); });
    // 접힌 메모에도 빠른 복사(사용자 요청: 펼치지 않고 바로 복사)
    const quick = x.quick || [];
    if (quick.length) { const top = el('div', 'mtop'); top.append(t, d); const qs = el('div', 'mquick'); for (const it of quick) qs.append(quickRow(it)); r.classList.add('hasq'); r.append(top, qs); }
    else r.append(t, d);
    want.push(r);
  }
  // 펼친 줄은 그대로 두고 나머지를 그 앞뒤에 끼운다
  const oi = want.indexOf(memoOpenRow);
  if (memoOpenRow && oi >= 0 && memoOpenRow.parentNode !== L) L.append(memoOpenRow);
  want.forEach((r, i) => { if (r === memoOpenRow) return; if (oi >= 0 && i < oi) L.insertBefore(r, memoOpenRow); else L.append(r); });
  if (memoOpenRow && oi < 0) memoOpenRow.remove();
  L.hidden = !rows.length;
  // 입력칸 자리: 펼친 줄 안, 없으면 숨김. 메모가 하나도 없으면 '새 메모' 단추
  if (memoOpenRow && oi >= 0) { if (ed.parentNode !== memoOpenRow) memoOpenRow.append(ed); }
  else if (ed.parentNode !== $('#memofree')) $('#memofree').append(ed);
  $('#memofree').hidden = true;
  $('#memoempty').hidden = !!rows.length;
  // 적는 중에는 덮어쓰지 않는다 — 다른 메모로 바뀌었을 때·포커스가 없을 때만 저장된 글로
  if (memoRoot !== m.root || memoId !== id) { flushMemo(); memoRoot = m.root; memoId = id; ta.value = mm.text; $('#memostate').textContent = ''; }
  else if (document.activeElement !== ta && !memoTimer) ta.value = mm.text;
  if (m.focus) setTimeout(() => ta.focus(), 60);
  const q = $('#memoquick'); q.replaceChildren();
  const quick = mm.quick || []; $('#memoqh').hidden = !quick.length;
  for (const it of quick) q.append(quickRow(it));
}
// 빠른 복사 한 줄: 글을 눌러도 복사, 주소면 열기 단추. 메모 줄 클릭(펼치기)으로 번지지 않게 막는다
function quickRow(it) {
  // 코드 블록은 첫 줄 + 줄 수로 한 줄에 보이고, 누르면 블록 통째로 복사
  const shown = it.kind === 'block' ? it.value.split('\n').find(l => l.trim()).trim() : it.value, n = it.kind === 'block' ? it.value.split('\n').length : 1;
  const r = el('div', 'qrow'), v = el('span', 'qv', shown); v.title = it.value + '\n— 눌러서 복사'; r.append(v);
  if (n > 1) r.append(el('span', 'qn', n + '줄'));
  const cp = el('button', 'qb'); cp.type = 'button'; cp.innerHTML = ICON_COPY; cp.setAttribute('aria-label', '복사'); cp.title = '복사';
  const copy = (e) => { e.stopPropagation(); window.sessNav.copy(it.value); cp.classList.add('done'); r.classList.add('done'); setTimeout(() => { cp.classList.remove('done'); r.classList.remove('done'); }, 900); };
  cp.addEventListener('click', copy); v.addEventListener('click', copy);
  r.append(cp);
  if (it.kind === 'url' && /^https?:\/\//.test(it.value)) { const op2 = el('button', 'qb'); op2.type = 'button'; op2.innerHTML = ICON_OPEN; op2.setAttribute('aria-label', '브라우저로 열기'); op2.title = '브라우저로 열기'; op2.addEventListener('click', (e) => { e.stopPropagation(); window.sessNav.openUrl(it.value); }); r.append(op2); }
  r.addEventListener('click', (e) => e.stopPropagation());
  return r;
}
function dropMemo(root, id) {
  if (memoRoot === root && memoId === id) { clearTimeout(memoTimer); memoTimer = null; memoId = null; }
  if (memoPick[root] === id) delete memoPick[root];
  window.sessNav.memoDelete(root, id); $('#memostate').textContent = '지움';
}
function flushMemo() {
  if (!memoTimer) return; clearTimeout(memoTimer); memoTimer = null;
  if (memoRoot && memoId) window.sessNav.memoSave(memoRoot, memoId, $('#memotext').value);
  $('#memostate').textContent = '저장됨';
}
$('#memotext').addEventListener('input', () => { $('#memostate').textContent = '적는 중…'; clearTimeout(memoTimer); memoTimer = setTimeout(flushMemo, 500); });
$('#memotext').addEventListener('blur', flushMemo);
window.addEventListener('beforeunload', flushMemo);
// 새 메모: id를 화면이 정해 바로 펼친다(저장이 돌아오기 전에도 빈 줄로 보임)
function newMemo() {
  if (!memoRoot) return; flushMemo(); memoAsk = null;
  const id = newMemoId(); memoPick[memoRoot] = id; window.sessNav.memoSave(memoRoot, id, '');
  memoId = id; $('#memotext').value = ''; $('#memostate').textContent = '새 메모'; renderMemo(); setTimeout(() => $('#memotext').focus(), 60);
}
$('#memonew').addEventListener('click', newMemo);
// 안내는 ? 단추로 접고 펼친다(사용자 요청: 설명이 장황하니 따로) — 펼침 상태는 기억
function setMemoHelp(on) { $('#memohelp').hidden = !on; $('#memohelpbtn').classList.toggle('on', on); $('#memohelpbtn').setAttribute('aria-expanded', String(on)); try { localStorage.setItem('sessNav.memoHelp', on ? '1' : '0'); } catch {} }
try { if (localStorage.getItem('sessNav.memoHelp') === '1') setMemoHelp(true); } catch {}
$('#memohelpbtn').addEventListener('click', () => setMemoHelp($('#memohelp').hidden));
$('#memoempty').addEventListener('click', newMemo);
$('#memobtn').addEventListener('click', () => { const on = !(data.memo && data.memo.open); try { localStorage.setItem('sessNav.memo', on ? '1' : '0'); } catch {} window.sessNav.memoOpen(on); if (on) setTimeout(() => $('#memotext').focus(), 80); });
$('#memoclose').addEventListener('click', () => { try { localStorage.setItem('sessNav.memo', '0'); } catch {} window.sessNav.memoOpen(false); });
$('#q').addEventListener('input', (e) => { query = e.target.value; render(); });
$('#focus').addEventListener('click', () => { const s = data.sel; if (s) window.sessNav.focus(s.key); });
window.sessNav.onData((d) => { data = d || { items: [], sel: null, folders: [], hold: null }; render(); });
setInterval(render, 60000); // '몇 분' 갱신
