const test = require('node:test'), assert = require('node:assert/strict');
const { cmpVersion, pickAsset, releaseNotes, createUpdater } = require('../lib/updater');
test('버전 비교는 숫자 단위 (1.0.10 > 1.0.9, v 접두어 무시)', () => {
  assert.ok(cmpVersion('1.0.10', '1.0.9') > 0);
  assert.ok(cmpVersion('v1.0.2', '1.0.1') > 0);
  assert.equal(cmpVersion('1.0.1', 'v1.0.1'), 0);
  assert.ok(cmpVersion('1.0.1', '1.1.0') < 0);
});
test('이 아키텍처용 zip만 고른다', () => {
  const rel = { assets: [{ name: 'Hoo-1.0.2-x64.zip' }, { name: 'Hoo-1.0.2-arm64.zip' }, { name: 'notes.txt' }] };
  assert.equal(pickAsset(rel, 'arm64').name, 'Hoo-1.0.2-arm64.zip');
  assert.equal(pickAsset(rel, 'x64').name, 'Hoo-1.0.2-x64.zip');
  assert.equal(pickAsset({ assets: [] }, 'arm64'), null);
});
test('dmg가 있으면 dmg 우선(이 아키텍처 이름 → 이름에 아키텍처 없는 dmg), 다른 아키텍처 dmg는 안 고름', () => {
  const both = { assets: [{ name: 'Hoo-1.1.2-arm64.zip' }, { name: 'Hoo-1.1.2-x64.dmg' }, { name: 'Hoo-1.1.2-arm64.dmg' }] };
  assert.equal(pickAsset(both, 'arm64').name, 'Hoo-1.1.2-arm64.dmg');
  assert.equal(pickAsset({ assets: [{ name: 'Hoo-1.1.2.dmg' }] }, 'arm64').name, 'Hoo-1.1.2.dmg');
  assert.equal(pickAsset({ assets: [{ name: 'Hoo-1.1.2-x64.dmg' }, { name: 'Hoo-1.1.2-arm64.zip' }] }, 'arm64').name, 'Hoo-1.1.2-arm64.zip');
});

test('릴리스 설명에서 목록 줄만 몇 개 뽑는다(굵게·백틱·링크 글만)', () => {
  const body = '## Hoo 1.1.4\n\n- **📌 카드** 추가\n* 맨 주소도 `링크`로\n- [변경](https://example.com) 보기\n- 넷째\n본문 줄';
  assert.deepEqual(releaseNotes(body), ['📌 카드 추가', '맨 주소도 링크로', '변경 보기']);
  assert.deepEqual(releaseNotes(''), []);
});
test('상태: 개발 실행에서 수동 확인은 오류 상태, 설치 중이 아니면 취소는 false', async () => {
  const seen = [];
  const u = createUpdater({ app: { isPackaged: false, getVersion: () => '1.1.3' }, onStatus: (s) => seen.push(s.state), log: () => {} });
  assert.equal(u.status.state, 'idle'); assert.equal(u.status.current, '1.1.3');
  assert.equal(await u.check({ manual: true }), null);
  assert.deepEqual(seen, ['error']);
  assert.equal(u.cancel(), false);
});
