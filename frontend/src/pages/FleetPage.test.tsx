import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FleetPage } from './FleetPage'
import { api } from '@/lib/api'
import { failGetOnce, makeProfile, renderWithProviders } from '@/test/helpers'
import type { FleetMachine } from '@/lib/types'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))

const pc = (over: Partial<FleetMachine>): FleetMachine => ({
  id: 1, name: 'A1', tier: 'powerful', power_score: 72, cpu: 'Intel Core i9', cpu_cores: 16, ram_gb: 64, storage: 'SSD 1 ТБ', storage_gb: 1024,
  gpu: 'RTX 4090', os: 'Windows 11', location: 'Godzen', status: 'booked', fits: [], ...over,
})

const machines: FleetMachine[] = [
  pc({ fits: [1, 2] }),
  pc({ id: 2, name: 'A2', status: 'available', tier: 'weak', power_score: 24, ram_gb: 16, cpu: 'Intel Core i3', gpu: null, fits: [1] }),
  pc({ id: 3, name: 'A3', location: 'Sib', status: 'in_use', power_score: 40, ram_gb: 32, os: 'Ubuntu 22', fits: [2] }),
  pc({ id: 4, name: 'A4', location: 'Sib', status: 'maintenance', power_score: null }),
]

let profiles: ReturnType<typeof makeProfile>[]

const rows = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent)

beforeEach(() => {
  profiles = [
    makeProfile({ id: 1, kind: 'room', name: 'PokerStars', min_ram_gb: 8 }),
    makeProfile({ id: 2, kind: 'tech', name: 'Unity', min_ram_gb: 64 }),
  ]
  vi.mocked(api.get).mockReset()
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/fleet') return machines
    if (path === '/profiles') return profiles
    throw new Error(`неожиданный GET ${path}`)
  })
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

  it('румы и технологии: кнопки с числом подходящих ПК, выбор оставляет подходящие, повторный клик снимает', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    const room = within(await screen.findByRole('group', { name: 'Рум' }))
    const tech = within(screen.getByRole('group', { name: 'Технология' }))
    expect(room.getByRole('button', { name: 'PokerStars 2' })).toHaveAttribute('title', 'ОЗУ от 8 ГБ')
    expect(tech.getByRole('button', { name: 'Unity 2' })).toBeInTheDocument()

    await user.click(tech.getByRole('button', { name: 'Unity 2' }))
    expect(rows()).toEqual(['A1', 'A3'])
    expect(room.getByRole('button', { name: 'PokerStars 2' })).toBeInTheDocument() // свой фильтр счётчик не обнуляет

    await user.click(tech.getByRole('button', { name: 'Unity 2' }))
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
  })

  it('профиль учитывается в «Сбросить», группы без профилей не показываются', async () => {
    const user = userEvent.setup()
    profiles.splice(1) // остался один рум
    renderWithProviders(<FleetPage />)
    await user.click(await screen.findByRole('button', { name: 'PokerStars 2' }))
    expect(screen.queryByRole('group', { name: 'Технология' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Сбросить' }))
    expect(rows()).toEqual(['A1', 'A2', 'A3', 'A4'])
  })

  it('графики железа: среднее и медиана рейтинга — весь парк и по ЦОДам, ПК без значения не считаются', async () => {
    renderWithProviders(<FleetPage />)
    const mean = within(await screen.findByRole('region', { name: 'Рейтинг: среднее' }))
    const med = within(screen.getByRole('region', { name: 'Рейтинг: медиана' }))
    expect(mean.getByText('Весь парк').closest('li')).toHaveTextContent('45,3') // (72 + 24 + 40) / 3
    expect(med.getByText('Весь парк').closest('li')).toHaveTextContent('40')
    expect(mean.getByText('Godzen').closest('li')).toHaveTextContent('48')
    expect(med.getByText('Sib').closest('li')).toHaveTextContent('40') // у A4 рейтинга нет
  })

  it('графики: показатели выбираются несколько, последний не снимается, фильтры сужают выборку, но ЦОДы остаются', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    const metric = within(await screen.findByRole('group', { name: 'Показатели' }))
    expect(screen.queryByRole('region', { name: 'ОЗУ: медиана' })).not.toBeInTheDocument()
    await user.click(metric.getByRole('button', { name: 'ОЗУ' }))
    expect(screen.getByRole('region', { name: 'Рейтинг: медиана' })).toBeInTheDocument() // рейтинг остался
    const med = () => within(screen.getByRole('region', { name: 'ОЗУ: медиана' }))
    expect(med().getByText('Весь парк').closest('li')).toHaveTextContent('48') // 64, 16, 32, 64

    await user.click(metric.getByRole('button', { name: 'Рейтинг' }))
    expect(screen.queryByRole('region', { name: 'Рейтинг: медиана' })).not.toBeInTheDocument()
    await user.click(metric.getByRole('button', { name: 'ОЗУ' })) // единственный показатель не снимается
    expect(metric.getByRole('button', { name: 'ОЗУ' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(screen.getByRole('group', { name: 'Категория' })).getByRole('button', { name: 'Слабый 1' }))
    expect(med().getByText('Весь парк').closest('li')).toHaveTextContent('16') // остался A2
    expect(med().queryByText('Sib')).not.toBeInTheDocument() // у Sib после фильтра ПК нет
    await user.click(within(screen.getByRole('group', { name: 'ЦОД' })).getByRole('button', { name: /Godzen/ }))
    expect(med().getByText('Godzen')).toBeInTheDocument() // ЦОД на графиках не сужается выбором ЦОДа
  })

  it('графики: статусы — отдельные графики, а выбранный статус их не сужает', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.click(within(await screen.findByRole('group', { name: 'Показатели' })).getByRole('button', { name: 'ОЗУ' }))
    const med = () => within(screen.getByRole('region', { name: 'ОЗУ: медиана по статусам' }))
    const row = (name: string) => med().getByText(name).closest('li')
    expect(within(screen.getByRole('region', { name: 'ОЗУ: медиана' })).queryByText('Заняты')).not.toBeInTheDocument() // в графике по ЦОДам статусов нет
    expect(row('Заняты')).toHaveTextContent('48') // A1 64 и A3 32
    expect(row('Свободны')).toHaveTextContent('16')
    expect(row('Другие')).toHaveTextContent('64')

    await user.click(within(screen.getByRole('group', { name: 'Статус' })).getByRole('button', { name: 'Свободны 1' }))
    expect(row('Заняты')).toHaveTextContent('48')
    expect(row('Весь парк')).toHaveTextContent('48')
  })

  it('графики: нет данных по показателю — об этом написано', async () => {
    const user = userEvent.setup()
    renderWithProviders(<FleetPage />)
    await user.type(await screen.findByLabelText('Поиск по парку'), 'A4')
    expect(screen.getByText('Нет данных по этому показателю')).toBeInTheDocument()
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
