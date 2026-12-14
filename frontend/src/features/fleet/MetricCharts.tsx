import { useState } from 'react'
import { Card, CardHeader } from '@/components/ui/card'
import { ChipRow } from '@/components/ui/chip-row'
import { ALL_FLEET, METRICS, metricStats, type MetricKey, type MetricStat } from '@/lib/fleet'
import { cn } from '@/lib/utils'
import type { FleetMachine } from '@/lib/types'

const METRIC_KEYS = Object.keys(METRICS) as MetricKey[]

const fmt = (v: number, unit: string) => `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: v < 100 ? 1 : 0 }).format(v)}${unit ? ` ${unit}` : ''}`

function BarChart({ title, label, stats, pick, max, unit }: { title: string; label: string; stats: MetricStat[]; pick: (s: MetricStat) => number; max: number; unit: string }) {
  return (
    <section aria-label={label} className="min-w-0">
      <h5 className="mb-2 text-[13px] text-muted-foreground">{title}</h5>
      <ul className="space-y-1.5">
        {stats.map((s) => (
          <li key={s.label} className="flex items-center gap-3 text-[13px]" title={`ПК с данными: ${s.count}`}>
            <span className="w-24 shrink-0 truncate text-muted-foreground">{s.label}</span>
            <span className="h-2.5 flex-1 rounded-full bg-muted">
              <span
                className={cn('block h-full rounded-full', s.label === ALL_FLEET ? 'bg-primary' : 'bg-primary/55')}
                style={{ width: `${(pick(s) / max) * 100}%` }}
              />
            </span>
            <span className="tabular w-20 shrink-0 text-right">{fmt(pick(s), unit)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Графики железа — среднее и медиана каждого выбранного показателя: весь парк и по ЦОДам. Шкала общая у пары, чтобы столбцы можно было сравнивать */
export function MetricCharts({ machines }: { machines: FleetMachine[] }) {
  const [selected, setSelected] = useState<MetricKey[]>(['power'])
  // выбранные идут в порядке чипов; последний показатель не снимается — иначе карточка опустеет
  const toggle = (k: MetricKey | '') => {
    if (!k) return
    setSelected((cur) => (!cur.includes(k) ? METRIC_KEYS.filter((m) => m === k || cur.includes(m)) : cur.length > 1 ? cur.filter((m) => m !== k) : cur))
  }
  return (
    <Card className="mt-6">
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
          const max = Math.max(...stats.flatMap((s) => [s.mean, s.median]), 1)
          return (
            <section key={key} aria-label={label} className="space-y-3">
              <h4 className="text-[13px] font-semibold">{unit ? `${label}, ${unit}` : label}</h4>
              {stats.length ? (
                <div className="grid gap-6 md:grid-cols-2">
                  <BarChart title="Среднее" label={`${label}: среднее`} stats={stats} pick={(s) => s.mean} max={max} unit={unit} />
                  <BarChart title="Медиана" label={`${label}: медиана`} stats={stats} pick={(s) => s.median} max={max} unit={unit} />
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
