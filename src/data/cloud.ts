import type { PrinterSettings, TicketTemplate } from '../types'
import { BACKUP_FORMAT, getMetaValue, openDatabase, parseBackup, saveMetaValue, SCHEMA_VERSION, type CollectionMap } from './db'
import { DEFAULT_CLOUD_CONFIG } from './cloudDefaults'
import { normalizeBrandCatalog } from '../lib/brands'
import { normalizeAdminPassword } from '../lib/security'

/**
 * Sincronización multidispositivo de GarPoz usando Supabase (PostgreSQL + PostgREST).
 *
 * La nube guarda una sola fila por espacio de trabajo con el estado completo (JSON) y un
 * número de revisión. Las escrituras usan bloqueo optimista: si otro dispositivo guardó
 * antes, el servidor responde "conflict" y la app combina los cambios sin borrar nada.
 * El acceso pasa por funciones RPC que validan la clave del espacio (hash SHA-256); la
 * tabla interna no es accesible directamente con la clave anon pública.
 */

export type CloudConfig = {
  url: string
  anonKey: string
  roomId: string
  roomKey: string
}

export type CloudPayload = {
  schemaVersion: number
  data: CollectionMap
  meta: {
    printer: PrinterSettings | null
    ticketTemplates: TicketTemplate[]
    adminPassword: string
  }
}

export type CloudPullResult = {
  revision: number
  payload: CloudPayload
  updatedAt: string | null
  roomMissing: boolean
}

export type CloudPushResult =
  | { ok: true; revision: number; updatedAt: string | null }
  | { ok: false; conflict: true; revision: number; payload: CloudPayload; updatedAt: string | null }

export const CLOUD_META_KEYS = {
  config: 'cloudConfig',
  optOut: 'cloudOptOut',
  base: 'cloudBase',
  revision: 'cloudRevision',
} as const

export const CLOUD_SQL = `-- GarPoz: base compartida entre dispositivos (ejecutar una vez en Supabase > SQL Editor)
create schema if not exists garpoz_private;

create table if not exists garpoz_private.rooms (
  room_id text primary key,
  key_hash text not null,
  data jsonb not null default '{}'::jsonb,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table garpoz_private.rooms enable row level security;
revoke all on schema garpoz_private from public;
revoke all on schema garpoz_private from anon, authenticated;
revoke all on all tables in schema garpoz_private from public, anon, authenticated;

create or replace function public.garpoz_pull(p_room text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = garpoz_private, public
as $$
declare
  v_row garpoz_private.rooms%rowtype;
begin
  if p_room is null or p_key is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_request');
  end if;
  select * into v_row from garpoz_private.rooms where room_id = p_room;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'room_not_found');
  end if;
  if v_row.key_hash <> encode(sha256(convert_to(p_key, 'UTF8')), 'hex') then
    return jsonb_build_object('ok', false, 'error', 'invalid_key');
  end if;
  return jsonb_build_object(
    'ok', true,
    'revision', v_row.revision,
    'data', v_row.data,
    'updatedAt', v_row.updated_at
  );
end;
$$;

create or replace function public.garpoz_push(
  p_room text,
  p_key text,
  p_data jsonb,
  p_base_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = garpoz_private, public
as $$
declare
  v_hash text;
  v_row garpoz_private.rooms%rowtype;
  v_rows integer := 0;
begin
  if p_room is null or length(p_room) < 6
     or p_key is null or length(p_key) < 16
     or p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_request');
  end if;
  v_hash := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  insert into garpoz_private.rooms (room_id, key_hash, data, revision, updated_at)
  values (p_room, v_hash, p_data, 1, now())
  on conflict (room_id) do nothing;
  get diagnostics v_rows = row_count;
  select * into v_row from garpoz_private.rooms where room_id = p_room for update;
  if v_row.key_hash <> v_hash then
    return jsonb_build_object('ok', false, 'error', 'invalid_key');
  end if;
  if v_rows = 1 then
    return jsonb_build_object('ok', true, 'revision', v_row.revision, 'updatedAt', v_row.updated_at);
  end if;
  if coalesce(p_base_revision, -1) <> v_row.revision then
    return jsonb_build_object(
      'ok', false,
      'error', 'conflict',
      'revision', v_row.revision,
      'data', v_row.data,
      'updatedAt', v_row.updated_at
    );
  end if;
  update garpoz_private.rooms
    set data = p_data, revision = v_row.revision + 1, updated_at = now()
    where room_id = p_room;
  return jsonb_build_object('ok', true, 'revision', v_row.revision + 1, 'updatedAt', now());
end;
$$;

revoke all on function public.garpoz_pull(text, text) from public;
revoke all on function public.garpoz_push(text, text, jsonb, bigint) from public;
grant execute on function public.garpoz_pull(text, text) to anon, authenticated;
grant execute on function public.garpoz_push(text, text, jsonb, bigint) to anon, authenticated;

notify pgrst, 'reload schema';
`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function emptyCloudPayload(): CloudPayload {
  return {
    schemaVersion: SCHEMA_VERSION,
    data: {
      products: [],
      sales: [],
      purchases: [],
      cuts: [],
      activity: [],
      persons: [],
      combos: [],
      suppliers: [],
      categories: [],
      brands: [],
    },
    meta: { printer: null, ticketTemplates: [], adminPassword: normalizeAdminPassword(undefined) },
  }
}

