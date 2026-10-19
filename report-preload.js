// 최종 보고 창 전용 IPC 브리지. 앱이 렌더한 보고 HTML만 이 preload로 로드된다(본문은 escape 후 렌더).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('report', {
  send: (text) => ipcRenderer.invoke('report-send', text), // 그 세션에 추가 명령 전달
  close: () => ipcRenderer.invoke('report-close'),
});
