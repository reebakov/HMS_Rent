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
  id: 1, name: 'A1', tier: 'powerful', cpu: 'Intel Core i9', cpu_cores: 16, ram_gb: 64, storage: 'SSD 1 ТБ',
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
  it('счётчики по группам статусов и таблица со всеми ПК и их характеристиками', async () => {
    renderWithProviders(<FleetPage />)
    expect(await screen.findByText('Всего в парке')).toBeInTheDocument()
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
    const row = screen.getByRole('row', { name: /A1/ })
    expect(within(row).getByText('Intel Core i9 · 16 ядер')).toBeInTheDocument()
    expect(within(row).getByText('64 ГБ')).toBeInTheDocument()
    expect(within(row).getByText('RTX 4090')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Заняты 2/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Свободны 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Другие 1/ })).toBeInTheDocument()
  })

  it('клик по карточке «Свободны» оставляет свободные, повторный клик снимает фильтр', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.click(await screen.findByRole('button', { name: /Свободны/ }))
    expect(rows()).toEqual(['A2'])
    expect(screen.getByRole('button', { name: /Занят/ })).toHaveTextContent('2') // соседние счётчики не обнуляются
    await user.click(screen.getByRole('button', { name: /Свободны/ }))
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
  })

  it('клик по ЦОДу фильтрует список, а полоски других ЦОДов остаются', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.click(await screen.findByRole('button', { name: /Sib/ }))
    expect(rows()).toEqual(['A3', 'A4'])
    expect(screen.getByRole('button', { name: /Godzen/ })).toBeInTheDocument()
    expect(screen.getByLabelText('Фильтр по ЦОДу')).toHaveValue('Sib')
  })

  it('поиск по железу и ОС, категория и «Сбросить»', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.type(await screen.findByLabelText('Поиск по парку'), 'ubuntu')
    expect(rows()).toEqual(['A3'])
    expect(screen.getByText('Найдено: 1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Сбросить' }))
    await user.selectOptions(screen.getByLabelText('Фильтр по категории'), 'weak')
    expect(rows()).toEqual(['A2'])
    expect(screen.queryByRole('option', { name: 'Виртуальная' })).not.toBeInTheDocument()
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
    expect(await screen.findByText('Всего в парке')).toBeInTheDocument()
  })
})