export function createCloudPayload(data: CollectionMap, meta: CloudPayload['meta']): CloudPayload {
  return { schemaVersion: SCHEMA_VERSION, data, meta }
}

/** Valida y normaliza el contenido que llega de la nube usando el mismo validador de respaldos. */
export function parseCloudPayload(raw: unknown): CloudPayload {
  let input = raw
  if (typeof input === 'string') {
    try { input = JSON.parse(input) } catch { throw new Error('La nube devolvió datos que no se pudieron leer.') }
  }
  if (input === null || input === undefined) return emptyCloudPayload()
  if (!isRecord(input)) throw new Error('La nube devolvió datos con un formato inválido.')
  const schemaVersion = typeof input.schemaVersion === 'number' ? input.schemaVersion : SCHEMA_VERSION
  const backup = parseBackup({
    format: BACKUP_FORMAT,
    schemaVersion,
    exportedAt: new Date().toISOString(),
    data: isRecord(input.data) ? input.data : {},
    meta: isRecord(input.meta) ? input.meta : {},
  })
  return {
    schemaVersion: SCHEMA_VERSION,
    data: backup.data,
    meta: {
      printer: backup.meta.printer,
      ticketTemplates: backup.meta.ticketTemplates,
      adminPassword: backup.meta.adminPassword,
    },
  }
}

export function normalizeCloudUrl(raw: string): string {
  let value = raw.trim()
  if (!value) return ''
  // Rechaza esquemas explícitos distintos de http(s) (ftp://, file://, javascript:, etc.).
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) return ''
  if (/^(javascript|data|file|blob):/i.test(value)) return ''
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'))) {
      return ''
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
  } catch {
    return ''
  }
}

export function normalizeCloudConfig(raw: unknown): CloudConfig | null {
  if (!isRecord(raw)) return null
  const url = normalizeCloudUrl(typeof raw.url === 'string' ? raw.url : '')
  const anonKey = typeof raw.anonKey === 'string' ? raw.anonKey.trim() : ''
  const roomId = typeof raw.roomId === 'string' ? raw.roomId.trim() : ''
  const roomKey = typeof raw.roomKey === 'string' ? raw.roomKey.trim() : ''
  if (!url || anonKey.length < 20 || roomId.length < 4 || roomKey.length < 16) return null
  return { url, anonKey, roomId, roomKey }
}

