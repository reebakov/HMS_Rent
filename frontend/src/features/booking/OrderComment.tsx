import { Field, Textarea } from '@/components/ui/input'

/** Предел длины комментария к заказу: тот же, что у поля `comment` в схемах backend */
const MAX_LENGTH = 2000

/** Комментарий заказчика (пожелания): уходит исполнителю в описание задачи в Jira; общий для форм брони, ВМ и сборки */
export function OrderCommentField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <Field label="Комментарий" hint="Необязательно: пожелания, которые увидит исполнитель">
      <Textarea value={value} maxLength={MAX_LENGTH} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </Field>
  )
}
