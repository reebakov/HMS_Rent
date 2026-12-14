import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Eye, EyeOff, Gamepad2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DataState } from '@/components/ui/data-state'
import { ProfileDialog } from '@/features/profiles/ProfileDialog'
import { PROFILE_KINDS, requirementLabels } from '@/lib/dictionaries'
import { useAdminProfiles, useDeleteProfile, useSaveProfile } from '@/lib/queries'
import type { ProfileAdmin, ProfileKind } from '@/lib/types'
import { errorMessage } from '@/lib/utils'

type Editing = { profile?: ProfileAdmin; kind?: ProfileKind }

/** Румы и технологии: админ ведёт список и отмечает минимальное железо; по нему фильтруются каталог, «Парк» и инвентаризация */
export function ProfilesPage() {
  const navigate = useNavigate()
  const profiles = useAdminProfiles()
  const save = useSaveProfile()
  const remove = useDeleteProfile()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<ProfileAdmin | null>(null)

  const toggleActive = async (p: ProfileAdmin) => {
    try {
      await save.mutateAsync({ id: p.id, is_active: !p.is_active })
      toast.success(p.is_active ? `«${p.name}» скрыт из фильтров` : `«${p.name}» показан в фильтрах`)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const destroy = async () => {
    if (!deleting) return
    try {
      await remove.mutateAsync(deleting.id)
      toast.success('Удалено')
      setDeleting(null)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  return (
    <>
      <PageHeader
        title="Румы и технологии"
        description="Для каждого рума или технологии отметьте минимальное железо. Сотрудники смогут оставить в каталоге и «Парке» только подходящие ПК."
        action={
          <Button onClick={() => setEditing({})}>
            <Plus className="h-4 w-4" />
            Добавить
          </Button>
        }
      />

      <DataState
        query={profiles}
        errorTitle="Не удалось загрузить румы и технологии"
        errorCardClass=""
        loading={
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-44 rounded-xl" />
            ))}
          </div>
        }
        empty={
          <Card>
            <EmptyState icon={Gamepad2} title="Пока пусто" description="Добавьте рум или технологию и отметьте, какое железо им нужно" />
          </Card>
        }
      >
        {(data) => (
          <div className="space-y-8">
            {(Object.keys(PROFILE_KINDS) as ProfileKind[]).map((kind) => {
              const items = data.filter((p) => p.kind === kind)
              return (
                items.length > 0 && (
                  <section key={kind} aria-label={PROFILE_KINDS[kind].plural}>
                    <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{PROFILE_KINDS[kind].plural}</h2>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {items.map((p) => {
                        const labels = requirementLabels(p)
                        return (
                          <Card key={p.id} className="flex flex-col p-5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate text-base font-semibold">{p.name}</p>
                                {p.description && <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">{p.description}</p>}
                              </div>
                              {!p.is_active && <Badge>Скрыт</Badge>}
                            </div>

                            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Требования">
                              {labels.length ? (
                                labels.map((l) => (
                                  <li key={l}>
                                    <Badge>{l}</Badge>
                                  </li>
                                ))
                              ) : (
                                <li className="text-xs text-muted-foreground">Требований нет — подходит любой ПК</li>
                              )}
                            </ul>

                            <p className="mt-4 text-[13px]">
                              Подходит ПК: <span className="font-semibold tabular">{p.fit_total}</span>, свободно:{' '}
                              <span className="font-semibold tabular text-success">{p.fit_available}</span>
                            </p>

                            <div className="mt-4 flex flex-wrap gap-1.5 border-t pt-4">
                              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/inventory?profile=${p.id}`)}>
                                Подходящие ПК
                              </Button>
                              <div className="ml-auto flex gap-1">
                                <Button size="icon" variant="ghost" title={p.is_active ? 'Скрыть из фильтров' : 'Показать в фильтрах'} onClick={() => toggleActive(p)}>
                                  {p.is_active ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </Button>
                                <Button size="icon" variant="ghost" title="Изменить" onClick={() => setEditing({ profile: p })}>
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button size="icon" variant="ghost" title="Удалить" onClick={() => setDeleting(p)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          </Card>
                        )
                      })}
                    </div>
                  </section>
                )
              )
            })}
          </div>
        )}
      </DataState>

      {editing && <ProfileDialog profile={editing.profile} defaultKind={editing.kind} onClose={() => setEditing(null)} />}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={deleting ? `Удалить «${deleting.name}»?` : ''}
        description="Из фильтров он пропадёт, ПК не изменятся."
        confirmLabel="Удалить"
        pending={remove.isPending}
        onConfirm={destroy}
      />
    </>
  )
}
