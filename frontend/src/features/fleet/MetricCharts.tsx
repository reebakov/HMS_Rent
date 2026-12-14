import { useState } from 'react'
import { Card, CardHeader } from '@/components/ui/card'
import { ChipRow } from '@/components/ui/chip-row'
import { METRICS, metricStats, niceScale, type MetricKey, type MetricRowKind, type MetricStat, type Scale } from '@/lib/fleet'
import { cn } from '@/lib/utils'
import type { FleetMachine } from '@/lib/types'

const METRIC_KEYS = Object.keys(METRICS) as MetricKey[]

const fmt = (v: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: v < 100 ? 1 : 0 }).format(v)

const COLORS: Record<MetricRowKind, string> = { all: 'bg-primary', place: 'bg-primary/50', status: 'bg-foreground/35' }

/** Столбчатый график: ось значений с сеткой, по столбцу на строку (весь парк, ЦОДы, статусы), значение над столбцом */
function ColumnChart({ title, label, stats, pick, scale }: { title: string; label: string; stats: MetricStat[]; pick: (s: MetricStat) => number; scale: Scale }) {
  return (
    <section aria-label={label} className="min-w-0">
      <h6 className="mb-3 text-[13px] font-medium">{title}</h6>
      <div className="flex">
        <div className="relative h-44 w-11 shrink-0" aria-hidden>
          {scale.ticks.map((t) => (
            <span key={t} className="tabular absolute right-2 translate-y-1/2 text-xs text-muted-foreground" style={{ bottom: `${(t / scale.top) * 100}%` }}>
              {fmt(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0 h-44" aria-hidden>
            {scale.ticks.map((t) => (
              <div key={t} className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-foreground/30' : 'border-dashed border-border')} style={{ bottom: `${(t / scale.top) * 100}%` }} />
            ))}
          </div>
          <ul className="relative flex gap-1">
            {stats.map((s) => (
              <li key={`${s.kind}:${s.label}`} className="min-w-0 flex-1" title={`${s.label}: ПК с данными — ${s.count}`}>
                <div className="relative mx-auto h-44 w-full max-w-12">
                  <div className={cn('absolute inset-x-0 bottom-0 rounded-t', COLORS[s.kind])} style={{ height: `${(pick(s) / scale.top) * 100}%` }} />
                  <span className="tabular absolute inset-x-0 text-center text-xs" style={{ bottom: `calc(${(pick(s) / scale.top) * 100}% + 2px)` }}>
                    {fmt(pick(s))}
                  </span>
                </div>
                <p className="mt-1.5 text-center text-[11px] leading-tight text-muted-foreground">{s.label}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

/** Пара графиков «среднее» и «медиана» для одной группы строк */
function ChartPair({ label, suffix, heading, stats, scale }: { label: string; suffix: string; heading: string; stats: MetricStat[]; scale: Scale }) {
  return (
    <div className="space-y-3">
      <h5 className="text-xs text-muted-foreground">{heading}</h5>
      <div className="grid gap-6 md:grid-cols-2">
        <ColumnChart title="Среднее" label={`${label}: среднее${suffix}`} stats={stats} pick={(s) => s.mean} scale={scale} />
        <ColumnChart title="Медиана" label={`${label}: медиана${suffix}`} stats={stats} pick={(s) => s.median} scale={scale} />
      </div>
    </div>
  )
}

/** Графики железа — среднее и медиана каждого выбранного показателя: отдельно по ЦОДам и по статусам. Шкала общая у всех графиков показателя, чтобы столбцы можно было сравнивать */
export function MetricCharts({ machines }: { machines: FleetMachine[] }) {
  const [selected, setSelected] = useState<MetricKey[]>(['power'])
  // выбранные идут в порядке чипов; последний показатель не снимается — иначе карточка опустеет
  const toggle = (k: MetricKey | '') => {
    if (!k) return
    setSelected((cur) => (!cur.includes(k) ? METRIC_KEYS.filter((m) => m === k || cur.includes(m)) : cur.length > 1 ? cur.filter((m) => m !== k) : cur))
  }
  return (
    <Card>
      <CardHeader title="Железо парка" description="Среднее и медиана по ПК с учётом фильтров. Медиана не искажается единичными мощными машинами" />
      <div className="space-y-5 p-5">
        <ChipRow
          label="Показатели"
          value={selected}
          onChange={toggle}
          chips={METRIC_KEYS.map((k) => ({ value: k, label: METRICS[k].label }))}
        />
        {selected.map((key) => {
          const { label, unit } = METRICS[key]
          const stats = metricStats(machines, key)
          const scale = niceScale(Math.max(...stats.flatMap((s) => [s.mean, s.median])))
          return (
            <section key={key} aria-label={label} className="space-y-3">
              <h4 className="text-[13px] font-semibold">{unit ? `${label}, ${unit}` : label}</h4>
              {stats.length ? (
                <div className="space-y-6">
                  <ChartPair label={label} suffix="" heading="По ЦОДам" stats={stats.filter((s) => s.kind !== 'status')} scale={scale} />
                  <ChartPair label={label} suffix=" по статусам" heading="По статусам" stats={stats.filter((s) => s.kind !== 'place')} scale={scale} />
                </div>
              ) : (
                <p className="py-4 text-center text-[13px] text-muted-foreground">Нет данных по этому показателю</p>
              )}
            </section>
          )
        })}
      </div>
    </Card>
  )
}
