import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Таблица админских списков: горизонтальная прокрутка, шапка и разделители строк. head — ячейки <Th> одной строки,
 * className — минимальная ширина (min-w-[…]), ниже которой таблица прокручивается; children — строки <tr>.
 */
export function DataTable({ head, className, children }: { head: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className={cn('w-full text-left text-[13px]', className)}>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  )
}

export type SortDir = 'asc' | 'desc'

/**
 * Ячейка шапки DataTable; без содержимого — пустой столбец под кнопки действий.
 * С `sort` заголовок — кнопка: dir — текущее направление этого столбца (null — не по нему), onToggle — клик.
 */
export function Th({ right, sort, children }: {
  right?: boolean
  sort?: { dir: SortDir | null; onToggle: () => void }
  children?: ReactNode
}) {
  const Icon = sort?.dir === 'asc' ? ArrowUp : sort?.dir === 'desc' ? ArrowDown : ChevronsUpDown
  return (
    <th
      className={cn('px-4 py-2.5 font-medium', right && 'text-right')}
      aria-sort={sort ? (sort.dir === 'asc' ? 'ascending' : sort.dir === 'desc' ? 'descending' : 'none') : undefined}
    >
      {sort ? (
        <button
          type="button"
          onClick={sort.onToggle}
          className={cn(
            'inline-flex items-center gap-1 rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            sort.dir && 'text-foreground',
          )}
        >
          {children}
          <Icon className={cn('h-3 w-3', !sort.dir && 'opacity-40')} />
        </button>
      ) : (
        children
      )}
    </th>
  )
}
