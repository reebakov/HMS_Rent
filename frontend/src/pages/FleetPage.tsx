import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, PageHeader, Skeleton } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import { DataState } from '@/components/ui/data-state'
import { SearchInput } from '@/components/ui/input'
import { DataTable, Th } from '@/components/ui/table'
import { PROFILE_KINDS, requirementLabels, TIER_ORDER, TIERS } from '@/lib/dictionaries'
import {
  countByGroup, countByProfile, countByTier, GROUPS, matches, nextSort, NO_FILTERS, placeStats, sortMachines,
  type FleetFilters, type FleetSort, type FleetSortKey, type StatusGroup,
} from '@/lib/fleet'
import { useFleet, useProfiles } from '@/lib/queries'
import type { FleetMachine, ProfileKind, Tier } from '@/lib/types'
import { cn } from '@/lib/utils'

const GROUP_ORDER = Object.keys(GROUPS) as StatusGroup[]
const TIER_OPTIONS = TIER_ORDER.filter((t) => t !== 'vm') // виртуальные ПК на дашборд не попадают

interface Chip<T extends string> {
  value: T | ''
  label: string
  count: string | number
  title?: string
  share?: number // 0..1 — тонкая полоска внизу кнопки (доля занятых)
}

/** Ряд кнопок-фильтров одного измерения: выбранная подсвечена, повторный клик снимает выбор */
function ChipRow<T extends string>({ label, value, chips, onChange }: { label: string; value: T | ''; chips: Chip<T>[]; onChange: (v: T | '') => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      {chips.map((c) => {
        const selected = value === c.value
        return (
          <button
            key={c.value || 'all'}
            type="button"
            aria-pressed={selected}
            title={c.title}
            onClick={() => onChange(selected ? '' : c.value)}
            className={cn(
              'relative overflow-hidden rounded-lg border px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              selected ? 'border-primary/40 bg-primary/10 font-medium text-primary' : 'bg-card hover:bg-muted',
            )}
          >
            {c.label} <span className="tabular text-muted-foreground">{c.count}</span>
            {c.share !== undefined && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-muted">
                <span className="block h-full bg-primary" style={{ width: `${c.share * 100}%` }} />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function Dashboard({ machines }: { machines: FleetMachine[] }) {
  const [filters, setFilters] = useState<FleetFilters>(NO_FILTERS)
  const set = (patch: Partial<FleetFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const filtered = filters.q.trim() !== '' || filters.place !== '' || filters.group !== '' || filters.tier !== '' || filters.profile !== ''

  // Счётчик не зависит от собственного фильтра: выбор «Заняты» не обнуляет «Свободны», выбор ЦОДа — остальные ЦОДы
  const byGroup = useMemo(() => countByGroup(machines.filter((m) => matches(m, filters, 'group'))), [machines, filters])
  const byTier = useMemo(() => countByTier(machines.filter((m) => matches(m, filters, 'tier'))), [machines, filters])
  const byProfile = useMemo(() => countByProfile(machines.filter((m) => matches(m, filters, 'profile'))), [machines, filters])
  const profiles = useProfiles().data ?? []
  const places = useMemo(() => placeStats(machines.filter((m) => matches(m, filters, 'place', 'group'))), [machines, filters])
  const [sort, setSort] = useState<FleetSort | null>(null)
  const shown = useMemo(() => sortMachines(machines.filter((m) => matches(m, filters)), sort), [machines, filters, sort])
  // заголовок столбца: при клике сортировка по нему, стрелка показывает текущее направление
  const sortBy = (key: FleetSortKey) => ({ dir: sort?.key === key ? sort.dir : null, onToggle: () => setSort((s) => nextSort(s, key)) })
  const total = byGroup.busy + byGroup.free + byGroup.other

  return (
    <Card>
      <div className="space-y-3 border-b p-4">
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput
            className="sm:w-80"
            label="Поиск по парку"
            placeholder="Имя, процессор, видеокарта, ОС…"
            value={filters.q}
            onChange={(q) => set({ q })}
          />
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
              Сбросить
            </Button>
          )}
          <span className="ml-auto text-[13px] text-muted-foreground">Найдено: {shown.length}</span>
        </div>
        <ChipRow
          label="Статус"
          value={filters.group}
          onChange={(group) => set({ group })}
          chips={[
            { value: '', label: 'Все', count: total },
            ...GROUP_ORDER.map((g) => ({ value: g, label: GROUPS[g].label, count: byGroup[g], title: GROUPS[g].hint })),
          ]}
        />
        <ChipRow
          label="ЦОД"
          value={filters.place}
          onChange={(place) => set({ place })}
          chips={[
            { value: '', label: 'Все', count: places.reduce((n, s) => n + s.total, 0) },
            ...places.map((s) => ({
              value: s.location,
              label: s.location,
              count: `${s.busy}/${s.total}`,
              title: `Занято ${s.busy} из ${s.total}, свободно ${s.free}`,
              share: s.busy / Math.max(1, s.total),
            })),
          ]}
        />
        <ChipRow
          label="Категория"
          value={filters.tier}
          onChange={(tier) => set({ tier: tier as Tier | '' })}
          chips={[
            { value: '', label: 'Все', count: Object.values(byTier).reduce((n, c) => n + c, 0) },
            ...TIER_OPTIONS.map((t) => ({ value: t, label: TIERS[t].short, count: byTier[t] ?? 0 })),
          ]}
        />
        {(Object.keys(PROFILE_KINDS) as ProfileKind[]).map((kind) => {
          const items = profiles.filter((p) => p.kind === kind)
          return (
            items.length > 0 && (
              <ChipRow
                key={kind}
                label={PROFILE_KINDS[kind].label}
                value={filters.profile}
                onChange={(profile) => set({ profile })}
                chips={items.map((p) => ({
                  value: String(p.id),
                  label: p.name,
                  count: byProfile[p.id] ?? 0,
                  title: requirementLabels(p).join(', ') || 'без требований',
                }))}
              />
            )
          )
        })}
      </div>

      {shown.length ? (
        <DataTable
          className="min-w-[860px]"
          head={
            <>
              <Th sort={sortBy('name')}>Имя</Th>
              <Th sort={sortBy('location')}>ЦОД</Th>
              <Th sort={sortBy('tier')}>Категория</Th>
              <Th sort={sortBy('power')}>Рейтинг</Th>
              <Th sort={sortBy('cpu')}>Процессор</Th>
              <Th sort={sortBy('ram')}>ОЗУ</Th>
              <Th sort={sortBy('storage')}>Диск</Th>
              <Th sort={sortBy('gpu')}>Видеокарта</Th>
              <Th sort={sortBy('os')}>ОС</Th>
              <Th sort={sortBy('status')}>Статус</Th>
            </>
          }
        >
          {shown.map((m) => (
            <tr key={m.id}>
              <td className="px-4 py-2.5 font-medium">{m.name}</td>
              <td className="px-4 py-2.5">{m.location}</td>
              <td className="px-4 py-2.5">{TIERS[m.tier].short}</td>
              <td className="px-4 py-2.5 tabular">{m.power_score ?? '—'}</td>
              <td className="px-4 py-2.5">{`${m.cpu ?? '—'}${m.cpu_cores ? ` · ${m.cpu_cores} ядер` : ''}`}</td>
              <td className="whitespace-nowrap px-4 py-2.5 tabular">{m.ram_gb ? `${m.ram_gb} ГБ` : '—'}</td>
              <td className="px-4 py-2.5">{m.storage ?? '—'}</td>
              <td className="px-4 py-2.5">{m.gpu || '—'}</td>
              <td className="px-4 py-2.5">{m.os ?? '—'}</td>
              <td className="px-4 py-2.5">
                <StatusBadge status={m.status} />
              </td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">Ничего не найдено</p>
      )}
    </Card>
  )
}

export function FleetPage() {
  const fleet = useFleet()
  return (
    <>
      <PageHeader title="Парк" description="Все компьютеры: где стоят, на каком железе и заняты ли. Фильтры — кнопки над таблицей" />
      <DataState query={fleet} errorTitle="Не удалось загрузить парк" loading={<Skeleton className="h-[220px] rounded-xl" />}>
        {(machines) => <Dashboard machines={machines} />}
      </DataState>
    </>
  )
}
