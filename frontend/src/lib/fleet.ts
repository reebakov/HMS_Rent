import { TIER_ORDER } from './dictionaries'
import type { ComputerStatus, FleetMachine, Tier } from './types'

/** Группы статусов дашборда: занят — бронь на портале или занят в Insight; остальное (резерв, очистка, неизвестно) — «другие» */
export type StatusGroup = 'busy' | 'free' | 'other'

export const GROUPS: Record<StatusGroup, { label: string; hint: string }> = {
  busy: { label: 'Заняты', hint: 'бронь на портале или занят в Insight' },
  free: { label: 'Свободны', hint: 'доступны для брони' },
  other: { label: 'Другие', hint: 'резерв, очистка, статус неизвестен' },
}

export function statusGroup(status: ComputerStatus): StatusGroup {
  if (status === 'booked' || status === 'in_use') return 'busy'
  return status === 'available' ? 'free' : 'other'
}

export interface FleetFilters {
  q: string
  place: string // '' — все ЦОДы
  group: StatusGroup | ''
  tier: Tier | ''
  profile: string // id рума или технологии; '' — любые
}

export const NO_FILTERS: FleetFilters = { q: '', place: '', group: '', tier: '', profile: '' }

type Dimension = 'place' | 'group' | 'tier' | 'profile'

/** Подходит ли ПК под фильтры; `skip` — измерения, которые не учитываем (счётчик не должен зависеть от собственного фильтра) */
export function matches(m: FleetMachine, f: FleetFilters, ...skip: Dimension[]): boolean {
  if (!skip.includes('place') && f.place && m.location !== f.place) return false
  if (!skip.includes('group') && f.group && statusGroup(m.status) !== f.group) return false
  if (!skip.includes('tier') && f.tier && m.tier !== f.tier) return false
  if (!skip.includes('profile') && f.profile && !m.fits.includes(Number(f.profile))) return false
  const q = f.q.trim().toLowerCase()
  return !q || [m.name, m.cpu, m.gpu, m.os, m.storage, m.location].some((v) => v?.toLowerCase().includes(q))
}

export function countByGroup(machines: FleetMachine[]): Record<StatusGroup, number> {
  const counts: Record<StatusGroup, number> = { busy: 0, free: 0, other: 0 }
  for (const m of machines) counts[statusGroup(m.status)]++
  return counts
}

export function countByTier(machines: FleetMachine[]): Partial<Record<Tier, number>> {
  const counts: Partial<Record<Tier, number>> = {}
  for (const m of machines) counts[m.tier] = (counts[m.tier] ?? 0) + 1
  return counts
}

/** Сколько ПК подходит под каждый рум и технологию (по id) */
export function countByProfile(machines: FleetMachine[]): Record<number, number> {
  const counts: Record<number, number> = {}
  for (const m of machines) for (const id of m.fits) counts[id] = (counts[id] ?? 0) + 1
  return counts
}

export interface PlaceStat {
  location: string
  total: number
  busy: number
  free: number
}

/** ЦОДы в порядке появления (бэкенд уже отсортировал) с числом всех, занятых и свободных ПК */
export function placeStats(machines: FleetMachine[]): PlaceStat[] {
  const stats = new Map<string, PlaceStat>()
  for (const m of machines) {
    const s = stats.get(m.location) ?? { location: m.location, total: 0, busy: 0, free: 0 }
    s.total++
    const group = statusGroup(m.status)
    if (group === 'busy') s.busy++
    if (group === 'free') s.free++
    stats.set(m.location, s)
  }
  return [...stats.values()]
}

export type FleetSortKey = 'name' | 'location' | 'tier' | 'power' | 'cpu' | 'ram' | 'storage' | 'gpu' | 'os' | 'status'
export interface FleetSort {
  key: FleetSortKey
  dir: 'asc' | 'desc'
}

const GROUP_ORDER: StatusGroup[] = ['free', 'busy', 'other']
const text = (v: string | null) => v?.trim() || null

/** Значение столбца для сортировки: строки и числа сравниваются каждая по-своему, пустое (null) всегда в конце */
function sortValue(m: FleetMachine, key: FleetSortKey): string | number | null {
  switch (key) {
    case 'name': return m.name
    case 'location': return m.location
    case 'tier': return TIER_ORDER.indexOf(m.tier)
    case 'power': return m.power_score
    case 'cpu': return text(m.cpu)
    case 'ram': return m.ram_gb
    case 'storage': return m.storage_gb
    case 'gpu': return text(m.gpu)
    case 'os': return text(m.os)
    case 'status': return GROUP_ORDER.indexOf(statusGroup(m.status))
  }
}

