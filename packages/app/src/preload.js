'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let initialTheme = 'dark';
try {
  const stored = ipcRenderer.sendSync('theme:get-sync');
  if (stored === 'light' || stored === 'dark') initialTheme = stored;
} catch {
  // 主进程尚未就绪时使用默认主题。
}

contextBridge.exposeInMainWorld('cleanmark', {
  platform: process.platform,
  initialTheme,
  chooseFiles: () => ipcRenderer.invoke('files:choose'),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  scanFolder: (folderPath) => ipcRenderer.invoke('folder:scan', folderPath),
  scanInputs: (inputPaths) => ipcRenderer.invoke('inputs:scan', inputPaths),
  startProcessing: (payload) =>
    ipcRenderer.invoke(
      'process:start',
      typeof payload === 'string' ? { mode: 'folder', folderPath: payload } : payload
    ),
  cancelProcessing: () => ipcRenderer.invoke('process:cancel'),
  getImageInfo: (imagePath) => ipcRenderer.invoke('image:info', imagePath),
  openOutputFolder: (payload) => ipcRenderer.invoke('output:open', payload),
  revealOutput: (filePath) => ipcRenderer.invoke('output:reveal', filePath),
  copyOutputImage: (filePath) => ipcRenderer.invoke('output:copy-image', filePath),
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('process:progress', listener);
    return () => ipcRenderer.removeListener('process:progress', listener);
  },
  onOpenInputs: (callback) => {
    const listener = (_event, paths) => callback(paths);
    ipcRenderer.on('inputs:open', listener);
    return () => ipcRenderer.removeListener('inputs:open', listener);
  },
});
