import { PROFILE_KINDS } from '@/lib/dictionaries'
import type { Profile, ProfileKind } from '@/lib/types'

/** Пункты выбора рума или технологии для `<select>`: две группы по типу, пустые группы не показываются */
export function ProfileOptions({ profiles }: { profiles?: Profile[] }) {
  return (
    <>
      {(Object.keys(PROFILE_KINDS) as ProfileKind[]).map((kind) => {
        const items = profiles?.filter((p) => p.kind === kind) ?? []
        return (
          items.length > 0 && (
            <optgroup key={kind} label={PROFILE_KINDS[kind].plural}>
              {items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )
        )
      })}
    </>
  )
}
