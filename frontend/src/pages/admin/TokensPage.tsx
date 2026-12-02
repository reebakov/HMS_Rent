import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { KeyRound, Plus } from 'lucide-react'
import { Card, EmptyState, PageHeader } from '@/components/ui/card'
import { DataState, FormError, RowsSkeleton } from '@/components/ui/data-state'
import { DataTable, Th } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Select } from '@/components/ui/input'
import { useApiTokens, useCreateApiToken, useRevokeApiToken } from '@/lib/queries'
import { API_TOKEN_DEFAULT_DAYS } from '@/lib/dictionaries'
import type { ApiToken, ApiTokenCreated } from '@/lib/types'
import { errorMessage, formatDate, formatDateTime } from '@/lib/utils'

const TERMS = [30, 90, 180, 365]

/** Персональные токены администратора: доступ к API без браузера, права владельца, только чтение */
export function TokensPage() {
  const tokens = useApiTokens()
  const create = useCreateApiToken()
  const revoke = useRevokeApiToken()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [days, setDays] = useState(API_TOKEN_DEFAULT_DAYS)
  const [created, setCreated] = useState<ApiTokenCreated | null>(null)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)

  const openCreate = () => {
    setName('')
    setDays(API_TOKEN_DEFAULT_DAYS)
    create.reset()
    setCreating(true)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      setCreated(await create.mutateAsync({ name: name.trim(), expires_in_days: days }))
      setCreating(false)
    } catch {
      /* ошибка показывается в окне */
    }
  }

  const confirmRevoke = async () => {
    if (!revoking) return
    try {
      await revoke.mutateAsync(revoking.id)
      toast.success(`Токен «${revoking.name}» отозван`)
      setRevoking(null)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success('Токен скопирован')
    } catch {
      toast.error('Не удалось скопировать: выделите токен и скопируйте вручную')
    }
  }

  return (
    <>
      <PageHeader
        title="API-токены"
        description="Доступ к API без браузера: права владельца токена, только чтение. Значение показывается один раз при создании."
        action={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Создать токен
          </Button>
        }
      />

      <Card>
        <DataState
          query={tokens}
          errorTitle="Не удалось загрузить токены"
          loading={<RowsSkeleton rows={3} className="h-12" />}
          empty={<EmptyState icon={KeyRound} title="Токенов пока нет" action={<Button onClick={openCreate}>Создать первый</Button>} />}
        >
          {(rows) => (
            <DataTable
              className="min-w-[720px]"
              head={
                <>
                  <Th>Название</Th>
                  <Th>Токен</Th>
                  <Th>Создан</Th>
                  <Th>Действует до</Th>
                  <Th>Использован</Th>
                  <Th />
                </>
              }
            >
              {rows.map((t) => (
                <tr key={t.id} className="hover:bg-muted/40">
                  <td className="px-4 py-3 font-semibold">{t.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{t.prefix}…</td>
                  <td className="px-4 py-3 tabular text-muted-foreground">{formatDate(t.created_at)}</td>
                  <td className="px-4 py-3 tabular">
                    {formatDate(t.expires_at)} {new Date(t.expires_at) <= new Date() && <Badge tone="danger">истёк</Badge>}
                  </td>
                  <td className="px-4 py-3 tabular text-muted-foreground">{t.last_used_at ? formatDateTime(t.last_used_at) : 'не использовался'}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end">
                      <Button variant="ghost" size="sm" onClick={() => setRevoking(t)}>
                        Отозвать
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </DataTable>
          )}
        </DataState>
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Пример: <code className="font-mono">curl -H "Authorization: Bearer hms_…" {window.location.origin}/api/v1/computers</code>. Описание методов — в{' '}
        <a className="underline" href="/api/docs">
          документации API
        </a>
        .
      </p>

      <Dialog
        open={creating}
        onOpenChange={(v) => !v && setCreating(false)}
        title="Новый токен"
        description="Токен получит ваши права администратора, но только на чтение."
        onSubmit={submit}
        footer={
          <>
            <Button variant="outline" onClick={() => setCreating(false)}>
              Отмена
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!name.trim()}>
              Создать
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Название" required hint="Для чего токен: скрипт, CI, бот">
            <Input value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Срок действия">
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {TERMS.map((d) => (
                <option key={d} value={d}>
                  {d} дн.
                </option>
              ))}
            </Select>
          </Field>
          {create.error && <FormError>{create.error.message}</FormError>}
        </div>
      </Dialog>

      <Dialog
        open={!!created}
        onOpenChange={(v) => !v && setCreated(null)}
        title="Токен создан"
        description="Скопируйте его сейчас: потом значение увидеть нельзя, останется только отозвать токен и создать новый."
        footer={<Button onClick={() => setCreated(null)}>Готово</Button>}
      >
        {created && (
          <div className="flex gap-2">
            <Input readOnly aria-label="Значение токена" className="font-mono text-xs" value={created.token} onFocus={(e) => e.target.select()} />
            <Button variant="outline" onClick={() => copy(created.token)}>
              Скопировать
            </Button>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Отозвать токен «${revoking?.name ?? ''}»?`}
        description="Скрипты и сервисы с этим токеном сразу потеряют доступ."
        confirmLabel="Отозвать"
        pending={revoke.isPending}
        onConfirm={confirmRevoke}
      />
    </>
  )
}
