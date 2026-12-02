import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TokensPage } from './TokensPage'
import { api } from '@/lib/api'
import { renderWithProviders } from '@/test/helpers'
import type { ApiToken } from '@/lib/types'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))

const token = (over: Partial<ApiToken> = {}): ApiToken => ({
  id: 1,
  name: 'CI',
  prefix: 'hms_AbCdEfGh',
  created_at: '2026-12-01T10:00:00Z',
  expires_at: '2099-03-01T10:00:00Z',
  last_used_at: null,
  ...over,
})

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue([])
  vi.mocked(api.post).mockReset()
  vi.mocked(api.del).mockReset().mockResolvedValue(undefined)
})

describe('TokensPage', () => {
  it('без токенов предлагает создать первый', async () => {
    renderWithProviders(<TokensPage />)
    expect(await screen.findByText('Токенов пока нет')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Создать первый' })).toBeInTheDocument()
  })

  it('ошибка загрузки показана явно, а не как пустой список', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('сеть'))
    renderWithProviders(<TokensPage />)
    expect(await screen.findByText('Не удалось загрузить токены')).toBeInTheDocument()
    expect(screen.queryByText('Токенов пока нет')).not.toBeInTheDocument()
  })

  it('показывает начало токена, использование и пометку «истёк»', async () => {
    vi.mocked(api.get).mockResolvedValue([
      token(),
      token({ id: 2, name: 'Старый', prefix: 'hms_Zzzzzzzz', expires_at: '2020-01-01T00:00:00Z', last_used_at: '2026-12-02T09:00:00Z' }),
    ])
    renderWithProviders(<TokensPage />)
    expect(await screen.findByText('hms_AbCdEfGh…')).toBeInTheDocument()
    expect(screen.getByText('не использовался')).toBeInTheDocument()
    const old = screen.getByText('Старый').closest('tr')!
    expect(within(old).getByText('истёк')).toBeInTheDocument()
    expect(within(screen.getByText('CI').closest('tr')!).queryByText('истёк')).not.toBeInTheDocument()
  })

  it('создание: срок по умолчанию 90 дней, значение токена показывается в окне после создания', async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockResolvedValue({ ...token(), token: 'hms_secretvalue' })
    renderWithProviders(<TokensPage />)
    await user.click(await screen.findByRole('button', { name: 'Создать токен' }))
    const dialog = screen.getByRole('dialog', { name: 'Новый токен' })
    expect(within(dialog).getByRole('button', { name: 'Создать' })).toBeDisabled()
    expect(within(dialog).getByRole('combobox', { name: 'Срок действия' })).toHaveValue('90')
    await user.type(within(dialog).getByRole('textbox', { name: /Название/ }), '  CI  ')
    await user.click(within(dialog).getByRole('button', { name: 'Создать' }))

    expect(api.post).toHaveBeenCalledWith('/admin/tokens', { name: 'CI', expires_in_days: 90 })
    const shown = await screen.findByRole('dialog', { name: 'Токен создан' })
    expect(within(shown).getByRole('textbox', { name: 'Значение токена' })).toHaveValue('hms_secretvalue')
    await user.click(within(shown).getByRole('button', { name: 'Готово' }))
    expect(screen.queryByRole('dialog', { name: 'Токен создан' })).not.toBeInTheDocument()
  })

  it('срок можно выбрать, ошибка сервера остаётся в окне создания', async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockRejectedValue(new Error('Название слишком длинное'))
    renderWithProviders(<TokensPage />)
    await user.click(await screen.findByRole('button', { name: 'Создать токен' }))
    const dialog = screen.getByRole('dialog', { name: 'Новый токен' })
    await user.type(within(dialog).getByRole('textbox', { name: /Название/ }), 'бот')
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Срок действия' }), '365')
    await user.click(within(dialog).getByRole('button', { name: 'Создать' }))
    expect(api.post).toHaveBeenCalledWith('/admin/tokens', { name: 'бот', expires_in_days: 365 })
    expect(await within(dialog).findByText('Название слишком длинное')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Токен создан' })).not.toBeInTheDocument()
  })

  it('отзыв просит подтверждение и убирает токен после согласия', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue([token({ id: 7 })])
    renderWithProviders(<TokensPage />)
    await user.click(await screen.findByRole('button', { name: 'Отозвать' }))
    expect(api.del).not.toHaveBeenCalled()
    const confirm = screen.getByRole('dialog', { name: 'Отозвать токен «CI»?' })
    await user.click(within(confirm).getByRole('button', { name: 'Отозвать' }))
    expect(api.del).toHaveBeenCalledWith('/admin/tokens/7')
  })

  it('«Отмена» в подтверждении ничего не отзывает', async () => {
    const user = userEvent.setup()
    vi.mocked(api.get).mockResolvedValue([token({ id: 7 })])
    renderWithProviders(<TokensPage />)
    await user.click(await screen.findByRole('button', { name: 'Отозвать' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Отмена' }))
    expect(api.del).not.toHaveBeenCalled()
  })
})
