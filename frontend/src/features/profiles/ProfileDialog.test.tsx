import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { ProfileDialog } from './ProfileDialog'
import { api } from '@/lib/api'
import { makeProfile, renderWithProviders } from '@/test/helpers'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const onClose = vi.fn()
const save = () => screen.getByRole('button', { name: 'Сохранить' })

beforeEach(() => {
  for (const m of [api.get, api.post, api.patch]) vi.mocked(m).mockReset()
  onClose.mockReset()
  vi.mocked(toast.success).mockReset()
  vi.mocked(toast.error).mockReset()
  vi.mocked(api.get).mockResolvedValue({
    cpu: [{ name: 'i3-10105F', mark: 8859 }, { name: 'i5-10400', mark: 11951 }],
    gpu: [{ name: 'GTX 1650', mark: 7860 }],
  })
  vi.mocked(api.post).mockResolvedValue({})
  vi.mocked(api.patch).mockResolvedValue({})
})

describe('ProfileDialog', () => {
  it('новый профиль без галочек: все требования выключены, сохранить можно, когда есть название', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfileDialog defaultKind="tech" onClose={onClose} />)
    expect(screen.getByRole('radio', { name: 'Технология' })).toHaveAttribute('aria-checked', 'true')
    for (const name of ['Процессор', 'Оперативная память', 'Дискретная видеокарта', 'Тип диска', 'Объём диска', 'Рейтинг мощности']) {
      expect(screen.getByRole('checkbox', { name })).not.toBeChecked()
    }
    expect(save()).toBeDisabled()

    await user.type(screen.getByLabelText(/Название/), 'Unity')
    await user.click(save())

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/admin/profiles', {
        kind: 'tech', name: 'Unity', description: null, min_cpu: null, min_ram_gb: null, gpu_required: false, min_gpu: null,
        min_disk_kind: null, min_disk_gb: null, min_score: null,
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Добавлено')
    expect(onClose).toHaveBeenCalled()
  })

  it('галочка включает поле: процессор и видеокарта выбираются из справочника с баллами, остальное вводится числом', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfileDialog onClose={onClose} />)
    await user.type(screen.getByLabelText(/Название/), 'PokerStars')

    await user.click(screen.getByRole('checkbox', { name: 'Процессор' }))
    expect(save()).toBeDisabled() // модель не выбрана
    expect(screen.getByText('Выберите процессор или снимите галочку')).toBeInTheDocument()
    await user.selectOptions(await screen.findByLabelText('Минимальный процессор'), 'i5-10400 · 11951')
    await user.click(screen.getByRole('checkbox', { name: 'Оперативная память' }))
    await user.clear(screen.getByLabelText('Минимум ОЗУ'))
    await user.type(screen.getByLabelText('Минимум ОЗУ'), '32')
    await user.click(screen.getByRole('checkbox', { name: 'Дискретная видеокарта' }))
    await user.selectOptions(await screen.findByLabelText('Минимальная видеокарта'), 'GTX 1650 · 7860')
    await user.click(screen.getByRole('checkbox', { name: 'Тип диска' }))
    await user.selectOptions(screen.getByLabelText('Минимальный тип диска'), 'NVMe или быстрее')
    await user.click(screen.getByRole('checkbox', { name: 'Объём диска' }))
    await user.click(screen.getByRole('checkbox', { name: 'Рейтинг мощности' }))
    await user.type(screen.getByLabelText(/Описание/), '  Покер  ')
    await user.click(save())

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/admin/profiles', {
        kind: 'room', name: 'PokerStars', description: 'Покер', min_cpu: 'i5-10400', min_ram_gb: 32, gpu_required: true,
        min_gpu: 'GTX 1650', min_disk_kind: 'nvme', min_disk_gb: 256, min_score: 30,
      }),
    )
  })

  it('«любая дискретная» — карта нужна, модель не задана', async () => {
    const user = userEvent.setup()
    renderWithProviders(<ProfileDialog onClose={onClose} />)
    await user.type(screen.getByLabelText(/Название/), 'Рум')
    await user.click(screen.getByRole('checkbox', { name: 'Дискретная видеокарта' }))
    await user.click(save())
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/profiles', expect.objectContaining({ gpu_required: true, min_gpu: null })))
  })

  it.each([
    ['Оперативная память', 'Минимум ОЗУ', 'abc', 'ОЗУ — целое число ГБ'],
    ['Оперативная память', 'Минимум ОЗУ', '0', 'ОЗУ — целое число ГБ'],
    ['Объём диска', 'Минимальный объём диска', '1.5', 'Объём диска — целое число ГБ'],
    ['Рейтинг мощности', 'Минимальный рейтинг', '101', 'Рейтинг — число от 1 до 100'],
  ])('неверное число (%s = %s) блокирует сохранение и объясняет почему', async (checkbox, field, value, message) => {
    const user = userEvent.setup()
    renderWithProviders(<ProfileDialog onClose={onClose} />)
    await user.type(screen.getByLabelText(/Название/), 'Рум')
    await user.click(screen.getByRole('checkbox', { name: checkbox }))
    await user.clear(screen.getByLabelText(field))
    await user.type(screen.getByLabelText(field), value)
    expect(save()).toBeDisabled()
    expect(screen.getByText(message)).toBeInTheDocument()
  })

  it('правка: значения профиля подставлены, снятая галочка уходит как null, PATCH по id', async () => {
    const user = userEvent.setup()
    const profile = makeProfile({ id: 7, kind: 'tech', name: 'Unity', description: 'Движок', min_cpu: 'i5-10400', min_cpu_mark: 11951, min_ram_gb: 16, min_disk_kind: 'ssd' })
    renderWithProviders(<ProfileDialog profile={profile} onClose={onClose} />)
    expect(screen.getByLabelText(/Название/)).toHaveValue('Unity')
    expect(screen.getByRole('radio', { name: 'Технология' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'Процессор' })).toBeChecked()
    expect(screen.getByLabelText('Минимум ОЗУ')).toHaveValue('16')

    await user.click(screen.getByRole('checkbox', { name: 'Процессор' }))
    await user.click(screen.getByRole('radio', { name: 'Рум' }))
    await user.click(save())

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/admin/profiles/7', {
        kind: 'room', name: 'Unity', description: 'Движок', min_cpu: null, min_ram_gb: 16, gpu_required: false, min_gpu: null,
        min_disk_kind: 'ssd', min_disk_gb: null, min_score: null,
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Сохранено')
  })

  it('модель, которой уже нет в справочнике, остаётся выбранной, а не подменяется', async () => {
    const profile = makeProfile({ id: 7, name: 'Старый', min_cpu: 'Core 2 Duo', min_cpu_mark: 1000 })
    renderWithProviders(<ProfileDialog profile={profile} onClose={onClose} />)
    expect(await screen.findByLabelText('Минимальный процессор')).toHaveValue('Core 2 Duo')
  })

  it('ошибка сервера показана тостом, окно остаётся открытым', async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockRejectedValue(new Error('Рум или технология с таким названием уже есть'))
    renderWithProviders(<ProfileDialog onClose={onClose} />)
    await user.type(screen.getByLabelText(/Название/), 'Рум')
    await user.click(save())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Рум или технология с таким названием уже есть'))
    expect(onClose).not.toHaveBeenCalled()
  })
})
