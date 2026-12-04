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
}

export const NO_FILTERS: FleetFilters = { q: '', place: '', group: '', tier: '' }

type Dimension = 'place' | 'group' | 'tier'

/** Подходит ли ПК под фильтры; `skip` — измерения, которые не учитываем (счётчик не должен зависеть от собственного фильтра) */
export function matches(m: FleetMachine, f: FleetFilters, ...skip: Dimension[]): boolean {
  if (!skip.includes('place') && f.place && m.location !== f.place) return false
  if (!skip.includes('group') && f.group && statusGroup(m.status) !== f.group) return false
  if (!skip.includes('tier') && f.tier && m.tier !== f.tier) return false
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
