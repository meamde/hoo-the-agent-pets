'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { group, gitRoot, autoName, createFolderStore, ETC } = require('../lib/folders');

const HOME = '/home/u';
// 가짜 저장소: 이 경로들에 .git이 있다
const repos = new Set(['/home/u/work/myorg/api', '/home/u/work/myorg/web', '/home/u/work/sampleproj/cli', '/home/u/work/sampleproj/docs', '/home/u/hoo', '/home/u/work/solo/one']);
const rootOf = (cwd) => gitRoot(cwd, (p) => repos.has(path.dirname(p)) && p.endsWith('.git')) || cwd;

test('자동 폴더: git 저장소 루트의 위 폴더 이름, 하위 폴더 세션도 같은 묶음', () => {
  assert.equal(rootOf('/home/u/work/myorg/api/specs/v2'), '/home/u/work/myorg/api');
  assert.equal(autoName('/home/u/work/myorg/api', HOME), 'myorg');
  assert.equal(autoName('/home/u/hoo', HOME), '홈');
  const items = [{ key: 'a', cwd: '/home/u/work/myorg/api/specs' }, { key: 'b', cwd: '/home/u/work/myorg/web' }, { key: 'c', cwd: '/home/u/work/sampleproj/cli' }, { key: 'd', cwd: '/home/u/work/sampleproj/docs' }];
  const g = group(items, {}, { rootOf, home: HOME });
  assert.deepEqual(items.map(i => i.folder), ['a:myorg', 'a:myorg', 'a:sampleproj', 'a:sampleproj']);
  assert.deepEqual(g.folders.map(f => f.name), ['myorg', 'sampleproj']);
});

test('세션 하나뿐인 자동 폴더는 기타로, 직접 만든 폴더·이름 바꾼 폴더는 하나여도 유지', () => {
  const items = [{ key: 'a', cwd: '/home/u/work/myorg/api' }, { key: 'b', cwd: '/home/u/work/myorg/web' }, { key: 'c', cwd: '/home/u/work/solo/one' }, { key: 'd', cwd: '/home/u/hoo' }];
  const g = group(items, {}, { rootOf, home: HOME });
  assert.deepEqual(items.map(i => i.folder), ['a:myorg', 'a:myorg', ETC, ETC]);
  assert.equal(g.folders[g.folders.length - 1].name, '기타'); // 기타는 맨 뒤
  const cfg = { manual: [{ key: 'm:1', name: '개인', }, { key: 'm:2', name: '빈 폴더' }], names: { 'a:solo': '혼자' }, assign: { '/home/u/hoo': 'm:1' }, order: [] };
  const items2 = items.map(i => ({ key: i.key, cwd: i.cwd }));
  const g2 = group(items2, cfg, { rootOf, home: HOME });
  assert.deepEqual(items2.map(i => i.folder), ['a:myorg', 'a:myorg', 'a:solo', 'm:1']);
  assert.ok(g2.folders.some(f => f.key === 'm:2' && f.manual), '직접 만든 빈 폴더도 보임');
  assert.equal(g2.folders.find(f => f.key === 'a:solo').name, '혼자');
});

test('폴더 순서·옮기기·풀기는 설정 파일에 남는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-')), file = path.join(dir, 'f.json');
  const st = createFolderStore(file, { home: HOME });
  const k = st.create('  회사   서비스 ');
  assert.equal(st.cfg.manual[0].name, '회사 서비스');
  st.move('/home/u/work/myorg/api', k); st.setOrder([k, 'a:myorg']); st.rename('a:myorg', 'MyOrg');
  const again = createFolderStore(file, { home: HOME });
  assert.equal(again.cfg.assign['/home/u/work/myorg/api'], k);
  assert.deepEqual(again.cfg.order, [k, 'a:myorg']);
  assert.equal(again.cfg.names['a:myorg'], 'MyOrg');
  again.remove(k);
  assert.equal(again.cfg.assign['/home/u/work/myorg/api'], undefined, '풀면 세션은 자동 폴더로');
  assert.deepEqual(again.cfg.order, ['a:myorg']);
  again.remove('a:myorg'); // 자동 폴더는 풀 수 없음
  assert.equal(again.cfg.names['a:myorg'], 'MyOrg');
});

test('없어진 폴더로 기억된 세션은 자동 폴더로', () => {
  const items = [{ key: 'a', cwd: '/home/u/work/myorg/api' }, { key: 'b', cwd: '/home/u/work/myorg/web' }];
  group(items, { assign: { '/home/u/work/myorg/api': 'm:gone' } }, { rootOf, home: HOME });
  assert.equal(items[0].folder, 'a:myorg');
});
