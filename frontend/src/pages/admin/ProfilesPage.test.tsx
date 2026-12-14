import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { ProfilesPage } from './ProfilesPage'
import { api } from '@/lib/api'
import { failGetOnce, makeProfile, renderWithProviders } from '@/test/helpers'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
const navigate = vi.fn()
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }))

let profiles: ReturnType<typeof makeProfile>[]

/** Карточка по названию */
const card = (name: string) => screen.getByText(name).closest('div.flex-col') as HTMLElement

beforeEach(() => {
  profiles = [
    makeProfile({ id: 1, name: 'PokerStars', description: 'Покер', min_cpu: 'i5-10400', min_ram_gb: 16, gpu_required: true, fit_total: 12, fit_available: 5 }),
    makeProfile({ id: 2, kind: 'tech', name: 'Unity', is_active: false, fit_total: 40, fit_available: 30 }),
  ]
  for (const m of [api.get, api.post, api.patch, api.del]) vi.mocked(m).mockReset()
  navigate.mockReset()
  vi.mocked(toast.success).mockReset()
  vi.mocked(toast.error).mockReset()
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/admin/profiles') return profiles
    if (path === '/admin/profiles/hardware-models') return { cpu: [{ name: 'i5-10400', mark: 11951 }], gpu: [] }
    throw new Error(`неожиданный GET ${path}`)
  })
  vi.mocked(api.post).mockResolvedValue({})
  vi.mocked(api.patch).mockResolvedValue({})
  vi.mocked(api.del).mockResolvedValue(undefined)
})

describe('ProfilesPage', () => {
  it('румы и технологии в своих разделах, у каждого — требования и сколько ПК подходит', async () => {
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')
    expect(within(screen.getByRole('region', { name: 'Румы' })).getByText('PokerStars')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Технологии' })).getByText('Unity')).toBeInTheDocument()

    const poker = within(card('PokerStars'))
    expect(poker.getByText('Покер')).toBeInTheDocument()
    expect(poker.getByText('процессор не слабее i5-10400')).toBeInTheDocument()
    expect(poker.getByText('ОЗУ от 16 ГБ')).toBeInTheDocument()
    expect(poker.getByText('дискретная видеокарта')).toBeInTheDocument()
    expect(poker.getByText('12')).toBeInTheDocument()
    expect(poker.getByText('5')).toBeInTheDocument()

    const unity = within(card('Unity'))
    expect(unity.getByText('Скрыт')).toBeInTheDocument()
    expect(unity.getByText('Требований нет — подходит любой ПК')).toBeInTheDocument()
  })

  it('раздел без записей не рисуется', async () => {
    profiles = profiles.filter((p) => p.kind === 'room')
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')
    expect(screen.queryByRole('region', { name: 'Технологии' })).not.toBeInTheDocument()
  })

  it('пока ничего нет — подсказка, что добавить', async () => {
    profiles = []
    renderWithProviders(<ProfilesPage />)
    expect(await screen.findByText('Пока пусто')).toBeInTheDocument()
  })

  it('«Подходящие ПК» ведут в инвентаризацию с фильтром', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')
    await user.click(within(card('PokerStars')).getByRole('button', { name: 'Подходящие ПК' }))
    expect(navigate).toHaveBeenCalledWith('/admin/inventory?profile=1')
  })

  it('глаз скрывает активный профиль из фильтров и показывает скрытый', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')

    await user.click(within(card('PokerStars')).getByTitle('Скрыть из фильтров'))
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/admin/profiles/1', { is_active: false }))
    await user.click(within(card('Unity')).getByTitle('Показать в фильтрах'))
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/admin/profiles/2', { is_active: true }))
  })

  it('удаление спрашивает подтверждение', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')

    await user.click(within(card('PokerStars')).getByTitle('Удалить'))
    expect(api.del).not.toHaveBeenCalled()
    await user.click(within(await screen.findByRole('dialog', { name: /^Удалить «/ })).getByRole('button', { name: 'Удалить' }))

    await waitFor(() => expect(api.del).toHaveBeenCalledWith('/admin/profiles/1'))
    expect(toast.success).toHaveBeenCalledWith('Удалено')
  })

  it('ошибка скрытия и удаления показана тостом', async () => {
    const user = userEvent.setup()
    vi.mocked(api.patch).mockRejectedValue(new Error('Не вышло'))
    vi.mocked(api.del).mockRejectedValue(new Error('Нельзя'))
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')

    await user.click(within(card('PokerStars')).getByTitle('Скрыть из фильтров'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Не вышло'))
    await user.click(within(card('PokerStars')).getByTitle('Удалить'))
    await user.click(within(await screen.findByRole('dialog', { name: /^Удалить «/ })).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Нельзя'))
  })

  it('«Добавить» и «Изменить» открывают окно: пустое и с данными профиля', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfilesPage />)
    await screen.findByText('PokerStars')

    await user.click(screen.getByRole('button', { name: 'Добавить' }))
    expect(await screen.findByRole('dialog', { name: 'Новый рум или технология' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Отмена' }))

    await user.click(within(card('PokerStars')).getByTitle('Изменить'))
    expect(await screen.findByRole('dialog', { name: 'Изменить: PokerStars' })).toBeInTheDocument()
    expect(screen.getByLabelText(/Название/)).toHaveValue('PokerStars')
  })

  it('ошибка загрузки показана явно, «Повторить» перезапрашивает', async () => {
    const user = userEvent.setup()
    failGetOnce(vi.mocked(api.get), '/admin/profiles')
    renderWithProviders(<ProfilesPage />)
    expect(await screen.findByText('Не удалось загрузить румы и технологии')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(await screen.findByText('PokerStars')).toBeInTheDocument()
  })
})
