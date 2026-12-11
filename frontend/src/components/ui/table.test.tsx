import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DataTable, Th } from './table'

const renderTable = () =>
  render(
    <DataTable
      className="min-w-[900px]"
      head={
        <>
          <Th>Отдел</Th>
          <Th right>Сейчас ПК</Th>
          <Th />
        </>
      }
    >
      <tr>
        <td>Разработка</td>
        <td>3</td>
        <td />
      </tr>
    </DataTable>,
  )

describe('DataTable', () => {
  it('шапка из заголовков столбцов и строки данных под ней', () => {
    renderTable()
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Отдел', 'Сейчас ПК', ''])
    const [, body] = screen.getAllByRole('rowgroup')
    expect(within(body).getByRole('cell', { name: 'Разработка' })).toBeInTheDocument()
  })

  it('className задаёт минимальную ширину таблицы', () => {
    renderTable()
    expect(screen.getByRole('table')).toHaveClass('w-full', 'min-w-[900px]')
  })

  it('ячейка шапки выравнивается вправо только с right', () => {
    renderTable()
    expect(screen.getByRole('columnheader', { name: 'Сейчас ПК' })).toHaveClass('text-right')
    expect(screen.getByRole('columnheader', { name: 'Отдел' })).not.toHaveClass('text-right')
  })
})

describe('Th с сортировкой', () => {
  it.each([['asc', 'ascending'], ['desc', 'descending'], [null, 'none']] as const)('направление %s → aria-sort «%s»', (dir, aria) => {
    render(<DataTable head={<Th sort={{ dir, onToggle: () => undefined }}>ОЗУ</Th>}><tr /></DataTable>)
    expect(screen.getByRole('columnheader', { name: 'ОЗУ' })).toHaveAttribute('aria-sort', aria)
  })

  it('заголовок — кнопка: клик вызывает onToggle; без sort кнопки и aria-sort нет', async () => {
    const onToggle = vi.fn()
    render(<DataTable head={<><Th sort={{ dir: null, onToggle }}>ОЗУ</Th><Th>Диск</Th></>}><tr /></DataTable>)
    await userEvent.click(screen.getByRole('button', { name: 'ОЗУ' }))
    expect(onToggle).toHaveBeenCalledOnce()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('columnheader', { name: 'Диск' })).not.toHaveAttribute('aria-sort')
  })
})
