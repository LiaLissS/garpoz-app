// Fecha local en formato YYYY-MM-DD (evita desfases por UTC en México).
export function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayIso(): string {
  return isoDate(new Date())
}

// Fecha del día al abrir la app. Se usa para filtros, folios y valores por defecto.
export const TODAY = todayIso()