/** Base compartida preconfigurada de GarPoz (se usa sola en dispositivos nuevos). */
export function defaultCloudConfig(): CloudConfig | null {
  return normalizeCloudConfig(DEFAULT_CLOUD_CONFIG)
}

function randomToken(bytes: number): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return bytesToBase64Url(arr)
}

export function generateRoomId(): string {
  return `gp-${randomToken(9)}`
}

export function generateRoomKey(): string {
  return randomToken(24)
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlEncode(text: string): string {
  return bytesToBase64Url(new TextEncoder().encode(text))
}

function base64UrlDecode(text: string): string {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export function encodeCloudCode(config: CloudConfig): string {
  return base64UrlEncode(JSON.stringify({ v: 1, u: config.url, k: config.anonKey, r: config.roomId, s: config.roomKey }))
}

export function decodeCloudCode(input: string): CloudConfig | null {
  let raw = input.trim()
  if (!raw) return null
  const hashIndex = raw.indexOf('#nube=')
  if (hashIndex >= 0) raw = raw.slice(hashIndex + 6)
  raw = raw.replace(/\s+/g, '')
  try {
    const parsed: unknown = raw.startsWith('{') ? JSON.parse(raw) : JSON.parse(base64UrlDecode(raw))
    if (!isRecord(parsed) || parsed.v !== 1) return null
    return normalizeCloudConfig({ url: parsed.u, anonKey: parsed.k, roomId: parsed.r, roomKey: parsed.s })
  } catch {
    return null
  }
}

export const PUBLIC_APP_URL = 'https://lialisss.github.io/garpoz-app/'

export function buildCloudLink(config: CloudConfig): string {
  if (typeof window === 'undefined') return encodeCloudCode(config)
  const inBrowser = window.location.protocol === 'http:' || window.location.protocol === 'https:'
  const base = inBrowser ? `${window.location.origin}${window.location.pathname}` : PUBLIC_APP_URL
  return `${base}#nube=${encodeCloudCode(config)}`
}

export function sameCloudConfig(a: CloudConfig | null, b: CloudConfig | null): boolean {
  if (!a || !b) return a === b
  return a.url === b.url && a.anonKey === b.anonKey && a.roomId === b.roomId && a.roomKey === b.roomKey
}

function rpcHeaders(config: CloudConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: config.anonKey,
  }
  // Las claves nuevas (sb_publishable_...) no son JWT; las claves anon clásicas sí.
  if (config.anonKey.split('.').length === 3) headers.Authorization = `Bearer ${config.anonKey}`
  return headers
}

function rpcErrorMessage(status: number, parsed: unknown, rawText: string): string {
  const message = isRecord(parsed) && typeof parsed.message === 'string' ? parsed.message : ''
  const code = isRecord(parsed) && typeof parsed.code === 'string' ? parsed.code : ''
  const lower = `${message} ${rawText}`.toLowerCase()
  if (code === 'PGRST202' || lower.includes('could not find the function') || lower.includes('does not exist')) {
    return 'No se encontró la función en Supabase. Ejecuta el SQL de instalación en el proyecto y verifica la URL.'
  }
  if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('no api key')) {
    return 'La clave anon no es válida para este proyecto de Supabase.'
  }
  if (status === 429) return 'Supabase está recibiendo demasiadas solicitudes. Intenta de nuevo en unos segundos.'
  return `No se pudo conectar con la nube (HTTP ${status}). Revisa la URL y la clave de Supabase.`
}

async function rpcFetch(config: CloudConfig, fn: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  let response: Response
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: rpcHeaders(config),
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timer)
    if ((error as { name?: string } | null)?.name === 'AbortError') {
      throw new Error('La nube tardó demasiado en responder. Revisa tu conexión a internet.')
    }
    throw new Error('No se pudo conectar con Supabase. Revisa la URL, tu conexión a internet y que el proyecto esté activo.')
  }
  try {
    const text = await response.text()
    let parsed: unknown = null
    if (text) {
      try { parsed = JSON.parse(text) } catch { parsed = null }
    }
    if (!response.ok) throw new Error(rpcErrorMessage(response.status, parsed, text))
    if (!isRecord(parsed)) throw new Error('La nube devolvió una respuesta inválida.')
    return parsed
  } finally {
    clearTimeout(timer)
  }
}

