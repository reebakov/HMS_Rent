import { describe, expect, it } from 'vitest'
import { countByGroup, countByTier, matches, NO_FILTERS, placeStats, statusGroup } from './fleet'
import type { FleetMachine } from './types'

const m = (over: Partial<FleetMachine>): FleetMachine => ({
  id: 1, name: 'A1', tier: 'medium', power_score: 38, cpu: 'Intel Core i5', cpu_cores: 8, ram_gb: 16, storage: 'SSD 512 ГБ', gpu: null,
  os: 'Windows 11', location: 'Godzen', status: 'available', ...over,
})

describe('statusGroup', () => {
  it.each([
    ['booked', 'busy'], ['in_use', 'busy'], ['available', 'free'],
    ['maintenance', 'other'], ['cleaning', 'other'], ['unknown', 'other'],
  ] as const)('%s → %s', (status, group) => expect(statusGroup(status)).toBe(group))
})

describe('matches', () => {
  it('пустые фильтры пропускают всё', () => expect(matches(m({}), NO_FILTERS)).toBe(true))

  it('поиск без учёта регистра по имени, процессору, видеокарте, ОС, диску и ЦОДу', () => {
    const pc = m({ name: 'A150', cpu: 'AMD Ryzen 9', gpu: 'RTX 4090', os: 'Ubuntu 22', storage: 'NVMe 2 ТБ', location: 'Sib' })
    for (const q of ['a150', 'ryzen', 'rtx', 'ubuntu', 'nvme', 'sib', '  RYZEN ']) expect(matches(pc, { ...NO_FILTERS, q })).toBe(true)
    expect(matches(pc, { ...NO_FILTERS, q: 'xeon' })).toBe(false)
  })

  it('ЦОД, группа статуса и категория сужают выбор вместе', () => {
    const pc = m({ location: 'Sib', status: 'booked', tier: 'powerful' })
    expect(matches(pc, { ...NO_FILTERS, place: 'Sib', group: 'busy', tier: 'powerful' })).toBe(true)
    expect(matches(pc, { ...NO_FILTERS, place: 'Godzen' })).toBe(false)
    expect(matches(pc, { ...NO_FILTERS, group: 'free' })).toBe(false)
    expect(matches(pc, { ...NO_FILTERS, tier: 'weak' })).toBe(false)
  })

  it('skip выключает измерения: счётчик ЦОДов не зависит ни от выбранного ЦОДа, ни от выбранного статуса', () => {
    const pc = m({ location: 'Sib', status: 'booked' })
    const f = { ...NO_FILTERS, place: 'Godzen', group: 'free' as const }
    expect(matches(pc, f, 'place', 'group')).toBe(true)
    expect(matches(pc, f, 'place')).toBe(false) // статус не совпал
    expect(matches(pc, f, 'group')).toBe(false) // ЦОД не совпал
    expect(matches(pc, { ...NO_FILTERS, tier: 'weak' }, 'tier')).toBe(true)
  })
})

describe('счётчики', () => {
  const machines = [m({ id: 1 }), m({ id: 2, status: 'booked' }), m({ id: 3, status: 'cleaning', location: 'Sib' })]

  it('countByTier', () => expect(countByTier([m({}), m({ tier: 'weak' }), m({ tier: 'weak' })])).toEqual({ medium: 1, weak: 2 }))

  it('countByGroup', () => expect(countByGroup(machines)).toEqual({ busy: 1, free: 1, other: 1 }))

  it('placeStats: всего, занято и свободно по ЦОДам в порядке появления', () => {
    expect(placeStats(machines)).toEqual([
      { location: 'Godzen', total: 2, busy: 1, free: 1 },
      { location: 'Sib', total: 1, busy: 0, free: 0 },
    ])
  })
})
