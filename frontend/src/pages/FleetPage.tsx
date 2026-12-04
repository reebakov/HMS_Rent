import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import { DataState } from '@/components/ui/data-state'
import { SearchInput, Select } from '@/components/ui/input'
import { DataTable, Th } from '@/components/ui/table'
import { BarList, StatCard } from '@/features/admin/widgets'
import { TIER_ORDER, TIERS } from '@/lib/dictionaries'
import { countByGroup, GROUPS, matches, NO_FILTERS, placeStats, type FleetFilters, type StatusGroup } from '@/lib/fleet'
import { useFleet } from '@/lib/queries'
import type { FleetMachine, Tier } from '@/lib/types'
import { cn } from '@/lib/utils'

const GROUP_TONE: Record<StatusGroup, 'primary' | 'success' | 'warning'> = { busy: 'primary', free: 'success', other: 'warning' }
const TIER_OPTIONS = TIER_ORDER.filter((t) => t !== 'vm') // виртуальные ПК на дашборд не попадают

function Clickable({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'block w-full rounded-xl text-left transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        selected && 'ring-2 ring-primary/50',
      )}
    >
      {children}
    </button>
  )
}

function Dashboard({ machines }: { machines: FleetMachine[] }) {
  const [filters, setFilters] = useState<FleetFilters>(NO_FILTERS)
  const set = (patch: Partial<FleetFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const toggleGroup = (group: StatusGroup | '') => set({ group: filters.group === group ? '' : group })
  const togglePlace = (place: string) => set({ place: filters.place === place ? '' : place })

  // Карточки и ЦОДы считаются без собственного измерения: выбранная группа не обнуляет соседние счётчики
  const forGroups = useMemo(() => machines.filter((m) => matches(m, filters, 'group')), [machines, filters])
  const forPlaces = useMemo(() => machines.filter((m) => matches(m, filters, 'place')), [machines, filters])
  const shown = useMemo(() => machines.filter((m) => matches(m, filters)), [machines, filters])
  const counts = countByGroup(forGroups)
  const filtered = filters.q.trim() !== '' || filters.place !== '' || filters.group !== '' || filters.tier !== ''

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Clickable selected={filters.group === ''} onClick={() => toggleGroup('')}>
          <StatCard label="Всего в парке" value={forGroups.length} hint="без виртуальных, списанных и пропавших из Insight" />
        </Clickable>
        {(Object.keys(GROUPS) as StatusGroup[]).map((g) => (
          <Clickable key={g} selected={filters.group === g} onClick={() => toggleGroup(g)}>
            <StatCard label={GROUPS[g].label} value={counts[g]} tone={GROUP_TONE[g]} hint={GROUPS[g].hint} />
          </Clickable>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader title="По ЦОДам" description="Полоска — доля занятых от всех ПК ЦОДа. Нажмите на ЦОД, чтобы отфильтровать список" />
        <div className="p-5">
          {forPlaces.length ? (
            <BarList
              items={placeStats(forPlaces).map((s) => ({
                label: s.location,
                value: s.busy,
                of: s.total,
                hint: `${s.busy} из ${s.total} · свободно ${s.free}`,
                selected: filters.place === s.location,
                onSelect: () => togglePlace(s.location),
              }))}
            />
          ) : (
            <p className="py-6 text-center text-[13px] text-muted-foreground">Под поиск и категорию ничего не подходит</p>
          )}
        </div>
      </Card>

      <Card className="mt-6">
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <SearchInput
            className="sm:w-72"
            label="Поиск по парку"
            placeholder="Имя, процессор, видеокарта, ОС…"
            value={filters.q}
            onChange={(q) => set({ q })}
          />
          <Select className="w-44" aria-label="Фильтр по ЦОДу" value={filters.place} onChange={(e) => set({ place: e.target.value })}>
            <option value="">Все ЦОДы</option>
            {placeStats(machines).map((s) => (
              <option key={s.location} value={s.location}>
                {s.location}
              </option>
            ))}
          </Select>
          <Select className="w-40" aria-label="Фильтр по статусу" value={filters.group} onChange={(e) => set({ group: e.target.value as StatusGroup | '' })}>
            <option value="">Любой статус</option>
            {(Object.keys(GROUPS) as StatusGroup[]).map((g) => (
              <option key={g} value={g}>
                {GROUPS[g].label}
              </option>
            ))}
          </Select>
          <Select className="w-40" aria-label="Фильтр по категории" value={filters.tier} onChange={(e) => set({ tier: e.target.value as Tier | '' })}>
            <option value="">Все категории</option>
            {TIER_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {TIERS[t].short}
              </option>
            ))}
          </Select>
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
              Сбросить
            </Button>
          )}
          <span className="ml-auto text-[13px] text-muted-foreground">Найдено: {shown.length}</span>
        </div>
        {shown.length ? (
          <DataTable
            className="min-w-[860px]"
            head={
              <>
                <Th>Имя</Th>
                <Th>ЦОД</Th>
                <Th>Категория</Th>
                <Th>Процессор</Th>
                <Th>ОЗУ</Th>
                <Th>Диск</Th>
                <Th>Видеокарта</Th>
                <Th>ОС</Th>
                <Th>Статус</Th>
              </>
            }
          >
            {shown.map((m) => (
              <tr key={m.id}>
                <td className="px-4 py-2.5 font-medium">{m.name}</td>
                <td className="px-4 py-2.5">{m.location}</td>
                <td className="px-4 py-2.5">{TIERS[m.tier].short}</td>
                <td className="px-4 py-2.5">{`${m.cpu ?? '—'}${m.cpu_cores ? ` · ${m.cpu_cores} ядер` : ''}`}</td>
                <td className="px-4 py-2.5 tabular">{m.ram_gb ? `${m.ram_gb} ГБ` : '—'}</td>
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
    </>
  )
}

export function FleetPage() {
  const fleet = useFleet()
  return (
    <>
      <PageHeader title="Парк" description="Все компьютеры: где стоят, на каком железе и заняты ли" />
      <DataState query={fleet} errorTitle="Не удалось загрузить парк" loading={<Skeleton className="h-[116px] rounded-xl" />}>
        {(machines) => <Dashboard machines={machines} />}
      </DataState>
    </>
  )
}
