import { cn } from '@/lib/utils'

export interface Chip<T extends string> {
  value: T | ''
  label: string
  count?: string | number
  title?: string
  share?: number // 0..1 — тонкая полоска внизу кнопки (доля занятых)
}

/** Ряд кнопок-фильтров одного измерения: выбранная подсвечена, повторный клик снимает выбор. Со списком в `value` выбранных несколько, а переключает их вызывающий */
export function ChipRow<T extends string>({ label, value, chips, onChange }: { label: string; value: T | '' | readonly T[]; chips: Chip<T>[]; onChange: (v: T | '') => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      {chips.map((c) => {
        const multi = Array.isArray(value)
        const selected = multi ? (value as readonly T[]).includes(c.value as T) : value === c.value
        return (
          <button
            key={c.value || 'all'}
            type="button"
            aria-pressed={selected}
            title={c.title}
            onClick={() => onChange(selected && !multi ? '' : c.value)}
            className={cn(
              'relative overflow-hidden rounded-lg border px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              selected ? 'border-primary/40 bg-primary/10 font-medium text-primary' : 'bg-card hover:bg-muted',
            )}
          >
            {c.label}
            {c.count !== undefined && <> <span className="tabular text-muted-foreground">{c.count}</span></>}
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
