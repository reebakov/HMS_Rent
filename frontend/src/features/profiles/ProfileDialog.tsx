import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { DISK_KINDS, PROFILE_KINDS } from '@/lib/dictionaries'
import { useHardwareModels, useSaveProfile } from '@/lib/queries'
import type { HardwareModels, ProfileAdmin, ProfileKind } from '@/lib/types'
import { cn, errorMessage } from '@/lib/utils'

/** Значение требования; null — галочка выключена. Числа хранятся строками, пока их вводят */
interface Draft {
  kind: ProfileKind
  name: string
  description: string
  cpu: string | null // модель из справочника баллов
  ram: string | null
  gpu: string | null // '' — любая дискретная, иначе модель, не слабее которой нужна карта
  diskKind: 'ssd' | 'nvme' | null
  diskGb: string | null
  score: string | null
}

const fromProfile = (p?: ProfileAdmin, kind: ProfileKind = 'room'): Draft => ({
  kind: p?.kind ?? kind,
  name: p?.name ?? '',
  description: p?.description ?? '',
  cpu: p?.min_cpu ?? null,
  ram: p?.min_ram_gb ? String(p.min_ram_gb) : null,
  gpu: p?.min_gpu ?? (p?.gpu_required ? '' : null),
  diskKind: p?.min_disk_kind ?? null,
  diskGb: p?.min_disk_gb ? String(p.min_disk_gb) : null,
  score: p?.min_score ? String(p.min_score) : null,
})

const positive = (value: string, max: number) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max

/** Что не так с включёнными требованиями; пусто — можно сохранять */
function problem(d: Draft): string | null {
  if (d.name.trim().length < 2) return 'Введите название'
  if (d.cpu === '') return 'Выберите процессор или снимите галочку'
  if (d.ram !== null && !positive(d.ram, 4096)) return 'ОЗУ — целое число ГБ'
  if (d.diskGb !== null && !positive(d.diskGb, 100_000)) return 'Объём диска — целое число ГБ'
  if (d.score !== null && !positive(d.score, 100)) return 'Рейтинг — число от 1 до 100'
  return null
}

/** Одно требование: галочка слева включает поле справа */
function Requirement({ label, on, onToggle, children }: { label: string; on: boolean; onToggle: (on: boolean) => void; children: ReactNode }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2', on && 'border-primary/40 bg-primary/5')}>
      <label className="flex w-44 shrink-0 cursor-pointer items-center gap-2 text-[13px] font-medium">
        <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        {label}
      </label>
      <div className="min-w-0 flex-1">{on ? children : <span className="text-xs text-muted-foreground">не проверяем</span>}</div>
    </div>
  )
}

/** Выбор модели из справочника баллов; текущая модель остаётся в списке, даже если из справочника её убрали */
function ModelSelect({ label, value, models, anyLabel, onChange }: {
  label: string
  value: string
  models: HardwareModels['cpu'] | undefined
  anyLabel?: string
  onChange: (v: string) => void
}) {
  const known = models?.some((m) => m.name === value) ?? false
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {anyLabel ? <option value="">{anyLabel}</option> : <option value="" disabled>Выберите модель</option>}
      {value && !known && <option value={value}>{value}</option>}
      {models?.map((m) => (
        <option key={m.name} value={m.name}>
          {m.name} · {m.mark}
        </option>
      ))}
    </Select>
  )
}

