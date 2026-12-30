'use strict'

// Puente seguro entre la app (renderer aislado) y el proceso principal de Electron.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('garpozDesktop', {
  isDesktop: true,
  platform: process.platform,
  getPrinters: () => ipcRenderer.invoke('garpoz:get-printers'),
  printTicket: (payload) => ipcRenderer.invoke('garpoz:print-ticket', payload),
  saveAutoBackup: (json) => ipcRenderer.invoke('garpoz:auto-backup', json),
  getBackupInfo: () => ipcRenderer.invoke('garpoz:backup-info'),
  readBackup: (fileName) => ipcRenderer.invoke('garpoz:read-backup', fileName),
  openBackupFolder: () => ipcRenderer.invoke('garpoz:open-backup-folder'),
})
