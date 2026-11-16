'use strict';
/* 세션 창 목록의 프로젝트 폴더 (2026-11 사용자 요청 '프로젝트 군 별로 넣어두게', 시안 승인)
 *  · 자동 폴더 = git 저장소 루트의 '위' 폴더 이름(~/work/myorg/api/specs → 저장소 ~/work/myorg/api → 'myorg'). 저장소가 아니면 작업 폴더의 위.
 *    홈 바로 아래 저장소(~/hoo)는 '홈'. 세션이 하나뿐인 자동 폴더는 '기타' 하나로 모은다(이름을 바꾼 자동 폴더·직접 만든 폴더는 하나여도 유지).
 *  · 직접 옮기기는 저장소 루트(없으면 작업 폴더) 경로로 기억 → 같은 곳에서 새로 연 세션도 그 폴더로.
 *  · 설정 파일: { manual: [{key, name}], names: {key: 이름}, assign: {root: key}, order: [key] }
 */
const fs = require('fs'), path = require('path');

const ETC = 'etc';
const autoKey = (name) => 'a:' + name;

function gitRoot(cwd, exists = fs.existsSync) {
  let d = cwd;
  while (d && d !== path.dirname(d)) { try { if (exists(path.join(d, '.git'))) return d; } catch {} d = path.dirname(d); }
  return null;
}
function autoName(root, home) {
  const p = path.dirname(root);
  if (home && p === home) return '홈';
  return p === path.dirname(p) ? '/' : path.basename(p);
}
function emptyCfg() { return { manual: [], names: {}, assign: {}, order: [] }; }
function cleanCfg(c) {
  const d = emptyCfg(); if (!c || typeof c !== 'object') return d;
  if (Array.isArray(c.manual)) d.manual = c.manual.filter(m => m && typeof m.key === 'string' && typeof m.name === 'string').map(m => ({ key: m.key, name: m.name }));
  for (const k of ['names', 'assign']) if (c[k] && typeof c[k] === 'object') for (const [a, b] of Object.entries(c[k])) if (typeof b === 'string') d[k][a] = b;
  if (Array.isArray(c.order)) d.order = c.order.filter(k => typeof k === 'string');
  return d;
}

// items: [{ key, cwd, rank, ... }] → 항목마다 root·folder를 붙이고, 보여 줄 폴더 목록(순서대로)을 돌려준다
function group(items, cfg, { rootOf, home } = {}) {
  cfg = cleanCfg(cfg);
  const manual = new Map(cfg.manual.map(m => [m.key, m]));
  for (const it of items) {
    const root = it.cwd ? ((rootOf && rootOf(it.cwd)) || it.cwd) : '';
    it.root = root;
    const a = root && cfg.assign[root], ok = !!a && (manual.has(a) || a === ETC || a.startsWith('a:')); // 풀어 버린 폴더로 기억된 건 무시
    it.folder = ok ? a : root ? autoKey(autoName(root, home)) : ETC;
    it.pinned = ok; // 직접 옮긴 것
  }
  // 세션 하나짜리 자동 폴더 → 기타(직접 옮겨 넣었거나 이름을 바꾼 자동 폴더는 유지)
  const count = new Map(); for (const it of items) count.set(it.folder, (count.get(it.folder) || 0) + 1);
  for (const it of items) if (it.folder.startsWith('a:') && count.get(it.folder) === 1 && !it.pinned && !cfg.names[it.folder]) it.folder = ETC;
  const used = new Set(items.map(it => it.folder));
  const keys = new Set([...cfg.manual.map(m => m.key), ...used]); // 직접 만든 폴더는 비어도 보인다
  const nameOf = (k) => manual.has(k) ? manual.get(k).name : cfg.names[k] || (k === ETC ? '기타' : k.startsWith('a:') ? k.slice(2) : k);
  const ordered = cfg.order.filter(k => keys.has(k));
  const rest = [...keys].filter(k => !ordered.includes(k)).sort((a, b) => (a === ETC) - (b === ETC) || nameOf(a).localeCompare(nameOf(b)));
  const folders = [...ordered, ...rest].map(k => ({ key: k, name: nameOf(k), manual: manual.has(k) }));
  return { items, folders };
}

// 폴더 설정 파일 + 조작. 바뀌면 바로 저장
function createFolderStore(file, { home } = {}) {
  let cfg = emptyCfg();
  try { cfg = cleanCfg(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
  const save = () => { try { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2)); fs.renameSync(tmp, file); } catch {} };
  const roots = new Map(); // cwd → { root, at } (저장소 루트는 잘 안 바뀐다 — 5분 캐시)
  const rootOf = (cwd) => {
    const c = roots.get(cwd); if (c && Date.now() - c.at < 300000) return c.root;
    const root = gitRoot(cwd) || cwd; roots.set(cwd, { root, at: Date.now() }); return root;
  };
  const name = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return {
    group: (items) => group(items, cfg, { rootOf, home }),
    rootOf,
    get cfg() { return cfg; },
    move(root, key) { if (!root) return; if (key) cfg.assign[root] = key; else delete cfg.assign[root]; save(); },
    create(n) { n = name(n); if (!n) return null; const key = 'm:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); cfg.manual.push({ key, name: n }); save(); return key; },
    rename(key, n) {
      n = name(n); const m = cfg.manual.find(x => x.key === key);
      if (m) { if (n) m.name = n; } else if (n) cfg.names[key] = n; else delete cfg.names[key];
      save();
    },
    remove(key) { // 직접 만든 폴더만 — 세션은 자동 폴더로 돌아간다
      if (!cfg.manual.some(m => m.key === key)) return;
      cfg.manual = cfg.manual.filter(m => m.key !== key); cfg.order = cfg.order.filter(k => k !== key);
      for (const [r, k] of Object.entries(cfg.assign)) if (k === key) delete cfg.assign[r];
      save();
    },
    setOrder(keys) { if (Array.isArray(keys)) { cfg.order = keys.filter(k => typeof k === 'string'); save(); } },
  };
}

module.exports = { group, gitRoot, autoName, createFolderStore, ETC };
