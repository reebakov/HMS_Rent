import { describe, expect, it } from 'vitest'
import { ALL_FLEET, countByGroup, countByProfile, countByTier, matches, metricStats, niceScale, nextSort, NO_FILTERS, placeStats, sortMachines, statusGroup, type FleetSortKey } from './fleet'
import type { FleetMachine } from './types'

const m = (over: Partial<FleetMachine>): FleetMachine => ({
  id: 1, name: 'A1', tier: 'medium', power_score: 38, cpu: 'Intel Core i5', cpu_cores: 8, ram_gb: 16, storage: 'SSD 512 ГБ', storage_gb: 512, gpu: null,
  os: 'Windows 11', location: 'Godzen', status: 'available', fits: [], ...over,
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

describe('рум или технология', () => {
  const pc = m({ fits: [3, 7] })

  it('фильтр оставляет ПК, подходящие под выбранный профиль; пустой пропускает всех', () => {
    expect(matches(pc, { ...NO_FILTERS, profile: '7' })).toBe(true)
    expect(matches(pc, { ...NO_FILTERS, profile: '4' })).toBe(false)
    expect(matches(m({}), NO_FILTERS)).toBe(true)
  })

  it('skip выключает профиль: счётчик профилей не зависит от выбранного профиля', () => {
    expect(matches(pc, { ...NO_FILTERS, profile: '4' }, 'profile')).toBe(true)
  })

  it('countByProfile считает ПК по каждому профилю', () => {
    expect(countByProfile([pc, m({ fits: [7] }), m({})])).toEqual({ 3: 1, 7: 2 })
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

describe('sortMachines', () => {
  const list = [
    m({ id: 1, name: 'A10', ram_gb: 16, power_score: 40, tier: 'powerful', cpu: 'Ryzen 7', storage_gb: 512, status: 'booked', os: 'Windows 11' }),
    m({ id: 2, name: 'A9', ram_gb: 8, power_score: 20, tier: 'weak', cpu: 'Intel Core i3', storage_gb: 1024, status: 'available', os: null }),
    m({ id: 3, name: 'A100', ram_gb: null, power_score: null, tier: 'medium', cpu: null, storage_gb: null, status: 'cleaning', os: 'Ubuntu' }),
  ]
  const names = (key: FleetSortKey, dir: 'asc' | 'desc') => sortMachines(list, { key, dir }).map((x) => x.name)

  it('без сортировки — исходный порядок и тот же массив', () => expect(sortMachines(list, null)).toBe(list))

  it('имя — естественный порядок: A9 раньше A10, A10 раньше A100', () => {
    expect(names('name', 'asc')).toEqual(['A9', 'A10', 'A100'])
    expect(names('name', 'desc')).toEqual(['A100', 'A10', 'A9'])
  })

  it.each<[FleetSortKey, string[], string[]]>([
    ['ram', ['A9', 'A10', 'A100'], ['A10', 'A9', 'A100']], // пустое — в конце при любом направлении
    ['power', ['A9', 'A10', 'A100'], ['A10', 'A9', 'A100']],
    ['storage', ['A10', 'A9', 'A100'], ['A9', 'A10', 'A100']], // по объёму, а не по тексту
    ['cpu', ['A9', 'A10', 'A100'], ['A10', 'A9', 'A100']],
    ['os', ['A100', 'A10', 'A9'], ['A10', 'A100', 'A9']],
    ['tier', ['A9', 'A100', 'A10'], ['A10', 'A100', 'A9']], // слабый < средний < мощный
    ['status', ['A9', 'A10', 'A100'], ['A100', 'A10', 'A9']], // свободен < занят < другие
  ])('%s: по возрастанию и по убыванию', (key, asc, desc) => {
    expect(names(key, 'asc')).toEqual(asc)
    expect(names(key, 'desc')).toEqual(desc)
  })

  it('равные значения остаются в исходном порядке, исходный массив не меняется', () => {
    const same = [m({ id: 1, name: 'B', ram_gb: 16 }), m({ id: 2, name: 'A', ram_gb: 16 })]
    expect(sortMachines(same, { key: 'ram', dir: 'desc' }).map((x) => x.name)).toEqual(['B', 'A'])
    expect(list.map((x) => x.name)).toEqual(['A10', 'A9', 'A100'])
  })
})

describe('nextSort', () => {
  it('возрастание → убывание → сброс; другой столбец начинается с возрастания', () => {
    const asc = nextSort(null, 'ram')
    expect(asc).toEqual({ key: 'ram', dir: 'asc' })
    expect(nextSort(asc, 'ram')).toEqual({ key: 'ram', dir: 'desc' })
    expect(nextSort({ key: 'ram', dir: 'desc' }, 'ram')).toBeNull()
    expect(nextSort({ key: 'ram', dir: 'desc' }, 'name')).toEqual({ key: 'name', dir: 'asc' })
  })
})

describe('metricStats', () => {
  const list = [
    m({ id: 1, location: 'Godzen', status: 'available', ram_gb: 8, power_score: 10, cpu_cores: 4, storage_gb: 256 }),
    m({ id: 2, location: 'Godzen', status: 'booked', ram_gb: 16, power_score: 20, cpu_cores: 8, storage_gb: 512 }),
    m({ id: 3, location: 'Godzen', status: 'in_use', ram_gb: 64, power_score: 90, cpu_cores: 16, storage_gb: 1024 }),
    m({ id: 4, location: 'Sib', status: 'booked', ram_gb: 32, power_score: 40, cpu_cores: 8, storage_gb: 512 }),
    m({ id: 5, location: 'Sib', status: 'available', ram_gb: null, power_score: null, cpu_cores: null, storage_gb: null }),
  ]

  it('весь парк, ЦОДы и статусы: среднее, медиана, число ПК с данными; пустое значение не считается', () => {
    expect(metricStats(list, 'ram')).toEqual([
      { kind: 'all', label: ALL_FLEET, count: 4, mean: 30, median: 24 }, // чётное число — полусумма средних
      { kind: 'place', label: 'Godzen', count: 3, mean: (8 + 16 + 64) / 3, median: 16 }, // среднее тянет вверх, медиана — нет
      { kind: 'place', label: 'Sib', count: 1, mean: 32, median: 32 },
      { kind: 'status', label: 'Заняты', count: 3, mean: (16 + 64 + 32) / 3, median: 32 },
      { kind: 'status', label: 'Свободны', count: 1, mean: 8, median: 8 }, // у второго свободного ОЗУ неизвестно
    ]) // «Других» нет — строки без данных не показываются
  })

  it.each([['power', 30], ['cores', 8], ['disk', 512]] as const)('%s: медиана всего парка', (key, expected) =>
    expect(metricStats(list, key)[0].median).toBe(expected))

  it('нет данных — пустой список; исходный массив не меняется', () => {
    expect(metricStats([m({ power_score: null })], 'power')).toEqual([])
    expect(metricStats([], 'ram')).toEqual([])
    expect(list.map((x) => x.id)).toEqual([1, 2, 3, 4, 5])
  })
})

describe('niceScale', () => {
  it.each<[number, number, number[]]>([
    [30.7, 40, [0, 10, 20, 30, 40]],
    [37, 40, [0, 10, 20, 30, 40]],
    [22.4, 30, [0, 10, 20, 30]],
    [64, 80, [0, 20, 40, 60, 80]],
    [8, 8, [0, 2, 4, 6, 8]],
    [1024, 1500, [0, 500, 1000, 1500]],
    [4, 4, [0, 1, 2, 3, 4]],
    [9, 10, [0, 2.5, 5, 7.5, 10]],
    [0.3, 0.3, [0, 0.1, 0.2, 0.3]],
  ])('максимум %s → верх оси %s', (max, top, ticks) => expect(niceScale(max)).toEqual({ top, ticks }))

  it('верх оси всегда не меньше максимума, нулевое значение не ломает шкалу', () => {
    for (const max of [1, 7, 33, 99, 100, 101, 512, 1024, 2048]) expect(niceScale(max).top).toBeGreaterThanOrEqual(max)
    expect(niceScale(0).ticks[0]).toBe(0)
  })
})
