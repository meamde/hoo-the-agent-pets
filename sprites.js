/* Hoo — 도트(픽셀) 기본 캐릭터 렌더러: 부엉이 가족
 *
 * 기본 캐릭터는 이미지 파일이 아니라 여기서 프레임 단위로 캔버스에 그린다.
 *  - 아기 부엉(chick, 24×30 그리드·위 4행은 이펙트 여백): 세션펫 기본. 3x = 72×90px
 *  - 어미 부엉(mother, 30×34 그리드): 메인펫 기본. 4x = 120×136px (round(S.size/32) 정수 배율)
 * 정면(치비: 큰 머리·아주 큰 눈·귀깃)이 기본 시점이고, **걷기(walk)만 옆모습** 스프라이트를 쓴다
 * (좌우 방향은 pet.js render()가 scaleX로 반전). 픽셀 프레임은 12fps로 그리고,
 * 점프/갸우뚱/늘썩/착지 스쿼시는 기존 CSS 모션(.sbody/.sbounce/#pet.anim-*)이 그대로 담당한다.
 * 그리드 바닥(마지막 행)이 발 = 회전축(50% 100%)과 일치하도록 그린다.
 * 커스텀 이미지를 지정한 펫은 이 렌더러를 쓰지 않는다(기존 <img> 경로 유지).
 */
