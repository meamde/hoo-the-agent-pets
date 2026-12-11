const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  // ── 펫별 독립 창 (lib/petwins.js) ──
  petReady: (id) => ipcRenderer.send('pet-ready', id),
  petMove: (id, x, y, haloCenter) => ipcRenderer.send('pet-move', id, x, y, haloCenter || null),
  petAlert: (id, info) => ipcRenderer.send('pet-alert', id, info),
  petMenu: (id, items, sx, sy) => ipcRenderer.send('pet-menu', id, items, sx, sy),
  folderMenu: (id, sx, sy) => ipcRenderer.send('pet-folder-menu', id, sx, sy), // '폴더로 옮기기…' → 폴더 목록 메뉴
  petAction: (id, action) => ipcRenderer.send('pet-action', id, action),
  mainPetResize: (w, h) => ipcRenderer.send('main-pet-resize', w, h),
  togglePanel: () => ipcRenderer.send('toggle-panel'),
  hidePanel: () => ipcRenderer.send('hide-panel'),
  panelEvent: (ev) => ipcRenderer.send('panel-event', ev),
  panelDialog: (on) => ipcRenderer.send('panel-dialog', on),
  settingsChanged: (key, value) => ipcRenderer.send('settings-changed', key, value),
  listSessionsView: () => ipcRenderer.invoke('list-sessions-view'),
  setDesktopHidden: (id, hidden) => ipcRenderer.invoke('set-desktop-hidden', id, hidden),
  menuPick: (action) => ipcRenderer.send('menu-pick', action),
  menuSize: (w, h) => ipcRenderer.send('menu-size', w, h),
  onPetEvent: (fn) => ipcRenderer.on('pet-event', (_e, ev) => fn(ev)),
  quit: () => ipcRenderer.send('quit-app'),
  getHome: () => ipcRenderer.invoke('get-home'),



  getUsage: (force, provider) => ipcRenderer.invoke('get-usage', force, provider),

  listForms: (sessionId, provider) => ipcRenderer.invoke('list-forms', sessionId, provider),
  openForm: (id) => ipcRenderer.invoke('open-form', { id }),
  openReport: (s) => ipcRenderer.invoke('open-report', s),
  formModeOn: (s) => ipcRenderer.invoke('form-mode-on', s),

  listSessions: () => ipcRenderer.invoke('list-sessions'),
  interruptSession: (session) => ipcRenderer.invoke('interrupt-session', session),
  focusAgentSession: (session) => ipcRenderer.invoke('focus-agent-session', session),
  codexFormMode: (id) => ipcRenderer.invoke('codex-form-mode', id),
  formDefault: (value) => ipcRenderer.invoke('form-default', value),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  updateStatus: () => ipcRenderer.invoke('update-status'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  cancelUpdate: () => ipcRenderer.invoke('cancel-update'),
  runCodex: (opts) => ipcRenderer.invoke('run-codex', opts),
  chatCodex: (opts) => ipcRenderer.invoke('chat-codex', opts),
  listClaudeProcs: () => ipcRenderer.invoke('list-claude-procs'),
  killProc: (pid, force) => ipcRenderer.invoke('kill-proc', pid, force),
  sendToTty: (tty, text) => ipcRenderer.invoke('send-to-tty', { tty, text }),
  sendToSession: (cwd, sessionId, text, provider) => ipcRenderer.invoke('send-to-session', { cwd, sessionId, text, provider }),
  listInjectableTtys: () => ipcRenderer.invoke('list-injectable-ttys'),
  focusSession: (pid, tty, cwd) => ipcRenderer.invoke('focus-session', { pid, tty, cwd }),
  openFolder: (cwd) => ipcRenderer.invoke('open-folder', cwd),

  chatClaude: (opts) => ipcRenderer.invoke('chat-claude', opts),
  runClaude: (opts) => ipcRenderer.invoke('run-claude', opts),
  stopRun: (id) => ipcRenderer.invoke('stop-run', id),
  onRunOutput: (fn) => ipcRenderer.on('run-output', (_e, d) => fn(d)),
  onRunDone: (fn) => ipcRenderer.on('run-done', (_e, d) => fn(d)),

  onWorkAreaChanged: (fn) => ipcRenderer.on('work-area-changed', (_e, wa) => fn(wa)),
});
