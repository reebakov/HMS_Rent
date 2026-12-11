import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FormError, QueryError } from '@/components/ui/data-state'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { OrderCommentField } from '@/features/booking/OrderComment'
import { OrderDepartmentField, initialOrderDepartment } from '@/features/booking/OrderDepartment'
import { TierBadge } from '@/components/ui/badge'
import { SpecGrid } from '@/features/catalog/SpecGrid'
import { TermLimitNote, termLimit, toastTerm } from '@/features/booking/TermLimit'
import { useSession } from '@/auth/AuthProvider'
import { useCreateBooking, useCreateBookingBatch, useDepartments, useExtendBooking, useExtendVm, useOrderOptions } from '@/lib/queries'
import { LAST_DEPARTMENT_KEY, safeStorage } from '@/lib/storage'
import type { BookingBatchOut, Computer } from '@/lib/types'
import { addDays, formatDate, todayLocal } from '@/lib/utils'

/** Результат брони пачки: что забронировано и что нет (и почему); показывается вместо формы, если часть ПК не вышла */
function BatchResult({ result }: { result: BookingBatchOut }) {
  return (
    <div className="space-y-4">
      {result.created.length > 0 && (
        <div>
          <p className="text-sm font-medium">Забронировано: {result.created.length}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {result.created.map((b) => `${b.computer.name} (заказ №${b.order_number})`).join(', ')}
          </p>
        </div>
      )}
      <div>
        <p className="text-sm font-medium text-danger">Не удалось забронировать: {result.failed.length}</p>
        <ul className="mt-1 space-y-1 text-[13px]">
          {result.failed.map((f) => (
            <li key={f.computer_id}>
              <span className="font-medium">{f.name ?? `ПК №${f.computer_id}`}</span>
              <span className="text-muted-foreground"> — {f.reason}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Бронь одного ПК или, если выбрано несколько, пачки с общими полями (отдел, ник, срок, ОС, комментарий) */
export function BookingDialog({ computers, onClose, onBooked }: { computers: Computer[]; onClose: () => void; onBooked?: () => void }) {
  const session = useSession()
  const navigate = useNavigate()
  const departments = useDepartments()
  const create = useCreateBooking()
  const createBatch = useCreateBookingBatch()
  const open = computers.length > 0
  const many = computers.length > 1
  const osList = useOrderOptions(open).data?.os ?? []

  const [departmentId, setDepartmentId] = useState('')
  const [nick, setNick] = useState('')
  const [until, setUntil] = useState('')
  const [comment, setComment] = useState('')
  const [os, setOs] = useState('')
  const [result, setResult] = useState<BookingBatchOut | null>(null)

  // при каждом открытии — подставляем данные из рабочего аккаунта
  const key = computers.map((c) => c.id).join(',')
  useEffect(() => {
    if (!open) return
    setDepartmentId(initialOrderDepartment(session))
    setNick(session.user.username.split('@')[0])
    setUntil('')
    setComment('')
    setOs('')
    setResult(null)
    create.reset()
    createBatch.reset()
  }, [key])

  const knownDepartment = departments.data?.some((d) => String(d.id) === departmentId)
  // ISO-даты сравниваются строками; прошлую дату можно впечатать вручную в обход min
  const canBook =
    !!departmentId && !!nick.trim() && !!knownDepartment && until >= todayLocal() &&
    (!osList.length || !!os) // ОС ставит исполнитель по заявке «подготовить ПК»

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!open || !canBook || result) return
    const fields = {
      department_id: Number(departmentId),
      requester_nick: nick,
      comment: comment || undefined,
      expected_return_at: until,
      os_label: os || undefined,
    }
    const toMyRentals = { label: 'Моя аренда', onClick: () => navigate('/my') }
    try {
      if (!many) {
        const booking = await create.mutateAsync({ computer_id: computers[0].id, ...fields })
        safeStorage.set(LAST_DEPARTMENT_KEY, departmentId)
        toastTerm(`${booking.computer.name} закреплён за отделом «${booking.department.name}» · заказ №${booking.order_number}`, booking, {
          action: toMyRentals,
        })
        onBooked?.()
        onClose()
        return
      }
      const out = await createBatch.mutateAsync({ computer_ids: computers.map((c) => c.id), ...fields })
      safeStorage.set(LAST_DEPARTMENT_KEY, departmentId)
      if (out.created.length) {
        toastTerm(`Забронировано ПК: ${out.created.length} из ${computers.length}`, out.created[0], { action: toMyRentals })
        onBooked?.()
      }
      if (out.failed.length) setResult(out)
      else onClose()
    } catch {
      /* ошибка показывается в форме */
    }
  }

  const pending = create.isPending || createBatch.isPending
  const error = create.error ?? createBatch.error

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      title={many ? `Бронирование: ${computers.length} ПК` : open ? `Бронирование ${computers[0].name}` : ''}
      description={
        many
          ? 'Каждый компьютер получит свой заказ, все они закрепятся за вашим отделом. Вернуть их можно в разделе «Моя аренда».'
          : 'Компьютер будет закреплён за вашим отделом. Вернуть его можно в разделе «Моя аренда».'
      }
      className="max-w-xl"
      onSubmit={result ? undefined : submit}
      footer={
        result ? (
          <Button onClick={onClose}>Готово</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              Отмена
            </Button>
            <Button type="submit" loading={pending} disabled={!canBook}>
              {many ? 'Забронировать все' : 'Забронировать'}
            </Button>
          </>
        )
      }
    >
      {open && result && <BatchResult result={result} />}
      {open && !result && (
        <div className="space-y-5">
          {many ? (
            <div className="rounded-xl border bg-muted/40 p-4">
              <ul className="flex flex-wrap gap-2">
                {computers.map((c) => (
                  <li key={c.id} className="flex items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1 text-[13px] font-medium">
                    {c.name}
                    <TierBadge tier={c.tier} />
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-xl border bg-muted/40 p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="font-semibold">{computers[0].name}</span>
                <TierBadge tier={computers[0].tier} score={computers[0].power_score} />
                {computers[0].location && <span className="ml-auto text-xs text-muted-foreground">{computers[0].location}</span>}
              </div>
              <SpecGrid computer={computers[0]} className="xl:grid-cols-2" />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <OrderDepartmentField session={session} value={departmentId} onChange={setDepartmentId} departments={departments} />
            <Field label="Ник / логин" required>
              <Input value={nick} onChange={(e) => setNick(e.target.value)} placeholder="i.ivanov" />
            </Field>
            <Field label="Планирую вернуть" required hint={`Без согласования — до ${formatDate(termLimit(todayLocal()))}`}>
              <Input type="date" min={todayLocal()} value={until} onChange={(e) => setUntil(e.target.value)} />
            </Field>
            {osList.length > 0 && (
              <Field label="Операционная система" required hint="Её установит исполнитель — заявка уйдёт сразу после брони">
                <Select value={os} onChange={(e) => setOs(e.target.value)}>
                  <option value="" disabled>
                    Выберите ОС
                  </option>
                  {osList.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <QueryError query={departments} title="Не удалось загрузить отделы" />

          <TermLimitNote until={until} base={todayLocal()} verb="оформится" />

          <OrderCommentField value={comment} onChange={setComment} placeholder="Например: нужны Docker и Python 3.12, диск разбить на два раздела" />

          {error && <FormError>{error.message}</FormError>}
        </div>
      )}
    </Dialog>
  )
}

/** Возврат ПК; для заказа, который исполнитель ещё не подготовил (`cancel`), — отмена: ПК сразу свободен */
export function ReturnDialog({
  open,
  title,
  cancel = false,
  pending,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  cancel?: boolean
  pending: boolean
  onConfirm: (comment: string) => void
  onClose: () => void
}) {
  const [comment, setComment] = useState('')
  useEffect(() => setComment(''), [open])
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={
        cancel
          ? 'Исполнитель ещё не подготовил ПК. Если он не взял заказ в работу, заказ отменится и ПК сразу станет доступен другим отделам.'
          : 'Компьютер снова станет доступен для бронирования другим отделам после очистки диска.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button variant="danger" loading={pending} onClick={() => onConfirm(comment)}>
            {cancel ? 'Отменить заказ' : 'Вернуть'}
          </Button>
        </>
      }
    >
      <Field label="Комментарий" hint="Например: «Всё работает» или «Шумит кулер»">
        <Textarea value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
    </Dialog>
  )
}

/** Что продлеваем: бронь ПК или ВМ — из «Моей аренды» или из просрочек у админа */
export interface ExtendTarget {
  kind: 'pc' | 'vm'
  id: number
  name: string
  due: string | null
}

/** Продление аренды ПК или ВМ: новый срок позже текущего (и не в прошлом) и необязательная причина */
export function ExtendDialog({ target, onClose }: { target: ExtendTarget | null; onClose: () => void }) {
  const extendPc = useExtendBooking()
  const extendVm = useExtendVm()
  const extend = target?.kind === 'vm' ? extendVm : extendPc
  const [until, setUntil] = useState('')
  const [comment, setComment] = useState('')

  useEffect(() => {
    if (!target) return
    setUntil('')
    setComment('')
    extendPc.reset()
    extendVm.reset()
  }, [target?.kind, target?.id])

  const today = todayLocal()
  const inFuture = !!target?.due && target.due >= today
  const min = inFuture ? addDays(target.due!, 1) : today
  const limitBase = inFuture ? target.due! : today // как на backend: у просроченного заказа лимит считается от сегодня
  const canExtend = until >= min // ISO-даты сравниваются строками; пустая строка меньше любой даты

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!target || !canExtend) return
    try {
      const order = await extend.mutateAsync({ id: target.id, expected_return_at: until, comment: comment || undefined })
      // при заявке админу срок сразу стоит не тот, что выбран: берём его из ответа
      toastTerm(`Аренда ${target.name} продлена до ${formatDate(order.requested_return_at ? order.expected_return_at : until)}`, order)
      onClose()
    } catch {
      /* ошибка показывается в форме */
    }
  }

  return (
    <Dialog
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={target ? `Продлить аренду ${target.name}` : ''}
      description={
        target?.due ? `Текущий срок — ${formatDate(target.due)}. Администраторы увидят продление.` : 'Администраторы увидят продление.'
      }
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" loading={extend.isPending} disabled={!canExtend}>
            Продлить
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Новый срок" required hint={`Без согласования — до ${formatDate(termLimit(limitBase))}`}>
          <Input type="date" min={min} value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <TermLimitNote until={until} base={limitBase} verb="продлится" />
        <Field label="Причина" hint="Необязательно">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Тесты ещё идут…" />
        </Field>
        {extend.error && <FormError>{extend.error.message}</FormError>}
      </div>
    </Dialog>
  )
}