/** Создание и правка рума или технологии: название, описание и галочки минимального железа */
export function ProfileDialog({ profile, defaultKind, onClose }: { profile?: ProfileAdmin; defaultKind?: ProfileKind; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => fromProfile(profile, defaultKind))
  const models = useHardwareModels().data
  const save = useSaveProfile()
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const error = problem(draft)
  const numberInput = (label: string, value: string, key: 'ram' | 'diskGb' | 'score', unit: string) => (
    <div className="flex items-center gap-2">
      <Input aria-label={label} inputMode="numeric" className="w-28" value={value} onChange={(e) => set({ [key]: e.target.value })} />
      <span className="text-xs text-muted-foreground">{unit}</span>
    </div>
  )

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (error) return
    try {
      await save.mutateAsync({
        id: profile?.id,
        kind: draft.kind,
        name: draft.name,
        description: draft.description.trim() || null,
        min_cpu: draft.cpu,
        min_ram_gb: draft.ram === null ? null : Number(draft.ram),
        gpu_required: draft.gpu !== null,
        min_gpu: draft.gpu || null,
        min_disk_kind: draft.diskKind,
        min_disk_gb: draft.diskGb === null ? null : Number(draft.diskGb),
        min_score: draft.score === null ? null : Number(draft.score),
      })
      toast.success(profile ? 'Сохранено' : 'Добавлено')
      onClose()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={profile ? `Изменить: ${profile.name}` : 'Новый рум или технология'}
      description="Отметьте, какое железо проверять. ПК подходит, если проходит все отмеченные требования."
      className="max-w-2xl"
      onSubmit={submit}
      footer={
        <>
          {error && <span className="mr-auto text-xs text-muted-foreground">{error}</span>}
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" loading={save.isPending} disabled={!!error}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Тип" className="flex gap-2">
          {(Object.keys(PROFILE_KINDS) as ProfileKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={draft.kind === k}
              onClick={() => set({ kind: k })}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                draft.kind === k ? 'border-primary/40 bg-primary/10 font-medium text-primary' : 'bg-card hover:bg-muted',
              )}
            >
              {PROFILE_KINDS[k].label}
            </button>
          ))}
        </div>
        <Field label="Название" required>
          <Input autoFocus value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Например: PokerStars" />
        </Field>
        <Field label="Описание" hint="Видно всем сотрудникам рядом с фильтром">
          <Textarea value={draft.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>

        <div className="space-y-2">
          <p className="text-[13px] font-medium">Минимальное железо</p>
          <Requirement label="Процессор" on={draft.cpu !== null} onToggle={(on) => set({ cpu: on ? '' : null })}>
            <ModelSelect label="Минимальный процессор" value={draft.cpu ?? ''} models={models?.cpu} onChange={(cpu) => set({ cpu })} />
          </Requirement>
          <Requirement label="Оперативная память" on={draft.ram !== null} onToggle={(on) => set({ ram: on ? '16' : null })}>
            {numberInput('Минимум ОЗУ', draft.ram ?? '', 'ram', 'ГБ и больше')}
          </Requirement>
          <Requirement label="Дискретная видеокарта" on={draft.gpu !== null} onToggle={(on) => set({ gpu: on ? '' : null })}>
            <ModelSelect label="Минимальная видеокарта" value={draft.gpu ?? ''} models={models?.gpu} anyLabel="Любая дискретная" onChange={(gpu) => set({ gpu })} />
          </Requirement>
          <Requirement label="Тип диска" on={draft.diskKind !== null} onToggle={(on) => set({ diskKind: on ? 'ssd' : null })}>
            <Select aria-label="Минимальный тип диска" value={draft.diskKind ?? 'ssd'} onChange={(e) => set({ diskKind: e.target.value as 'ssd' | 'nvme' })}>
              {Object.entries(DISK_KINDS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label} или быстрее
                </option>
              ))}
            </Select>
          </Requirement>
          <Requirement label="Объём диска" on={draft.diskGb !== null} onToggle={(on) => set({ diskGb: on ? '256' : null })}>
            {numberInput('Минимальный объём диска', draft.diskGb ?? '', 'diskGb', 'ГБ и больше')}
          </Requirement>
          <Requirement label="Рейтинг мощности" on={draft.score !== null} onToggle={(on) => set({ score: on ? '30' : null })}>
            {numberInput('Минимальный рейтинг', draft.score ?? '', 'score', 'из 100 и выше')}
          </Requirement>
          <p className="text-xs text-muted-foreground">
            У модели справа её балл PassMark. Если железо ПК не опознано, а профиль его проверяет, ПК не подходит.
          </p>
        </div>
      </div>
    </Dialog>
  )
}
