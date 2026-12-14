import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { AppShell } from './AppShell'
import { ThemeToggle } from './ThemeToggle'
import { api } from '@/lib/api'
import { tourSeenKey } from '@/lib/storage'
import { makeSession, renderWithProviders } from '@/test/helpers'
import type { ExecutorOrder, ExtensionOut, OverdueItem, Session, TermRequestOut } from '@/lib/types'

let session: Session
const logout = vi.fn()
const stopViewAs = vi.fn()
vi.mock('@/auth/AuthProvider', () => ({
  useSession: () => session,
  useAuth: () => ({ session, loading: false, login: vi.fn(), logout, stopViewAs }),
}))
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), url: vi.fn() },
}))

const ADMIN_LINKS = [
  'Обзор', 'Инвентаризация', 'Пулы выдачи', 'Румы и технологии', 'Журнал выдачи', 'Виртуалки',
  'Сотрудники и отделы', 'Логи системы', 'Синхронизация', 'API-токены', 'Настройки',
]

const mountShell = (route = '/') =>
  renderWithProviders(
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<p>страница-каталог</p>} />
        <Route path="my" element={<p>страница-аренда</p>} />
        <Route path="admin" element={<p>страница-обзор</p>} />
        <Route path="admin/people" element={<p>страница-сотрудники</p>} />
        <Route path="admin/overdue" element={<p>страница-просрочки</p>} />
      </Route>
    </Routes>,
    { route },
  )

const item = (id: number): OverdueItem => ({
  kind: 'pc', id, order_number: id, name: `PC-${id}`, department: 'Разработка', requester_name: 'Пётр', requester_nick: 'p',
  email: null, taken_at: null, due: '2026-10-01', days: 2,
})
let overdue: OverdueItem[]
const extension = (id: number, acknowledged: boolean, kind: ExtensionOut['kind'] = 'pc') =>
  ({ id, kind, acknowledged_at: acknowledged ? '2026-10-02T10:00:00Z' : null }) as ExtensionOut
let extensions: ExtensionOut[]
const termRequest = (id: number) => ({ id }) as TermRequestOut
let termRequests: TermRequestOut[]
const order = (id: number, prepared: boolean) => ({ id, prepared_at: prepared ? '2026-10-02T10:00:00Z' : null }) as ExecutorOrder
let executorOrders: ExecutorOrder[]
let executorReturns: ExecutorOrder[]
let executorProblems: { id: number; status_category: string | null }[]
let executorVms: { id: number }[]

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(tourSeenKey('i.ivanov'), '1') // обучение уже показано: иначе оно перекрыло бы страницу в каждом тесте
  session = makeSession()
  overdue = []
  extensions = []
  termRequests = []
  executorOrders = []
  executorReturns = []
  executorProblems = []
  executorVms = []
  logout.mockReset()
  for (const m of [api.get, api.post, api.patch, api.del]) vi.mocked(m).mockReset()
  // меню админа запрашивает просрочки, заявки на срок и продления для счётчика
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/admin/overdue') return overdue
    if (path === '/admin/extensions') return extensions
    if (path === '/admin/term-requests') return termRequests
    if (path === '/executor/orders') return executorOrders
    if (path === '/executor/returns') return executorReturns
    if (path === '/executor/problems') return executorProblems
    if (path === '/executor/vms') return executorVms
    if (path === '/notifications') return { items: [], unread: 0 }
    throw new Error(`неожиданный GET ${path}`)
  })
  document.documentElement.classList.remove('dark')
})

