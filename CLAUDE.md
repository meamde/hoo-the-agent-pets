# CLAUDE.md — Hoo (구 Claude Session Pets) 개발 가이드

macOS 데스크탑 펫(Electron). 실행 중인 Claude CLI 세션들을 감시해 세션마다 작은 펫을 띄우고,
작업 상태·현재 작업 내용을 말풍선으로 보여준다. 기능 개요는 README.md 참고.

## ⚠️ 공개 저장소 — 회사/개인정보 유출 금지 (커밋·푸시 전 필수 점검)

이 저장소는 **공개(public) GitHub 저장소**(`git@github.com:meamde/hoo-the-agent-pets.git`, 구 claude-session-pets — GitHub가 옛 주소를 새 주소로 연결)다.
파일 내용뿐 아니라 **커밋 메시지 본문까지** 그대로 공개된다. 아래는 코드·주석·문서·커밋 메시지 **어디에도** 넣지 말 것:

- **회사 관련 이름**: 회사명, 사내 프로젝트/모듈/서비스/저장소명, 사내 세션 이름 등. (실측 버그 사례를 적을 때도 실제 사내 이름을 쓰지 말고 **중립 예시**(`myorg`, `myproj`, `myproj-e4`, `sampleproj` 등)로 치환.)
- **개인정보**: 회사 이메일(사내 도메인 주소), 실명+연락처, 하드코딩된 홈경로(`/Users/<사용자명>/...` → `os.homedir()`/`~`로), 주민번호·계좌·카드 등.
- **시크릿**: API 키·토큰·비밀번호·인증서 등. (소켓 `peerToken`처럼 **런타임에 로컬 파일에서 읽는 로직**은 무방하지만, 값 자체를 하드코딩하지 말 것.)

**커밋·푸시 전 자가 점검**(예시 명령):
```bash
git ls-files | grep -vE 'package-lock.json|icon.icns' | xargs grep -niE "회사명|사내프로젝트명|사용자실명|/Users/[a-z]|token|secret|password" 2>/dev/null
git log --format=%B | grep -iE "회사명|사내프로젝트명"   # 커밋 메시지 본문도 점검
```
**릴리스 첨부 파일(zip)도 공개 배포물이다.** 빌드는 git 추적 여부와 무관하게 작업 폴더 파일을 앱에 넣는다 → v1.0.0~v1.2.3 zip에 로컬 `.claude/settings.local.json`(사내 경로 포함)이 섞여 공개됐고, 해당 릴리스 7개를 삭제했다(2026-09, 태그는 유지). 재발 방지: `build-app.sh`가 루트 점 파일·로그·캐시를 제외하고, 빌드 뒤 앱 코드에 `$HOME` 경로·사용자명이 있으면 중단한다. 릴리스 전 `unzip -l <zip> | grep -E '/\\.'`로 점 파일이 없는지도 확인.
이미 커밋/푸시된 뒤 발견되면: 현재 파일 수정만으론 부족하고 **히스토리 재작성 + force push**가 필요하다(과거 커밋의 파일·메시지에 남아 있으므로).
- 방법: `git filter-branch --tree-filter '<파일 perl 치환>' --msg-filter '<메시지 perl 치환>' -- --all` 후 `refs/original/` 삭제 → `git push --force`.
- ⚠️ 치환 시 **일반 영어 단어 오염 주의**: 예로 `package-lock.json`의 `"purchased"`(회사와 무관)를 건드리지 않도록 `purchase(?!d)` 같은 정규식 경계를 쓸 것.
- force push 후에도 GitHub가 옛 커밋 객체를 한동안 dangling으로 캐시할 수 있으니(브랜치엔 안 보임), 민감도가 높으면 저장소 재생성/지원 요청까지 고려.

## 파일 구조

- `main.js` — Electron 메인. 프로세스 감시(ps/lsof), 상태 훅 설치/업그레이드, 트랜스크립트 판독, tty 명령 주입, `claude -p` 실행, 폼
- **⭐ 창 구조 = 펫마다 독립 창 (2026-09 전환)**. 이전 "화면 전체를 덮는 투명 창 하나(pet.html/pet.js)"는 스크린샷 창 선택·다른 앱 클릭을 막아 폐기(사용자 결정). 지금은:
  - `lib/petwins.js` — 메인 측 **창 관리자**. 1초 세션 감지 루프(`deps.listSessions`=`listSessionsRows`) + 상태 판정(`sessionState`/`poll` = 옛 pet.js detectEvents 이식) → 세션마다 `PetWindow` 생성·`pet-event` 전송(working/done/waiting/idle/farewell/meta/settings/workarea). 메인펫 창·패널 창·헤일로 창·딤 창·메뉴 창도 여기서. 설정(haloOn/spotlightOn/hiddenDesktop)은 `userData/pets-settings.json`.
  - `pet-window.html/js` — 세션펫 창(280×200, `.spet` 72×110을 하단 중앙 고정). 옛 `SessionPet` 이식: 위치는 **스크린 좌표**(작업 영역 `wa`), 창 이동은 `petMove(id,x,y)`로 메인에 요청(창이 펫을 따라다님). 드래그는 `screenX/Y`. 상태는 메인이 보내고, 폼 폴링(`listForms`)·클릭·우클릭(메뉴 창 요청 `petMenu`)·이미지는 창이 직접. ⚠️ 렌더러 전역에 `pet`이라는 이름을 쓰면 preload의 `window.pet`과 충돌해 SyntaxError → `spet`.
  - `main-pet.html/js` — 메인펫 창(360×(펫높이+130)). 상태머신·드래그·말풍선·HP바·이미지. 클릭→`togglePanel`, 우클릭→provider 전환(localStorage+`settingsChanged`).
  - `panel.html/js` + `styles/panel.css` — 패널 창(460×520, focusable, blur 시 닫힘; 파일 다이얼로그 중엔 `panel-dialog`로 억제). **2026-10 시안 B로 개편**(사용자 선택): 머리말(부엉이·요약·Claude/Codex 분할 버튼) + 탭 본문 + 아래 탭바(홈·잡담·명령·사용량·설정, 선 아이콘 SVG `<symbol>`). 색은 토큰 + `prefers-color-scheme`로 macOS 다크/라이트를 따름(사용자 결정), 강조색은 `body[data-provider]`. **홈**(옛 목록 탭 대체) = 사용량 요약 2칸 + 확인 필요(폼·완료·입력 필요)/진행 중/쉬는 중 카드. 메인이 `list-sessions-view`로 `mode`·`task`·`alert`(form|done|wait)·`alertSince`를 실어줌. 카드 버튼(폼 열기·보고 보기·창 보기)은 `petAction(id,'open'|'report'|'focus')` → 메인이 그 펫 창에 `{type:'action'}` 전달 → 펫 창이 처리(알림 확인 포함). 카드를 누르면 창 보기·최종 보고·메시지·펫 숨기기·종료가 펼쳐짐. ⚠️ 탭 버튼과 본문이 둘 다 `data-tab`을 가지므로 테스트에선 `.tab[data-tab=…]`로 집을 것.
  - `halo.html`(600×600 링 3연타, 알림 중 펫 발 근처, 마우스 통과) · `dim.html`(작업 영역 전체 딤, `screen-saver` 레벨 -1 = 펫 아래·다른 앱 위) · `menu.html`(우클릭 메뉴, `?items=JSON`, blur로 닫힘)
  - `styles/pets.css` — 펫 공용 CSS(옛 pet.html에서 분리: 메인펫·HP바·말풍선·세션펫·몸짓 keyframes)
  - 모든 창: transparent·frameless·`setAlwaysOnTop(true,'screen-saver')`·모든 스페이스·`setIgnoreMouseEvents(true,{forward:true})` + 렌더러가 `.interactive` 위에서만 마우스 수신(`set-ignore-mouse`는 sender 창 기준).
  - **메모리**: 창=렌더러 프로세스라 창 18개에 RSS ~1.9GB였다. ~~`process-per-site` 스위치~~는 **투명 창이 무작위로 흰 배경이 되는 부작용**(실측: 같은 옵션 창 10개 중 대부분 흰색, 사용자 화면에서 펫마다 280×200 흰 사각형)이라 금지. → **펫·헤일로 창은 숨은 호스트 창(`host.html`)의 `window.open` 자식으로 연다**(`openChild`: `setWindowOpenHandler`가 frameName별 창 옵션을 주고 `did-create-window`로 창을 받음). 자식은 오프너와 렌더러를 공유하면서 투명이 유지된다(실측 창 11개=렌더러 1개, 앱 전체 ~500MB). 메인펫·패널·메뉴·딤은 개수가 고정이라 독립 창. 단점: 호스트 렌더러가 죽으면 펫 창 전부 죽음. ⚠️ 시각 검증은 `capturePage`로는 안 된다(창 배경이 흰색이어도 투명으로 찍힘) — `screencapture`로 실제 화면을 찍을 것.
  - **헤일로 배치**: 600×600 창을 화면 맨 아래 펫 발 중심에 두면 Dock 아래로 삐져나가고, macOS가 **조금 뒤에** 창을 Dock 위로 밀어 올려 링이 펫 위쪽으로 어긋났다(실측 91pt). → 작업 영역 안으로 클램프 + 링 중심을 실제 창 위치 기준 창 안 좌표로 `center` 이벤트 전송(`placeHalo`/`sendHaloCenter`, 창 `move` 때도 재전송).
  - 검증: `SESSION_PETS_DEBUG=1`로 바이너리 실행 시 `[pets] ready/first move` 로그, 렌더러 콘솔 에러(`[pet id] …`), 펫 창 자가 캡처 `/tmp/petwin-<id>.png`. `npm run test:ui`(test/ui-smoke.cjs + ui-preload.cjs 스텁: `window.smoke.fire(ev)`로 pet-event 주입).
