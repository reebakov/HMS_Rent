import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FleetPage } from './FleetPage'
import { api } from '@/lib/api'
import { failGetOnce, renderWithProviders } from '@/test/helpers'
import type { Fleet, FleetMachine } from '@/lib/types'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))

const machine = (over: Partial<FleetMachine>): FleetMachine => ({
  id: 1, name: 'A1', tier: 'powerful', is_virtual: false, cpu: 'Intel Core i9', cpu_cores: 16, ram_gb: 64,
  storage: 'SSD 1 ТБ', gpu: 'RTX 4090', os: 'Windows 11', location: 'Godzen', status: 'booked', ...over,
})

const fleet: Fleet = {
  total: 5, in_use: 2, available: 2,
  by_location: [
    { location: 'Godzen', total: 3, in_use: 1, available: 1 },
    { location: 'Sib', total: 2, in_use: 1, available: 1 },
  ],
  machines: [machine({}), machine({ id: 2, name: 'A2', location: 'Sib', gpu: null, status: 'in_use', is_virtual: true })],
}

beforeEach(() => {
  vi.mocked(api.get).mockReset()
  vi.mocked(api.get).mockResolvedValue(fleet)
})

describe('FleetPage', () => {
  it('показывает сводку, разбивку по ЦОДам и характеристики занятых ПК', async () => {
    renderWithProviders(<FleetPage />)
    expect(await screen.findByText('Всего в парке')).toBeInTheDocument()
    expect(screen.getByText('1 из 3 · свободно 1')).toBeInTheDocument()
    const row = screen.getByRole('row', { name: /A1/ })
    expect(within(row).getByText('Intel Core i9 · 16 ядер')).toBeInTheDocument()
    expect(within(row).getByText('64 ГБ')).toBeInTheDocument()
    expect(within(row).getByText('RTX 4090')).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /A2/ })).getByText('ВМ')).toBeInTheDocument()
  })

  it('полоска ЦОДа — доля занятых от его ПК, а не от самого загруженного ЦОДа', async () => {
    const { container } = renderWithProviders(<FleetPage />)
    await screen.findByText('1 из 3 · свободно 1')
    const bars = container.querySelectorAll<HTMLElement>('[style]')
    expect(bars[0].style.width).toBe(`${(1 / 3) * 100}%`) // Godzen: 1 из 3
    expect(bars[1].style.width).toBe('50%') // Sib: 1 из 2
  })

  it('вкладка ЦОД оставляет в таблице только его ПК', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.click(await screen.findByRole('button', { name: 'Sib' }))
    expect(screen.queryByRole('row', { name: /A1/ })).not.toBeInTheDocument()
    expect(screen.getByRole('row', { name: /A2/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Все ЦОДы' }))
    expect(screen.getByRole('row', { name: /A1/ })).toBeInTheDocument()
  })

  it('без занятых ПК пишет об этом, а не рисует пустую таблицу', async () => {
    vi.mocked(api.get).mockResolvedValue({ ...fleet, in_use: 0, machines: [] })
    renderWithProviders(<FleetPage />)
    expect(await screen.findByText('Занятых компьютеров нет')).toBeInTheDocument()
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
