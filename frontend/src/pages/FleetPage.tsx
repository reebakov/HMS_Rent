import { useState } from 'react'
import { Card, CardHeader, PageHeader, Skeleton } from '@/components/ui/card'
import { Badge, StatusBadge } from '@/components/ui/badge'
import { DataState } from '@/components/ui/data-state'
import { DataTable, Th } from '@/components/ui/table'
import { Tabs } from '@/components/ui/tabs'
import { BarList, StatCard } from '@/features/admin/widgets'
import { TIERS } from '@/lib/dictionaries'
import { useFleet } from '@/lib/queries'
import type { FleetMachine } from '@/lib/types'

const ALL = 'Все ЦОДы'

function specs(m: FleetMachine): string {
  const cores = m.cpu_cores ? ` · ${m.cpu_cores} ядер` : ''
  return `${m.cpu ?? '—'}${cores}`
}

export function FleetPage() {
  const fleet = useFleet()
  const [place, setPlace] = useState(ALL)

  return (
    <>
      <PageHeader title="Парк" description="Какие компьютеры заняты, где они стоят и на каком железе" />

      <DataState
        query={fleet}
        errorTitle="Не удалось загрузить парк"
        loading={<Skeleton className="h-[116px] rounded-xl" />}
      >
        {(f) => {
          const places = f.by_location.map((s) => s.location)
          const active = places.includes(place) ? place : ALL
          const machines = active === ALL ? f.machines : f.machines.filter((m) => m.location === active)
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard label="Всего в парке" value={f.total} hint="без списанных и пропавших из Insight" />
                <StatCard label="Заняты" value={f.in_use} tone="primary" hint="бронь на портале или занят в Insight" />
                <StatCard label="Свободны" value={f.available} tone="success" hint="доступны для брони" />
              </div>

              <Card className="mt-6">
                <CardHeader title="По ЦОДам" description="Полоска — доля занятых от всех ПК ЦОДа" />
                <div className="p-5">
                  <BarList
                    items={f.by_location.map((s) => ({
                      label: s.location,
                      value: s.in_use,
                      of: Math.max(1, s.total),
                      hint: `${s.in_use} из ${s.total} · свободно ${s.available}`,
                    }))}
                  />
                </div>
              </Card>

              <Card className="mt-6">
                <CardHeader
                  title="Занятые компьютеры"
                  description={`${machines.length} шт.`}
                  action={places.length > 1 ? <Tabs tabs={[ALL, ...places]} value={active} onChange={setPlace} /> : undefined}
                />
                {machines.length ? (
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
                    {machines.map((m) => (
                      <tr key={m.id}>
                        <td className="px-4 py-2.5 font-medium">
                          {m.name} {m.is_virtual && <Badge className="ml-1">ВМ</Badge>}
                        </td>
                        <td className="px-4 py-2.5">{m.location}</td>
                        <td className="px-4 py-2.5">{TIERS[m.tier].short}</td>
                        <td className="px-4 py-2.5">{specs(m)}</td>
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
                  <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">Занятых компьютеров нет</p>
                )}
              </Card>
            </>
          )
        }}
      </DataState>
    </>
  )
}