- `sprites.js` — **도트 기본 캐릭터 렌더러: 부엉이 가족**(pet.js보다 먼저 로드). 아기 부엉 `chick`(24×30, 위 4행 이펙트 여백, 세션펫 3x=72×90) / 어미 부엉 `mother`(30×34, 메인펫 `round(S.size/32)` 정수 배율 → 128 설정=4x=120×136). **정면(치비: 원 실루엣 `silhouette` + `owlEye` 테·흰자·눈동자 시선 px/py)이 기본, `walk`만 옆모습(`chickSide`/`motherSide`, 오른쪽 보기·render()가 scaleX 반전)**. 상태→프레임 함수 테이블(`CHICK`/`MOTHER`), `DotSprite`가 12fps로 캔버스 갱신(`tickAll`을 메인 rAF에서 호출). 팔레트 `PAL.claude`(오렌지·민트 스카프)/`PAL.codex`(페리윙클 `#8b95f3`·노랑 스카프). 시안 히스토리: v1 옆모습 통통 타원 → v2 길쭉("납작해지기만 했다" 피드백) → v3 정면 치비 3후보(뭉치/펭이/부엉) 중 **부엉 채택**(+옆모습 걷기 요청).
- ~~`pet.html`~~ — 폐기(위 창 구조 참조). 스크린샷 생성기도 창 페이지별 캡처+magick 합성으로 교체
- `preload.js` — IPC 브리지 (펫·메인펫·패널·메뉴 창 공용. `petReady/petMove/petAlert/petMenu/petAction/mainPetResize/togglePanel/hidePanel/panelEvent/settingsChanged/listSessionsView/setDesktopHidden/menuPick/menuSize/onPetEvent` 추가)
- `form-preload.js` — 세션 폼 창(BrowserWindow) 전용 IPC 브리지 (`window.sessionForm.submit/cancel/onOutput/onDone`)
- `report-preload.js` — 최종 보고 화면 전용 IPC 브리지 (`window.report.send/close`)
- `session-nav.html/js` · `nav-preload.js` · `lib/sessionwin.js` — 세션 창(폼·보고 통합, 왼쪽 세션 목록). 아래 '세션 창' 절
- `start.sh` — 개발 실행용 (`npx electron .` 백그라운드)
- `build/icon.icns` — 앱 아이콘 (도트 어미 부엉이). `build/icon.html`(스쿼클 배경 + `DotSprites.paint` 24x, `../sprites.js` 상대 참조 — 레포 루트 기준 file://로 열어야 함)을 Electron `capturePage`로 1024 PNG → `sips`로 iconset → `iconutil -c icns`
- `lib/report.js` · `lib/highlight.js` — 최종 보고 추출·렌더 / 코드 블록 문법 색(폼·보고 공용)
- `lib/codex.js` · `lib/codex-ipc.js` · `lib/codex-hooks.js` · `lib/codex-hook.py` — Codex 연동(CLI/세션 기록, 데스크톱 IPC 호환 계층, 훅 설치기/훅 원본). 1.1.0에서 추가. 개요는 README "Codex 지원" 절
- `assets/` — 세션 이름표용 서비스 아이콘(claude/codex)
- `test/` — `npm test`(단위·폼) / `test:ui`(Electron 렌더) / `test:live`(읽기 전용 라이브). **`test/screenshots.cjs`** = README 스크린샷 생성기(더미 데이터, `npx electron test/screenshots.cjs` → `docs/screenshots/*.png`). 패키징 시 test/·docs/·AGENTS.md는 번들에서 제외
- `AGENTS.md` — Codex 에이전트용 짧은 안내(본 문서를 가리킴). 이 문서를 기계 치환해 복제하지 말 것

## 세션 상태 감지 (우선순위)

1. **훅** (가장 정확): Claude Code 생명주기 훅이 `~/.claude/session-pets-status/<session_id>.json`에
   `{state, task, cwd, ts}` 기록. state: working/waiting/idle. `task`는 현재 작업 내용 한 줄 요약.
   훅↔프로세스 매칭은 2단계: ① 트랜스크립트로 찾은 session_id로 `readHookStatus` ② 실패 시 **상태 파일의
   `cwd` 필드로 직접 매칭**(`readHookStatusByCwd`). ②가 없으면, **세션 시작 후 프로젝트 폴더가 이동/개명되면**
   현재 cwd 인코딩의 트랜스크립트 디렉토리가 없어 session_id를 못 찾고 → 훅 무시 → CPU 폴백으로 "작업 중" 고착됨(겪은 버그).
2. **트랜스크립트**: `~/.claude/projects/<인코딩된 cwd>/*.jsonl`의 마지막 turn 경계 (`parseTranscriptTail` → `{state, reason, tsMs}`).
   ⚠️ **활동 시각(`ageSec`)은 파일 mtime이 아니라 마지막 '메시지' 항목의 timestamp**(1.2.2 실측 버그: Claude Code는 유휴 세션에도
   `artifact-autoreact-ledger`·`artifact-comment-monitor`·`file-history-snapshot` 같은 부기 항목을 덧붙여 mtime을 갱신 → midturn 세션이
   "작업 중→완료"를 반복). **응답 없이 `STALE_PROMPT_SEC`(600초) 넘은 user 프롬프트**(실행 안 된 대기열 입력)는 `ended`+`stalePrompt` →
   렌더러 `sessionState`가 훅 `working`보다 우선해 idle로 판정(UserPromptSubmit만 발화하고 Stop이 없어 훅이 30분간 working에 고착되던 것 방지).
   cwd 인코딩은 **비영숫자 전부 `-` 치환** (`my_project`→`my-project`, 연속 대시 유지).
   훅 매칭(sessionId)도 이 디렉토리에서 찾으므로 인코딩이 틀리면 (위 cwd 폴백이 없던 시절) 훅까지 통째로 실패함
3. **CPU 폴백**: 누적 CPU 시간 증가 여부 (렌더러 `sessionState`)

**중간에 멈춘 세션(2026-10 실측: 인터럽트했는데 '작업 중' 고착)**: Esc로 멈추면 Claude Code는 **Stop 훅 없이** 기록에 `[Request interrupted by user]` user 줄만 남기고, 등록 파일 `status`는 idle(`statusUpdatedAt`)로 바뀐다. 훅은 working에 남아 '최근 훅 우선' 규칙에 걸렸다 → `parseTranscriptTail`이 그 줄을 `ended`/`interrupted`(시각 `interruptedAt`)로, `decideSessionState`가 **훅(working/waiting)보다 나중의 멈춤 기록 또는 등록 파일 idle**이면 쉬는 중. 최종 보고도 그 줄은 요청으로 안 본다. 테스트 `test/state.test.cjs`·`test/report.test.cjs`. 또 등록 파일 `status`엔 `busy|idle|waiting` 말고 **`shell`**(Claude Code 코드상 `idle`인데 백그라운드 셸 작업이 남아 있으면 `shell`)도 있다 — 2026-10 실측: 백그라운드 셸이 돌던 세션을 멈추자 등록 파일이 idle 대신 shell이 돼 위 규칙에 안 걸리고 '작업 중' 고착 → `shell`도 쉬는 중으로 본다.

**⭐ 판정 우선순위(`lib/petwins.js decideSessionState`, 2026-10 정리)**: ① 최근 훅(30분 이내, waiting 구분) → ② **세션 등록 파일 `status`(busy|idle)** → ③ 오래된 훅이라도 `idle`이면 쉬는 중 → ④ 트랜스크립트 → ⑤ CPU 폴백. 실측: 훅 기록이 2시간 전 idle이라 무시되고 트랜스크립트도 못 찾은 세션이, 쉬는 동안의 미세한 CPU 사용(0.7%)으로 '작업 중'에 고착됐다. 테스트 `test/state.test.cjs`.

**⭐ 세션 등록 파일(`~/.claude/sessions/<pid>.json`) = 1차 소스(`readSessionRegistry`/`mergeRegistry`)**: pid·sessionId·cwd·name·kind(interactive|bg)·status·messagingSocketPath·parkedJobId/jobId. 실측(2026-09 데몬): 사용자가 세션을 **백그라운드 잡으로 파킹**하면 터미널 프로세스(interactive)는 `parkedJobId`만 남는 껍데기가 되고, 실제 세션은 pty 호스트 아래 **`~/.local/share/claude/versions/<ver> --session-id <sid> --fork-session --resume …`**(kind `bg`, `jobId`)로 돈다 → 실행 파일 이름이 'claude'가 아니라 ps 필터가 놓쳤고(펫 없음), `injectBySessionId`가 pid를 못 찾아 **폼 배달 실패**("폼 전송 못 받았어?"). 처리: 등록된 pid는 실행 파일 이름과 무관하게 세션으로 추가, 껍데기는 잡이 살아있으면 제거(한 세션 한 펫), 등록 sessionId가 있으면 트랜스크립트 행을 정확히 집고 나머지만 위치 휴리스틱. `versions/<ver>` 바이너리도 ps 필터에 추가. 테스트 `test/procs.test.cjs`.

**프로세스 필터 제외(`isInternalClaudeHelper`)**: Claude Code 데몬 도입(2026-09) 후 `claude daemon run …`·`claude bg-pty-host --bg-pty-host /tmp/cc-daemon-<uid>/<id>/spare/….pty.sock`·`claude bg-spare …`·`ClaudeCode.app/…/claude --bg-pty-host …`가 실행 파일 이름 'claude'로 필터를 통과해 cwd `/private/tmp/cc-daemon-…/spare` → **"spare" 펫이 여러 마리** 뜬 실측 버그. 인자(`daemon|bg-pty-host|bg-spare|--bg-*|--spawned-by`) 또는 cwd(`/tmp/cc-daemon-`)로 제외. 판정은 첫 토큰 이후 인자만 검사(프롬프트 텍스트 오탐 방지). 테스트 `test/procs.test.cjs`. 추가(2026-09 실측): ① `claude agents`(에이전트 목록 화면) 등 **세션이 아닌 하위 명령**을 첫 인자로 제외(`NON_SESSION_SUBCOMMANDS`) — 안 하면 목록 화면이 cwd 이름 펫으로 뜸. ② `bg-spare`가 **세션 등록 파일에도 올라오므로** `mergeRegistry`에서도 `isInternalClaudeHelper`로 거른다(등록 pid는 실행 파일 이름과 무관하게 추가하는 규칙 때문에 필터를 우회했음). ③(2026-11 실측) Chrome 확장(Claude in Chrome)이 띄우는 연결 도우미 `claude --chrome-native-host`(부모 = Google Chrome, cwd `~/.claude/chrome`)가 크롬을 안 써도 상주해 **'chrome' 펫**으로 떴다 → 인자·cwd로 제외.

### 상태 훅 (중요)

- **원본은 `main.js`의 `HELPER_SRC`** (파이썬 스크립트를 JS 템플릿 리터럴로 내장).
  `~/.claude/session-pets-hook.py`는 생성물이므로 직접 수정 금지 — `HELPER_SRC`를 수정할 것
- 설치: `~/.claude/settings.json`의 hooks에 UserPromptSubmit/PreToolUse/PostToolUse/Stop/Notification/SessionStart/SessionEnd 등록
- **PostToolUse→working**: 권한 승인/AskUserQuestion 답변은 발화되는 훅이 없어서, 도구 종료 시점에
  waiting→working으로 복귀시키는 용도 (없으면 승인 후에도 "입력 필요"가 계속 떠 있음)
- **waiting 가드**: Notification은 권한 요청/질문 외에 턴 종료 60초 후 유휴 알림·기타 안내로도 발화된다.
  ① `notification_type`이 있으면 `permission_prompt`/`elicitation_dialog`만, 없으면 메시지가 권한/질문일 때만 waiting
  (1.2.2 실측: 긴 도구 실행 중 발화한 알림이 working을 waiting으로 덮어 "입력 필요" 오표시). ② 그리고 직전 상태가 working/waiting일 때만 기록
  (아니면 idle을 덮어써서 "작업 완료"가 "입력 필요"로 바뀜). 상태 파일에 `event`·`ntype`을 남겨 다음 진단에 쓴다.
- **앱 시작 시 `upgradeHooksIfInstalled()`가 기존 설치를 자동으로 최신화** (설정에 `session-pets-hook.py` 마커가 있으면)
- 스크립트 파일 갱신은 실행 중인 세션에도 **즉시 적용** (매 호출마다 python3가 새로 읽음).
  settings.json의 이벤트 추가/변경은 **새로 시작하는 세션부터** 적용
- `task` 요약 규칙 (PreToolUse의 tool_name/tool_input에서 추출, 120자 안전 상한):
  TodoWrite→진행 중 항목 activeForm / Bash→description / Edit·Write→"파일명 수정 중" / Read→"…읽는 중" /
  Grep·Glob→"코드 검색 중" / WebSearch·WebFetch→"웹 조사 중" / Task→"설명 (에이전트)" / TaskCreate→작업 제목 /
  TaskUpdate·TaskList·TaskGet·ToolSearch·mcp__* → None(직전 task 유지)

## 세션 펫 상태머신 (pet.js `SessionPet`)

- 상태: idle | walk | work | done | wait | drag | fall | bye
- `sticky`('done'|'wait'): 클릭으로 확인할 때까지 유지되는 말풍선
- `working` + `workTask`: 작업 중이면 클릭/드래그해도 말풍선 유지. 말풍선 텍스트는 `workBubbleText()` = "🏃 {task 또는 '작업 중…'}"
- 말풍선 갱신은 **task가 바뀔 때만** (detectEvents에서 `t.task !== task` 비교)
- 드래그 후 공중에서 놓으면 `fall` 상태로 중력 낙하(GRAVITY 공유), 착지 시 `landRestore()`가 모드에 맞는 상태로 복귀
- 드래그/낙하 중(`inAir()`)에는 setWorking/setDone 등이 상태를 바꾸지 않고 말풍선·플래그만 갱신
- 임시 말풍선(우클릭/더블클릭 "여기예요!") 후에는 `restoreBubble()`로 원래 말풍선 복원
- **알림 강조 (완료·입력필요·폼 공통)**: `setAlert('done'|'wait')`가 `.alerting`+`.alert-done/-wait`(색) 클래스 부여, `clearAlert()`가 해제. setDone/setWaiting/checkForms(폼)에서 setAlert, setWorking/goIdle/farewell에서 clearAlert.
  - **헤일로 링(빰-빠바밤)**: `.shalo` 안 `<i>` 3개가 `sp-ripple`(scale .28→5.5)을 delay 0/.16/.32s로 연달아 → 3연타 후 정박 쉼(주기 2.1s). 색 `--halo`(done=초록/wait·form=주황).
  - **점프**: `.spet.alerting .sbounce`에 `sp-jump`(done뿐 아니라 wait/form도 점프).
  - **에스컬레이션 스포트라이트**: `alertSince`(알림 시작 시각) 기록 → `updateAlertDim()`(1초 간격)이 `now-alertSince > ESCALATE_MS`(22초)면 `#alert-dim`.on. **딤은 `z-index:-1`** — 투명 오버레이라 배경(데스크탑)만 어두워지고 펫(z:9)·메인펫·패널은 그대로 위에 밝게 뜬다.
  - **입력 대기 알림은 클릭으로 안 꺼짐(2026-11 실측, 사용자 승인)**: 예전엔 펫을 누르면(더블클릭의 첫 클릭 포함) `sticky` 알림을 다 '확인'으로 지워, 권한 승인 화면이 떠 있는데도 승인 전까지 펫이 조용했다(메인은 세션이 계속 `waiting`이라 다시 안 보냄). → `wait`는 한 번 클릭 = 터미널 창 앞으로(280ms 뒤, 더블클릭과 안 겹치게), 패널·세션 창의 `focus`도 알림을 안 끔. 꺼지는 건 세션이 실제로 움직이거나(승인 → `working`, 거절 → 턴 끝 `idle`) 사라질 때뿐. 대신 `focus-session`·`focus-agent-session`이 `clearDim()`으로 스포트라이트 딤만 걷는다. (권한 승인 감지 자체는 정상: 훅 `Notification`(`permission_prompt`)이 승인 화면 약 6초 뒤에 오고, 그 전엔 등록 파일 `status: waiting`)
  - **상태 변화 기록 `userData/state-transitions.log`**(256KB, 이 맥에만): 펫 모드 전환(`new`/`a→b`/`세션 사라짐`)마다 판정 입력 `hook=상태(이벤트/알림종류)@나이 reg=등록상태@나이 tr=트랜스크립트`, 펫 알림 켜짐·꺼짐. "알림이 안 떴다"면 이 파일로 감지 문제(모드가 안 바뀜)인지 표시 문제(모드는 waiting인데 알림이 꺼짐)인지 가를 것.
  - **딤 바로 걷기(2026-11, 사용자 요청 '한 마리 눌러 보고 창이 뜨면 굳이 다 안 눌러도')**: `open-report`·`open-form`이 세션 창을 열면 `petMgr.clearDim()` → `dimClearedAt` 이전에 시작한 알림은 딤 판정(`updateDim`)에서 빠진다(헤일로·말풍선은 그대로). 그 뒤 새로 생긴 알림만 다시 22초를 센다.
  - **설정 토글**: `S.haloOn`(`localStorage['alertHalo']`)·`S.spotlightOn`(`alertSpotlight`), ⚙️ 설정 탭. 링 off는 `body.no-halo`로 `.shalo` 숨김, 스포트라이트 off는 `updateAlertDim`에서 딤 스킵. 둘 다 기본 on.
- 세션펫 말풍선(.sbubble)은 최대 250px에서 줄바꿈. ~~자르지 않음("…" 금지)~~ → 펫별 창(280×200)에선 위쪽 여유가 ~78px라 긴 글이 창 위에서 잘렸다 → **사용자 요청(2026-09 "요약하려면 사이즈 맞춰")으로 안쪽 `.sbtext`를 최대 3줄(큰 완료 말풍선 2줄)로 줄 수 제한 + 끝 …**. 폼 응답 프롬프트는 전문 대신 `📋 폼 응답 반영: 첫 항목 제목`(`workBubbleText`). 메인펫 `#bubble .btext`도 3줄, `TOP_PAD` 150.
- **방향**: `render()`에서 `facing = dir===1 ? 1 : -1`(좌우 반전 `this.flip`은 2026-11 제거).
  요소 3층 구조로 회전 피봇과 반전을 분리한다:
  - `.swrap` (66×66 flex, 하단중앙 정렬) — 레이아웃만
  - `.sbody` (inline-block, **이미지 크기**로 shrink) — **회전(rotate)만**. origin=**바닥중앙(50% 100%)** → 바닥 딛고 위에서 좌우로 갸우뚱(역진자).
  - `.sbounce` (inline-block, origin **바닥 50% 100%**) — **스케일(scaleY 늘썩)만**. ⚠️ **translateY 금지**(아래 참조).
  - `.ssprite` img (`max 66px`, `origin:50% 50%`) — **반전 scaleX만**(`render()`가 `spriteEl`에 설정). 회전과 별개라 각도가 안 뒤집힘

  ### ⭐ "회전축(피봇)이 우하단/위아래로 움직인다" — 최종 결론 (2026-07, 여러 세션 헤맴)
  사용자 요구: **"캐릭터 바닥에 점을 찍으면 그 점이 고정된 채 위에서만 갸우뚱"** (바닥 고정 역진자).
  이게 안 되고 "바닥점이 위아래로 움직인다 / 우하단으로 쏠린다"였던 **진짜 원인은 두 가지**였고, 오래 ①만 붙들다 ②를 놓쳤다:
  1. **회전축 위치**: 축이 바닥이 아니라 몸통 중앙/픽셀 무게중심에 있었음(코드가 그새 무게중심으로 드리프트).
     무게중심은 비대칭(부리·모자 등)이라 한쪽으로 밀리고, 미러(scaleX) 시 반대편으로 튀어 **우하단 쏠림**.
     → **해결: `cx=0.5, cy=1`(바닥중앙) 고정.** `cx=0.5`는 미러해도 `1-cx=0.5`라 좌우로 안 튄다.
  2. **바운스의 `translateY`** (← 결정적, 오래 놓침): walk/work/idle 애니메이션이 `translateY`로 캐릭터를 통째로
     위아래로 들어올려서, **축을 바닥에 둬도 바닥점이 위아래로 움직였다.**
     → **해결: 모든 `sp-*` 바운스에서 `translateY` 제거 → 바닥 기준 `scaleY`(늘썩)로 대체.** 바닥은 붙어있고 위로만 늘어남.
  - 즉 **회전(`.sbody`)과 스케일(`.sbounce`) 둘 다 origin=바닥(50% 100%)** → 합성해도 바닥점은 절대 안 움직임.
    done 점프(`sp-jump`)만 예외적으로 `translateY`(의도적으로 땅을 뜀).
  - `render()`: `ox = facing===-1 ? 1-cx : cx`, origin=`(ox, cy)`. cx=cy 상수라 `processImage`는 트림만 하고 `{cx:0.5, cy:1}` 반환.
  - 상태별 애니메이션(전부 바닥 고정): 회전(`.sbody`)=walk/work/wait/drag / 스케일(`.sbounce`, scaleY만)=idle·walk·work.
    `sp-walkrot`±5° / `sp-workrot`±3° / `sp-wait`±9° / `sp-drag`±10° / `sp-bounce`·`sp-work`·`sp-idle`=scaleY 늘썩 / `sp-jump`=done 점프(translateY 예외) / fall=scale squash.
  - (당시엔 실제 펫 대부분이 커스텀 이미지라 커스텀 이미지로도 확인해야 했다. 커스텀 이미지 기능은 2026-11 제거 — 아래 '기본 캐릭터' 절)
  - 진단: **실제 앱에 임시 자가 캡처 코드**(main.js에 `win.webContents.capturePage()` → PNG 저장; 화면 녹화 권한 불필요)를 넣어
    실제 렌더를 찍는 게 가장 확실. 프레임들을 `magick -evaluate-sequence mean`으로 겹치면 **고정점=선명, 움직이는 부분=번짐**으로 축을 눈으로 확인.
    (스텁 preload로 pet.html만 로드하는 인라인 하니스도 있으나 커스텀 이미지·환경에 따라 불안정했음. 커밋 전 디버그 코드 제거 필수.)
    ~~인라인 하니스 정지 캡처, 회전축 비교 데모~~ 도 썼으나 결국 실제 앱 자가 캡처가 결정타.
  - flip은 `localStorage['spetFlip:'+key]`에 key(cwd)별 저장 → 재시작 유지
- **메인펫도 동일 원리 적용됨** (`#sprite`, origin 이미 `50% 100%`): 대부분 keyframe은 이미 `scaleY`만 썼고,
  유일하게 `walkbob`이 `translateY(-9px)`라 걸을 때 바닥이 떠서 → **`translateY` 제거 + 바닥 기준 `rotate+scaleY`로 교체**.
  전단 왜곡 방지 위해 `transform: rotate(...) scaleY(...) scaleX(...)` 순서(회전을 왼쪽=마지막 적용). worky/sleepy와 동일 규칙.
- **기본 캐릭터 = 도트(1.2.0~), 모습은 도트뿐(2026-11)**: 세션펫 `.swrap`(72×90) 안 `<canvas class="ssprite dot">`에 `useDot()`이 `DotSprite('chick')`를 붙이고, `enter(state)`가 `dot.setState(state)`로 프레임 세트 전환. 메인펫은 `#dot-sprite` canvas + `useMainDot()`, `setAnim`→`mainDot.setState`.
  - **커스텀 이미지 기능 제거(2026-11, 사용자 요청 '이제 없어도 될 것 같다')**: 펫 이미지 변경(트레이·설정 탭·세션펫 우클릭·드래그&드롭)·배경 자동 제거·'기본 모습으로'와 그 IPC(`pick-image`·`*-session-image`·`*-saved-image`), 세션 창 목록의 커스텀 이미지 얼굴을 모두 뺐다. 예전에 저장한 파일(`userData/pet-image.png`·`session-images/`)은 지우지 않고 그대로 두며 더는 읽지 않는다. 이어서 **좌우 반전**(세션펫 우클릭·설정 탭 메인펫)도 제거 — 방향은 걷는 방향(`dir`)만 따른다(옛 `spetFlip:*`·`petFlip` localStorage 값은 무시).
  - `SPET_SIZE`=72(가로)·`SPET_H`=90(세로, 위 24px는 물음표·색종이 이펙트 여백 → 말풍선이 이펙트를 안 가림). `groundY`는 `SPET_H` 기준.
  - ⚠️ **`.spet{width}`도 `.swrap` 너비(72)와 같게 유지**(1.2.1 실측 버그: 66으로 남아 `.desktop-badge{right:0}`가 몸통 위 엉뚱한 곳에 걸침). 배지는 `bottom:22px; right:-6px`(발 옆), 닫기 버튼 `top:10px`(이펙트 여백 안).
  - 도트는 **정수 배율**이어야 선명 — 메인펫 크기 슬라이더 값과 무관하게 캔버스는 `round(S.size/32)`배로 그린다. 어미는 정사각이 아니라(30×34) **`petH()`**(도트면 캔버스 높이, 아니면 S.size)로 `#pet` 박스 높이·`ground()`를 계산 — 안 그러면 발이 화면 밖으로 잘린다.
  - 회전축은 바닥중앙 고정(cx=0.5, cy=1). 그리드 마지막 행 = 발.
- **서브펫 개성(액세서리, 2026-10 사용자 요청)**: `sprites.js traitsFor(name)` — 세션 이름의 **기본 이름**(`baseName`: 끝의 16진수 두 글자 `-81`·` (2)` 제거 — Claude Code가 세션마다 새로 붙이는 꼬리라 이어서 열어도 같은 모습이 되게)을 FNV-1a 해시 → 시드 난수로 고른다. **항목마다 10종(+없음)**: 모자(비니·캡·왕관·실크햇·꽃·리본·고깔·새싹·베레모·헤드폰) / 안경(동그란·네모·선글라스·외알·하트·별·고글·안대·3D·바이저) / 목(나비넥타이·반다나·구슬·목도리·넥타이·방울·메달·레이·금줄·펜던트) / 배 문신(하트·별·번개·달·닻·꽃·발바닥·음표·다이아·해골) / 볼(홍조·주근깨·줄무늬·반창고·흉터·점·수염·하트·별·소용돌이). 하나도 안 걸리면 모자 하나. **색도 이름으로**(단 **몸 색은 바꾸지 않음** — 사용자 결정, Claude 오렌지/Codex 보라 그대로): 액세서리 주색·둘째 색(120~240° 떨어진)은 채도 60~78%·밝기 50~60% 범위, 문신 색도 범위 안. `accessorize(g, tr, side)`가 프레임 그리드에 얹고(걷기=옆모습 위치), 팔레트 26~34. 펫 창 `useDot`/`setName` → `dot.setTraits(name)`. **도트 아기 부엉이에만**(커스텀 이미지·메인펫 제외). 한계: 같은 폴더의 세션들은 기본 이름이 같아 모습도 같다(이름표로 구분), `-db`처럼 16진수 두 글자로 끝나는 진짜 이름도 꼬리로 보고 뗀다. 테스트 `test/traits.test.cjs`.
- **우클릭 메뉴**(메뉴 창 `menu.html`): 패널·세션 창과 같은 모양(2026-11 — 예전 갈색 그라데이션·주황 테두리·이모지에서 색 토큰 + 다크/라이트 + 선 아이콘, 강조색 = 공급자 `?provider=`, 항목 `icon` 이름·구분선 `{sep:true}`, ↑↓·Enter 키). 최종 보고 보기 / 창 앞으로 가져오기 / Finder에서 작업 폴더 열기(`open-folder` IPC → `open <cwd>`) / (Codex) 폼 모드 / (Codex 데스크톱) 펫 숨기기. **더블클릭=창 앞으로 가져오기(`focusWindow`)**. **세션 창 왼쪽 목록을 우클릭해도 같은 메뉴**(2026-11 사용자 요청): nav `contextmenu` → `sess-nav-menu`(키·화면 좌표) → `sessionwin.menuKey` → `petAction(petId,'menu',{x,y})` → 펫 창이 자기 `menuItems()`로 `petMenu` — 메뉴 항목·처리가 한 곳(펫 창)이라 둘이 어긋나지 않는다. 펫이 없는 줄(꺼진 세션)은 메뉴 없음.
  - ⭐ **"IntelliJ 정확한 창 raise가 안 된다"(2026-09 실측) = 손쉬운 사용 권한 무효화**. 앱이 ad-hoc 서명(`codesign -s -`)이라 지정 요구사항이 `cdhash H"…"`(빌드마다 바뀜)이고, macOS TCC는 그 서명으로 권한을 기억한다 → **재빌드할 때마다 손쉬운 사용·자동화 권한이 풀린다**. 그때 System Events는 `-25211 보조 접근이 허용되지 않습니다`로 실패하는데 코드가 `-1743`(자동화)만 잡아 `open -a` 앱 통째 활성화로 조용히 폴백 → "안 된다"로 보임. 수정: `systemPreferences.isTrustedAccessibilityClient(false)`로 선확인 → 없으면 `(true)`로 시스템 프롬프트 + `error:'accessibility'` 말풍선. **근본 해결 = 지정 요구사항 고정**: `build-app.sh`가 ① 전체 deep ad-hoc 서명 → ② 바깥 번들만 `codesign --force --sign - --requirements '=designated => identifier "<번들ID>"'`로 다시 서명(deep 없이 — 내부 프레임워크는 식별자가 달라 같은 요구사항을 붙이면 `nested code is modified or invalid`). DR이 cdhash가 아니라 식별자라 재빌드 후에도 TCC가 같은 앱으로 인식. **적용 첫 빌드 뒤 한 번은 설정에서 토글 off→on(기존 항목은 옛 cdhash 기준)**. 별도 인증서(`scripts/make-signing-cert.sh`, `SIGN_ID`)는 선택 사항. 권한 다이얼로그는 1분에 1회(`requestAccessibility`, 실행당 1회로 했더니 항목 제거 후 재요청이 안 떠서 변경) + 설정의 손쉬운 사용 화면(`x-apple.systempreferences:…Privacy_Accessibility`)을 매번 연다. 창 제목 검색은 cwd basename → 상위 폴더명 순(IntelliJ 제목은 "프로젝트 – 파일"이라 모듈 하위 폴더명이 없을 수 있음). **macOS 창 탭(창을 탭으로 묶기, 2026-11 실측)**: 뒤쪽 탭 창은 System Events `windows`에 안 나와 앱만 앞으로 오고 프로젝트가 안 바뀌었다 → `GUI_WINDOW_FOCUS`가 창 제목에서 못 찾으면 각 창의 `tab groups`의 `radio buttons`(탭 단추) 제목으로 찾아 `AXPress`. (이 Claude 환경엔 보조 접근 권한이 없어 IntelliJ AX 구조를 직접 확인하진 못함 — AppKit 기본 탭 막대 구조 기준)
  - **창 앞으로 가져오기 호스트 판정(`findHostApp`)**: pid 조상 체인에서 `*.app/Contents/MacOS/` 경로를 찾는다. ⚠️ **iTerm2는 셸을 `~/Library/Application Support/iTerm2/iTermServer-<ver>` 데몬(launchd 직속) 아래에 띄워** 체인에 `.app`이 없다(실측: claude←zsh←login←iTermServer←launchd) → 데몬 이름으로 iTerm2 인식(`bundleId: com.googlecode.iterm2`, `open -b` 폴백). 안 하면 `nohost` → "창을 찾지 못했어요". tmux 서버도 launchd 직속이라 여전히 불가.

## 스크린샷 문제 (해결됨 — 창 구조 전환)

옛 구조(전체 화면 투명 창 하나)에선 macOS 스크린샷 **창 선택 모드(⌘⇧4→Space)가 커서 아래 최상단 창으로 펫 창을 잡아** 다른 창을 고를 수 없었다(실측). 시도한 임시책(전부 폐기): ① 스크린샷 UI(`screencaptureui`) 동안 창 숨김 → 썸네일이 떠 있는 몇 초간 안 돌아옴 ② 창을 하단 띠로 축소 → macOS가 창 확대 프레임에 이전 그림을 좌상단에 붙여 한 프레임 튐(번쩍) ③ `setContentProtection`(sharingType none) → 선택기가 건너뛰지 **않음** ④ 창 레벨을 일반 창 아래로 → 펫이 전부 사라져 보임 ⑤ 스크린샷 동안만 펫별 정지 그림 창으로 분리 → 어색. 결론: **펫마다 항상 독립 창**(위 창 구조). 선택기는 각 펫 창을 창으로 보고, 펫 사이는 다른 앱 창이 잡힌다.

## 사용량 표시 (/usage) — 메인펫 HP바 + 사용량 탭

메인펫 머리 위에 게임 HP바처럼 2줄(`5h` 세션 / `주간`)로 Claude 구독 사용량을 표시하고, 패널 "📊 사용량" 탭에 상세를 보여준다.
- **소스**: `claude -p "/usage"` stdout 파싱(`parseUsage`). `Current session: N% used · resets …`, `Current week (all models|Fable|…): N%`, `Last 24h/7d · N requests · M sessions`.
- **IPC**: `get-usage`(force) — `fetchUsage`가 `/usage` 실행(콜드 스타트 7~14초라 **60초 캐시** + inflight 중복 방지). HP바는 시작 시 1회 + 활동 기반 주기(아래 '사용량 확인 주기'), 탭 열 때 `refreshUsage(true)` 강제 갱신.
- **HP바**(`#hpbars`, 메인펫 `#pet` 위 절대배치): `5h`=세션, `주간`=all models 주간. `usageColor(pct)`로 게이지 색(≥90 빨강/≥75 주황/≥50 노랑/그외 초록). 세션 리셋 직후엔 `/usage`에 세션 라인이 잠깐 없어 `–`로 뜰 수 있음(다음 갱신에 0%로).
- **Codex 사용량**(`lib/codex.js selectUsageWindows`): `account/rateLimits/read`의 `rateLimitsByLimitId`는 **버킷이 둘 이상**(실측: `codex`=primary 300분·secondary 10080분, `base_model_inference`(gpt-reserve)=primary 10080분). 펼친 배열 [0],[1]을 세션/주간으로 쓰면 키 순서에 따라 HP바 두 줄이 모두 "5h"가 된다(실측 버그) → `codex` 버킷 primary(<1일)=세션, secondary=주간으로 고정, 나머지 버킷은 탭 `windows`에만. HP바 라벨은 `minutes`로 도출(300→5h, 10080→주간).
- **초기화 연출(2026-10, 사용자 요청 '기가 모이게')**: `main-pet.js detectReset` — 공급자·구간(세션/주간)별 직전 값을 localStorage(`usageLast:<provider>:<kind>`)에 두고, 3%p 넘게 줄면 초기화로 본다(한 구간 안에서 사용량은 줄지 않음). 값이 빠진 응답(초기화 직후 `–`)은 기록을 안 바꿔 다음 0%에서 잡힌다. `chargeUp`: 빛 알갱이 26개가 펫으로 빨려 들고(`.charge-dot`), 금빛 기운(`#sprite-wrap::before`)이 커지며 날개 퍼덕(drag 몸짓), 1.9초에 번쩍 터지며 말풍선 '⚡ 5h 사용량이 초기화됐어요!', 3.6초 뒤 정리(무한 반복 없음). 미리보기: 패널 사용량 탭 '초기화 연출 보기' 또는 `kill -USR2 <Hoo pid>`. UI 스모크에 포함.
- **사용량 확인 주기(2026-10, '15분은 너무 길다')**: 세션이 일하는 동안(펫이 working으로 바뀌면 메인이 `activity` 이벤트, 6분 유지) 5분마다, 다 쉬면 30분마다(사용량은 일할 때만 오르므로). 그리고 `/usage`의 `resets Oct 20 at 1:10am (Asia/Seoul)`을 `parseResetAt`으로 읽어 **가장 가까운 초기화 시각 +45초에 한 번 더** 확인 → 초기화 연출이 1분 안에 뜬다(Codex는 `resetsAt` 그대로). ⚠️ `parseUsage`의 `weekAll`은 괄호가 두 번 escape돼 늘 null이었다(HP바는 weeks 폴백으로 동작) — 수정.
- **줄이 빠진 응답(2026-10 실측: 초기화 전인데 5h 줄이 잠깐 사라졌다 돌아옴)**: 메인펫 `keepLast` — 응답에 그 구간 줄이 없으면 그 구간의 초기화 시각(`resetAt`, 없으면 30분) 전까지 직전 값을 흐리게(`.hprow.stale`) 보여 주고 초기화 판정에서도 뺀다. 메인은 줄이 빠지거나 못 읽은 `/usage` 원문을 `userData/usage-anomaly.log`(64KB 상한, 이 맥에만)에 남긴다 — 원인(한도 도달 시 문구가 바뀌는지 등)은 이 기록으로 가릴 것. **원인 확인(2026-10-21, 이 기록으로)**: 새 5h 구간이 아직 시작 안 됐을 때(쓴 게 없음) `/usage`가 `Current session: 0% used`만 주고 `· resets …`를 빼는데, 파서가 resets 있는 줄만 읽어 '빠진 줄'로 처리 → `keepLast`가 직전 값(100%)을 다시 보여 줬다가 다음 응답에 0%로 바뀌길 반복('100%↔0% 왔다 갔다'). `parseUsage`에서 resets 절을 선택으로(`resetAt: null`).
- **탭**(`renderUsageTab`): 세션(5h) + 주간 모델별(전체·Fable 등) 게이지 + 24h/7d 요약. DOM API로 렌더(문자열 innerHTML 금지 — XSS/안정성).

## 세션 폼 (docs/form) — 입력 필요 항목을 펫이 폼으로 띄우고, 답을 세션에 되돌림

`/session-form on` 한 번 치면 그 세션은 "폼 모드"가 된다. 이후 클로드가 사용자 확인/선택/입력이 필요할 때(리뷰 결과 승인, 방안 선택 등)
인라인으로 묻지 않고 **`<cwd>/docs/form/<타임스탬프>-<슬러그>.json`** 에 폼 스펙을 쓰고 턴을 종료한다. 앱이 이를 감지해
해당 **세션펫에 📋 말풍선** → 클릭하면 **폼 창** → 채워서 [전송]하면 답을 **살아있는 그 세션에 전달**한다.

### ⭐ 전달 방식: 크로스세션 inbox 소켓에 직접 주입 (<1초, LLM 없음) — Warp 포함
사용자 터미널이 Warp라 AppleScript tty 주입(`send-to-tty`, iTerm2/Terminal 전용)이 안 됐다. Claude Code 크로스세션 메시징(v2.1.224+)을 쓰되, **각 세션의 inbox 소켓 `/tmp/cc-socks/<pid>.sock`에 앱이 직접 주입**한다. `claude -p` relay는 콜드 스타트 7~14초라 느려서 폐기(폴백으로만 유지).
- **와이어 포맷은 공개돼 있다**(github.com/PeterSR/claude-code-socket-transport). 소켓에 JSON 한 줄씩 write 후 half-close(WR shutdown):
  - auth: `{"type":"auth","token":"<peerToken>"}` — `peerToken`은 `~/.claude/sessions/<pid>.<sha256(sockpath)>.key`의 필드(앱이 `<pid>.*.key` glob으로 찾아 읽음). own-child면 `CLAUDE_CODE_MESSAGING_TOKEN`.
  - message: `{"msgV":1,"type":"user","message":{"role":"user","content":"<text>"},"session_id":"<대상sid>","priority":"next"}`. `session_id`는 수신자와 대조(불일치 시 드롭)라 정확한 대상 보장. (⚠️ 이전에 `{"type":"message","text":...}`로 보내 실패했음 — `type:"user"` + `message.content`가 정답.)
- **앱 발신 안내(2026-12 사용자 요청)**: 받는 세션엔 'Another Claude session sent a message'와 본문만 보여, 세션이 보낸 쪽을 찾아 SendMessage로 답하려다 '보낸 세션 이름이 없어 못 돌려보냈다'고 했다 → `injectToSocket`이 본문 끝에 `report.HOO_TAIL`('[Hoo 앱에서 사용자가 보냄 · 답은 SendMessage 말고 평소 답변으로]' — 컨텍스트를 덜 먹게 한 줄로, 사용자 요청)을 붙인다(처음엔 '앱이 보낸 메시지'였는데 사용자 지적 '내가 직접 친 게 맞잖아'로 사실대로). 앱이 만든 `!` 명령 결과 알림만 `HOO_APP_TAIL`('Hoo 앱 알림', `sendToSession({appNote})`). 터미널에서 친 것처럼 꾸미지는 않는다. 보고 요청 칸에선 `peerPrompt`가 뗀다.
- **구현**: `injectToSocket(pid, sid, text)`(Node `net`) / `injectBySessionId(sid, text)`(→ `computeProcs()`로 sid→pid 찾아 주입). 실측 **365ms**.
- **라우팅**(submit-form): ⭐0순위 `injectBySessionId(form.sessionId)` 소켓 주입(성공 시 `mode:'socket'`) → 실패 시 폴백 ①`sessionName` relay(`claude -p`) ②`sessionId` 헤드리스 ③cwd `resolvePeerName`.
- 패널 "메시지 보내기"도 동일(`send-to-session`이 sessionId 받아 소켓 우선, relay 폴백). Warp 포함 모든 터미널, 자동화 권한 불필요.
- ⚠️ **앱(Electron)이 소켓·토큰 파일을 다루는 건 정상**이지만, Claude Code(내가 Bash로) 같은 짓을 하면 auto-mode classifier가 막는다(다른 세션 토큰 접근 = 보안). 그래서 이 부분 검증은 앱 자가 실행으로 했다.
- relay 대상 이름은 `claude -p "/list-agents"` 출력을 `parsePeerList`로 파싱(cwd→이름, `resolvePeerName` 120초 캐시) — 폴백 경로에서만 사용.

### 데이터 흐름 / 조각
- **토글**: `~/.claude/commands/session-form.md`(앱이 설치). `/session-form on|off|(빈=토글)` → 마커 `~/.claude/session-pets-formmode/<enc(cwd)>` 생성/삭제.
- **⭐ 전체 기본값(2026-09, 사용자 요청 '설치 시 기본 옵션')**: `~/.claude/session-pets-formmode/.default-on` 파일이 있으면 표시 없는 폴더·세션도 폼 모드. 훅은 cwd에서 위로 올라가며 **가장 가까운 표시**를 따른다(`<enc>`=켜기, `<enc>.off`=끄기), 없으면 기본값. `/session-form off`는 기본값이 켜져 있을 때 `.off` 표시를 남긴다. 앱이 첫 실행 때 한 번 켜고(`initFormDefaultOnce`, userData `form-default-initialized`), 이후엔 설정 탭 '폼 모드 기본 켜기'(`form-default` IPC)가 파일을 만들고 지운다. Codex(`~/.codex/session-pets-formmode/<sid>`·`<sid>.off`)도 같은 Claude 쪽 `.default-on`을 본다. 테스트 `test/formmode.test.cjs`(실제 훅·명령을 임시 HOME에서 실행).
  `enc` = 비영숫자→`-`. 명령은 **`pwd -P`**(realpath)로 인코딩(아래 gotcha 참조).
- **주입**: `HELPER_SRC`(상태 훅)의 UserPromptSubmit 처리에서, 마커가 있으면 폼 워크플로 지시(`FORM_INSTR`, 스키마 포함)를 컨텍스트로 주입. `<FORMDIR>`·`<SESSION_ID>`·`<CWD>`를 실제 값으로 치환.
- **⭐ 공용 폴더 + 세션 단위 라우팅(폴더/cwd 아님)**: 폼은 **`~/Library/claude-session-pets-forms/`(공용 폴더 하나)** 에 모은다. 폼 JSON에 **`sessionId`**(훅이 값 제공 → 펫이 자기 세션 폼만 감지) · **`sessionName`**(Claude가 `/list-agents` 첫 줄에서 자기 이름 확인 → 배달 대상) · **`cwd`**(훅 제공 → 이어갈 작업 폴더)를 박는다.
  - 왜 공용 폴더인가: cwd/docs/form에 두면, 한 세션이 다른 세션의 하위 폴더에서 작업할 때 폼이 엉뚱한 폴더에 생겨 그 폴더의 다른 세션 펫이 가로채고 배달도 틀림(실측 버그: myorg 세션 폼이 myproj에 생겨 myproj-e4가 받음). 공용 폴더 + sessionId 태깅으로 원천 해결.
  - **⚠️ 공용 폴더 경로 제약(오래 헤맴, 실측)**: ① `~/.claude` 아래는 Claude Code가 '민감 경로'로 막아 Claude의 파일 쓰기 거부. ② `acceptEdits`는 cwd 하위만 자동 승인 → 프로젝트 밖 공용 폴더는 권한 거부. → **앱이 `settings.json` `permissions.allow`에 규칙 추가로 해결.** 규칙 두 함정: **(a) `Write(...)`가 아니라 `Edit(...)`** (Edit 규칙이 Write 포함 모든 파일 편집 도구를 커버, Write 경로 규칙은 무시됨). **(b) 절대경로는 이중 슬래시 `//`** (단일 `/`는 settings 위치 기준 앵커). 최종: `Edit(//Users/…/Library/claude-session-pets-forms/**)`. 그리고 **경로에 공백 있으면 glob 매칭 실패**라 `Application Support`(공백) 대신 `~/Library/claude-session-pets-forms`(공백 없음) 사용.
- **감지**: 각 `SessionPet`이 2초마다 `window.pet.listForms(sp.sessionId)` → 공용 폴더에서 **그 sessionId 폼만** 반환. `sp.sessionId`는 `list-claude-procs`가 실어줌(트랜스크립트/훅 매칭). sessionId 모르면 감지 안 함.
- **⭐ 폼 우선순위(done/wait보다 위)**: 폼 생성 후 턴이 끝나면 detectEvents가 `setDone()`을 불러 "작업 완료!"가 폼 말풍선을 덮던 버그가 있었다(폴링과 checkForms가 별개라, `setDone`이 `sticky`만 'done'으로 바꾸고 `pendingForm`은 남아 checkForms의 `id` 비교가 재표시를 막음). → **`setDone`/`setWaiting`은 `pendingForm`이 있으면 즉시 return**(폼 우선), **`checkForms`는 폼이 있는데 `sticky!=='form'`(덮임)이면 폼 말풍선 복원**, `landRestore`도 form→wait로 복귀. 즉 폼이 존재하는 한 항상 📋가 이긴다.
- **표시/제출**: 클릭 → `open-form(id)` IPC가 JSON을 **앱이 HTML로 렌더**(`renderFormHtml`, 내용은 escape → XSS 안전)해 공용 폴더에 `<id>.html` 저장 후 폼 창 로드. cwd·id는 HTML에 직접 박음(CTX).
  [전송] → `submit-form(id)` IPC 라우팅 우선순위: ① 폼의 `sessionName` → 그 이름으로 크로스세션 relay(정확+터미널 표시) ② 폼의 `sessionId` → 헤드리스 `claude -p -r <sid>`(정확, 터미널 X) ③ 구버전 → cwd로 `resolvePeerName` relay/헤드리스 폴백. claude 실행 cwd는 폼의 `cwd` 필드. 완료 시 공용 폴더 `done/`으로 이동(+`.answer.json`).
- **폼 디자인(가독성)**: 문서형 밝은 테마 + 창 1240×min(1000, 작업 영역)·가운데, 폭 980px 이상이면 카드가 2단(왼쪽 `.cmain` = 흐름도·설명·표·제안, 오른쪽 `.ask` = 선택지, sticky)·좁으면 1단(사용자 선택: A 문서형 + C 2단, 2026-09). 요약(`summary`)·흐름도(`diagram`)·비교표(`table`)는 선택 필드 — 작성 지시문에서 적극 쓰라고 안내(글이 길다는 피드백). 카드 = 번호·종류 칩 → 제목 → 설명(`rich()`: escape 후 `코드`·**굵게**·빈 줄 문단만 허용) → 💡 제안 → 질문 라벨 + 선택지 카드(`.opt`, `:has(input:checked)` 강조, `input.default`에 '추천' 배지, 끝에 '✏️ 직접 입력' 선택지 = 값 `FORM_CUSTOM`) → 아래 텍스트 칸. 칸은 평소 '첨언(선택)' → 답 `{choice, note}`(선택대로 처리하되 참고), '직접 입력'을 고르면 칸 이름이 '직접 입력'으로 바뀌고 답 `{custom}`(비어 있으면 전송 차단). 첨언이 없으면 답은 선택값 그대로(하위 호환). `formatAnswers`가 세 경우를 구분해 문구화. 본문 서식(`rich`/`inline`): 백틱 코드는 먼저 떼어 두고 escape → camelCase·snake_case·`a.b` 체인·`key=value`·`fn()`은 자동 코드 글꼴(버전 번호 `v1.2.3`은 제외) → 줄바꿈 없는 110자 넘는 문단은 문장별 • 목록. 선택지 끝 괄호 부연은 `.osub` 작은 줄(값은 원문). 작성 지시문(`FORM_INSTR`)에도 '한 줄 한 요점·백틱' 가이드. ⚠️ `FORM_INSTR`는 JS 템플릿 문자열(HELPER_SRC) 안이라 백틱은 `\``로 이스케이프. ⌘↩ 전송. 답 수집은 `.card[data-id]`·`[data-t]`·`.fmanual` 구조에 의존하므로 마크업을 바꿀 때 유지할 것. README `form.png`는 `test/screenshots.cjs`가 가상 폼으로 생성.
- **추가 요청 칸(2026-09)**: 모든 질문 카드 아래 `.extra-card`(점선) `#extra` 텍스트 칸 = 질문 외에 더 시킬 일. 답에 `__extra`로 담기고 `formatAnswers`가 맨 끝에 `■ 추가 요청` 절로 붙인다(비우면 생략). 초안 저장·복원 포함. ⚠️ 이 카드도 `.card`라, 질문 카드를 도는 코드는 전부 `main .card[data-id]`로 좁혔다(안 그러면 답에 `"undefined": null`이 끼었음).
- **작업 취소 버튼**: 폼을 보니 그 작업 자체가 불필요했던 경우를 위해 footer에 **[작업 취소]**(빨강). 누르면 `submit-form`에 `{cancel:true}` → main이 답변 대신 `formatCancel(form)`(진행 중 작업 중단·대기 지시)을 **같은 라우팅으로 세션에 전달**. `done/`엔 `{__cancelled:true}`로 기록. footer는 [닫기](창만 닫음)·[작업 취소]·[전송하고 작업 진행] 3버튼.
- **전송 진행 표시(2026-10, 사용자 요청 '로그 같은 게 떠서 이상해')**: 폼·보고 창 모두 로그 대신 footer 위 **진행 막대 + 한 줄 상태**(`#sendstate`/`progress(msg, 'ok'|'bad')`). 서버는 단계 안내만 `form-output {step}`으로 보내고, relay·헤드리스의 원시 stdout/stderr는 창에 보내지 않는다.
- **전송 후**: `form-done`(code 0) 수신 시 성공 문구를 잠깐 보여준 뒤 1.2초 후 `sessionForm.cancel()`(=close-form) → 세션 창이 다음 폼/그 세션 보고로 넘긴다(창은 닫지 않음, 아래 '세션 창' 절). 실패 시엔 닫지 않고 입력 보존(초안 localStorage 유지) + [다시 전송].
- **SendMessage는 이름만 받고 session_id는 못 받는다**(도구 제약). 그래서 정확 배달 = 헤드리스(sid) 또는 "폼에 기록된 이름"으로 relay. 이 둘을 조합.

### 폼 JSON 스키마
```json
{ "sessionId": "<훅이 주입>", "sessionName": "<Claude가 /list-agents로 확인>", "cwd": "<훅이 주입=작업 폴더>",
  "title": "...", "intro": "...",
  "items": [ { "id": "kebab-id", "kind": "issue|question", "heading": "...", "detail": "...",
    "proposal": "제안(선택)", "summary": "결론 한 줄(선택)",
    "diagram": [ { "label": "현재", "steps": ["A", { "text": "B", "tone": "bad|good|warn|now", "note": "작은 설명" }] } ],
    "table": { "columns": ["..."], "rows": [["..."]] },
    "input": { "type": "approve|text|textarea|select|radio|checkbox",
               "label": "...", "options": ["..."], "placeholder": "...", "default": "..." } } ] }
```
`approve`는 승인/거절/수정요청 라디오로 렌더. `options`는 select/radio/checkbox에만.

### ⚠️ Gotcha (실측으로 확인한 것들)
- **UserPromptSubmit 훅은 plain stdout이 컨텍스트에 안 들어간다.** 반드시 **JSON `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"..."}}`** 형식으로 출력해야 주입됨. (카나리 테스트로 확인: plain=실패, JSON=성공)
- **cwd realpath 문제**: 클로드가 훅에 넘기는 `cwd`는 realpath일 수 있다(`/tmp`→`/private/var/...`, 심링크).
- **⭐ 하위 폴더 문제(실측)**: `/session-form on`의 bash `pwd -P`는 **프로세스 cwd**(=펫이 lsof로 보는 launch 폴더)에서 마커를 만드는데,
  **훅이 받는 `cwd`는 Claude가 보고하는 값**이라 다를 수 있다(예: 프로세스는 `.../myproj`인데 훅 cwd는 `.../myproj/specs`).
  그래서 마커·훅 cwd가 안 맞아 "폼을 아예 안 만듦"이 된다. → **훅은 cwd·realpath에서 상위로 거슬러 올라가며 마커를 찾고(ancestor walk),
  폼 저장 경로는 마커가 있던 루트의 절대경로 `<root>/docs/form/`로 주입**(= 펫 감지 위치와 일치). 하위 폴더에서 작업해도 동작.
- **⭐ 순응도(실측)**: `additionalContext` 주입은 잘 닿지만 **지시 순응이 약하다** — 약하게 쓰면 클로드가 인라인으로 묻거나 기본값을 임의로 골라버린다.
  **"사용자 지시(시스템 기본보다 우선)", "인라인 질문 금지", "기본값 임의선택 금지(예: 라이선스 MIT로 자동 결정 금지)"** 를 강하게 명시해야 폼을 만든다.
- **`claude -p`(헤드리스)에서도 UserPromptSubmit 훅은 발화**한다(확인함). 그래서 resume 실행도 훅을 탄다.
- 검증: 폼 모드 ON + "사용자만 아는 정보가 필요한" 프롬프트로 `claude -p` → `docs/form/*.json`이 스키마대로 생성되는지 확인. 렌더는 임시로 폼 창을 `capturePage`.
- 폼은 이제 프로젝트 밖 공용 폴더(`~/Library/claude-session-pets-forms/`)에 저장되므로 저장소를 오염시키지 않는다(구버전 `docs/form/`은 `.gitignore` 유지).

## 최종 보고 보기 (`lib/report.js`, 2026-10)

### ⭐ 세션 창 = 폼·보고 통합 (`lib/sessionwin.js`, 2026-10 사용자 요청 '폼과 최종답변 창도 하나로 합쳐서 세션목록으로')
- **디자인 = A 정돈형(2026-10 사용자 선택, 시안 '개선안')**: 왼쪽 272px(검색 칸, **펫 정면 모습**(2026-10 사용자 요청: 동그라미 대신 — `sprites.js`를 nav에도 싣고 펫 창과 같은 팔레트·`traitsFor(name)` 액세서리로 아기 부엉이 한 장을 1배로 그려 1.5배 표시(36×45, 레티나 3px). **상태별 그림**(사용자 요청): 쉬는 중 = `sleep`(눈 감음, 이때 추가한 아기 부엉이 정지 상태) · 작업 중 = `work`(노트북 — 정지 그림이 아니라 **살아있는 `DotSprite`로 치는 애니메이션**, 목록을 다시 그려도 같은 캔버스를 옮겨 붙이고 사라진 세션은 `destroy`. 상태 점도 초록 + 퍼지는 고리, 사용자 요청) · 폼/입력 대기 = `wait`(물음표 — 위 4행 이펙트 자리라 자르지 않음) · 완료 = 평소 얼굴. 상태 점은 노트북을 가리지 않게 왼쪽 아래) + 상태 점, 이름·한 줄 요약 두 줄, '보고 없는 세션 N개' 접힘) + 위 64px 머리줄(세션 이름·경로·공급자, '입력 폼 | 최종 보고' 분할 버튼, 터미널 앞으로 버튼 → `sess-nav-focus` → 펫 `focus`). 폼·보고 본문은 한 단 최대 768px 가운데(옛 폼 2단 배치는 이때 뺐다), 얇은 테두리 카드, 36px 버튼(보내기=진한 색), 폼 첨언은 '+ 첨언 추가'로 접힘(직접 입력·적어 둔 글이 있으면 펼침), 보고는 머리말 없이(머리줄이 대신) 아래 채팅식 입력칸(한 줄 높이 38px 고정 + 넘칠 때만 스크롤 — line-height·패딩 합이 min-height보다 0.5px 커서 한 줄에도 스크롤 막대가 생겼던 실측 버그). **세 화면 모두 macOS 다크/라이트를 따른다**(CSS 토큰 + `prefers-color-scheme`, 창 바탕색은 `nativeTheme`으로 골라 흰 번쩍임 방지). 이모지 대신 글·선 아이콘.
- **폼 글 속 링크(2026-10 사용자 요청)**: `renderFormHtml`의 `inline()`이 http(s) 주소와 `[글](url)`을 코드 글꼴 자동 표시보다 먼저 떼어 `<a>`로 복원(소개글 `intro`도). 누르면 세션 창이 창 안 이동을 막고 `shell.openExternal`로 기본 브라우저. `javascript:`는 글자로. 테스트 `test/forms.test.cjs`.
- 검증 메모: 자식 뷰는 `capturePage`·`screencapture -l`(창 id)로는 빈 그림 → `screencapture -R <창 영역>` + 창을 잠깐 맨 위로(Hoo 딤·다른 앱 팝업이 섞일 수 있으니 확인 후 바로 휴지통).
- 예전엔 폼 창(`formWin`)·보고 창(`reportWin`)이 따로, 세션 하나씩이었다 → **창 하나**: 바탕 뷰 `session-nav.html/js`(+`nav-preload.js`: 왼쪽 272px 세션 목록 + 오른쪽 위 64px 머리줄) 위에 내용 뷰 둘(`WebContentsView`, 폼=`form-preload`·보고=`report-preload`) 중 하나를 `(272,64)`부터 얹는다. 폼·보고 HTML·CSP·preload는 예전 그대로. 크기 상수 `NAV_W/TAB_H`와 nav CSS를 같이 맞출 것.
- 목록(`buildItems`, 테스트 `test/sessionwin.test.cjs`) = 펫 관리자 `listView()`(패널과 같은 행) + `allPendingForms()`(Claude 공용 폴더 + Codex 세션 폴더). 순서 **답할 폼 → 확인 필요(완료 확인 전·입력 대기) → 작업 중 → 최근 보고(마지막 답변이 최근인 순) → 보고 없음(기본 접힘, 펼침은 nav localStorage)**(2026-10 사용자 요청, 2026-11 '작업 중인 세션이 쉬는 세션 아래 묻힌다'로 작업 중·입력 대기를 위로 — `rank` 0~4), 폼·확인 필요는 오래 기다린 것부터. **'펫 숨기기'(Codex 데스크톱)한 세션은 목록에서도 뺀다**(2026-11 사용자 요청, `hidden` — 답할 폼이 남아 있으면 그 줄은 남김, 새 턴·입력 대기로 숨김이 풀리면 다시 나타남). 보고 유무·시각은 `reportInfo`(기록 파일 mtime·size 캐시). 세션이 꺼졌어도 폼이 남으면 한 줄('꺼짐', 답하면 헤드리스로 이어감). 2초마다(창이 보일 때만, `unref`) 다시 그림.
- **프로젝트 폴더(2026-11 사용자 요청, 시안 승인)**: 목록 = 맨 위 **'지금 볼 것'**(답할 폼·확인 필요·작업 중, 줄마다 소속 폴더 꼬리표) → 아래 **폴더별**(안에서는 위 순서 그대로, 보고 없는 줄은 흐리게). `lib/folders.js`(`group`·`createFolderStore`, 테스트 `test/folders.test.cjs`): 자동 폴더 = **git 저장소 루트의 위 폴더 이름**(하위 폴더에서 연 세션도 같은 묶음, 홈 바로 아래 저장소는 '홈'), 세션 하나뿐인 자동 폴더는 **'기타'**로 모음(이름 바꾼 자동 폴더·직접 만든 폴더는 하나여도 유지). 직접 옮기기는 **저장소 루트(없으면 작업 폴더) 경로**로 기억 → 같은 곳의 새 세션도 그 폴더. 설정은 `userData/session-folders.json`(`manual`·`names`·`assign`·`order`). 조작: 폴더 머리 클릭=접기(nav localStorage `sessNav.closed`)·더블클릭/우클릭 메뉴(목록 안 `#fmenu`) 이름 바꾸기·새 폴더·폴더 풀기(직접 만든 폴더만, 세션은 자동 폴더로), 머리 끌기=순서, 세션 줄을 머리에 놓기=옮기기, 아래 '+ 새 폴더'. 머리 배지 = 그 폴더의 답할 폼·확인 필요 수(작업 중 제외). 펫 우클릭(=목록 우클릭) **'폴더로 옮기기…'** → 같은 자리에 폴더 목록 메뉴(`pet-folder-menu` → `folderMenuItems`, 고르면 `menu-pick` `mvf:<키>`를 메인이 처리, 빈 키 = 자동 폴더로 되돌리기). 새 폴더 만들기는 세션 창에서만. **확인하러 고른 급한 세션은 보는 동안 '지금 볼 것'에 '확인 중'으로 남는다**(사용자 첨언 '방금 보고 들어와 확인 중일 땐 폴더로 옮기지 말고') — `select()`가 고를 때의 rank(≤2)로 `hold`를 정하고 다른 세션을 고르면 풀림. 이름 입력·끌기 중에는 2초 갱신이 목록을 다시 그리지 않는다. **'최근 작업'**(2026-11 사용자 요청 '폴더로 자꾸 돌아가 버려 일하기 힘들다'): '지금 볼 것' 바로 아래에 그 밖의 세션 중 마지막 답변이 최근인 5개(`RECENT_N`, 폴더 꼬리표 포함)를 한 번 더 보여 준다 — 폴더 안에도 그대로 있다.
- **책갈피·메모(2026-11 사용자 요청, 시안 승인)**: `lib/notes.js`(`createNotesStore` → `userData/session-notes.json`, 테스트 `test/notes.test.cjs`). **책갈피** = 세션 목록 키별 턴(`tsMs`가 식별자) + 요청·답변 글 사본. 보고 화면 답변 칩 줄 오른쪽 `.bm`(켜짐은 화면 스크립트 `MARKS`가 칠함, 이전 대화를 붙이면 `MutationObserver`로 다시) → `report-bookmark(ts,on,shown)` → 메인이 `readTurns`로 그 턴을 찾아 저장. 머리줄 분할 버튼 끝 '책갈피 N ▾'(있을 때만) → `sess-nav-bookmarks`(단추 자리) → `petMgr.popupMenu`(펫과 무관한 메뉴 창, `menu.html` 두 줄 항목 `sub`·머리 `head`) → 고르면 `gotoBookmark` → 보고를 `gotoTs`로 다시 그림: 화면이 그 턴을 찾을 때까지 `loadMore`(최대 20번) → 그래도 없으면 저장 사본(`gotoSaved`, '저장해 둔 사본' 표시)을 앞에 붙여 보여 준다(사용자 선택: 세션이 꺼지거나 기록이 지워져도 보이게). ⚠️ **'책갈피를 눌러도 안 뜬다'(2026-11 실측)**: 답변 글 없이 끝난 턴(도구로 끝남·진행 중)은 턴 시각이 비어, 세션 창이 대신 기록 파일 mtime을 '보여 준 답 시각'으로 써서 부기 항목이 붙을 때마다 보고를 다시 불렀고, 다시 그린 화면은 최근 10턴 안에서만 보던 턴(`rturn:`)을 찾아 오래된 책갈피 턴이면 최신으로 돌아갔다 → 턴 시각은 글이 없으면 요청 시각(`askMs`), 보던 턴이 10턴 밖이면 책갈피처럼 거기까지 불러온다(`RESTORE`). **메모** = 작업 폴더(저장소 루트, `it.root`)별 **메모 여러 개**(사용자 선택: 같은 폴더의 새 세션에도 이어짐). 처음엔 폴더당 글 하나였다가 '새 메모·삭제' 요청으로 목록이 됐다(시안 B 선택: 목록 — 제목 = 첫 줄 자동, 머리 `+` = 새 메모. 처음엔 고른 메모를 목록 아래 고정 입력칸에서 고쳤는데 '불편하다'고 해서 **누른 메모가 그 자리에서 펼쳐져 편집**(입력칸·빠른 복사가 그 줄 안, 머리를 다시 누르면 접힘)으로 바꿈. ⚠️ 펼친 줄(`memoOpenRow`)은 갱신 때 다시 만들거나 옮기지 않는다 — 옮기면 입력칸 포커스·한글 조합이 끊긴다. 나머지 줄만 그 앞뒤에 끼움). 저장 형식 `memos: {<루트>: [{id,text,at}]}`(옛 `{text,at}`은 읽을 때 `m0` 하나로), 새 메모가 위, 빈 메모도 지우기 전까진 남음. 삭제는 **빈 메모는 바로, 내용 있으면 그 줄에서 확인**(사용자 선택). 메모가 없으면 '새 메모' 단추(`#memoempty`). 사용법 안내는 칸 아래 긴 글 대신 머리 `?` 단추(`#memohelpbtn`)로 펼치는 짧은 목록(`#memohelp`, 펼침 상태 nav localStorage `sessNav.memoHelp`) — '설명이 장황하다' 피드백. 새 메모는 화면이 id를 정해 바로 펼친다(`saveMemo(root,id,text)`는 없는 id면 만든다). **보고·폼 화면에서 글을 골라 우클릭 → 복사 · 새 메모로 추가**(폼은 `renderFormHtml`의 `#ctx`·`form-preload` `copy/addMemo`, 입력칸 안에서 고른 글도 됨)(고른 글이 코드 블록 `pre` 안이면 펜스로 감싸 넣어 블록 통째로 빠른 복사 — 사용자 선택. ⚠️ 화면 스크립트는 JS 템플릿 문자열 안이라 백틱은 `String.fromCharCode(96)`, `\n`은 `\\n`으로. 메모 제목·목록 미리보기는 펜스 줄을 건너뜀)(같은 요청, 화면 안 `#ctx` 메뉴 — 고른 글이 대화(`#turns`) 안일 때만) → `report-add-memo` → `sessionwin.addMemoText`가 메모 칸을 열고 그 메모를 고른다(`data.memo.focus`, 한 번만). 머리줄 메모 단추 → nav 오른쪽 `#memo`(330px) + `sessionwin` `memoOpen`이면 내용 뷰가 `MEMO_W`만큼 비켜 준다. 적으면 0.5초 뒤 `sess-nav-memo-save(root,text)`(보낸 root 기준이라 그사이 다른 세션을 골라도 쓰던 폴더에 저장), 적는 중엔 갱신이 덮어쓰지 않는다. 빠른 복사(`quickItems`: 백틱 셋 펜스 코드 블록(통째로 한 줄, kind `block`, 안쪽 줄은 다른 규칙 안 탐, 닫는 펜스 없으면 끝까지)·http 주소·백틱·'실행:'/'$ ' 줄)는 **접힌 메모 줄 아래에도** 뜬다(펼친 뒤로만 옮겼더니 '빠른 복사를 왜 없앴냐' — 글을 눌러도 복사, 줄 클릭으로 번지지 않게 `stopPropagation`). 펼친 줄 바깥 테두리는 주황으로 칠하지 않는다(번쩍거린다는 피드백, 포커스 강조는 입력칸 테두리만). 복사는 메인 클립보드(`sess-nav-copy`)·`openExternal`(http(s)만). 열림 상태는 nav localStorage `sessNav.memo`. 메모가 있는 세션은 목록 이름 옆 작은 메모 표시.
- 탭: 그 세션의 폼마다 '📋 제목' + '📝 최종 보고'. 폼 있는 세션은 폼 탭이 먼저. 오른쪽 끝 '보내는 곳 <이름>' = 보고 탭 추가 명령(`report-send` → `current()`)과 폼 전송의 대상.
- **보낸 뒤 흐름(2026-10 사용자 요청 '창이 안 닫히다 보니 갱신이 안 된다')**: 보고 탭 추가 명령 성공(`report-send` → `markSent`)·폼 전송(`formSent`) 때 그 세션을 `pend`(보낸 시각·글)에 올린다. 그 세션 보고는 **요청 칸 = 보낸 글, 본문 자리 = 진행 줄 하나**(`renderReportHtml`의 `pending`: '답변을 기다리는 중…' → 세션이 일을 시작하면(`started`) 같은 자리에서 '작업 중 · 지금 하는 일')로 다시 그리고, 2초 점검(`refresh`)이 **새 폼이 생기면 폼 탭으로, 일을 마쳤고(`mode` idle) 보낸 뒤의 답변(`reportInfo.tsMs > since`)이 있으면 새 보고로** 넘긴다. 보고를 보는 중 세션이 스스로 새 답을 내도 다시 불러온다(`shownTs`). 이 진행 줄(보낸 게 아니어도 세션이 일하는 중이면 답변 아래에 뜸 · **입력 대기(`mode` waiting = 권한 승인·질문) 때만 [터미널 창으로 이동]** → `report-focus` → 펫 `focus`, 사용자 요청)은 `report-status` 이벤트(`report-preload` `onStatus`).
- **입력칸 초안**: 보고 입력칸은 세션별 localStorage(`rdraft:<세션 키>`)에 저장 → 창을 닫거나 세션을 바꾸거나 화면을 다시 그려도 남는다. 보낼 때 지우고(보낸 직후 다시 그리는 화면은 `clearDraft`), 실패하면 되살린다. ⚠️ 같은 HTML 파일을 다시 불러오면 **Chromium이 textarea 값을 되살린다**(실측: '보낸 글이 입력칸에 남는' 원인) → 입력칸 값은 스크립트가 늘 직접 정하고 `autocomplete=off`. (폼은 원래 `sform-draft:<폼 id>`)
- 보고 탭을 열면 그 펫의 완료 알림 확인(`petAction(id,'ack')` → 펫 창 `goIdle`).
- **폼 전송 후**: `submit-form` 성공(`form-done` code 0) 때 `formSent(id)` → 폼 화면이 1.2초 뒤 부르는 `close-form`이 15초 안이면 **다음 폼(다른 세션 포함)으로**, 남은 폼이 없으면 **그 세션의 보고 탭으로(창은 닫지 않음 — 2026-10 사용자 요청 '자동닫기 하지 말고 닫기 버튼')**. 보고 탭 추가 명령도 보낸 뒤 입력칸만 비우고 그대로, 입력칸 밖 창 오른쪽 끝에 [닫기]. 평소 [닫기]는 창 닫기. `form-output/-done`은 그 폼을 아직 보고 있을 때만 보낸다(`formContents(id)`).
- 펫 클릭·우클릭·패널 버튼의 `open-form`/`open-report`는 이 창을 그 세션·탭으로 연다(펫 클릭 보고는 답변이 있을 때만). **알림 없는 펫도 한 번 클릭 = 답변이 있으면 세션 창**(2026-10 사용자 요청, 작업 중 포함, 폼 모드 세션만, 없으면 조용히) — 더블클릭(터미널 앞으로)과 겹치지 않게 280ms 기다렸다 열고 `dblclick`이 취소. 목록에서 고른 보고는 답변이 없어도 '아직 보여 줄 답변이 없어요'로.
- 테스트 하니스(`test/main-harness.cjs`)에 `WebContentsView`·창 메서드 스텁 추가.

완료 알림(🎉 작업 완료! (클릭)) 펫을 클릭하거나(폼 모드 세션) 우클릭 → '📝 최종 보고 보기'를 누르면, 그 세션의 마지막 턴 답변을 폼 창과 같은 밝은 문서형 창으로 연다(`open-report` IPC, 창 하나 재사용).
- **Claude**: `<sid>.jsonl`(cwd 인코딩 폴더 → 없으면 모든 프로젝트 폴더에서 같은 이름 → sid 모르면 cwd의 최신 세션) 꼬리 1MB에서 **마지막 도구 호출 뒤의 assistant 텍스트** + 그 턴의 사람 프롬프트(`isMeta`·`<system-reminder>` 등은 건너뜀). 도구로 끝난 턴이면 그 턴의 마지막 글. **턴 경계(2026-10 실측 버그 '이전 답변과 합쳐져 나온다')**: 폼 답변·보고 창 추가 명령·패널 메시지는 소켓 주입이라 기록에 `isMeta` + `origin.kind:'peer'`(본문 `Another Claude session sent a message:`)로 남아 사람 프롬프트 판정에서 빠졌고 → 거슬러 올라가며 이전 턴 답변까지 이어 붙였다. `peer`·`task-notification` 시작 턴도 경계로 보고(peer는 안내 문구를 벗겨 요청으로 표시), `api-request-blob` 등 부기 항목은 건너뜀.
- **Codex**: rollout에서 마지막 요청 뒤의 assistant 메시지(`commentary` 제외). 새 형식엔 `user_message` 이벤트가 없어 user 메시지 항목의 `## My request:` 뒤를 요청으로 쓴다.
- 렌더: 마크다운 일부(제목·중첩 목록·번호 목록·표·코드 블록·인용·구분선·`코드`·**굵게**·http 링크). escape 먼저 → XSS 안전, 링크는 `shell.openExternal`. **맨 주소도 링크**(2026-12 사용자 요청 '아티팩트 주소에 하이퍼링크가 안 붙는다' — 예전엔 `[글](url)`만): 답변·요청 칸의 http(s) 주소, 백틱 안이 주소 하나뿐이면 코드 글꼴 그대로 링크, `<url>`. 주소 글자는 ASCII만(`URL_RE`) — '…/abc에서'처럼 한국어 조사가 주소에 붙지 않게(폼 `inline`도 같은 규칙), 끝 문장부호·닫는 괄호 제외, 코드 블록 안은 그대로. 테스트 `test/report.test.cjs`.
- **폭은 창을 따라간다(2026-10, 사용자 요청)**: 폼·보고 창 `.wrap`에 max-width 없음(좌우 여백 `clamp(16px,3vw,44px)`), 코드 블록 긴 줄은 줄바꿈(`pre-wrap`), 폼 2단 비율 2:1.
- **코드 블록 문법 색(2026-10, 사용자 요청 'CLI처럼')**: `lib/highlight.js`(`codeBlock(code, lang)`·`HL_CSS`) — 외부 라이브러리 없이 정규식 한 번 훑기, 어두운 바탕 + 키워드·문자열·숫자·주석·함수·타입 색, diff는 줄 배경(+초록/-빨강/@@파랑), 언어 표시 없으면 내용으로 짐작. escape 후 span만 붙임. 블록 머리줄 오른쪽 버튼 = **'메모에 추가'·'복사'**(2026-11 사용자 요청, `COPY_JS`): 메모에 추가는 그 세션 작업 폴더의 새 메모로 펜스(언어 표시 포함)로 감싸 넣는다(`report.addMemo`/`sessionForm.addMemo` → `report-add-memo`, 우클릭 '새 메모로 추가'와 같은 경로). 보고 창 마크다운 펜스와 **폼 `rich()`의 \`\`\`언어 블록**이 같이 쓴다(폼 작성 지시문 `FORM_INSTR`에도 코드 블록 쓰라고 안내). 테스트 `test/report.test.cjs`.
- **이전 대화·첨부(2026-11, 사용자 요청)**: 보고 화면은 **요청-답변 한 세트씩 넘겨 본다**(시안 D, 사용자 선택 — 처음엔 스크롤로 이어 보기였다가 바꿈). 최근 10턴을 `section.turn`(최신만 보이고 나머지 `hidden`, `data-first`·`data-when`·`data-ts`)으로 싣고: ① 본문 맨 위/맨 아래에 **이미 닿은 채 새로 시작한 스크롤**(휠 간격 220ms 넘게)만 80px 모이면(처음 140 → 98 → 80, `EDGE_PX`. **새 손짓 판정**: 예전엔 휠 간격 220ms만 봐서 트랙패드 관성이 끝날 때까지(1초+) 기다려야 넘어갔다('여전히 잘 안 넘어간다') → 간격 120ms 또는 관성(3번 넘게 연달아 줄어듦) 중 양이 다시 커지면 새로 민 것으로) 이전/다음 턴(끝까지 굴러온 같은 손짓은 안 셈, 끝에서 안내+게이지 `#edge`), 넘기면 어느 쪽이든 그 턴의 맨 위부터(처음엔 위로 넘기면 맨 아래부터였다가 사용자 요청으로 바꿈) ② 오른쪽 점(`#side`, 최대 9개·보는 턴 주변 — 그 너머에 더 있으면 그쪽 끝 두 점을 작게(`.near`/`.far`), `⋯` 버튼은 '짜친다'로 뺐다) 누르면 이동, 왼쪽으로 당기면 턴 목록(`#rail` 280px), 목록은 오른쪽으로 밀거나 **본문을 누르면** 닫힘(그 클릭은 삼킴) ③ 위로 3턴 남으면(`PRELOAD_AT`) 누르지 않아도 `report-more`로 10턴 더 미리 불러 앞에 붙인다(목록은 맨 위 근처로 올려도). 턴 번호('N번째', 'n / N')는 불러올 때마다 바뀌어 뺐다(사용자 요청). **점 = 크라운식 고르개**(사용자 요청 '시계 크라운 돌리듯'): 불러온 턴마다 22px 칸, 보는 턴의 점이 늘 9칸 창(`.win`, 위아래 끝 흐림) 가운데에 오게 기둥(`.col`)을 `translateY`로 미끄러뜨린다(`placeCol`). **잡고 아래로 당기면 이전 턴**(기둥이 손가락을 그대로 따라가고 가운데에 온 칸의 턴을 보여 줌, 놓으면 가운데로 착), **점 위 휠은 위로 = 이전·아래로 = 이후**(40px마다 한 턴, 넘긴 뒤 90ms는 쉼 — 트랙패드 관성으로 휙휙 지나가지 않게). 둘 다 끝 대기 없이 바로(짧은 페이드 `in-quick`)이고 가운데 옆에 그 턴의 시각·요청 첫 줄(`#peek`). 끌기는 6px 넘게 움직였을 때 가로면 목록 당기기, 세로면 훑기. 앞에 이전 턴이 붙으면 기둥을 순간 이동(끄는 중이면 기준점도 같이). ⚠️ 처음엔 '아래로 끌면 다음 턴'(점 위치 그대로)이었는데 '이상하다'고 해서 크라운 방향으로 바꿨다. 최신이 아닐 땐 본문 우하단(점 왼쪽, 입력칸 위)에 '최신 대화로' 둥근 ↓ 버튼(`#tolatest`). 요청은 주황 바탕 + 2줄 접기('… 더 보기'), 답변은 테두리 카드. 보던 옛 턴은 `sessionStorage`(`rturn:<키>`)로 새 답에 화면을 다시 불러와도 유지. 단 **옛 턴을 보다가 입력칸으로 보내면 바로 최신 턴으로 넘어가고 기억한 턴도 지운다**(2026-11 사용자 요청). **옛 턴을 보는 사이 새 턴이 생기면**(같은 달 사용자 요청): 화면을 다시 불러올 때 마지막으로 본 최신 턴(`rlat:<키>`)과 비교해, 새 턴이 내 채팅(터미널·보고 입력칸·패널·폼)이면 최신으로 넘어가고, 백그라운드 작업 알림·다른 Claude 세션이 보낸 것(`data-auto` = `task`/`from`)이면 보던 턴에 두고 '최신 대화로' 단추만 반짝인다(`#tolatest.flash`, 최신에 닿으면 꺼짐). ⚠️ 최신 턴은 `renderReportHtml`이 따로 그리므로 턴 필드(`task`·`from`·`formId`)를 거기도 넘겨야 한다(빠뜨려 최신 턴에만 '보낸 폼 보기'가 없던 실측). ⚠️ 페이지 스크립트의 보내기 함수가 `go()`라 턴 이동은 `goTurn` — 같은 이름 함수 선언이 덮어써 클릭이 아무 일도 안 하던 실측 버그. 턴 나누기는 `readTurns`(`claudeTurnsIn`/`codexTurnsIn`, 최종 보고와 같은 경계 규칙 — `claudeReport`도 이걸로 마지막 턴을 뽑는다): 꼬리 1MB부터 4배씩 최대 64MB, 창 앞에서 잘린 첫 턴은 뺀다. 도구 호출 사이의 글은 '중간 과정 N개'로 접힘(`mids`), 터미널에 붙여 넣은 이미지는 data: 미리보기. **첨부**: 보고 입력칸·폼 '추가 요청' 칸에 ⌘V(파일이 있을 때만)·창 어디든 끌어다 놓기 → `lib/attach.js`가 `~/Library/claude-session-pets-forms/attachments/<날짜>/`에 복사(30MB·10개 상한, 30일 지나면 시작 때 정리) → 보낼 때 메시지 끝에 `[첨부 파일 N개 — …Read 도구로…]` + 경로 목록(`joinAttach`). 세션이 묻지 않고 읽게 설치 때 `Read(//…/claude-session-pets-forms/**)` 규칙도 넣는다. 메인은 첨부 폴더 밖 경로를 버린다(`cleanPaths`), 보고 요청 칸은 목록을 떼어(`splitAttach`) 미리보기·누르면 기본 앱(`attach-open`). CSP `img-src data: file: blob:`. 테스트 `test/history.test.cjs`.
- **작업 과정 쌓아 보기(2026-11, 사용자 요청 '중간에 무슨 일이 지나갔는지 모르겠다', 시안 승인)**: 턴마다 `steps`(도구 줄 `{k:'tool', t, at}` + 중간 글 `{k:'say'}`, 답변 글은 뺌)와 `live`(진행 중 화면용, 마지막 글까지)·`askMs`. 도구 줄 이름은 `stepLabel`(훅 `task`와 비슷: Bash=설명, Read='파일 읽기', Edit='파일 수정', Grep='코드 검색 · 패턴', Task=설명(에이전트), `ToolSearch`·`TaskUpdate` 등은 뺌, Codex는 `function_call` 명령·`apply_patch`). **작업 중**: 세션 창 `sendStatus`가 `deps.liveTurn`(마지막 턴, 기록 파일 (mtime,size) 캐시, 최대 200줄)으로 `report-status`에 `steps`·`askMs`를 실어 보내고(보낸 직후면 보낸 뒤 시작한 턴만), 화면이 `#livesteps`에 한 줄씩 덧붙인다(새 줄만 올라오는 애니메이션, 마지막 줄 = 로딩, 입력 대기면 주황 점 + 안내). 그 턴이 화면의 최신 턴이면 `inprog`로 그새 쓴 글(답변 자리)을 숨긴다. 일하는 중 새 요청이 시작됐는데 화면이 이전 턴이면(`shownAsk` < 진행 턴) 다시 불러온다. **끝나면** 다시 불러온 화면이 '중간 과정 N개 · 걸린 시간'(`stepsHtml`, 줄마다 보낸 뒤 지난 시간)으로 보여 주고, 방금까지 그 화면에서 줄이 쌓이던 턴이면(`sessionStorage rlive:<키>`) 펼친 채 시작해 접으며 답변이 떠오른다. 중간 글 줄은 2줄까지, 누르면 전부. 줄 정보가 없는 턴은 옛 `midsHtml`. **📌 중간에 확인할 내용(2026-12 사용자 선택 — 자동 판정 없이 표시로만)**: 중간 글이 `📌`로 시작하면(`isPinText`) 끝난 턴의 '중간 과정'을 그 자리에서 나눠 **중간 과정 → 📌 카드(`.pin`, 펼친 마크다운) → 중간 과정 → 답변** 순서로 보여 준다(`stepsHtml`, 걸린 시간은 마지막 묶음에). 작업 중에는 `liveTurn`이 그 줄에 `pin`·`h`(`pinBodyHtml`, escape 뒤 마크다운)를 실어 `#livesteps`에 큰 카드로. 표시는 폼 모드 지시문(`FORM_INSTR` '중간에 꼭 볼 내용')이 '사용자가 꼭 봐야 할 중간 결과·직접 해야 할 일에만 📌'로 안내한다(폼 모드 세션만, Codex 훅 지시문엔 없음). 테스트 `test/report.test.cjs`. **대화 압축 중(2026-11 실측: 쉬는 중 압축에 등록 파일이 busy → 끝난 턴의 중간 과정이 '진행 중'처럼 다시 펼쳐지고, 끝나면 가짜 '작업 완료!')**: 턴 끝 기록(`turn_duration`·`stop_hook_summary`, Codex `task_complete`)으로 턴에 `ended`를 달고, 끝난 턴이면 `sendStatus`가 줄을 안 보낸다 → 답변은 그대로, 아래 로딩 줄만. 훅 `PreCompact`가 '대화 압축 중'(압축 전 상태를 `before`에 적어 둠), `PostCompact`가 그 상태로 되돌리고, `PostCompact`로 쉬게 된 건 완료 알림을 안 띄운다. **보낸 직후 블록 두 개(같은 날 실측, 스크린샷 첨부 때 '답변 없음' + 진행 블록)**: 소켓 주입은 기록에 바로 턴으로 남아, '기다리는 중' 화면의 이전 대화에 그 턴이 또 들어갔다 → `reportHtmlFile`이 보낸 시각(`pendingSince`) 뒤에 시작한 턴은 빼고 `shown`에는 센다. 테스트 `test/history.test.cjs`.
- **추가 명령 칸(2026-10)**: 창 아래 고정 입력칸 + [닫기]·[전송](⌘↩, 빈 칸이면 Esc=닫기). `report-preload.js`(`window.report.send/close`) → `report-send` IPC가 창을 열 때 기억한 `reportCtx`(provider·sessionId·cwd)로 `sendToSession`(패널 메시지와 같은 경로: 소켓 주입 → relay 폴백) → 성공하면 입력칸만 비우고 창은 그대로(2026-10, 예전엔 1.2초 뒤 자동 닫기). 스크립트는 이 하나뿐이고 CSP `script-src 'nonce-…'`(열 때마다 새 nonce)라 본문에 섞인 `<script>`는 escape되고 돌지도 않는다.
- **요청 칸 정리(2026-11 사용자 요청)**: 다른 Claude 세션이 SendMessage로 보낸 요청은 기록에 `Another Claude session…` + `<cross-session-message from=… from-name=…>본문</cross-session-message>` + `<artifact-content-authored-by-others/>` 안내로 남는다 → `peerPrompt`가 `origin.body`(있으면)·태그 안 본문만 쓰고 보낸 이름(`origin.name`/`from-name`)은 `from`으로 떼어 요청 칸 머리에 'X 세션에서' 칩. **폼 응답 턴**은 '폼 응답' 칩 + **[보낸 폼 보기]**: `annotateFormTurns`가 요청 시각 ±2분 안의 `done/<id>.answer.json`(같은 sessionId의 폼)을 찾아 `formId`를 달고(Claude만), 누르면 `report-form-view` → `answeredFormHtmlFile`(`renderFormHtml`의 `readonly`·`answers` — 화면 스크립트가 보낸 답을 채우고 입력을 모두 막음, 초안 저장 안 함) → 세션 창 `viewAnswered`가 폼 자리에(`sel.kind 'answered'`, 머리줄은 '최종 보고' 탭 강조) → [최종 보고로 돌아가기]/Esc = `close-form {back}`.
- **세션 안 전체 검색(2026-11 사용자 요청, 폼으로 선택)**: 보고 화면 ⌘F·오른쪽 위 돋보기(`#sbtn`) → `#sbar`(검색칸 + 개수 + ↑↓ + 결과 목록 `#sres`). 범위 = **요청·답변 글만**(중간 과정·도구 출력은 잡음이라 뺌), 일치 = **띄어쓰기로 나눈 단어 모두 포함(대소문자 무시) + "따옴표"는 그대로**, 결과 = **목록(최신부터, 300개까지) + ↑↓·Enter/⇧Enter로 차례로**(사용자 선택 셋). `lib/search.js`: 보고 화면은 최근 64MB만 읽어서(실측 세션 기록 140MB) 검색은 **기록 파일 전체를 따로 색인** — 32MB씩 끊어 읽고(턴 하나가 더 크면 두 배씩), 다음엔 **마지막 턴이 시작한 바이트부터만** 다시 읽는다(`claudeTurnsIn`이 턴마다 시작 문자 위치 `off`를 남김, 덧붙기만 하는 파일이라 앞 턴은 얼림. 실측 140MB 첫 색인 0.47초). Codex는 (mtime,size) 캐시로 통째(256MB까지). IPC `report-search`(→ `search(turns,q)`, 결과마다 `back` = 뒤에 있는 턴 수)·`report-search-turn`. 화면은 결과 턴을 이전 대화 불러오기(`loadMore`, 5번 이내로 닿을 때만)로 찾고, 멀거나 못 찾으면 그 턴만 따로 앞에 붙인다(`renderFoundTurnHtml`, `data-found`, 하나만 유지). 찾은 글자는 그 턴의 `.ask`·답변 안 글자 노드를 `mark.hit`로 감싸고(정규식 없이 `indexOf` — 템플릿 문자열 안 이스케이프 실수 방지), 결과 줄 자리의 첫 표시(`.cur`)로 스크롤, 접힌 요청은 펼친다. 검색칸이 열려 있는 동안은 `typing`으로 화면 다시 불러오기를 미룬다. Esc = 닫고 표시 지움, 한글 조합 중 Enter는 무시. 테스트 `test/search.test.cjs`.
- **입력칸의 `! 명령`(2026-11, 사용자 선택)**: 터미널 `!` 모드처럼 쓰려고 `! git push`를 보내면 소켓 주입이라 세션엔 '다른 세션이 보낸 부탁'으로 들어가고, Claude는 그런 부탁(push 등)을 일부러 조심한다(이걸 사용자가 친 것처럼 꾸미는 건 안전장치를 뚫는 일이라 하지 않음). → `!`로 시작하면(첨부 없을 때) `report-bang`이 **앱이 그 세션 작업 폴더에서 로그인 셸(`$SHELL -lc`)로 직접 실행**(입력 없음·5분 제한·출력 64KB, `lib/bang.js`) → 입력칸 위 결과 칸(`#bangout`)에 출력, 그리고 '이미 실행했으니 다시 돌리지 말라'는 안내와 함께 명령·종료 코드·출력(8000자)을 세션에 알린다(`sessionNote`). 화면을 바로 다시 그리면 결과 칸이 사라져 `markSent`는 안 부른다. **되돌리기 어려운 명령**(`danger`: rm -r/-f·sudo·강제 푸시·`reset --hard`·`clean -f`·`checkout -- .`·`branch -D`·DB 삭제·kill 등)은 경고 후 20초 안에 [보내기]를 한 번 더 눌러야 실행. 테스트 `test/bang.test.cjs`.
- **폼 모드 연동(2026-10, 사용자 요청)**: 완료 펫 클릭으로 보고 창이 열리는 건 **그 세션이 폼 모드일 때만**(`formModeOn` = 훅과 같은 규칙: 가장 가까운 `<enc>`/`<enc>.off` → `.default-on`, Codex는 `<sid>`/`<sid>.off`). 끈 세션은 예전처럼 클릭=확인만. 우클릭 '최종 보고 보기'·패널 '보고 보기'는 명시적 요청이라 항상 연다. 설정 설명도 '입력 폼·최종 보고'로.

## 패키징 (.app)

사용자는 `/Applications/Hoo.app`으로 실행한다(2026-09 표시 이름을 Claude Session Pets → **Hoo**로 변경. 사용자 요청으로 식별자도 변경: 번들 식별자 `com.meamde.hoo`(`build-app.sh`가 `--app-bundle-id`로 고정 — 패키저 기본값은 표시 이름에서 만들어짐), 패키지 이름 `hoo` → userData가 `~/Library/Application Support/hoo`로 바뀌어 `main.js` 맨 위 `migrateUserData()`가 첫 실행 때 옛 `claude-session-pets` 폴더를 캐시만 빼고 복사. 식별자가 바뀌어 손쉬운 사용 권한은 한 번 다시 허용 필요. **훅·상태·폼 수신함 경로(`~/.claude/session-pets-*`, `~/Library/claude-session-pets-forms`, `.session-pets/`)는 유지** — 실행 중인 세션들이 이 경로로 상태를 쓰고 폼을 주고받아서. `build-app.sh`가 옛 이름 앱을 끄고 휴지통으로) (독에 등록). **코드 수정 후 반드시 재패키징**:

**빠른 방법: `./build-app.sh`** — 아래 전 과정(빌드→아이콘 교체→ad-hoc 재서명→구버전 휴지통 이동→설치→실행)을
자동화한 스크립트. 옵션: `--no-open`(설치까지만), `--build`(dist/에 빌드만). 아래 수동 절차는 스크립트가 하는 일의 원본이다:

```bash
npx electron-packager . "Hoo" --platform=darwin --arch=arm64 --out=dist --overwrite \
  --ignore="^/dist" --ignore="^/build" --ignore="^/start.sh"
# electron-packager --icon이 적용 안 되는 버그가 있어 직접 교체:
cp build/icon.icns "dist/Hoo-darwin-arm64/Hoo.app/Contents/Resources/electron.icns"
# ★ ad-hoc 재서명 (필수) — icns 교체 등으로 번들 seal이 깨지면 다른 맥에서 "손상됨"으로 실행 불가.
#   packager 기본 서명은 linker-signed(Sealed Resources=none)라 깨진 상태 → 아래로 제대로 서명.
codesign --remove-signature "dist/Hoo-darwin-arm64/Hoo.app" 2>/dev/null
codesign --force --deep --sign - "dist/Hoo-darwin-arm64/Hoo.app"
codesign --verify --deep --strict "dist/Hoo-darwin-arm64/Hoo.app"  # 통과해야 함
osascript -e 'quit app "Hoo"'
mv "/Applications/Hoo.app" ~/.Trash/"Hoo-old-$(date +%s).app"
cp -R "dist/Hoo-darwin-arm64/Hoo.app" /Applications/
open "/Applications/Hoo.app"
```

### 수명 기록 · 조용한 종료 방지 (2026-09)
- 실측: 밤사이 앱이 꺼졌는데 충돌 보고·재부팅·시스템 로그가 모두 없어 원인을 못 찾았다. → `~/Library/Application Support/hoo/hoo-lifecycle.log`에 시작·종료 이유(`quitWith(reason)`: `tray-menu`/`panel-button`/`update-install`, 그대로 `system`이면 macOS가 끝낸 것)·`render-process-gone`·`child-process-gone`·잡히지 않은 예외를 남긴다(256KB 넘으면 최근 400줄만).
- `window-all-closed`에서 **더는 `app.quit()` 하지 않는다**(메뉴 막대 앱). 화면 프로세스가 죽으면 기록 후 그 창을 1초 뒤 `reload()`(펫 창들은 렌더러 공유라 죽으면 전부 사라져 꺼진 것처럼 보임).
- **진단 강화(2026-10)**: 10분마다 `alive rss NMB`, `power suspend/resume/lock-screen/unlock-screen/shutdown`, `exit code N`, `crashReporter.start({uploadToServer:false})`(덤프는 `userData/Crashpad`, 외부 전송 없음). SIGTERM/SIGHUP/SIGINT 핸들러도 걸었지만 **실측: Electron이 SIGTERM을 먼저 받아 정상 종료로 처리** → 기록엔 `quit system` + `exit code 0`으로 남는다.
- **실측 분석(2026-10)**: 밤을 넘긴 4번 모두 `quit` 줄 없이 다음 날 `start`만 있었다 → SIGTERM·로그아웃 같은 정상 종료 요청이 아니라 **SIGKILL 또는 기록할 틈 없는 충돌**. 같은 기간 다른 앱(Chrome·Notion 등)은 살아 있었고, 충돌 보고서·메모리 압박(jetsam) 보고서에 Hoo는 없었다. 다음엔 마지막 `alive`·`power` 줄과 Crashpad 덤프로 시점과 원인을 가를 것.
- 다음에 "앱이 꺼져 있다"면 이 파일의 마지막 줄부터 볼 것.

### 발열 최적화 (2026-10) — "계속 확인·계속 그리기" → "변화가 있을 때만"
- 측정(`ps` CPU 시간 60초 평균): 최적화 전 Hoo 합계 **58%**(본체 17.5%·GPU 28%·화면 2개 각 6~8%). 본체는 1초마다 `ps`+`lsof`+트랜스크립트(외부 명령만 ~80ms/s).
- **세션 감지**: `lib/petwins.js` 1초 폴링 → `fs.watch`(`~/.claude/sessions`·상태 파일 폴더·Codex 상태 폴더, 250ms 묶음) + 5초 점검, 완료 디바운스 시각에 맞춰 한 번 더. `lsof`는 (pid+명령) 캐시에 없는 새 세션만(`cwdCache`). 결과: **본체 17.5% → 0.2%**.
- **폼**: 펫마다 2초 폴링 → 폼 폴더 `fs.watch` → `forms-changed` 이벤트, 15초 점검(Codex 프로젝트 폴더 폼 대비).
- **그리기**: 펫·메인펫 rAF는 걷기·낙하·드래그·작별·편집 중에만, 쉬면 다음 행동 시각 타이머 하나. 도트(`sprites.js`)는 자체 시계, 쉬는 상태 4fps + 같은 그림이면 칠하지 않음. 쉬는 숨쉬기 애니메이션 제거, 완료 점프 6회·말풍선 반짝 4회로 제한. 걷는 동안 창 이동 초당 30번. 쉬는 펫은 1~2분에 한 번 80~240px 산책(사용자 선택 '가끔 산책').
- **잠자기·화면 잠금**: `powerMonitor` → 모든 창에 `power` 이벤트 → 루프·도트 시계·CSS 애니메이션(`body.power-paused`) 정지, 감지도 멈춤. 실측: 잠금 2시간 동안 Hoo ≈ 0%.
- **사용량**: `claude -p /usage` 5분 → 15분(잠금 중 건너뜀).
- **2차 최적화(2026-10, 검토→사용자 승인 7건)**: ① `listSessionsForCwd(cwd, want, ids)` — 폴더 기록 파일 전부(실측 홈 폴더 1,896개) 대신 최신 N개+등록 sid만 판독, (mtime,size) 캐시. 앱 내부 `claude -p`(/usage·/list-agents·relay)는 `--no-session-persistence`로 기록 파일을 안 남기고 `runPids`로 펫 제외. ② 훅 상태 파일 변화는 **가벼운 갱신**(`computeProcsLight` = 마지막 ps·lsof 결과 재사용, petwins `lightWatchDirs`/`kickLight`), ps는 등록 폴더 변화·5초 점검 때만. Codex는 메인 ps 결과 공유(`codex.sharedPs`), CLI pid별 lsof 캐시(30초), 안 바뀐 rollout 재판독 생략. ③ 도트 프레임 상태별(쉬는 4·작업/입력 6·그 외 12fps), 시계도 필요한 최고 fps로만, 도트일 땐 작업/입력 CSS 흔들기 끔(`.is-dot`). ④ 알림 링 6회만. ⑤ 패널은 숨기면 갱신 멈춤(`hidden` 이벤트) + 내용 같으면 안 그림. ⑥ 숨긴 데스크톱 펫 설정은 바뀔 때만 저장, 7일 안 보이면 정리. ⑦ Codex 기록 훑기는 최근 3일 날짜 폴더만, 오래된 메타 정리, id 색인, 사용량 app-server는 1분 쉬면 종료.
- **진단 기록 수정**: `alive` 줄의 프로세스별 CPU를 `getAppMetrics().percentCPUUsage`(기준점이 그래픽·화면 프로세스 생성 전이라 0%로 찍힘 — 실측 ps 24% ↔ 기록 0%)에서 **ps 누적 시간 차이 + 창 이름 라벨**(`gpu=…% pet-window+host=…% panel=…%`)로 교체. 예전 기록의 낮은 값은 믿지 말 것.
- **메뉴 창 테두리 잘림**: `menu.html`이 등장 애니메이션(scale .94) 중에 `getBoundingClientRect`로 크기를 재 창이 6% 작았고, 여백 4px뿐이라 바깥 빛 띠·그림자가 잘렸다 → `offsetWidth/Height` + 그림자 여백, 창 위치는 여백만큼 당김.
- 최적화 후 첫 측정(재시작 직후): 합계 37%(본체 0.2%, GPU 22~32%). **WindowServer 46%는 Hoo를 꺼도 40%** → 대부분 Hoo와 무관. 실제 펫 페이지를 단독 창으로 띄운 실험은 창당 0.1~0.4%라 남은 GPU 원인은 미확정 → `alive` 줄에 `app.getAppMetrics()` 프로세스별 CPU를 남겨 깨어 있을 때 가린다.

### 자동 업데이트 (`lib/updater.js`, 2026-09)
- 개발자 인증서가 없어 Squirrel/`electron-updater`는 못 쓴다 → 앱이 직접 처리(사용자 결정: 인증서 없이, **알림 후 클릭 설치**, 앱 시작 때 + 6시간마다 확인).
- 흐름: GitHub `releases/latest`(비로그인 API, 시간당 60회 한도) → 태그 버전 > `app.getVersion()`이고 `Hoo-<ver>-<arch>.zip` 첨부가 있으면 알림(메인펫 말풍선 1분 + 트레이 '업데이트 설치') → 알림 중 메인펫 클릭 또는 트레이로 설치.
- 설치: zip 다운로드(리다이렉트 추적) → `ditto -x -k` → **번들 식별자 `com.meamde.hoo`·버전·`codesign --verify --deep --strict` 확인** → 앱 종료 뒤 `swap.sh`가 옛 앱을 `~/.Trash/Hoo-old-<ts>.app`으로 옮기고 새 앱을 넣고 `open`(실패하면 옛 앱 복구). DR이 식별자 기준이라 손쉬운 사용 권한 유지.
- ⚠️ ad-hoc 서명 검사는 **무결성만** 보장하고 작성자는 증명하지 못한다 → 이 저장소에 릴리스를 올릴 수 있는 사람 = 업데이트 배포자. 1.1.1 이하는 zip 이름 규칙(`Hoo-<버전>-<arch>.zip`)으로만 찾고, 이후 버전은 dmg를 우선한다(아래 '배포 = dmg').
- **설정 탭 확인 단추·진행 표시(2026-12, 사용자 선택)**: `createUpdater({onStatus})`가 상태(`idle|checking|latest|available|downloading|verifying|restarting|error`, 받은 바이트 `got/total`, `latest.notes` = 릴리스 설명 목록 줄 3개 `releaseNotes`)를 알리면 메인이 메인펫·패널에 `update-status` 이벤트로 보낸다. 설정 탭 맨 위 '업데이트' 묶음(`#upd`): [업데이트 확인](`check-update` → `check({manual:true})`, 자동 확인은 조용히) → [지금 설치] → 막대·`MB`·남은 시간·단계(다운로드→검사→교체·재시작). **취소는 다운로드 중에만**(`cancel-update`, 검사·교체 단계는 막음 — 앱이 반쯤 바뀌지 않게). 자동 확인 끄기 스위치는 두지 않기로 함. 메인펫은 **말풍선 안 구분선 아래 칸에 진행 막대**(`showUpdateProgress`, 제자리 갱신, 다른 말풍선이 덮으면 끝난 뒤 복원, HP바와는 따로 — 사용자 요청). UI 스모크 포함.
- 개발 실행(`app.isPackaged` 거짓)에서는 동작 안 함. 검증: 스크래치에 복사한 Hoo.app을 옛 버전인 척 두고 `bundlePath`·`waitPid`·`relaunch:false` 옵션으로 실제 릴리스를 받아 교체(표시 파일이 사라지는지·새 서명 검사). 테스트 `test/updater.test.cjs`, UI 스모크(알림 말풍선·클릭=설치·다른 말풍선 뒤 복귀).

### 배포 = dmg (2026-11, 사용자 요청 — 다른 내 프로젝트와 같은 방식)
- `./scripts/package.sh` → `build-app.sh --build` 후 `dist/Hoo-<버전>-arm64.dmg`(앱 + `/Applications` 바로가기 + `scripts/dmg/background.tiff` 화살표 배경 + 볼륨 아이콘). zip은 만들지 않는다(사용자 결정: 아직 다른 사용자에게 연 앱이 아님 — 1.1.1 이하 업데이터는 zip만 찾아 dmg 릴리스를 못 본다). 배경 다시 그리기: `swift scripts/dmg/make-background.swift`(아이콘 위치 앱 170,200 · Applications 470,200과 맞출 것).
- Finder 꾸미기 함정(스크립트 머리 주석): 새 Finder 창을 따로 만들기(탭 모드), 아이콘 보기 전환 뒤 `delay 1`, 배경은 `POSIX file … as alias`, 닫은 뒤 `sleep 3`+`sync` 후 detach. 확인은 Finder로 읽지 말고 `.DS_Store`의 `icvp` bplist를 직접 풀어 볼 것(`iconSize 112`·`backgroundType 2`).
- ⚠️ **배경 alias가 작업 이미지 경로를 `.DS_Store`에 적는다**(실측: 작업 이미지를 저장소 안 `build/dmg/`에 만들었더니 홈 경로·사용자명이 들어감) → 작업 이미지는 `/private/tmp/hoo-dmg-*`에서 만들고, 완성된 dmg를 붙여 `.DS_Store`·앱 코드에 `$HOME`·사용자명이 있으면 중단한다.
- **업데이터**(`lib/updater.js`): 첨부 중 dmg 우선(이름에 이 아키텍처 → 아키텍처 표시 없는 dmg → 옛 zip). dmg는 작업 폴더에 `hdiutil attach -nobrowse -readonly -mountpoint`로 붙여 `ditto --noqtn`으로 앱만 꺼내고 뗀 뒤, 예전처럼 번들 식별자·버전·`codesign --verify --deep --strict`. (Node https로 받아 원래 격리 표시가 없고, zip 때도 꺼낸 앱의 격리 표시를 지웠다 — 신뢰 모델은 그대로: 무결성만, 작성자는 '이 저장소에 릴리스를 올릴 수 있는 사람')
- ⚠️ 저장소가 비공개면 업데이터의 비로그인 API가 404라 새 릴리스를 못 본다(2026-11 확인 — 1.1.1 릴리스 때 저장소가 PRIVATE였다).

### 다른 맥으로 배포 (서명 없이 Gatekeeper 우회)
- 앱은 개발자 인증서로 정식 서명/공증되지 않았다. ad-hoc 서명만으론 전송 시 **quarantine**이 붙어 Gatekeeper가 막는다.
- 전송용 압축은 **서명 보존을 위해 `ditto`** 로: `ditto -c -k --keepParent "<app>" ~/Desktop/"Hoo.zip"`
- **받는 맥에서**: 압축 풀어 `/Applications`에 넣은 뒤 격리 속성 제거 → 실행:
  `xattr -dr com.apple.quarantine "/Applications/Hoo.app"` (그 후 우클릭 → 열기).
  · 서명이 깨진 채 전송하면 "**손상되어 열 수 없습니다**"(휴지통 이동 요구)로 뜬다 → 반드시 위 ad-hoc 서명 후 전송.
  · 서명이 정상이면 최악의 경우 "확인되지 않은 개발자" 정도라 우클릭 열기로 통과.

주의:
- 이 환경은 조직 정책으로 `rm -rf`가 차단됨 → 삭제는 `mv ~/.Trash/`로
- 앱은 `app.dock.hide()`를 호출하므로 실행 중 독에 아이콘이 안 보임 (독 등록은 Finder에서 드래그)
- `start.sh`(개발용)와 .app을 동시에 실행하면 펫이 두 마리 뜸 (중복 방지는 개발용 경로만 검사)
- 아이콘 재생성: 어른새 SVG(=pet.js `defaultSprite`)를 스쿼클 배경 HTML에 얹어 Electron `capturePage`로 1024 PNG → `sips`로 iconset 크기별 생성 → `iconutil -c icns`

## 개발 내역 (2026-07)

1. **작업중 말풍선 유지** — 작업 중(working) 세션펫은 클릭/드래그/우클릭/더블클릭에도 "작업 중" 말풍선이 사라지지 않게 (`working` 플래그 + `restoreBubble()`)
2. **세션펫 중력 낙하** — 드래그 후 놓으면 메인펫처럼 `fall` 상태로 스무스하게 낙하 (+ 낙하 중 상태 폴링 간섭 방지)
3. **.app 패키징** — `@electron/packager`(devDependency)로 로컬 빌드, `/Applications` 설치, 앱 아이콘
4. **현재 작업 내용 말풍선** — PreToolUse 훅 추가로 "🏃 작업 중…" 대신 "🏃 check-hello.txt 수정 중"처럼 실제 작업을 표시, 도구 호출마다 갱신
5. **말풍선 줄바꿈** — 긴 작업 내용은 "…"로 자르지 않고 여러 줄로 표시 (max-width 250px)
6. **입력필요 → 작업중 미전환 수정** — 권한 승인/질문 답변에는 훅 이벤트가 없어 "입력 필요"가 계속 남던 문제.
   `HOOK_EVENTS`에 PostToolUse→working 추가로 도구 종료 시점에 복귀 (검증: sleep 도구 실행 도중 상태 파일에
   waiting 주입 → 도구 종료 시각에 working 복귀 확인)
7. **작업완료가 입력필요로 바뀌는 문제 수정** — 턴 종료 60초 후 Claude Code의 유휴 알림(Notification)이
   idle을 waiting으로 덮어쓰던 문제 (트랜스크립트 turn_duration과 상태 파일 ts가 정확히 60초 차이로 확증).
   훅 스크립트에 waiting 가드 추가 — 직전 상태가 working/waiting일 때만 waiting 기록
8. **언더스코어 경로에서 "작업 중…" 고착 수정** — `deriveTranscriptState`의 cwd 인코딩이 `/`와 `.`만
   치환해서 `my_project` 같은 경로는 프로젝트 디렉토리를 못 찾음 → sessionId 없음 → 훅 매칭 실패 →
   CPU 폴백이 유휴 프로세스의 미세한 CPU 증가를 작업으로 오판. 비영숫자 전부 `-` 치환으로 수정
9. **전체 코드 리뷰 반영 (버그 일괄 수정)** — 서브에이전트 2대로 main.js/pet.js 정밀 리뷰 후 수정:
   - **XSS→명령실행 차단**: `renderProcs`/`runPrompt`가 외부 cwd·프롬프트를 innerHTML에 넣던 것을 DOM API(textContent)로
   - **유령 펫 방지**: `destroy()`는 `sessionPets.get(pid)===this`일 때만 삭제 + IPC 조회 실패 시 이전 목록 유지(전 펫 farewell 방지)
   - **settings.json 보호**: 파싱 실패 시 설치 중단(throw), 백업(.session-pets-backup)은 설치 전 원본만(재설치해도 덮지 않음), 원자적 교체(tmp→rename)
   - **동일 cwd 다중 세션**: `listSessionsForCwd`로 세션을 mtime 내림차순 나열, cwd별 프로세스(pid순)에 1:1 배정
     (claude가 jsonl을 상시 안 열어 lsof 정확매칭 불가 → 휴리스틱, 프로세스>세션이면 남는 건 CPU 폴백)
   - **훅 스크립트**: 상태 파일 원자적 쓰기(tmp+os.replace, 병렬 도구호출 동시성), SessionStart는 source가 startup/resume일 때만
     기록(auto-compact/clear 시 작업중 상태 보존), waiting 시 직전 task 유지
   - **프로세스 필터**: 제외/판정을 실행파일 경로(first token)로만 → 프롬프트에 든 단어로 인한 오탐/미탐 제거, claude 판정에 경계 추가(claude-monitor류 오탐 방지)
   - **트랜스크립트**: user 프롬프트 content가 문자열인 경우도 midturn 인식(훅 미설치 세션의 "작업 시작 직후" 감지)
   - **완료 디바운스**: 폴링 횟수(calm)가 아닌 벽시계 시간(`DONE_DEBOUNCE_MS`) 기준 → 패널 열기·새로고침이 가짜 완료를 유발하던 문제 제거
   - **앱 시작 CPU 폴백 오탐**: 신규 tracked의 `lastAdvance=0`으로 첫 폴링은 baseline만 → 켜자마자 가짜 "작업 완료!" 방지
   - 기타: `--`로 claude 인자 구분(대시 프롬프트), osascript timeout, 잡담 자식 종료 정리, 오래된 상태파일 청소, processImage 예외 폴백, 메인펫 착지 X 클램프
10. **세션펫+메인펫 "바닥점이 위아래로 움직임/우하단 쏠림" 최종 해결 (2026-07)** — 여러 세션 헤맴. 상세는 위 "세션 펫 상태머신 ⭐" 절 참조.
    핵심: 원인이 **두 가지**였는데 오래 ①만 붙들다 ②를 놓쳤다.
    ① 회전축 위치 — 축이 바닥이 아니라 픽셀 무게중심(비대칭이라 미러 시 좌우로 튐)이었음 → **`cx=0.5, cy=1`(바닥중앙) 고정**.
    ② **바운스 `translateY`** (결정타) — walk/work/idle이 `translateY`로 캐릭터를 통째로 들어올려 축을 바닥에 둬도 바닥점이 위아래로 움직였음
       → **모든 `sp-*`/`walkbob`에서 `translateY` 제거, 바닥 기준 `scaleY`로 대체**(done 점프만 예외). 회전·스케일 둘 다 origin=바닥.
    메인펫도 동일(원래 `walkbob`만 `translateY`였음). 검증: **실제 앱 자가 capturePage** + `magick mean` 합성(고정점=선명)으로 커스텀 이미지에서 바닥 고정 확인.
    교훈: ① 시각 버그는 **실제 앱 자가 캡처**(화면녹화 권한 불필요)가 결정타 — 인라인 하니스/기본 캐릭터만으론 헛다리(실제 펫은 커스텀 이미지).
    ② "축"만 의심하지 말 것 — **`translateY` 바운스가 축과 무관하게 대상을 움직인다.**

11. **Codex 지원 + v1.1.0 (2026-09)** — Codex CLI·데스크톱·App Server 세션 감지(`lib/`), 테스트 스위트, README 재작성·스크린샷 생성기, iTerm2 창 포커스 수정(`iTermServer` 데몬 인식), GitHub Release.
12. **기본 캐릭터 → 도트 부엉이 가족 + v1.2.0 (2026-09)** — 세 차례 시안(옆모습 통통 → 길쭉 "납작해지기만 했다" → 정면 치비 3후보)을 거쳐 **부엉이** 채택, 걷기는 옆모습 스프라이트(사용자 요청). `sprites.js` 캔버스 렌더러, 커스텀 이미지 우선, 설정 탭 '기본 모습으로', Codex 색 페리윙클, 도트 아이콘. 교훈: **비율(정면·큰 머리)을 바꿔야 "새롭다"고 느끼지, 타원 파라미터 조정은 "납작해졌다"로 읽힌다.** 시안은 목업 아티팩트에 실제 `sprites.js`를 인라인해 앱과 1:1로 맞췄다.

13. **유휴 세션 "작업 완료" 반복 수정 + v1.2.2 (2026-09)** — 원인 ① 트랜스크립트 활동 시각을 mtime으로 재서 유휴 중 부기 항목 추가마다 완료 반복 → 마지막 메시지 timestamp 기준(`parseTranscriptTail`). ② 실행되지 않은 대기열 프롬프트(user 텍스트만 남고 Stop 없음)로 훅 working 고착 → `stalePrompt`(600초) 우선 idle. ③ 긴 도구 실행 중 Notification이 waiting으로 덮음 → `notification_type` 가드. 진단 방법: 상태 파일 `state/ts`, 트랜스크립트 tail의 항목 유형·timestamp를 파이썬으로 나열해 유휴 구간에 무엇이 붙었는지 확인(`test/transcript.test.cjs`에 재현).

14. **IntelliJ 정확한 창 raise·권한·spare 펫 + v1.2.3 (2026-09)** — ① ad-hoc 서명(cdhash DR) 때문에 재빌드마다 손쉬운 사용 권한이 풀려 창 raise가 조용히 폴백 → `isTrustedAccessibilityClient` 선확인·1분 간격 재요청·설정 화면 열기, **`build-app.sh`가 바깥 번들 DR을 번들 식별자로 고정**(내부는 deep ad-hoc). ② 창 제목 검색 cwd → 상위 폴더명 재시도. ③ Claude Code 데몬 도우미(`daemon`/`bg-pty-host`/`bg-spare`, cwd `/tmp/cc-daemon-…/spare`)를 세션으로 오인한 "spare" 펫 → `isInternalClaudeHelper` 제외. 릴리스는 사용자 요청 시에만(메모리 규칙).

15. **펫별 독립 창 구조 전환 + v1.3.0 (2026-09)** — 스크린샷 창 선택 문제의 근본 해결(위 "창 구조" 절). `lib/petwins.js`(관리자) + `pet-window`/`main-pet`/`panel`/`halo`/`dim`/`menu` 페이지, `styles/pets.css`·`panel.css` 분리, `process-per-site`로 메모리 1.9GB→420MB, 세션 등록 파일 기반 탐지(파킹된 bg 세션·`versions/<ver>` 바이너리), 테스트/스크린샷 생성기 새 구조로 재작성. 실측 함정: 렌더러 전역 `pet` 이름 충돌, `closed` 이후 `webContents` 접근("Object has been destroyed" — wcId를 미리 캡처), 하니스 스텁 app엔 `commandLine` 없음.

16. **이름 변경 Claude Session Pets → Hoo + Hoo 1.0.0 (2026-09)** — 표시 이름·번들 식별자(`com.meamde.hoo`)·패키지 이름(`hoo`) 변경, userData 자동 이전, 버전을 1.0.0으로 새로 시작. 같은 릴리스에 폼 가독성(문서형 밝은 테마·2단·요약/흐름도/표·직접 입력/첨언), 말풍선 3줄 제한, 빌드 보강(점 파일 제외·유출 검사·옛 앱 종료 대기) 포함. 공개 릴리스 zip 유출 사고로 옛 릴리스 v1.0.0~v1.2.3 삭제.

17. **폼 모드 기본 켜짐 + Hoo 1.0.1 (2026-09)** — 전체 기본값 `.default-on` + 폴더별 `.off`(가장 가까운 표시 우선), 첫 실행 때 켜기, 설정 탭 스위치, Codex 공용 기본값, Codex 훅 스크립트 시작 시 갱신(`codexHooks.refreshScript`, hooks.json은 안 건드림). 테스트는 실제 홈을 읽지 않게 임시 `HOME`으로 격리.

18. **자동 업데이트·조용한 종료 방지 + Hoo 1.0.2 (2026-09)** — `lib/updater.js`(GitHub 최신 릴리스 확인 → 메인펫 알림 → 클릭 설치 → 식별자·버전·서명 확인 후 교체), 수명 기록 파일·`window-all-closed`에서 종료 안 함·죽은 렌더러 다시 불러오기, `claude agents` 등 세션 아닌 하위 명령과 등록 파일로 들어온 `bg-spare` 제외.

19. **폼 추가 요청 칸·쉬는 세션 '작업 중' 고착 수정 + Hoo 1.0.3 (2026-10)** — 폼 맨 끝 `#extra`(`__extra` → `■ 추가 요청`), 상태 판정에 세션 등록 파일 `status` 우선·오래된 idle 훅 신뢰(`decideSessionState`).

20. **Hoo 1.1.0 (2026-10)** — 최종 보고 보기(완료 펫 클릭·우클릭, 추가 명령 칸, 폼 모드 연동), 발열 최적화 1·2차(이벤트 기반 감지, 필요한 기록만 판독, 프레임 절약, 숨긴 창 갱신 멈춤), 진단 기록 수정(창별 CPU), 패널 개편(시안 B·다크/라이트 자동), 코드 블록 문법 색(`lib/highlight.js`)·창 폭 따라가기, 전송 진행 막대, 메뉴 테두리 수정, 세션 이름 기반 서브펫 액세서리(`traitsFor`), 사용량 초기화 연출(`chargeUp`)·활동 기반 사용량 확인. 릴리스 경위: 1.1.0 초안 → 1.1.1 공개 → 사용자가 둘 다 지우고 전체를 1.1.0으로 다시 냄(태그 덮어쓰기 강제 푸시는 권한 확인에서 막혔다 — 지운 뒤 새로 만드는 쪽으로).

## 테스트 방법

세션펫 동작 확인은 스크래치 디렉토리에서 데모 세션을 백그라운드로 띄운다:

```bash
claude -p --permission-mode acceptEdits "1) a.txt 작성 2) 읽기 3) 요약을 b.txt에 작성" &
```

훅 기록 확인: `cat ~/.claude/session-pets-status/*.json` (작업 단계마다 task가 바뀌는지),
훅 스크립트 단위 테스트: PreToolUse 페이로드 JSON을 stdin으로 넣어 직접 실행.
