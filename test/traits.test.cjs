// 서브펫 개성: 세션 이름 → 액세서리. 같은 기본 이름이면 언제나 같은 모습, 끝의 중복 방지 꼬리(-81, (2))는 무시
const test = require('node:test'), assert = require('node:assert/strict');
global.window = {}; require('../sprites.js'); const D = global.window.DotSprites;
const pick = (t) => t && { hat: t.hat, eyewear: t.eyewear, neck: t.neck, mark: t.mark, cheek: t.cheek, colors: t.colors };

test('기본 이름: 끝의 16진수 두 글자·(숫자) 꼬리만 뗀다', () => {
  assert.equal(D.baseName('myproj-81'), 'myproj'); assert.equal(D.baseName('myproj-e4'), 'myproj');
  assert.equal(D.baseName('작업 정리 (2)'), '작업 정리'); assert.equal(D.baseName('web-app'), 'web-app'); assert.equal(D.baseName('api-v2'), 'api-v2');
});
test('같은 기본 이름 = 같은 모습, 다른 이름은 대체로 다른 모습', () => {
  assert.deepEqual(pick(D.traitsFor('myproj-81')), pick(D.traitsFor('myproj-3c')));
  assert.deepEqual(pick(D.traitsFor('sampleproj')), pick(D.traitsFor('sampleproj (3)')));
  const names = Array.from({ length: 40 }, (_, i) => 'proj' + i), looks = new Set(names.map(n => JSON.stringify(pick(D.traitsFor(n)))));
  assert.ok(looks.size >= 35, '40개 이름 중 겹치는 모습이 너무 많음: ' + looks.size);
});
test('빈 이름은 액세서리 없음, 그 외엔 최소 하나는 단다', () => {
  assert.equal(D.traitsFor(''), null);
  for (let i = 0; i < 200; i++) { const t = D.traitsFor('n' + i); assert.ok(t.hat !== 'none' || t.eyewear !== 'none' || t.neck !== 'none' || t.mark !== 'none'); }
});
test('모든 상태 프레임에 액세서리를 얹어도 그리드 크기 유지(정면·옆모습)', () => {
  const t = D.traitsFor('myproj');
  for (const st of D.STATES.chick) { const g = D.DotSprite.frame('chick', st, 0.4); D.accessorize(g, Object.assign({}, t, { hat: 'tophat', eyewear: 'shades', neck: 'bowtie', mark: 'anchor' }), st === 'walk'); assert.equal(g.length, 30); assert.ok(g.every(r => r.length === 24)); }
});
test('몸 색은 이름과 상관없이 기본 팔레트 그대로', () => {
  for (const n of ['myproj', 'web-app', 'docs-site']) for (const pal of ['claude', 'codex']) { const p = D.tinted(pal, D.traitsFor(n)); for (const i of [1, 2, 3, 4, 9, 11]) assert.equal(p[i], D.PAL[pal][i]); }
});
