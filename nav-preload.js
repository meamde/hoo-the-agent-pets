// 세션 창 바탕(왼쪽 세션 목록 + 위 탭) 전용 IPC 브리지
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sessNav', {
  onData: (fn) => ipcRenderer.on('nav-data', (_e, d) => fn(d)),
  pick: (sel) => ipcRenderer.send('sess-nav-pick', sel), // { key, kind: 'form'|'report', formId }
  focus: (key) => ipcRenderer.send('sess-nav-focus', key), // 그 세션 터미널 창 앞으로
  menu: (key, x, y) => ipcRenderer.send('sess-nav-menu', key, x, y), // 우클릭 → 그 세션 펫의 우클릭 메뉴(화면 좌표)
  bookmarks: (rect) => ipcRenderer.send('sess-nav-bookmarks', rect), // 머리줄 책갈피 단추 → 목록 메뉴(단추 자리, 창 안 좌표)
  memoOpen: (on) => ipcRenderer.send('sess-nav-memo-open', !!on), // 메모 칸 열기·닫기(내용 뷰가 그만큼 비켜 줌)
  memoSave: (root, id, text) => ipcRenderer.send('sess-nav-memo-save', root, id, text), // 메모 저장(작업 폴더 기준, 없는 id면 새 메모)
  memoDelete: (root, id) => ipcRenderer.send('sess-nav-memo-delete', root, id), // 메모 지우기
  copy: (text) => ipcRenderer.send('sess-nav-copy', text), // 빠른 복사
  openUrl: (url) => ipcRenderer.send('sess-nav-open-url', url), // 메모 속 주소를 브라우저로
  folder: (op) => ipcRenderer.invoke('sess-nav-folder', op), // 프로젝트 폴더 조작 { type: move|create|rename|remove|order, … }
});
