'use strict';
/* 첨부 (2026-11, 사용자 요청 '이미지랑 파일전송도'): 최종 보고 입력칸·폼 '추가 요청' 칸에 ⌘V 붙여넣기·끌어다 놓기.
 *  · 파일은 앱 폴더(폼 수신함 아래 attachments/<날짜>/)에 복사한다 — 원본이 지워져도 남는다(사용자 선택).
 *    이 폴더는 앱이 settings.json에 Read·Edit 허용 규칙을 넣는 폼 수신함 안이라 세션이 묻지 않고 읽는다.
 *  · 세션엔 메시지 끝에 경로 목록(attachNote)을 붙여 보낸다. Claude는 Read 도구로 이미지·PDF·글 파일을 직접 읽는다.
 *  · 보고 화면은 이 목록을 다시 떼어(splitAttach) 요청 칸에 미리보기로 보여 준다.
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 30 * 1024 * 1024, MAX_FILES = 10, KEEP_DAYS = 30;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const TYPE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf', 'text/plain': '.txt' };

// 이름 정리: 경로·제어 문자 제거, 공백은 -, 80자. 붙여 넣은 스크린샷은 이름이 없거나 'image.png'
function safeName(name, type) {
  let n = path.basename(String(name || '')).normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '').replace(/\s+/g, '-').replace(/^\.+/, '');
  if (!n || /^image\.(png|jpe?g|gif|webp)$/i.test(n)) n = '붙여넣은-이미지' + (path.extname(n) || TYPE_EXT[type] || '.png');
  if (!path.extname(n) && TYPE_EXT[type]) n += TYPE_EXT[type];
  if (n.length > 80) { const ext = path.extname(n).slice(0, 12); n = n.slice(0, 80 - ext.length) + ext; }
  return n;
}
const pad = (x) => String(x).padStart(2, '0');
// { name, type, data(Uint8Array) } → { ok, path, name, image }
function saveAttachment(root, f) {
  const data = f && f.data;
  if (!data || typeof data.length !== 'number' || !(data instanceof Uint8Array)) return { ok: false, error: '파일 내용을 받지 못했어요' };
  if (data.length > MAX_BYTES) return { ok: false, error: '30MB 넘는 파일은 첨부할 수 없어요' };
  const name = safeName(f.name, f.type);
  const d = new Date();
  const dir = path.join(root, `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}-${name}`);
  fs.writeFileSync(file, Buffer.from(data.buffer, data.byteOffset, data.length));
  return { ok: true, path: file, name, image: IMAGE_EXT.test(name) };
}
// 화면에서 온 경로 목록 → 첨부 폴더 안의 실제 파일만(다른 경로를 세션에 읽히지 않게)
function cleanPaths(root, list) {
  const base = path.resolve(root) + path.sep;
  return (Array.isArray(list) ? list : []).filter(p => typeof p === 'string').map(p => path.resolve(p))
    .filter(p => p.startsWith(base) && (() => { try { return fs.statSync(p).isFile(); } catch { return false; } })()).slice(0, MAX_FILES);
}
const NOTE_RE = /\n*\[첨부 파일 \d+개[^\]\n]*\]\n((?:- [^\n]+(?:\n|$))+)/g;
function attachNote(paths) {
  return paths.length ? `[첨부 파일 ${paths.length}개 — 아래 경로의 파일을 Read 도구로 열어 확인하세요]\n` + paths.map(p => '- ' + p).join('\n') : '';
}
// 메시지 = 글 + 빈 줄 + 첨부 목록
const joinAttach = (text, paths) => [String(text || '').trim(), attachNote(paths)].filter(Boolean).join('\n\n');
// 메시지 → { text(목록 뺀 글), files(경로들) }
function splitAttach(text) {
  const files = [];
  const rest = String(text || '').replace(NOTE_RE, (_, list) => { for (const l of list.split('\n')) if (l.startsWith('- ')) files.push(l.slice(2).trim()); return '\n'; });
  return { text: rest.trim(), files };
}
// 30일 지난 날짜 폴더의 파일을 지운다(앱 시작 때)
function pruneOld(root, days = KEEP_DAYS) {
  let dirs = []; try { dirs = fs.readdirSync(root); } catch { return; }
  const cut = Date.now() - days * 86400000;
  for (const d of dirs) {
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m || new Date(+m[1], +m[2] - 1, +m[3]).getTime() >= cut) continue;
    const dir = path.join(root, d);
    try { for (const f of fs.readdirSync(dir)) { try { fs.unlinkSync(path.join(dir, f)); } catch {} } fs.rmdirSync(dir); } catch {}
  }
}

const ATTACH_CSS = `
  .atts{display:flex;flex-wrap:wrap;gap:8px}
  .atts[hidden]{display:none}
  .att{position:relative;display:flex;align-items:center;gap:6px;max-width:220px;height:56px;padding:0 26px 0 10px;border:1px solid var(--line2);border-radius:10px;background:var(--panel2,var(--panel));font-size:12.5px;color:var(--body,var(--ink))}
  .att span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .att.img{padding:0;width:56px;overflow:hidden}
  .att.img img{width:56px;height:56px;object-fit:cover;display:block}
  .att .x{position:absolute;top:3px;right:3px;width:18px;height:18px;border:0;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;font-size:12px;line-height:18px;padding:0;cursor:pointer}
  body.dragging::after{content:'여기에 놓으면 첨부돼요';position:fixed;inset:10px;display:flex;align-items:center;justify-content:center;border:2px dashed var(--accent-line,var(--accent));border-radius:16px;background:color-mix(in srgb,var(--bg) 82%,transparent);color:var(--accent);font-size:16px;font-weight:600;z-index:99;pointer-events:none}
`;
// 화면 스크립트(보고·폼 공용). o = { api(file) → Promise<{ok,path,name,image}>, tray, zone(붙여넣기 받는 곳), storeKey, onChange, say }
const ATTACH_JS = `
function setupAttach(o) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(o.storeKey) || '[]') || []; } catch (e) {}
  const save = () => { try { list.length ? localStorage.setItem(o.storeKey, JSON.stringify(list)) : localStorage.removeItem(o.storeKey); } catch (e) {} };
  const changed = () => { save(); draw(); if (o.onChange) o.onChange(); };
  function draw() {
    o.tray.textContent = ''; o.tray.hidden = !list.length;
    list.forEach((f, i) => {
      const chip = document.createElement('div'); chip.className = 'att' + (f.image ? ' img' : ''); chip.title = f.name;
      if (f.image) { const im = document.createElement('img'); im.src = 'file://' + encodeURI(f.path); im.alt = f.name; chip.appendChild(im); }
      else { const n = document.createElement('span'); n.textContent = '📄 ' + f.name; chip.appendChild(n); }
      const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', f.name + ' 빼기');
      x.addEventListener('click', () => { list.splice(i, 1); changed(); });
      chip.appendChild(x); o.tray.appendChild(chip);
    });
  }
  async function add(files) {
    for (const file of files) {
      if (list.length >= ${MAX_FILES}) { if (o.say) o.say('첨부는 ${MAX_FILES}개까지예요', 'bad'); break; }
      if (file.size > ${MAX_BYTES}) { if (o.say) o.say((file.name || '파일') + ': 30MB 넘는 파일은 첨부할 수 없어요', 'bad'); continue; }
      let r; try { r = await o.api({ name: file.name || '', type: file.type || '', data: new Uint8Array(await file.arrayBuffer()) }); }
      catch (e) { r = { ok: false, error: '파일을 읽지 못했어요(폴더는 첨부할 수 없어요)' }; }
      if (r && r.ok) { list.push({ path: r.path, name: r.name, image: !!r.image }); changed(); }
      else if (o.say) o.say('첨부 실패: ' + ((r && r.error) || '알 수 없음'), 'bad');
    }
  }
  // 글을 붙여 넣을 땐 그대로, 파일(스크린샷 등)이 있을 때만 첨부로
  o.zone.addEventListener('paste', (e) => { const fl = [...((e.clipboardData && e.clipboardData.files) || [])]; if (fl.length) { e.preventDefault(); add(fl); } });
  // 끌어다 놓기는 창 어디든. 기본 동작(파일로 화면 이동)은 막는다
  let depth = 0;
  document.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer ? e.dataTransfer.types : [])].includes('Files')) { depth++; document.body.classList.add('dragging'); } });
  document.addEventListener('dragleave', () => { if (depth > 0 && --depth === 0) document.body.classList.remove('dragging'); });
  document.addEventListener('dragover', (e) => { e.preventDefault(); });
  document.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; document.body.classList.remove('dragging'); const fl = [...((e.dataTransfer && e.dataTransfer.files) || [])]; if (fl.length) { add(fl); if (o.onDrop) o.onDrop(); } });
  draw();
  return { paths: () => list.map(f => f.path), count: () => list.length, clear: () => { list = []; changed(); } };
}
`;

module.exports = { saveAttachment, cleanPaths, attachNote, joinAttach, splitAttach, pruneOld, safeName, ATTACH_CSS, ATTACH_JS, IMAGE_EXT };
