import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FleetPage } from './FleetPage'
import { api } from '@/lib/api'
import { failGetOnce, renderWithProviders } from '@/test/helpers'
import type { FleetMachine } from '@/lib/types'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))

const pc = (over: Partial<FleetMachine>): FleetMachine => ({
  id: 1, name: 'A1', tier: 'powerful', power_score: 72, cpu: 'Intel Core i9', cpu_cores: 16, ram_gb: 64, storage: 'SSD 1 ТБ', storage_gb: 1024,
  gpu: 'RTX 4090', os: 'Windows 11', location: 'Godzen', status: 'booked', ...over,
})

const machines: FleetMachine[] = [
  pc({}),
  pc({ id: 2, name: 'A2', status: 'available', tier: 'weak', cpu: 'Intel Core i3', gpu: null }),
  pc({ id: 3, name: 'A3', location: 'Sib', status: 'in_use', os: 'Ubuntu 22' }),
  pc({ id: 4, name: 'A4', location: 'Sib', status: 'maintenance' }),
]

const rows = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent)

beforeEach(() => {
  vi.mocked(api.get).mockReset()
  vi.mocked(api.get).mockResolvedValue(machines)
})

describe('FleetPage', () => {
  it('таблица со всеми ПК и характеристиками, счётчики статусов на кнопках', async () => {
    renderWithProviders(<FleetPage />)
    expect(await screen.findByText('Найдено: 4')).toBeInTheDocument()
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
    const row = screen.getByRole('row', { name: /A1/ })
    expect(within(row).getByText('Intel Core i9 · 16 ядер')).toBeInTheDocument()
    expect(within(row).getByText('64 ГБ')).toBeInTheDocument()
    expect(within(row).getByText('RTX 4090')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Рейтинг' })).toBeInTheDocument()
    expect(within(row).getByText('72')).toBeInTheDocument()
    const status = within(screen.getByRole('group', { name: 'Статус' }))
    expect(status.getByRole('button', { name: 'Все 4' })).toBeInTheDocument()
    expect(status.getByRole('button', { name: 'Заняты 2' })).toBeInTheDocument()
    expect(status.getByRole('button', { name: 'Свободны 1' })).toBeInTheDocument()
    expect(status.getByRole('button', { name: 'Другие 1' })).toBeInTheDocument()
  })

  it('клик по заголовку сортирует: по возрастанию, по убыванию, третий клик возвращает исходный порядок', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await screen.findByText('Найдено: 4')
    const header = () => screen.getByRole('columnheader', { name: 'Имя' })
    await user.click(within(header()).getByRole('button'))
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
    await user.click(within(header()).getByRole('button'))
    expect(rows()).toEqual(['A4', 'A3', 'A2', 'A1'])
    expect(header()).toHaveAttribute('aria-sort', 'descending')
    await user.click(within(header()).getByRole('button'))
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
    expect(header()).toHaveAttribute('aria-sort', 'none')
  })

  it('сортировка по столбцу работает вместе с фильтрами и переключается между столбцами', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await screen.findByText('Найдено: 4')
    await user.click(within(screen.getByRole('columnheader', { name: 'ЦОД' })).getByRole('button'))
    await user.click(within(screen.getByRole('columnheader', { name: 'ЦОД' })).getByRole('button')) // убывание: Sib выше Godzen
    expect(rows()[0]).toBe('A3')
    await user.click(within(screen.getByRole('columnheader', { name: 'Рейтинг' })).getByRole('button'))
    expect(screen.getByRole('columnheader', { name: 'ЦОД' })).toHaveAttribute('aria-sort', 'none')
    expect(screen.getByRole('columnheader', { name: 'Рейтинг' })).toHaveAttribute('aria-sort', 'ascending')
  })

  it('«Свободны» оставляет свободные, соседние счётчики не обнуляются, повторный клик снимает фильтр', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    const status = within(await screen.findByRole('group', { name: 'Статус' }))
    await user.click(status.getByRole('button', { name: 'Свободны 1' }))
    expect(rows()).toEqual(['A2'])
    expect(status.getByRole('button', { name: 'Заняты 2' })).toBeInTheDocument()
    await user.click(status.getByRole('button', { name: 'Свободны 1' }))
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
  })

  it('ЦОД: кнопка с занято/всего фильтрует список; выбранный статус не меняет «занято из всего» по ЦОДам', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    const place = within(await screen.findByRole('group', { name: 'ЦОД' }))
    expect(place.getByRole('button', { name: 'Godzen 1/2' })).toBeInTheDocument()
    expect(place.getByRole('button', { name: 'Sib 1/2' })).toBeInTheDocument()

    await user.click(within(screen.getByRole('group', { name: 'Статус' })).getByRole('button', { name: 'Заняты 2' }))
    expect(place.getByRole('button', { name: 'Godzen 1/2' })).toBeInTheDocument() // а не «1/1»

    await user.click(place.getByRole('button', { name: 'Sib 1/2' }))
    expect(rows()).toEqual(['A3']) // Sib и «Заняты»
  })

  it('поиск по железу и ОС, категория и «Сбросить»; виртуальной категории нет', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.type(await screen.findByLabelText('Поиск по парку'), 'ubuntu')
    expect(rows()).toEqual(['A3'])
    expect(screen.getByText('Найдено: 1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Сбросить' }))
    const tier = within(screen.getByRole('group', { name: 'Категория' }))
    await user.click(tier.getByRole('button', { name: 'Слабый 1' }))
    expect(rows()).toEqual(['A2'])
    expect(tier.queryByRole('button', { name: /Виртуальная/ })).not.toBeInTheDocument()
  })

  it('ничего не подошло — об этом написано, а не пустая таблица', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.type(await screen.findByLabelText('Поиск по парку'), 'нет-такого')
    expect(screen.getByText('Ничего не найдено')).toBeInTheDocument()
  })

  it('ошибка загрузки показана явно, «Повторить» перезапрашивает', async () => {
    const user = userEvent.setup()
    failGetOnce(vi.mocked(api.get), '/fleet')
    renderWithProviders(<FleetPage />)
    expect(await screen.findByText('Не удалось загрузить парк')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByText('Найдено: 4')).toBeInTheDocument()
  })
})
