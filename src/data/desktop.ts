// Acceso opcional a las funciones nativas de la app instalada de Windows (Electron).
// En la web/PWA estas funciones no existen y se usa el diálogo de impresión del navegador.

export type DesktopPrinter = {
  name: string
  displayName: string
  description: string
  status?: number
  isDefault?: boolean
}

export type DesktopPrintRequest = {
  html: string
  deviceName?: string
  printerName?: string
  copies?: number
  width?: '58' | '80'
  forceDialog?: boolean
}

export type DesktopPrintResult = {
  ok: boolean
  code?: string
  error?: string
  usedPrinter?: string
  usedFallback?: boolean
  viaDialog?: boolean
  browserDialog?: boolean
  printers?: DesktopPrinter[]
}

export type DesktopBackupResult = {
  ok: boolean
  error?: string
  path?: string
  folder?: string
  savedAt?: string
  count?: number
}

export type DesktopBackupFile = {
  name: string
  savedAt: string
  size: number
}

export type DesktopBackupInfo = {
  ok: boolean
  error?: string
  folder?: string
  count?: number
  lastBackupAt?: string | null
  files?: DesktopBackupFile[]
}

export type DesktopBackupRead = {
  ok: boolean
  error?: string
  fileName?: string
  json?: string
  savedAt?: string
}

export type GarpozDesktopApi = {
  isDesktop: boolean
  platform: string
  getPrinters: () => Promise<{ ok: boolean; printers?: DesktopPrinter[]; error?: string }>
  printTicket: (payload: DesktopPrintRequest) => Promise<DesktopPrintResult>
  saveAutoBackup: (json: string) => Promise<DesktopBackupResult>
  getBackupInfo: () => Promise<DesktopBackupInfo>
  readBackup: (fileName: string) => Promise<DesktopBackupRead>
  openBackupFolder: () => Promise<{ ok: boolean; error?: string }>
}

declare global {
  interface Window {
    garpozDesktop?: GarpozDesktopApi
  }
}

export function getDesktopApi(): GarpozDesktopApi | null {
  if (typeof window === 'undefined') return null
  const api = window.garpozDesktop
  return api && api.isDesktop ? api : null
}