describe('AppShell: меню по роли', () => {
  it('сотрудник видит только «Каталог» и «Моя аренда», админ-меню нет', () => {
    mountShell()
    expect(screen.getByRole('link', { name: 'Каталог' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: 'Моя аренда' })).toHaveAttribute('href', '/my')
    expect(screen.queryByText('Администрирование')).not.toBeInTheDocument()
    for (const label of ADMIN_LINKS) expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    expect(screen.getByText(/сотрудник$/)).toBeInTheDocument()
  })

  it('админ дополнительно видит блок «Администрирование» со всеми разделами', () => {
    session = makeSession({ role: 'admin' })
    mountShell()
    expect(screen.getByText('Администрирование')).toBeInTheDocument()
    for (const label of ADMIN_LINKS) expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Обзор' })).toHaveAttribute('href', '/admin')
    expect(screen.getByRole('link', { name: 'Румы и технологии' })).toHaveAttribute('href', '/admin/profiles')
    expect(screen.getByRole('link', { name: 'API-токены' })).toHaveAttribute('href', '/admin/tokens')
    expect(screen.getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/admin/settings')
    expect(screen.getByText(/администратор$/)).toBeInTheDocument()
  })

  it('пункты админки разбиты на группы «Парк», «Аренда», «Система» и идут в этом порядке', () => {
    session = makeSession({ role: 'admin' })
    mountShell()
    const nav = screen.getAllByRole('navigation')[0]
    const order = [...nav.querySelectorAll('p, a')].map((el) => el.textContent?.replace(/\d+$/, ''))
    const from = (caption: string) => order.lastIndexOf(caption) // «Парк» есть и ссылкой в меню сотрудника
    expect(order.slice(from('Парк'), from('Аренда'))).toEqual(['Парк', 'Обзор', 'Инвентаризация', 'Пулы выдачи', 'Румы и технологии'])
    expect(order.slice(from('Аренда'), from('Система'))).toEqual(['Аренда', 'Сроки аренды', 'Журнал выдачи', 'Виртуалки'])
    expect(order.slice(from('Система'))).toEqual(['Система', 'Сотрудники и отделы', 'Синхронизация', 'Логи системы', 'API-токены', 'Настройки'])
  })

  it('исполнителю открыта админка, кроме API-токенов', async () => {
    session = makeSession({ role: 'executor' })
    mountShell()
    expect(screen.getByText('Администрирование')).toBeInTheDocument()
    for (const label of ADMIN_LINKS.filter((l) => l !== 'API-токены')) expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'API-токены' })).not.toBeInTheDocument()
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admin/overdue')) // счётчик «Сроков аренды» считается и у исполнителя
  })

  it('исполнитель видит блок «Исполнитель» со счётчиком неподготовленных ПК', async () => {
    session = makeSession({ role: 'executor' })
    executorOrders = [order(1, false), order(2, false), order(3, true)]
    mountShell()
    expect(screen.getByText('Исполнитель')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: /Задачи исполнителя/ })
    expect(link).toHaveAttribute('href', '/executor')
    await waitFor(() => expect(within(link).getByText('2')).toBeInTheDocument())
    expect(screen.getByText(/исполнитель$/)).toBeInTheDocument()
  })

  it('счётчик исполнителя: ждущие подготовки и ждущие очистки вместе', async () => {
    session = makeSession({ role: 'executor' })
    executorOrders = [order(1, false), order(3, true)]
    executorReturns = [order(4, true), order(5, true)]
    mountShell()
    const link = screen.getByRole('link', { name: /Задачи исполнителя/ })
    await waitFor(() => expect(within(link).getByText('3')).toBeInTheDocument())
  })

  it('счётчик исполнителя включает ВМ, ждущие проверки', async () => {
    session = makeSession({ role: 'executor' })
    executorOrders = [order(1, false)]
    executorVms = [{ id: 7 }, { id: 8 }]
    mountShell()
    const link = screen.getByRole('link', { name: /Задачи исполнителя/ })
    await waitFor(() => expect(within(link).getByText('3')).toBeInTheDocument())
  })

  it('сотрудник не видит блок «Исполнитель» и не запрашивает очередь', () => {
    mountShell()
    expect(screen.queryByRole('link', { name: /Задачи исполнителя/ })).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith('/executor/orders')
    expect(api.get).not.toHaveBeenCalledWith('/executor/returns')
    expect(api.get).not.toHaveBeenCalledWith('/executor/problems')
    expect(api.get).not.toHaveBeenCalledWith('/executor/vms')
    expect(screen.queryByRole('link', { name: /Проблемы по заказам/ })).not.toBeInTheDocument()
  })

  it('«Проблемы по заказам» у исполнителя: ссылка и счётчик новых открытых проблем (закрытые не считаются)', async () => {
    session = makeSession({ role: 'executor' })
    executorProblems = [{ id: 1, status_category: 'new' }, { id: 2, status_category: null }, { id: 3, status_category: 'indeterminate' }, { id: 4, status_category: 'done' }]
    mountShell()
    const link = screen.getByRole('link', { name: /Проблемы по заказам/ })
    expect(link).toHaveAttribute('href', '/problems')
    await waitFor(() => expect(within(link).getByText('3')).toBeInTheDocument())
  })

  it('проблемы, которые исполнитель уже видел, в счётчик не входят; новые — входят', async () => {
    session = makeSession({ role: 'executor' })
    localStorage.setItem('hmsrent:problems-seen', '2')
    executorProblems = [{ id: 1, status_category: 'new' }, { id: 2, status_category: 'new' }, { id: 3, status_category: 'new' }, { id: 4, status_category: 'done' }]
    mountShell()
    const link = screen.getByRole('link', { name: /Проблемы по заказам/ })
    await waitFor(() => expect(within(link).getByText('1')).toBeInTheDocument()) // только №3
  })

  it('просмотренные все — счётчика у «Проблем по заказам» нет', async () => {
    session = makeSession({ role: 'executor' })
    localStorage.setItem('hmsrent:problems-seen', '9')
    executorProblems = [{ id: 1, status_category: 'new' }]
    mountShell()
    const link = screen.getByRole('link', { name: /Проблемы по заказам/ })
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/executor/problems'))
    expect(within(link).queryByText('1')).not.toBeInTheDocument()
  })

  it('админу раздел исполнителя тоже доступен', () => {
    session = makeSession({ role: 'admin' })
    mountShell()
    expect(screen.getByRole('link', { name: /Задачи исполнителя/ })).toBeInTheDocument()
  })

  it('подсвечивается только активный пункт: /admin не активирует вложенные и «Каталог»', () => {
    session = makeSession({ role: 'admin' })
    mountShell('/admin/people')
    expect(screen.getByRole('link', { name: 'Сотрудники и отделы' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Обзор' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Каталог' })).not.toHaveAttribute('aria-current')
  })

  it('переход по ссылке меняет страницу в Outlet', async () => {
    mountShell()
    expect(screen.getByText('страница-каталог')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Моя аренда' }))
    expect(screen.getByText('страница-аренда')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Моя аренда' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('AppShell: профиль и шапка', () => {
  it('показывает название приложения, ФИО, логин и инициалы без аватара', () => {
    mountShell()
    expect(screen.getByText('HMS Rent')).toBeInTheDocument()
    expect(screen.getByText('Аренда техники')).toBeInTheDocument()
    expect(screen.getByText('Иван Иванов')).toBeInTheDocument()
    expect(screen.getByText('ИИ')).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('с avatar_url рисует картинку вместо инициалов', () => {
    session = makeSession({ avatar_url: 'https://cdn.example/a.png' })
    const { container } = mountShell()
    const img = container.querySelector('img[src="https://cdn.example/a.png"]')
    expect(img).toBeInTheDocument()
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(screen.queryByText('ИИ')).not.toBeInTheDocument()
  })

  it('плашки: «Демо-данные» при insight_mode=mock и «Dev-вход» при auth_source=dev', () => {
    mountShell()
    expect(screen.getByText('Демо-данные: Insight не подключён')).toBeInTheDocument()
    expect(screen.getByText('Dev-вход')).toBeInTheDocument()
  })

  it('плашек нет в боевом режиме', () => {
    session = { ...makeSession({ auth_source: 'microsoft' }), insight_mode: 'live' } as Session
    mountShell()
    expect(screen.queryByText(/Демо-данные/)).not.toBeInTheDocument()
    expect(screen.queryByText('Dev-вход')).not.toBeInTheDocument()
  })

  it('кнопка «Выйти» вызывает logout', async () => {
    mountShell()
    await userEvent.click(screen.getByTitle('Выйти'))
    expect(logout).toHaveBeenCalledTimes(1)
  })
})

describe('AppShell: мобильное меню', () => {
  const burger = () => screen.getByRole('button', { name: /(Открыть|Закрыть) меню/ })

  it('по умолчанию меню одно (десктопный сайдбар); бургер открывает второе', async () => {
    mountShell()
    expect(screen.getAllByRole('link', { name: 'Каталог' })).toHaveLength(1)
    await userEvent.click(burger())
    expect(screen.getAllByRole('link', { name: 'Каталог' })).toHaveLength(2)
  })

  it('бургер подписан и сообщает состояние меню через aria-expanded', async () => {
    mountShell()
    const button = screen.getByRole('button', { name: 'Открыть меню' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(button)
    expect(screen.getByRole('button', { name: 'Закрыть меню' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('выбор пункта закрывает мобильное меню', async () => {
    mountShell()
    await userEvent.click(burger())
    const links = screen.getAllByRole('link', { name: 'Моя аренда' })
    await userEvent.click(links[1])
    expect(screen.getAllByRole('link', { name: 'Моя аренда' })).toHaveLength(1)
  })

  it('при открытии фокус уходит в меню, Esc закрывает его и возвращает фокус на бургер', async () => {
    const user = userEvent.setup()
    mountShell()
    await user.click(burger())
    expect(screen.getAllByRole('link', { name: 'Каталог' })[1]).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getAllByRole('link', { name: 'Каталог' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Открыть меню' })).toHaveFocus()
  })

  it('Esc при закрытом меню ничего не делает', async () => {
    mountShell()
    await userEvent.keyboard('{Escape}')
    expect(screen.getAllByRole('link', { name: 'Каталог' })).toHaveLength(1)
  })

  it('выбор пункта с клавиатуры (Enter) закрывает меню и возвращает фокус на бургер', async () => {
    const user = userEvent.setup()
    mountShell()
    await user.click(burger())
    await user.tab() // следующий пункт после «Каталога»
    await user.keyboard('{Enter}')
    expect(screen.getByText('страница-аренда')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Открыть меню' })).toHaveFocus()
  })

  it('клик по подложке закрывает меню', async () => {
    const { container } = mountShell()
    await userEvent.click(burger())
    const overlay = container.querySelector('.bg-slate-950\\/40')!
    fireEvent.click(overlay)
    expect(screen.getAllByRole('link', { name: 'Каталог' })).toHaveLength(1)
  })
})

describe('AppShell: клавиатура', () => {
  it('«Перейти к содержимому» — первая остановка Tab; Enter переносит фокус на содержимое без смены адреса', async () => {
    const user = userEvent.setup()
    mountShell()
    await user.tab()
    const skip = screen.getByRole('link', { name: 'Перейти к содержимому' })
    expect(skip).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('main')).toHaveFocus()
    expect(window.location.hash).toBe('')
  })

  it('в шапке справа рядом с колокольчиком есть кнопка «Справка»: открывает окно, Esc закрывает и возвращает фокус', async () => {
    const user = userEvent.setup()
    mountShell()
    const button = screen.getByRole('button', { name: 'Справка' })
    expect(button.closest('header')).not.toBeNull()
    await user.click(button)
    expect(screen.getByRole('dialog', { name: 'Справка' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('«?» на странице открывает справку', async () => {
    mountShell()
    await userEvent.keyboard('?')
    expect(screen.getByRole('dialog', { name: 'Справка' })).toBeInTheDocument()
  })

  it('к элементам, на которые указывает обучение, привязаны метки data-tour', () => {
    mountShell()
    const marked = [...document.querySelectorAll('[data-tour]')].map((el) => el.getAttribute('data-tour'))
    expect(marked).toEqual(expect.arrayContaining(['nav-catalog', 'nav-my', 'bell', 'help']))
  })
})

describe('ThemeToggle', () => {
  it('по умолчанию светлая тема, в localStorage пишется light', () => {
    renderWithProviders(<ThemeToggle />)
    expect(document.documentElement).not.toHaveClass('dark')
    expect(localStorage.getItem('theme')).toBe('light')
    expect(screen.getByTitle('Тёмная тема')).toBeInTheDocument()
  })

  it('клик включает тёмную тему: класс на <html>, localStorage, подсказка меняется', async () => {
    renderWithProviders(<ThemeToggle />)
    await userEvent.click(screen.getByTitle('Тёмная тема'))
    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(screen.getByTitle('Светлая тема')).toBeInTheDocument()
  })

  it('повторный клик возвращает светлую тему', async () => {
    renderWithProviders(<ThemeToggle />)
    await userEvent.click(screen.getByTitle('Тёмная тема'))
    await userEvent.click(screen.getByTitle('Светлая тема'))
    expect(document.documentElement).not.toHaveClass('dark')
    expect(localStorage.getItem('theme')).toBe('light')
  })

  it('стартует в тёмной, если <html> уже помечен dark (тема восстановлена до рендера)', () => {
    document.documentElement.classList.add('dark')
    renderWithProviders(<ThemeToggle />)
    expect(screen.getByTitle('Светлая тема')).toBeInTheDocument()
    expect(localStorage.getItem('theme')).toBe('dark')
  })
})

const overdueLink = () => screen.getByRole('link', { name: /^Сроки аренды/ })

describe('AppShell: «Сроки аренды»', () => {
  beforeEach(() => {
    session = makeSession({ role: 'admin' })
    overdue = [item(1), item(2), item(3)]
  })
  it('админ видит пункт «Сроки аренды», ведущий на /admin/overdue', async () => {
    mountShell()
    expect(overdueLink()).toHaveAttribute('href', '/admin/overdue')
    await screen.findByText('3')
  })

  it('счётчик берётся из длины списка просрочек', async () => {
    mountShell()
    expect(await within(overdueLink()).findByText('3')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/admin/overdue')
  })

  it('к просрочкам добавляются только непринятые продления', async () => {
    extensions = [extension(1, false), extension(2, false), extension(3, true)]
    mountShell()
    expect(await within(overdueLink()).findByText('5')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/admin/extensions')
  })

  it('непринятые продления ВМ считаются так же, как продления ПК', async () => {
    extensions = [extension(1, false, 'vm'), extension(2, true, 'vm'), extension(3, false)]
    mountShell()
    expect(await within(overdueLink()).findByText('5')).toBeInTheDocument()
  })

  it('заявки на срок дольше лимита тоже в счётчике', async () => {
    termRequests = [termRequest(1), termRequest(2)]
    extensions = [extension(1, false)]
    mountShell()
    expect(await within(overdueLink()).findByText('6')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/admin/term-requests')
  })

  it('без просрочек счётчик показывает новые продления', async () => {
    overdue = []
    extensions = [extension(1, false)]
    mountShell()
    expect(await within(overdueLink()).findByText('1')).toBeInTheDocument()
  })

  it('счётчик красный (плашка bg-danger) и стоит внутри самой ссылки', async () => {
    mountShell()
    expect(await within(overdueLink()).findByText('3')).toHaveClass('bg-danger')
  })

  it('без просрочек и новых продлений счётчика нет, пункт остаётся', async () => {
    overdue = []
    extensions = [extension(1, true)]
    mountShell()
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admin/extensions'))
    expect(overdueLink()).toBeInTheDocument()
    expect(overdueLink().querySelector('.bg-danger')).toBeNull()
    expect(overdueLink()).toHaveTextContent(/^Сроки аренды$/)
  })

  it('ошибка загрузки просрочек: меню работает, счётчика нет', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('500'))
    mountShell()
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(overdueLink().querySelector('.bg-danger')).toBeNull()
  })

  it('счётчик только у «Сроки аренды»: другие пункты без плашки', async () => {
    const { container } = mountShell()
    await within(overdueLink()).findByText('3')
    expect(container.querySelectorAll('nav .bg-danger')).toHaveLength(1)
  })

  it('большое число выводится как есть', async () => {
    overdue = Array.from({ length: 120 }, (_, i) => item(i + 1))
    mountShell()
    expect(await within(overdueLink()).findByText('120')).toBeInTheDocument()
  })

  it('мобильное меню тоже показывает счётчик', async () => {
    const user = userEvent.setup()
    mountShell()
    await within(overdueLink()).findByText('3')
    await user.click(screen.getByRole('button', { name: 'Открыть меню' }))
    const links = screen.getAllByRole('link', { name: /^Сроки аренды/ })
    expect(links).toHaveLength(2)
    for (const l of links) expect(within(l).getByText('3')).toBeInTheDocument()
  })

  it('переход по пункту открывает страницу и подсвечивает его', async () => {
    const user = userEvent.setup()
    mountShell()
    await user.click(overdueLink())
    expect(screen.getByText('страница-просрочки')).toBeInTheDocument()
    expect(overdueLink()).toHaveAttribute('aria-current', 'page')
  })

  it('сотрудник: пункта «Сроки аренды» нет и запрос просрочек не уходит', async () => {
    session = makeSession()
    mountShell()
    await screen.findByText('страница-каталог')
    expect(screen.queryByRole('link', { name: /Сроки аренды/ })).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith('/admin/overdue')
    expect(api.get).not.toHaveBeenCalledWith('/admin/term-requests')
    expect(api.get).not.toHaveBeenCalledWith('/admin/extensions')
  })

  it('в режиме просмотра есть плашка с именем сотрудника и кнопкой выхода', async () => {
    session = { ...makeSession({ display_name: 'Иван Иванов' }), view_as_by: { id: 9, display_name: 'Босс' } }
    stopViewAs.mockReset().mockResolvedValue(undefined)
    mountShell()
    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent('Режим просмотра: вы видите портал глазами Иван Иванов. Действия недоступны.')
    await userEvent.click(within(banner).getByRole('button', { name: 'Выйти из режима' }))
    expect(stopViewAs).toHaveBeenCalled()
  })

  it.each([
    ['сотрудник', 'user', false, true],
    ['исполнитель', 'executor', false, false],
    ['администратор', 'admin', false, false],
    ['администратор в режиме просмотра за сотрудника', 'user', true, false],
  ] as const)('обучение при первом входе: %s — %s', async (_, role, viewAs, expected) => {
    localStorage.clear()
    session = { ...makeSession({ role }), ...(viewAs ? { view_as_by: { id: 9, display_name: 'Босс' } } : {}) }
    mountShell()
    await waitFor(() => expect(!!screen.queryByRole('dialog', { name: 'Обучение' })).toBe(expected))
    expect(localStorage.getItem(tourSeenKey('i.ivanov'))).toBe(expected ? '1' : null)
  })

  it('без режима просмотра плашки нет', async () => {
    session = makeSession()
    mountShell()
    expect(screen.queryByText(/Режим просмотра/)).not.toBeInTheDocument()
  })
})