function cloudErrorToMessage(code: unknown): string {
  if (code === 'invalid_key') return 'La clave del espacio no coincide con la nube. Revisa el código de conexión.'
  if (code === 'room_not_found') return 'El espacio no existe en la nube. Verifica el código de conexión.'
  if (code === 'invalid_request') return 'La solicitud a la nube tiene datos inválidos. Actualiza la app e intenta de nuevo.'
  return 'La nube rechazó la solicitud. Intenta de nuevo.'
}

export async function cloudPull(config: CloudConfig): Promise<CloudPullResult> {
  const result = await rpcFetch(config, 'garpoz_pull', { p_room: config.roomId, p_key: config.roomKey })
  if (result.ok !== true) {
    if (result.error === 'room_not_found') {
      return { revision: 0, payload: emptyCloudPayload(), updatedAt: null, roomMissing: true }
    }
    throw new Error(cloudErrorToMessage(result.error))
  }
  const revision = Number(result.revision)
  if (!Number.isFinite(revision)) throw new Error('La nube devolvió una revisión inválida.')
  return {
    revision,
    payload: dedupeCloudPayload(parseCloudPayload(result.data)),
    updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
    roomMissing: false,
  }
}

export async function cloudPush(config: CloudConfig, payload: CloudPayload, baseRevision: number): Promise<CloudPushResult> {
  const result = await rpcFetch(config, 'garpoz_push', {
    p_room: config.roomId,
    p_key: config.roomKey,
    p_data: payload,
    p_base_revision: baseRevision,
  })
  if (result.ok === true) {
    const revision = Number(result.revision)
    if (!Number.isFinite(revision)) throw new Error('La nube devolvió una revisión inválida.')
    return { ok: true, revision, updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null }
  }
  if (result.error === 'conflict') {
    const revision = Number(result.revision)
    return {
      ok: false,
      conflict: true,
      revision: Number.isFinite(revision) ? revision : 0,
      payload: dedupeCloudPayload(parseCloudPayload(result.data)),
      updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
    }
  }
  throw new Error(cloudErrorToMessage(result.error))
}

/* ----------------------------- Combinación de cambios ----------------------------- */

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const leftKeys = Object.keys(left).filter((k) => left[k] !== undefined)
  const rightKeys = Object.keys(right).filter((k) => right[k] !== undefined)
  if (leftKeys.length !== rightKeys.length) return false
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key) || !deepEqual(left[key], right[key])) return false
  }
  return true
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

/** Elección determinista (independiente del dispositivo) cuando dos cambios chocan. */
function pickDeterministic<T>(a: T, b: T): T {
  return stableStringify(a) <= stableStringify(b) ? a : b
}

type MergeOptions = { sumKeys?: string[] }

function sumMergedStock(baseValue: number, localValue: number, remoteValue: number): number {
  const next = baseValue + (localValue - baseValue) + (remoteValue - baseValue)
  return Math.max(0, Math.round(next * 1000) / 1000)
}

