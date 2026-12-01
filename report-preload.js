// 최종 보고 창 전용 IPC 브리지. 앱이 렌더한 보고 HTML만 이 preload로 로드된다(본문은 escape 후 렌더).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('report', {
  send: (text, files) => ipcRenderer.invoke('report-send', text, files || []), // 그 세션에 추가 명령 전달(첨부 경로 포함)
  bang: (text, confirmed) => ipcRenderer.invoke('report-bang', text, !!confirmed),
  viewForm: (id) => ipcRenderer.invoke('report-form-view', id), // 요청 칸 '보낸 폼 보기'(읽기 전용 폼) // `! 명령` → 앱이 그 세션 작업 폴더에서 직접 실행 + 결과를 세션에 알림
  attach: (f) => ipcRenderer.invoke('attach-save', f), // ⌘V·끌어다 놓은 파일 → 앱 첨부 폴더에 복사
  openFile: (p) => ipcRenderer.invoke('attach-open', p), // 요청 칸의 첨부를 기본 앱으로
  more: (shown) => ipcRenderer.invoke('report-more', shown), // 위로 스크롤 → 이전 대화 10턴 더
  bookmark: (ts, on, shown) => ipcRenderer.invoke('report-bookmark', ts, !!on, shown), // 답변 책갈피 넣기·빼기
  search: (q) => ipcRenderer.invoke('report-search', q), // 세션 안 전체 검색(요청·답변)
  searchTurn: (ts) => ipcRenderer.invoke('report-search-turn', ts), // 화면에 못 불러오는 오래된 결과 턴 하나
  copy: (text) => ipcRenderer.send('sess-nav-copy', text), // 고른 글 복사(우클릭 메뉴)
  addMemo: (text) => ipcRenderer.invoke('report-add-memo', text), // 고른 글 → 이 세션 작업 폴더의 새 메모
  close: () => ipcRenderer.invoke('report-close'),
  focus: () => ipcRenderer.invoke('report-focus'), // 그 세션 터미널 창 앞으로(입력 대기 중일 때)
  typing: (on) => ipcRenderer.send('report-typing', !!on), // 입력칸에 커서가 있거나 보내는 중 — 그동안 세션 창이 화면을 다시 불러오지 않음
  onStatus: (fn) => ipcRenderer.on('report-status', (_e, d) => fn(d)), // 세션 진행 상태(작업 중·지금 하는 일) — 세션 창이 보냄
});