(function () {
  'use strict';

  // ── 팔레트 (인덱스 → 색). 1 외곽선 2 몸 3 하이라이트 4 배·얼굴(크림) 5 부리 6 부리 그늘 7 눈 흰자 8 눈동자 9 볼
  //    10 발 11 몸 그늘(날개 줄) 12/13 스카프 14 Z 15 흰 반짝 16 노트북 그늘 17 노트북 18 화면 19 비트 스파크 20~ 색종이
  const COMMON = { 5: '#f7c94b', 6: '#c98f1c', 7: '#ffffff', 8: '#2a1b18', 10: '#d9a133', 14: '#8fb3ff', 15: '#ffffff', 16: '#2f3340', 17: '#5d6270', 18: '#8fd3ff', 19: '#ffd76a', 20: '#f7c94b', 21: '#ff9a8a', 22: '#8fd3ff', 23: '#8b95f3', 24: '#7fc8b0', 25: '#e8e6de' };
  const PAL = {
    // 클로드 오렌지 (Claude 세션 · 메인펫). 스카프는 민트
    claude: Object.assign({}, COMMON, { 1: '#5a2717', 2: '#e8865f', 3: '#f7b592', 4: '#fbe7d3', 9: '#ff9a8a', 11: '#c9663f', 12: '#7fc8b0', 13: '#5aa892' }),
    // 페리윙클(하늘~보라) — Codex 세션. 스카프는 노랑
    codex: Object.assign({}, COMMON, { 1: '#2a2c70', 2: '#8b95f3', 3: '#c1c7ff', 4: '#eef0ff', 9: '#ffa3d1', 11: '#6b74d6', 12: '#ffd27f', 13: '#e0ac4f' }),
  };
  const CODEX_ACCENT = PAL.codex[2];

  const inC = (x, y, cx, cy, r) => { const dx = x + .5 - cx, dy = y + .5 - cy; return dx * dx + dy * dy <= r * r; };
  const inE = (x, y, cx, cy, rx, ry) => { const dx = (x + .5 - cx) / rx, dy = (y + .5 - cy) / ry; return dx * dx + dy * dy <= 1; };
  const blink = (t, period, at) => ((t + at) % period) < 0.14;
  const makeGrid = (W, H) => Array.from({ length: H }, () => new Array(W).fill(0));
  const setter = (g, W, H, oy) => (x, y, c) => { y += oy || 0; if (x >= 0 && x < W && y >= 0 && y < H) g[y][x] = c; };
  const each = (pts, fn) => pts.forEach(([x, y]) => fn(x, y));

  // 실루엣(원의 합집합) 채우기 + 외곽선. fill(x,y)로 안쪽 색 결정
  function silhouette(set, W, H, circles, fill) {
    const inside = (x, y) => circles.some(c => inC(x, y, c[0], c[1], c[2]));
    for (let y = -4; y < H; y++) for (let x = 0; x < W; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1);
      set(x, y, edge ? 1 : fill(x, y));
    }
  }
  // 외곽선 있는 타원(날개). bars: 그늘 줄을 넣을 (y - cy) 오프셋 목록
  function ovalWing(set, cx, cy, rx, ry, bars) {
    for (let y = Math.floor(cy - ry) - 1; y <= cy + ry + 1; y++) for (let x = Math.floor(cx - rx) - 1; x <= cx + rx + 1; x++) {
      if (!inE(x, y, cx, cy, rx, ry)) continue;
      const e = !inE(x + 1, y, cx, cy, rx, ry) || !inE(x - 1, y, cx, cy, rx, ry) || !inE(x, y + 1, cx, cy, rx, ry) || !inE(x, y - 1, cx, cy, rx, ry);
      set(x, y, e ? 1 : (bars.includes(y - Math.floor(cy)) && x > cx - rx + 1.5 && x < cx + rx - 1.5 ? 11 : 2));
    }
  }
  // 부엉이 눈: 어두운 테 + 흰자 + 눈동자(px,py로 시선). kind: open|wide|closed|happy
  function owlEye(set, cx, cy, ring, white, pupil, kind, px, py) {
    for (let y = Math.floor(cy - ring) - 1; y <= cy + ring + 1; y++) for (let x = Math.floor(cx - ring) - 1; x <= cx + ring + 1; x++) if (inE(x, y, cx, cy, ring, ring)) set(x, y, inE(x, y, cx, cy, white, white) ? 7 : 1);
    const w = Math.floor(white);
    if (kind === 'closed') { for (let x = Math.ceil(cx - w); x < cx + w; x++) set(x, Math.floor(cy), 1); return; }
    if (kind === 'happy') { const y0 = Math.floor(cy) - 1; set(Math.ceil(cx - w), y0 + 1, 1); set(Math.ceil(cx - w) + 1, y0, 1); for (let x = Math.ceil(cx - w) + 2; x < cx + w - 2; x++) set(x, y0 - (w > 3 ? 1 : 0), 1); set(Math.floor(cx + w) - 2, y0, 1); set(Math.floor(cx + w) - 1, y0 + 1, 1); return; }
    const s = kind === 'wide' ? pupil * 0.62 : pupil;
    const ex = cx + (px || 0), ey = cy + (py || 0);
    for (let y = Math.floor(ey - s) - 1; y <= ey + s + 1; y++) for (let x = Math.floor(ex - s) - 1; x <= ex + s + 1; x++) if (inE(x, y, ex, ey, s, s + .3)) set(x, y, 8);
    set(Math.floor(ex) - 1, Math.floor(ey) - 1, 15); if (pupil > 1.8) set(Math.floor(ex) + 1, Math.floor(ey) + 1, 15);
  }
  // 발: 2px 폭 + 발가락 행(4px). lift면 발가락 없이 한 칸
  function foot(set, x, top, lift, side) {
    set(x, top, 10); set(x + 1, top, 10);
    if (lift) return;
    if (side) { set(x, top + 1, 10); set(x + 1, top + 1, 10); set(x + 2, top + 1, 10); set(x + 3, top + 1, 10); }
    else { set(x - 1, top + 1, 10); set(x, top + 1, 10); set(x + 1, top + 1, 10); set(x + 2, top + 1, 10); }
  }

  // ── 아기 부엉 (세션펫) 24×30, 그림 원점 OY=4 ──
  const CW = 24, CH = 30, COY = 4;
  const P0 = { eye: 'open', px: 0, py: 0, wingDy: 0, legL: 0, legR: 0, liftL: 0, liftR: 0, ear: 0 };
  // 정면
  function chickFront(p) {
    p = Object.assign({}, P0, p); const g = makeGrid(CW, CH), set = setter(g, CW, CH, COY);
    silhouette(set, CW, 26, [[12, 14, 9.4]], (x, y) => inE(x, y, 12, 18, 5.2, 4.6) ? 4 : (inC(x, y, 8, 8, 2.6) ? 3 : 2));
    const e = p.ear; // 귀깃(양쪽 삼각) — ear로 살짝 들썩
    each([[4, 5], [5, 4], [6, 3], [5, 5], [6, 4], [6, 5], [7, 4]], (x, y) => set(x, y - e, 2)); each([[3, 5], [4, 4], [5, 3], [6, 2], [7, 3]], (x, y) => set(x, y - e, 1));
    each([[19, 5], [18, 4], [17, 3], [18, 5], [17, 4], [17, 5], [16, 4]], (x, y) => set(x, y - e, 2)); each([[20, 5], [19, 4], [18, 3], [17, 2], [16, 3]], (x, y) => set(x, y - e, 1));
    owlEye(set, 7.5, 10.5, 3.6, 2.7, 1.6, p.eye, p.px, p.py); owlEye(set, 16.5, 10.5, 3.6, 2.7, 1.6, p.eye, p.px, p.py);
    set(12, 12, 5); set(11, 13, 5); set(12, 13, 5); set(12, 14, 6); // 부리
    set(4, 14, 9); set(19, 14, 9); // 볼
    const wy = 16 + p.wingDy; for (let y = wy; y < wy + 4; y++) { set(4, y, 11); set(19, y, 11); } // 날개 무늬
    foot(set, 8 + p.legL, 24, p.liftL, false); foot(set, 14 + p.legR, 24, p.liftR, false);
    return g;
  }
  // 옆모습(오른쪽 보기) — 걷기용
  function chickSide(p) {
    p = Object.assign({}, P0, p); const g = makeGrid(CW, CH), set = setter(g, CW, CH, COY);
    silhouette(set, CW, 26, [[12, 14, 9.4]], (x, y) => inE(x, y, 14.5, 18.5, 4.6, 4.4) ? 4 : (inC(x, y, 8, 8, 2.6) ? 3 : 2));
    each([[7, 5], [8, 4], [8, 5], [9, 5]], (x, y) => set(x, y, 2)); each([[6, 5], [7, 4], [8, 3], [9, 4]], (x, y) => set(x, y, 1));
    each([[15, 5], [16, 4], [16, 5], [17, 3], [17, 4], [17, 5], [18, 5]], (x, y) => set(x, y, 2)); each([[14, 5], [15, 4], [16, 3], [17, 2], [18, 3], [18, 4], [19, 5]], (x, y) => set(x, y, 1));
    owlEye(set, 16, 10.5, 3.8, 2.9, 1.6, p.eye, p.px + 0.6, p.py);
    set(21, 12, 5); set(22, 12, 5); set(21, 13, 6); set(23, 12, 6); set(20, 14, 9);
    ovalWing(set, 7.5, 16 + p.wingDy, 4.2, 4.4, [-1, 1]);
    each([[2, 19], [1, 20], [2, 20], [1, 21], [2, 21], [3, 21]], (x, y) => set(x, y, 11)); each([[1, 19], [0, 20], [0, 21], [0, 22], [1, 22], [2, 22], [3, 22]], (x, y) => set(x, y, 1)); // 꼬리
    foot(set, 8 + p.legL, 24, p.liftL, true); foot(set, 13 + p.legR, 24, p.liftR, true);
    return g;
  }
  const FX = {
    laptop: (g, t, W, H, x0, y0, tall) => { const set = setter(g, W, H, 0); // 오른쪽 아래 노트북(옆에서 본 모양) + 화면에서 솟는 비트
      for (let x = x0; x <= W - 1; x++) { set(x, H - 3, 17); set(x, H - 2, 16); }
      for (let y = y0; y <= H - 4; y++) { set(W - 3, y, 17); set(W - 2, y, 18); set(W - 1, y, 17); }
      set(W - 2, y0, 17); set(W - 2, H - 4, 17);
      for (let i = 0; i < 3; i++) { const y = y0 - 1 - Math.floor(((t * 6) + i * 5) % tall); set(W - 3 + (i % 3), y, 19); } },
    confetti: (g, t, W, H) => { const set = setter(g, W, H, 0); const cols = [20, 21, 22, 23, 24, 9, 5];
      for (let i = 0; i < 9; i++) { const x = (i * 7 + 3) % W; const y = Math.floor((t * 9 + i * 4.3) % (H - 4)); set(x, y, cols[i % cols.length]); } },
    question: (g, t) => { const set = setter(g, CW, CH, 0); const bob = Math.floor(t * 3) % 2, ox = 19, oy = bob;
      each([[0, 0], [1, 0], [2, 0], [2, 1], [1, 2], [1, 4]], (x, y) => set(ox + x, oy + y, 19)); },
    dust: (g, dt, W, H, lx, rx) => { const set = setter(g, W, H, 0); const s = Math.floor(dt * 6);
      each([[lx - s, H - 1], [lx - 1 - s, H - 2 - Math.min(s, 1)], [rx + s, H - 1], [rx + 1 + s, H - 2 - Math.min(s, 1)]], (x, y) => set(x, y, 25)); },
  };
  const WALK = [{ legL: -1, legR: 1 }, { liftL: 1 }, { legL: 1, legR: -1 }, { liftR: 1 }];
  const look = (t, period, from, to) => ((t % period) > from && (t % period) < to);
  // 상태 → t(초) 시점의 프레임. dt = 상태 진입 후 경과초
  const CHICK = {
    idle: (t) => chickFront({ eye: blink(t, 3.4, 0) ? 'closed' : 'open', px: look(t, 7, 4.2, 5.6) ? 1 : (look(t, 7, 1.5, 2.3) ? -1 : 0), ear: Math.sin(t * 2.1) > .8 ? 1 : 0 }),
    walk: (t) => { const ph = Math.floor(t * 8) % 4; return chickSide(Object.assign({ wingDy: ph % 2, eye: blink(t, 4.1, 1) ? 'closed' : 'open' }, WALK[ph])); },
    work: (t) => { const g = chickFront({ px: 1, py: 1, eye: blink(t, 5, 2) ? 'closed' : 'open', wingDy: Math.floor(t * 10) % 2 }); FX.laptop(g, t, CW, CH, 16, 22, 12); return g; },
    done: (t) => { const g = chickFront({ eye: 'happy', wingDy: -2 + Math.floor(t * 6) % 2, ear: Math.floor(t * 6) % 2 }); FX.confetti(g, t, CW, CH); return g; },
    wait: (t) => { const g = chickFront({ px: 1, py: -1, liftR: Math.floor(t * 4) % 2, eye: blink(t, 3, 0) ? 'closed' : 'open' }); FX.question(g, t); return g; },
    drag: (t) => chickFront({ eye: 'wide', legL: -2, legR: 2, liftL: Math.floor(t * 5) % 2, liftR: (Math.floor(t * 5) + 1) % 2, wingDy: -3 + Math.floor(t * 8) % 2 }),
    fall: (t) => chickFront({ eye: 'wide', wingDy: -3, legL: -1, legR: 1 }),
    land: (t, dt) => { const g = chickFront({}); if (dt < 0.5) FX.dust(g, dt, CW, CH, 6, 17); return g; },
    bye: (t) => chickFront({ eye: 'happy', wingDy: -3 + Math.floor(t * 8) % 2, ear: 1 }),
    sleep: () => chickFront({ eye: 'closed', wingDy: 1 }), // 눈 감고 쉬는 정지 그림(세션 창 목록의 쉬는 세션)
  };

  // ── 어미 부엉 (메인펫) 30×34 — 아기보다 확실히 크고, 긴 귀깃·속눈썹·스카프·깃 줄 3 ──
  const MW = 30, MH = 34;
  const M0 = { eye: 'open', px: 0, py: 0, wingDy: 0, legL: 0, legR: 0, liftL: 0, liftR: 0, droop: 0 };
  function motherFront(p) {
    p = Object.assign({}, M0, p); const g = makeGrid(MW, MH), set = setter(g, MW, MH, 0);
    silhouette(set, MW, MH, [[15, 19, 12.2]], (x, y) => inE(x, y, 15, 24, 6.4, 5.8) ? 4 : (inC(x, y, 10, 11, 3.4) ? 3 : 2));
    const d = p.droop; // 잠들면 귀깃이 처진다
    each([[4, 8], [5, 7], [6, 6], [7, 5], [5, 8], [6, 7], [7, 6], [8, 5], [6, 8], [7, 7], [8, 6], [7, 8], [8, 7], [8, 8]], (x, y) => set(x, y + d, 2)); each([[3, 8], [4, 7], [5, 6], [6, 5], [7, 4], [8, 4], [9, 5], [9, 6]], (x, y) => set(x, y + d, 1));
    each([[25, 8], [24, 7], [23, 6], [22, 5], [24, 8], [23, 7], [22, 6], [21, 5], [23, 8], [22, 7], [21, 6], [22, 8], [21, 7], [21, 8]], (x, y) => set(x, y + d, 2)); each([[26, 8], [25, 7], [24, 6], [23, 5], [22, 4], [21, 4], [20, 5], [20, 6]], (x, y) => set(x, y + d, 1));
    owlEye(set, 9, 13.5, 4.6, 3.5, 2.1, p.eye, p.px, p.py); owlEye(set, 21, 13.5, 4.6, 3.5, 2.1, p.eye, p.px, p.py);
    set(4, 9, 1); set(5, 8, 1); set(25, 9, 1); set(24, 8, 1); // 속눈썹
    set(15, 16, 5); set(14, 17, 5); set(15, 17, 5); set(16, 17, 5); set(15, 18, 6);
    set(3, 19, 9); set(4, 19, 9); set(26, 19, 9); set(25, 19, 9);
    for (let x = 8; x <= 22; x++) { set(x, 20, 12); set(x, 21, 13); } set(21, 22, 12); set(22, 22, 12); set(22, 23, 13); set(23, 23, 12); set(23, 24, 13); // 스카프
    const wy = 23 + p.wingDy; for (let y = wy; y < wy + 6; y++) { set(4, y, 11); set(25, y, 11); if (y % 2) { set(5, y, 11); set(24, y, 11); } }
    foot(set, 10 + p.legL, 32, p.liftL, false); foot(set, 18 + p.legR, 32, p.liftR, false);
    return g;
  }
  function motherSide(p) {
    p = Object.assign({}, M0, p); const g = makeGrid(MW, MH), set = setter(g, MW, MH, 0);
    silhouette(set, MW, MH, [[15, 19, 12.2]], (x, y) => inE(x, y, 18.5, 25, 6, 5.6) ? 4 : (inC(x, y, 10, 11, 3.4) ? 3 : 2));
    each([[8, 7], [9, 6], [9, 7], [10, 7], [10, 6]], (x, y) => set(x, y, 2)); each([[7, 7], [8, 6], [9, 5], [10, 5], [11, 6]], (x, y) => set(x, y, 1));
    each([[19, 7], [20, 6], [20, 7], [21, 5], [21, 6], [21, 7], [22, 6], [22, 7], [23, 7]], (x, y) => set(x, y, 2)); each([[18, 7], [19, 6], [20, 5], [21, 4], [22, 4], [22, 5], [23, 6], [24, 7]], (x, y) => set(x, y, 1));
    owlEye(set, 20.5, 13.5, 4.8, 3.6, 2.1, p.eye, p.px + 0.7, p.py);
    set(16, 9, 1); set(25, 9, 1); set(26, 10, 1);
    set(27, 15, 5); set(28, 15, 5); set(29, 15, 6); set(27, 16, 6); set(28, 16, 6); set(26, 18, 9);
    for (let x = 6; x <= 24; x++) if (inC(x, 20, 15, 19, 12.2)) { set(x, 20, 12); set(x, 21, 13); } set(23, 22, 12); set(24, 22, 12); set(24, 23, 13); set(25, 23, 12); set(25, 24, 13);
    ovalWing(set, 9, 25 + p.wingDy, 5.4, 5.4, [-2, 0, 2]);
    each([[2, 26], [1, 27], [2, 27], [1, 28], [2, 28], [3, 28], [1, 29], [2, 29], [3, 29]], (x, y) => set(x, y, 11)); each([[1, 26], [0, 27], [0, 28], [0, 29], [0, 30], [1, 30], [2, 30], [3, 30], [4, 30]], (x, y) => set(x, y, 1));
    foot(set, 10 + p.legL, 32, p.liftL, true); foot(set, 17 + p.legR, 32, p.liftR, true);
    return g;
  }
  const MOTHER = {
    idle: (t) => motherFront({ eye: blink(t, 3.9, 0.7) ? 'closed' : 'open', px: look(t, 9, 5, 6.5) ? 1 : (look(t, 9, 2, 2.8) ? -1 : 0) }),
    walk: (t) => { const ph = Math.floor(t * 7) % 4; return motherSide(Object.assign({ wingDy: ph % 2, eye: blink(t, 4.4, 1) ? 'closed' : 'open' }, WALK[ph])); },
    work: (t) => { const g = motherFront({ px: 1, py: 1, eye: blink(t, 5, 2) ? 'closed' : 'open', wingDy: Math.floor(t * 10) % 2 }); FX.laptop(g, t, MW, MH, 21, 24, 14); return g; },
    sleep: (t) => motherFront({ eye: 'closed', droop: 2, wingDy: 1 }),
    drag: (t) => motherFront({ eye: 'wide', legL: -2, legR: 2, liftL: Math.floor(t * 5) % 2, liftR: (Math.floor(t * 5) + 1) % 2, wingDy: -3 + Math.floor(t * 8) % 2 }),
    fall: (t) => motherFront({ eye: 'wide', wingDy: -3, legL: -1, legR: 1 }),
    land: (t, dt) => { const g = motherFront({}); if (dt < 0.5) FX.dust(g, dt, MW, MH, 7, 22); return g; },
  };


  // ── 서브펫 개성(액세서리) — 세션 이름으로 정해진다(2026-10, 사용자 요청) ──
  // 같은 이름이면 언제 다시 떠도 같은 모습. 이름 끝의 중복 방지 꼬리(`-81` 같은 16진수 두 글자, ` (2)`)는 세션을 이어서 열면
  // 새로 붙을 수 있어서 빼고 해시한다. 커스텀 이미지 펫에는 적용하지 않는다(도트 아기 부엉이에만).
  // 항목마다 10종(+없음): 모자·안경·목·배 문신·볼. 색도 이름으로 정한다 —
  //  · 몸 색은 바꾸지 않는다(사용자 결정 — Claude 오렌지/Codex 보라 그대로)
  //  · 액세서리: 색상환 어디든, 채도 60~78%·밝기 50~60% (너무 칙칙하거나 형광이 되지 않게). 둘째 색은 첫 색과 120~240° 떨어진 색
  // 팔레트 26~34: 26 주색 27 주색 그늘 28 금 29 어두운색(렌즈·모자) 30 렌즈 반짝 31 문신 32 둘째 색 33 둘째 색 그늘 34 은
  function baseName(name) { return String(name || '').trim().replace(/\s*\(\d+\)$/, '').replace(/-[0-9a-f]{2}$/i, '').trim(); }
  function hash32(str) { let h = 0x811c9dc5; for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const pickW = (r, table) => { const total = table.reduce((a, [, w]) => a + w, 0); let x = r() * total; for (const [v, w] of table) { if ((x -= w) < 0) return v; } return table[0][0]; };
  // 색 계산 (HSL)
  function hsl(h, s, l) { h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))); return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join(''); }
  // 이름별 팔레트 = 기본 팔레트(몸 색 그대로) + 액세서리 색 (캐시)
  const tintCache = new Map();
  function tinted(palName, tr) {
    const k = palName + '|' + tr.key; if (tintCache.has(k)) return tintCache.get(k);
    const base = PAL[palName] || PAL.claude, out = Object.assign({}, base, tr.colors);
    if (tintCache.size > 200) tintCache.clear(); tintCache.set(k, out); return out;
  }

  const HATS = [['none', 4], ['beanie', 1], ['cap', 1], ['crown', 1], ['tophat', 1], ['flower', 1], ['bow', 1], ['party', 1], ['sprout', 1], ['beret', 1], ['headphones', 1]];
  const EYEWEAR = [['none', 8], ['round', 1], ['square', 1], ['shades', 1], ['monocle', 1], ['heart', 1], ['star', 1], ['goggles', 1], ['eyepatch', 1], ['3d', 1], ['visor', 1]];
  const NECK = [['none', 7], ['bowtie', 1], ['bandana', 1], ['beads', 1], ['scarf', 1], ['necktie', 1], ['bell', 1], ['medal', 1], ['lei', 1], ['chain', 1], ['pendant', 1]];
  const MARK = [['none', 7], ['heart', 1], ['star', 1], ['bolt', 1], ['moon', 1], ['anchor', 1], ['flower', 1], ['paw', 1], ['note', 1], ['diamond', 1], ['skull', 1]];
  const CHEEK = [['blush', 6], ['freckles', 1], ['stripes', 1], ['bandaid', 1], ['scar', 1], ['mole', 1], ['whiskers', 1], ['heart', 1], ['star', 1], ['swirl', 1]];
  // 이름 → 모습. 빈 이름이면 null(맨 부엉이)
  function traitsFor(name) {
    const key = baseName(name); if (!key) return null;
    const r = rng(hash32(key));
    const tr = { key, hat: pickW(r, HATS), eyewear: pickW(r, EYEWEAR), neck: pickW(r, NECK), mark: pickW(r, MARK), cheek: pickW(r, CHEEK) };
    const h1 = r() * 360, s1 = 60 + r() * 18, l1 = 50 + r() * 10, h2 = h1 + 120 + r() * 120, s2 = 58 + r() * 18, l2 = 50 + r() * 10;
    tr.colors = { 26: hsl(h1, s1, l1), 27: hsl(h1, s1, l1 - 18), 28: '#f5c542', 29: '#26262e', 30: '#9fd8ff', 31: hsl(r() * 360, 40 + r() * 12, 32 + r() * 6), 32: hsl(h2, s2, l2), 33: hsl(h2, s2, l2 - 18), 34: '#c9ced6' };
    r(); r(); // (예전 몸 색 조정 몫 — 난수 순서를 지켜 다른 항목의 결과가 바뀌지 않게)
    // 맨 부엉이만 나오지 않게: 하나도 없으면 모자 하나는 쓴다
    if (tr.hat === 'none' && tr.eyewear === 'none' && tr.neck === 'none' && tr.mark === 'none') tr.hat = HATS[1 + Math.floor(r() * (HATS.length - 1))][0];
    return tr;
  }
  const PATTERNS = { // 배 문신 (# = 문신 색). 배 가운데에 맞춰 놓는다
    heart: ['.#.#.', '#####', '.###.', '..#..'], star: ['..#..', '#####', '.###.', '.#.#.'], bolt: ['...##', '..##.', '.####', '.##..', '##...'],
    moon: ['.###.', '##...', '##...', '.###.'], anchor: ['..#..', '#####', '..#..', '#.#.#', '.###.'], flower: ['.#.#.', '##.##', '..#..', '##.##', '.#.#.'],
    paw: ['.#.#.', '#...#', '.###.', '.###.'], note: ['...##', '...#.', '...#.', '.###.', '.##..'], diamond: ['..#..', '.###.', '#####', '.###.', '..#..'], skull: ['.###.', '#.#.#', '#####', '.#.#.'],
  };
  // 그리드 위에 액세서리를 얹는다. side = 걷기(옆모습) 프레임
  function accessorize(g, tr, side) {
    const set = setter(g, CW, CH, COY), pts = (list, c) => each(list, (x, y) => set(x, y, c));
    const fx = side ? 2.5 : 0; // 옆모습은 얼굴·배가 오른쪽으로 치우침
    // ── 볼 (정면: 양쪽 / 옆: 오른쪽 하나) ──
    const both = (list, c) => { if (side) pts(list.map(([x, y]) => [x + 16, y]), c); else { pts(list, c); pts(list.map(([x, y]) => [23 - x, y]), c); } };
    switch (tr.cheek) {
      case 'freckles': both([[3, 13], [4, 14], [5, 13]], 6); break;
      case 'stripes': both([[3, 14], [4, 14], [3, 15]], 31); break;
      case 'bandaid': if (side) pts([[19, 14], [20, 14], [19, 15], [20, 15]], 25); else { pts([[17, 13], [18, 13], [19, 13], [20, 13], [17, 14], [18, 14], [19, 14], [20, 14]], 25); pts([[18, 13], [19, 14]], 6); } break;
      case 'scar': if (side) pts([[19, 13], [20, 14]], 1); else pts([[3, 13], [5, 13], [4, 14], [3, 15], [5, 15]], 1); break;
      case 'mole': set(side ? 20 : 19, 15, 1); break;
      case 'whiskers': both([[3, 13], [4, 13], [3, 15], [4, 15]], 1); break;
      case 'heart': if (side) pts([[19, 14], [20, 14], [19, 15]], 21); else pts([[18, 13], [20, 13], [18, 14], [19, 14], [20, 14], [19, 15]], 21); break;
      case 'star': if (side) pts([[20, 13], [19, 14], [20, 14], [20, 15]], 28); else pts([[19, 13], [18, 14], [19, 14], [20, 14], [19, 15]], 28); break;
      case 'swirl': both([[3, 13], [4, 13], [5, 14], [4, 15], [3, 14]], 9); break;
    }
    // ── 배 문신 ──
    const pat = PATTERNS[tr.mark];
    if (pat) { const w = pat[0].length, x0 = Math.round(12 + fx - w / 2); pat.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') set(x0 + i, 18 + j, 31); })); }
    // ── 목 ── (정면 목선 = y15~16, 배 위쪽)
    const neckLine = (c, y0) => { for (let x = 5; x <= 18; x++) if (inC(x, y0, 12, 14, 9.4)) set(x, y0, c); };
    const arc = (c, step, alt) => { for (let x = 6; x <= 17; x += step) set(x, Math.abs(x - 11.5) < 4 ? 16 : 15, alt && (x / step) % 2 ? alt : c); };
    switch (tr.neck) {
      case 'bowtie': if (side) pts([[16, 15], [17, 15], [17, 16], [16, 16]], 32); else { pts([[9, 15], [10, 15], [13, 15], [14, 15], [9, 16], [10, 16], [13, 16], [14, 16], [9, 17], [10, 17], [13, 17], [14, 17]], 32); pts([[11, 16], [12, 16]], 33); } break;
      case 'bandana': neckLine(32, 15); pts(side ? [[15, 16], [16, 16], [16, 17]] : [[10, 16], [11, 16], [12, 16], [13, 16], [11, 17], [12, 17]], 33); break;
      case 'beads': arc(28, 2, 32); break;
      case 'scarf': neckLine(26, 15); neckLine(27, 16); pts(side ? [[12, 17], [12, 18], [13, 17], [13, 18], [12, 19]] : [[15, 17], [16, 17], [15, 18], [16, 18], [15, 19], [16, 19], [16, 20]], 26); break;
      case 'necktie': if (side) pts([[17, 15], [17, 16], [17, 17], [18, 18]], 32); else { pts([[11, 15], [12, 15]], 33); pts([[11, 16], [12, 16], [11, 17], [12, 17], [10, 18], [11, 18], [12, 18], [13, 18], [11, 19], [12, 19]], 32); } break;
      case 'bell': neckLine(26, 15); if (side) pts([[17, 16], [17, 17]], 28); else { pts([[11, 16], [12, 16], [10, 17], [11, 17], [12, 17], [13, 17]], 28); set(11, 18, 1); set(12, 18, 1); } break;
      case 'medal': if (side) { pts([[16, 15], [17, 16]], 26); pts([[17, 17], [18, 17], [17, 18], [18, 18]], 28); } else { pts([[9, 15], [10, 16], [14, 15], [13, 16]], 26); pts([[11, 17], [12, 17], [11, 18], [12, 18]], 28); } break;
      case 'lei': for (let x = 5; x <= 18; x++) { const y = Math.abs(x - 11.5) < 4 ? 16 : 15; if (side && x < 12) continue; set(x, y, [21, 28, 26][x % 3]); } break;
      case 'chain': arc(28, 1); break;
      case 'pendant': arc(34, 1); if (side) pts([[17, 17], [18, 17], [17, 18]], 21); else pts([[11, 17], [12, 17], [11, 18], [12, 18], [11, 19], [12, 19]], 21); break;
    }
    // ── 안경 (정면: 두 눈 / 옆: 한 눈) ──
    const eyes = side ? [[16.6, 10.5]] : [[7.5, 10.5], [16.5, 10.5]];
    const ring = (cx, cy, ro, ri, c) => { for (let y = Math.floor(cy - ro) - 1; y <= cy + ro + 1; y++) for (let x = Math.floor(cx - ro) - 1; x <= cx + ro + 1; x++) if (inC(x, y, cx, cy, ro) && !inC(x, y, cx, cy, ri)) set(x, y, c); };
    const disc = (cx, cy, rx, ry, c) => { for (let y = Math.floor(cy - ry) - 1; y <= cy + ry + 1; y++) for (let x = Math.floor(cx - rx) - 1; x <= cx + rx + 1; x++) if (inE(x, y, cx, cy, rx, ry)) set(x, y, c); };
    const bridge = (c) => { if (!side) { set(11, 10, c); set(12, 10, c); } };
    const shape = (rows, cx, cy, c) => rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== '.') set(Math.round(cx - row.length / 2) + i, Math.round(cy - rows.length / 2) + j, ch === 'o' ? 1 : c); }));
    switch (tr.eyewear) {
      case 'round': for (const [cx, cy] of eyes) ring(cx, cy, 4.5, 3.7, 26); bridge(26); break;
      case 'square': for (const [cx, cy] of eyes) for (let y = 6; y <= 14; y++) for (let x = Math.round(cx - 4); x <= Math.round(cx + 3); x++) if (y === 6 || y === 14 || x === Math.round(cx - 4) || x === Math.round(cx + 3)) set(x, y, 29); bridge(29); break;
      case 'shades': for (const [cx, cy] of eyes) { disc(cx, cy + .3, 3.4, 2.6, 29); set(Math.floor(cx) - 1, Math.floor(cy) - 1, 30); set(Math.floor(cx), Math.floor(cy) - 1, 30); } if (!side) for (let x = 10; x <= 13; x++) set(x, 10, 29); break;
      case 'monocle': { const [cx, cy] = eyes[eyes.length - 1]; ring(cx, cy, 4.5, 3.7, 28); pts(side ? [[19, 13], [19, 14], [18, 15]] : [[21, 12], [21, 13], [20, 14]], 28); break; }
      case 'heart': for (const [cx, cy] of eyes) shape(['.##.##.', 'o##o##o'.replace(/o/g, '#'), '#######', '.#####.', '..###..', '...#...'], cx, cy, 21); bridge(21); break;
      case 'star': for (const [cx, cy] of eyes) shape(['...#...', '..###..', '#######', '.#####.', '.##.##.', '.#...#.'], cx, cy, 28); bridge(28); break;
      case 'goggles': if (!side) for (let x = 2; x <= 21; x++) set(x, 10, 29); for (const [cx, cy] of eyes) ring(cx, cy, 4.6, 3.5, 34); break;
      case 'eyepatch': { const [cx, cy] = eyes[eyes.length - 1]; if (!side) for (let i = 0; i <= 6; i++) set(6 + i, 5 + Math.floor(i / 2), 29); disc(cx, cy, 3.2, 3.2, 29); break; }
      case '3d': for (let k = 0; k < eyes.length; k++) { const [cx, cy] = eyes[k]; disc(cx, cy, 3.3, 2.8, side || k === 1 ? 22 : 21); ring(cx, cy, 4.3, 3.4, 25); } bridge(25); break;
      case 'visor': for (let x = side ? 12 : 3; x <= (side ? 22 : 20); x++) { set(x, 9, 29); set(x, 10, 22); set(x, 11, 22); set(x, 12, 29); } set(side ? 15 : 6, 10, 15); break;
    }
    // ── 모자 (머리 꼭대기 y≈5, 위로는 이펙트 여백 4행까지 쓸 수 있다) ──
    const hx = side ? 1 : 0;
    // 정수리를 덮는 반달(모자 몸통): 머리 위로 솟은 타원의 아래 줄까지
    const dome = (top, bottom, cFill, cRib) => { const inD = (x, y) => y >= top && y <= bottom && inE(x, y, 12 + hx, bottom + 1, 7.6, bottom + 1 - top + .4);
      for (let y = top; y <= bottom; y++) for (let x = 2; x <= 22; x++) { if (!inD(x, y)) continue; const edge = !inD(x, y - 1) || !inD(x - 1, y) || !inD(x + 1, y); set(x, y, edge ? 1 : (y >= bottom - 1 ? cRib : cFill)); } };
    switch (tr.hat) {
      case 'beanie': dome(1, 6, 26, 27); pts([[11 + hx, -1], [12 + hx, -1], [11 + hx, 0], [12 + hx, 0]], 25); break;
      case 'cap': dome(2, 6, 26, 26); for (let x = side ? 14 : 2; x <= (side ? 23 : 11); x++) { set(x, 6, 27); set(x, 7, 1); } set(12 + hx, 2, 27); break;
      case 'crown': for (let x = 8; x <= 16; x++) { set(x + hx, 4, 28); set(x + hx, 3, 28); } pts([[8, 2], [8, 1], [12, 2], [12, 1], [12, 0], [16, 2], [16, 1], [10, 2], [14, 2]].map(([x, y]) => [x + hx, y]), 28); set(12 + hx, 3, 26); set(10 + hx, 3, 32); set(14 + hx, 3, 32); break;
      case 'tophat': for (let x = 6; x <= 18; x++) set(x + hx, 4, 1); for (let y = -3; y <= 3; y++) for (let x = 8; x <= 16; x++) set(x + hx, y, (x === 8 || x === 16 || y === -3) ? 1 : (y === 2 ? 26 : 29)); break;
      case 'flower': { const fx0 = side ? 10 : 15, fy0 = 4; each([[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, 1]], (dx, dy) => set(fx0 + dx, fy0 + dy, dx === dy ? 32 : 26)); set(fx0, fy0, 28); break; }
      case 'bow': { const bx = side ? 10 : 7; each([[-2, -1], [-2, 0], [-2, 1], [-1, 0], [1, 0], [2, -1], [2, 0], [2, 1]], (dx, dy) => set(bx + dx, 5 + dy, 26)); set(bx, 5, 27); break; }
      case 'party': for (let y = -3; y <= 4; y++) { const half = Math.floor((y + 3) / 2.3); for (let x = 12 - half; x <= 12 + half; x++) set(x + hx, y, (x === 12 - half || x === 12 + half) ? 1 : ((y + 4) % 3 === 0 ? 32 : 26)); } set(12 + hx, -4, 25); break;
      case 'sprout': pts([[12, 4], [12, 3], [12, 2]].map(([x, y]) => [x + hx, y]), 13); pts([[10, 1], [11, 1], [11, 2], [13, 0], [14, 0], [14, 1], [13, 1]].map(([x, y]) => [x + hx, y]), 24); break;
      case 'beret': for (let y = 2; y <= 5; y++) for (let x = 3; x <= 20; x++) { const inB = (xx, yy) => yy >= 2 && yy <= 5 && inE(xx, yy, 11 + hx, 4, 7, 1.9); if (!inB(x, y)) continue; set(x, y, !inB(x, y - 1) || !inB(x, y + 1) || !inB(x - 1, y) || !inB(x + 1, y) ? 1 : 26); } set(11 + hx, 1, 27); break;
      case 'headphones': for (let y = 1; y <= 9; y++) for (let x = 2; x <= 21; x++) if (inE(x, y, 12 + hx, 9, 9.6, 7.6) && !inE(x, y, 12 + hx, 9, 8.6, 6.6) && y <= 7) set(x, y, 29);
        if (side) pts([[9, 8], [10, 8], [9, 9], [10, 9], [9, 10], [10, 10], [9, 11], [10, 11]], 26); else { pts([[2, 8], [3, 8], [2, 9], [3, 9], [2, 10], [3, 10], [2, 11], [3, 11]], 26); pts([[20, 8], [21, 8], [20, 9], [21, 9], [20, 10], [21, 10], [20, 11], [21, 11]], 26); } break;
    }
  }

  function paint(canvas, g, pal, scale) {
    const W = g[0].length, H = g.length, s = scale || 1;
    if (canvas.width !== W * s || canvas.height !== H * s) { canvas.width = W * s; canvas.height = H * s; }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = g[y][x]; if (!c) continue; ctx.fillStyle = pal[c] || '#f0f'; ctx.fillRect(x * s, y * s, s, s); }
  }

  // ── 살아있는 스프라이트: 상태를 받아 캔버스를 갱신 ──
  // 발열 최적화(2026-10): 쉬는 상태는 초당 4번만 계산하고, 직전과 같은 그림이면 칠하지 않는다(창 합성이 일어나지 않음).
  // 화면 루프(rAF)와 분리된 자체 시계로 돈다 → 펫 창이 가만히 있어도 눈 깜빡임은 이어지고, 일시정지(잠자기·잠금) 가능.
  // 상태별 프레임 수(2026-10 최적화): 쉬는 중 4 · 작업 중/입력 필요 6(수십 분씩 이어지는 상태라 12→6) · 걷기 등 짧은 동작 12
  const FPS = 12;
  const STATE_FPS = { idle: 4, sleep: 4, work: 6, wait: 6 };
  const fpsOf = (state) => STATE_FPS[state] || FPS;
  const live = new Set();
  let clock = null, clockFps = 0, paused = false;
  // 시계는 지금 떠 있는 스프라이트 중 가장 빠른 상태에 맞춰 돈다(모두 쉬면 초당 4번만 깸)
  const ensureClock = () => {
    if (paused || !live.size) return;
    const want = Math.max(...[...live].map(d => fpsOf(d.state)));
    if (clock && want === clockFps) return;
    if (clock) clearInterval(clock);
    clockFps = want; clock = setInterval(() => DotSprite.tickAll(performance.now()), Math.round(1000 / want));
  };
  const stopClock = () => { if (clock) { clearInterval(clock); clock = null; clockFps = 0; } };
  const gridKey = (g) => g.map(r => Array.isArray(r) ? r.join(',') : r).join('|');
  class DotSprite {
    constructor(canvas, kind, pal, scale) {
      this.canvas = canvas; this.kind = kind; this.pal = pal || 'claude';
      this.state = 'idle'; this.stateSince = 0; this.lastFrame = -1;
      this.canvas.style.imageRendering = 'pixelated';
      this.setScale(scale || (kind === 'mother' ? 4 : 3));
      live.add(this); ensureClock();
      this.draw(performance.now() / 1000, true);
    }
    get W() { return this.kind === 'mother' ? MW : CW; }
    get H() { return this.kind === 'mother' ? MH : CH; }
    setScale(s) { this.scale = Math.max(1, Math.round(s)); this.canvas.style.width = (this.W * this.scale) + 'px'; this.canvas.style.height = (this.H * this.scale) + 'px'; this.lastFrame = -1; }
    setPalette(name) { if (PAL[name] && name !== this.pal) { this.pal = name; this.lastFrame = -1; this.lastKey = null; } }
    // 세션 이름 → 액세서리(아기 부엉이만). 같은 기본 이름이면 항상 같은 모습
    setTraits(name) { const tr = this.kind === 'chick' ? traitsFor(name) : null; if ((tr && tr.key) === (this.traits && this.traits.key)) return; this.traits = tr; this.lastFrame = -1; this.lastKey = null; }
    setState(s) {
      const table = this.kind === 'mother' ? MOTHER : CHICK;
      if (!table[s]) s = 'idle';
      if (s === this.state) return;
      if (this.state === 'fall' && s !== 'drag') s = 'land'; // fall → 다른 상태 = 착지: 잠깐 흙먼지
      this.state = s; this.stateSince = performance.now() / 1000; this.lastFrame = -1; this.lastKey = null;
      ensureClock();
    }
    draw(t, force) {
      const fps = fpsOf(this.state);
      const frame = Math.floor(t * fps) + fps * 1e9; // 속도가 바뀌면 프레임 번호도 새로
      if (!force && frame === this.lastFrame) return;
      this.lastFrame = frame;
      const table = this.kind === 'mother' ? MOTHER : CHICK;
      const dt = t - this.stateSince;
      if (this.state === 'land' && dt > 0.6) { this.state = 'idle'; ensureClock(); }
      const f = table[this.state] || table.idle;
      const g = f(t, dt);
      if (this.traits) accessorize(g, this.traits, this.state === 'walk');
      const key = gridKey(g) + '#' + this.pal + '#' + this.scale + '#' + (this.traits ? this.traits.key : '');
      if (!force && key === this.lastKey) return; // 그림이 같으면 칠하지 않음
      this.lastKey = key;
      const base = PAL[this.pal] || PAL.claude;
      paint(this.canvas, g, this.traits ? tinted(this.pal, this.traits) : base, this.scale);
    }
    destroy() { live.delete(this); if (!live.size) stopClock(); }
    static tickAll(nowMs) { if (paused) return; const t = nowMs / 1000; for (const s of live) s.draw(t, false); }
    static setPaused(p) { paused = !!p; if (paused) stopClock(); else { ensureClock(); for (const s of live) s.lastKey = null; } }
    // 정지 프레임 (아이콘·목업·시트용)
    static frame(kind, state, t) { const table = kind === 'mother' ? MOTHER : CHICK; return (table[state] || table.idle)(t || 0, 0.2); }
  }

  window.DotSprites = { DotSprite, PAL, paint, traitsFor, baseName, accessorize, tinted, ACCESSORIES: { hat: HATS, eyewear: EYEWEAR, neck: NECK, mark: MARK, cheek: CHEEK }, CODEX_ACCENT, CHICK_SIZE: [CW, CH], MOTHER_SIZE: [MW, MH], STATES: { chick: Object.keys(CHICK), mother: Object.keys(MOTHER) } };
})();