function mergeEntity<T extends object>(base: T | undefined, local: T, remote: T, options?: MergeOptions): T {
  const keys = new Set<string>([
    ...(base ? Object.keys(base) : []),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    const b = base ? (base as Record<string, unknown>)[key] : undefined
    const l = (local as Record<string, unknown>)[key]
    const r = (remote as Record<string, unknown>)[key]
    // Cambios aditivos (existencias): ambos lados vendieron/compraron a la vez.
    // Se suman ambos deltas aunque hayan quedado en el mismo valor (p. ej. 10 → 9 en los dos).
    const bothChangedSum =
      options?.sumKeys?.includes(key) === true &&
      typeof b === 'number' && typeof l === 'number' && typeof r === 'number' &&
      l !== b && r !== b
    if (bothChangedSum) {
      result[key] = sumMergedStock(b, l, r)
      continue
    }
    if (deepEqual(l, r)) {
      if (l !== undefined) result[key] = l
      continue
    }
    if (deepEqual(l, b)) {
      if (r !== undefined) result[key] = r
      continue
    }
    if (deepEqual(r, b)) {
      if (l !== undefined) result[key] = l
      continue
    }
    // Ambos lados cambiaron el mismo campo de forma distinta.
    if (l === undefined) {
      if (r !== undefined) result[key] = r
      continue
    }
    if (r === undefined) {
      result[key] = l
      continue
    }
    result[key] = pickDeterministic(l, r)
  }
  return result as T
}

function toIdMap<T extends { id: string }>(items: T[]): Map<string, T> {
  const map = new Map<string, T>()
  for (const item of items) map.set(item.id, item)
  return map
}

function mergeIdCollection<T extends { id: string }>(
  base: T[],
  local: T[],
  remote: T[],
  options?: MergeOptions,
): T[] {
  const baseMap = toIdMap(base)
  const localMap = toIdMap(local)
  const remoteMap = toIdMap(remote)
  const keys = new Set<string>([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()])
  const result: T[] = []
  for (const key of keys) {
    const b = baseMap.get(key)
    const l = localMap.get(key)
    const r = remoteMap.get(key)
    if (deepEqual(l, r)) {
      const bothChangedSum = Boolean(l && r && b && options?.sumKeys?.some((sumKey) => {
        const lv = (l as unknown as Record<string, unknown>)[sumKey]
        const bv = (b as unknown as Record<string, unknown>)[sumKey]
        return typeof lv === 'number' && typeof bv === 'number' && lv !== bv
      }))
      if (bothChangedSum && l && r) result.push(mergeEntity(b as T, l, r, options))
      else if (l) result.push(l)
      continue
    }
    if (deepEqual(l, b)) {
      if (r) result.push(r)
      continue
    }
    if (deepEqual(r, b)) {
      if (l) result.push(l)
      continue
    }
    if (!l) {
      if (r) result.push(r)
      continue
    }
    if (!r) {
      result.push(l)
      continue
    }
    result.push(mergeEntity(b, l, r, options))
  }
  return result.sort((a, b) => a.id.localeCompare(b.id))
}

function mergeCategories(base: string[], local: string[], remote: string[]): string[] {
  const bSet = new Set(base)
  const lSet = new Set(local)
  const rSet = new Set(remote)
  const keys = new Set<string>([...bSet, ...lSet, ...rSet])
  const result: string[] = []
  for (const key of keys) {
    const b = bSet.has(key)
    const l = lSet.has(key)
    const r = rSet.has(key)
    if (l === r) {
      if (l) result.push(key)
      continue
    }
    if (l === b) {
      if (r) result.push(key)
      continue
    }
    if (r === b) {
      if (l) result.push(key)
      continue
    }
    result.push(key)
  }
  return result.sort((a, b) => a.localeCompare(b, 'es'))
}

function mergeAdminPassword(base: string, local: string, remote: string): string {
  const b = normalizeAdminPassword(base)
  const l = normalizeAdminPassword(local)
  const r = normalizeAdminPassword(remote)
  if (l === r) return l
  if (l === b) return r
  if (r === b) return l
  return pickDeterministic(l, r)
}

function mergePrinter(
  base: PrinterSettings | null,
  local: PrinterSettings | null,
  remote: PrinterSettings | null,
): PrinterSettings | null {
  if (deepEqual(local, remote)) return local
  if (deepEqual(local, base)) return remote
  if (deepEqual(remote, base)) return local
  if (!local) return remote
  if (!remote) return local
  if (!base) return pickDeterministic(local, remote)
  return mergeEntity(base, local, remote)
}

type FolioEntity = { id: string; folio: string; date?: string; time?: string }

/**
 * Si dos dispositivos vendieron sin conexión, ambos pudieron generar el mismo folio.
 * Se conserva el folio en el registro más antiguo y los duplicados se renumeran de forma
 * determinista (igual en todos los dispositivos) para que no existan folios repetidos.
 */
function dedupeFolios<T extends FolioEntity>(items: T[], prefix: string): T[] {
  const re = new RegExp(`^${prefix}-(\\d+)$`)
  let max = 0
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const m = re.exec(item.folio)
    if (!m) continue
    max = Math.max(max, Number(m[1]))
    const list = groups.get(item.folio)
    if (list) list.push(item)
    else groups.set(item.folio, [item])
  }
  const replacements = new Map<string, string>()
  const dupGroups = [...groups.entries()]
    .filter(([, list]) => list.length > 1)
    .sort(([a], [b]) => a.localeCompare(b))
  for (const [, list] of dupGroups) {
    const sorted = [...list].sort((a, b) =>
      `${a.date || ''} ${a.time || ''} ${a.id}`.localeCompare(`${b.date || ''} ${b.time || ''} ${b.id}`))
    for (let i = 1; i < sorted.length; i++) {
      max += 1
      replacements.set(sorted[i].id, `${prefix}-${String(max).padStart(5, '0')}`)
    }
  }
  if (replacements.size === 0) return items
  return items.map((item) => {
    const next = replacements.get(item.id)
    return next ? { ...item, folio: next } : item
  })
}

