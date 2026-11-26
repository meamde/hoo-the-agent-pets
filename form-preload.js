// 세션 폼 창(BrowserWindow)용 IPC 브리지.
// 앱이 생성한 폼 HTML만 이 preload로 로드된다(내용은 앱이 렌더 → 안전).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sessionForm', {
  // { cwd, id, answers } 를 보내 세션을 헤드리스로 이어간다
  submit: (payload) => ipcRenderer.invoke('submit-form', payload),
  cancel: (opts) => ipcRenderer.invoke('close-form', opts || {}), // opts = { auto, id }: 보낸 뒤 스스로 부른 것
  attach: (f) => ipcRenderer.invoke('attach-save', f), // 추가 요청 칸 첨부(⌘V·끌어다 놓기)
  copy: (text) => ipcRenderer.send('sess-nav-copy', text), // 우클릭 메뉴 '복사'
  addMemo: (text) => ipcRenderer.invoke('report-add-memo', text), // 우클릭 메뉴 '새 메모로 추가'(이 세션 작업 폴더)
  onOutput: (fn) => ipcRenderer.on('form-output', (_e, d) => fn(d)),
  onDone: (fn) => ipcRenderer.on('form-done', (_e, d) => fn(d)),
});