/** Копия списка, отсортированная по столбцу; при равенстве порядок исходный (список уже по ЦОДу и имени). Без sort — как есть */
export function sortMachines(machines: FleetMachine[], sort: FleetSort | null): FleetMachine[] {
  if (!sort) return machines
  const sign = sort.dir === 'asc' ? 1 : -1
  return machines
    .map((m, i) => ({ m, i, v: sortValue(m, sort.key) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1 // пустое — в конце при любом направлении
      const cmp = typeof a.v === 'number' && typeof b.v === 'number'
        ? a.v - b.v
        : String(a.v).localeCompare(String(b.v), 'ru', { numeric: true, sensitivity: 'base' })
      return cmp * sign || a.i - b.i
    })
    .map(({ m }) => m)
}

/** Клик по заголовку: по возрастанию → по убыванию → снова исходный порядок; другой столбец — с возрастания */
export function nextSort(current: FleetSort | null, key: FleetSortKey): FleetSort | null {
  if (current?.key !== key) return { key, dir: 'asc' }
  return current.dir === 'asc' ? { key, dir: 'desc' } : null
}

/** Показатели железа для графиков «среднее» и «медиана»; ПК без значения в расчёт не входят */
export type MetricKey = 'power' | 'ram' | 'cores' | 'disk'

export const METRICS: Record<MetricKey, { label: string; unit: string; value: (m: FleetMachine) => number | null }> = {
  power: { label: 'Рейтинг', unit: '', value: (m) => m.power_score },
  ram: { label: 'ОЗУ', unit: 'ГБ', value: (m) => m.ram_gb },
  cores: { label: 'Ядра', unit: '', value: (m) => m.cpu_cores },
  disk: { label: 'Диск', unit: 'ГБ', value: (m) => m.storage_gb },
}

export type MetricRowKind = 'all' | 'place' | 'status'

export interface MetricStat {
  kind: MetricRowKind
  label: string // «Весь парк», ЦОД или статус
  count: number // у скольких ПК показатель известен
  mean: number
  median: number
}

export const ALL_FLEET = 'Весь парк'

function median(sorted: number[]): number {
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function stat(kind: MetricRowKind, label: string, values: number[]): MetricStat | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return { kind, label, count: values.length, mean: values.reduce((n, v) => n + v, 0) / values.length, median: median(sorted) }
}

/** Среднее и медиана показателя: весь парк, затем ЦОДы (порядок появления), затем статусы; строки без данных нет */
export function metricStats(machines: FleetMachine[], key: MetricKey): MetricStat[] {
  const byPlace = new Map<string, number[]>()
  const byGroup: Record<StatusGroup, number[]> = { busy: [], free: [], other: [] }
  const all: number[] = []
  for (const m of machines) {
    const v = METRICS[key].value(m)
    if (v === null) continue
    all.push(v)
    byPlace.set(m.location, [...(byPlace.get(m.location) ?? []), v])
    byGroup[statusGroup(m.status)].push(v)
  }
  return [
    stat('all', ALL_FLEET, all),
    ...[...byPlace].map(([place, values]) => stat('place', place, values)),
    ...(Object.keys(GROUPS) as StatusGroup[]).map((g) => stat('status', GROUPS[g].label, byGroup[g])),
  ].filter((s): s is MetricStat => s !== null)
}

export interface Scale {
  top: number // верхняя граница оси
  ticks: number[] // от 0 до top с равным шагом
}

/** Ось от нуля с «круглым» шагом (1, 2, 2,5, 5 × 10ⁿ), около четырёх делений; top ≥ max */
export function niceScale(max: number): Scale {
  const raw = Math.max(max, 1e-9) / 4
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((f) => f * pow >= raw) ?? 10) * pow
  const count = Math.ceil(max / step - 1e-9)
  const ticks = Array.from({ length: count + 1 }, (_, i) => +(i * step).toFixed(6)) // без хвостов вроде 0.30000000000000004
  return { top: ticks[count], ticks }
}