export function dedupeCloudPayload(payload: CloudPayload): CloudPayload {
  const sales = dedupeFolios(payload.data.sales, 'V')
  const purchases = dedupeFolios(payload.data.purchases, 'COMP')
  const cuts = dedupeFolios(payload.data.cuts, 'CORTE')
  // Une marcas repetidas entre dispositivos (sin distinguir mayúsculas) en una sola.
  const normalizedBrands = normalizeBrandCatalog(payload.data.products, payload.data.brands || [])
  const products = normalizedBrands.products
  const brands = normalizedBrands.brands
  if (
    sales === payload.data.sales && purchases === payload.data.purchases && cuts === payload.data.cuts &&
    brandsEqual(products, payload.data.products) && brandsEqual(brands, payload.data.brands || [])
  ) return payload
  return {
    ...payload,
    data: { ...payload.data, products, sales, purchases, cuts, brands },
  }
}

/** Igualdad por referencia elemento a elemento para detectar si la normalización cambió algo. */
function brandsEqual<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

export function mergeCloudPayloads(base: CloudPayload, local: CloudPayload, remote: CloudPayload): CloudPayload {
  return dedupeCloudPayload({
    schemaVersion: Math.max(base.schemaVersion, local.schemaVersion, remote.schemaVersion, SCHEMA_VERSION),
    data: {
      products: mergeIdCollection(base.data.products, local.data.products, remote.data.products, { sumKeys: ['stock'] }),
      sales: mergeIdCollection(base.data.sales, local.data.sales, remote.data.sales),
      purchases: mergeIdCollection(base.data.purchases, local.data.purchases, remote.data.purchases),
      cuts: mergeIdCollection(base.data.cuts, local.data.cuts, remote.data.cuts),
      activity: mergeIdCollection(base.data.activity, local.data.activity, remote.data.activity),
      persons: mergeIdCollection(base.data.persons, local.data.persons, remote.data.persons),
      combos: mergeIdCollection(base.data.combos, local.data.combos, remote.data.combos),
      suppliers: mergeIdCollection(base.data.suppliers, local.data.suppliers, remote.data.suppliers),
      categories: mergeCategories(base.data.categories, local.data.categories, remote.data.categories),
      brands: mergeCategories(base.data.brands || [], local.data.brands || [], remote.data.brands || []),
    },
    meta: {
      printer: mergePrinter(base.meta.printer, local.meta.printer, remote.meta.printer),
      ticketTemplates: mergeIdCollection(base.meta.ticketTemplates, local.meta.ticketTemplates, remote.meta.ticketTemplates),
      adminPassword: mergeAdminPassword(base.meta.adminPassword, local.meta.adminPassword, remote.meta.adminPassword),
    },
  })
}

function idCollectionMap<T extends { id: string }>(items: T[]): Record<string, T> {
  const map: Record<string, T> = {}
  for (const item of items) map[item.id] = item
  return map
}

/** Compara dos estados ignorando el orden de los arreglos (el orden lo decide cada vista). */
export function payloadsEqual(a: CloudPayload, b: CloudPayload): boolean {
  if (!deepEqual(a.meta, b.meta)) return false
  const keys: (keyof CollectionMap)[] = ['products', 'sales', 'purchases', 'cuts', 'activity', 'persons', 'combos', 'suppliers']
  for (const key of keys) {
    const left = idCollectionMap(a.data[key] as unknown as { id: string }[])
    const right = idCollectionMap(b.data[key] as unknown as { id: string }[])
    if (!deepEqual(left, right)) return false
  }
  return (
    deepEqual([...a.data.categories].sort(), [...b.data.categories].sort()) &&
    deepEqual([...(a.data.brands || [])].sort(), [...(b.data.brands || [])].sort())
  )
}

/** ¿Este dispositivo tiene datos propios (no solo la configuración por defecto)? */
export function payloadHasUserData(payload: CloudPayload): boolean {
  const d = payload.data
  return (
    d.products.length > 0 || d.sales.length > 0 || d.purchases.length > 0 || d.cuts.length > 0 ||
    d.activity.length > 0 || d.persons.length > 0 || d.combos.length > 0 || d.suppliers.length > 0 ||
    d.categories.length > 0 || (d.brands || []).length > 0
  )
}

/* ----------------------------- Persistencia local de la conexión ----------------------------- */

export async function loadCloudState(): Promise<{ config: CloudConfig | null; base: CloudPayload | null; revision: number }> {
  const db = await openDatabase()
  const [rawConfig, rawOptOut, rawBase, rawRevision] = await Promise.all([
    getMetaValue<unknown>(db, CLOUD_META_KEYS.config),
    getMetaValue<unknown>(db, CLOUD_META_KEYS.optOut),
    getMetaValue<unknown>(db, CLOUD_META_KEYS.base),
    getMetaValue<unknown>(db, CLOUD_META_KEYS.revision),
  ])
  // Dispositivo nuevo (sin configuración guardada): se conecta solo a la base compartida de GarPoz.
  // Si el usuario desconectó este dispositivo a propósito, se respeta su copia local.
  // El parámetro ?cloud=off permite abrir la app sin conexión automática (pruebas y uso local).
  const cloudDisabledByQuery = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('cloud') === 'off'
  const config = normalizeCloudConfig(rawConfig) ?? (rawOptOut === true || cloudDisabledByQuery ? null : defaultCloudConfig())
  let base: CloudPayload | null = null
  if (config && rawBase) {
    try { base = parseCloudPayload(rawBase) } catch { base = null }
  }
  const revision = config && typeof rawRevision === 'number' && Number.isFinite(rawRevision) ? rawRevision : 0
  return { config, base, revision }
}

export async function saveCloudConfig(config: CloudConfig | null): Promise<void> {
  await Promise.all([
    saveMetaValue(CLOUD_META_KEYS.config, config),
    saveMetaValue(CLOUD_META_KEYS.optOut, config ? false : true),
  ])
}

export async function saveCloudBase(base: CloudPayload | null, revision: number): Promise<void> {
  await Promise.all([
    saveMetaValue(CLOUD_META_KEYS.base, base),
    saveMetaValue(CLOUD_META_KEYS.revision, base ? revision : 0),
  ])
}
