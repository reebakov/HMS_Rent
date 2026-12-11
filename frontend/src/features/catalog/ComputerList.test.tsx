import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ComputerList } from './ComputerList'
import { makeComputer, stubQuery } from '@/test/helpers'

const computers = [
  makeComputer({ id: 1, name: 'PC-001', cpu: 'Ryzen 5', ram_gb: 16, gpu: null }),
  makeComputer({ id: 2, name: 'PC-002', cpu: 'Core i9', ram_gb: 64, gpu: 'RTX 4080' }),
]

const noop = () => undefined

describe('ComputerList', () => {
  it('пустой список -> заглушка и кнопка сброса фильтров', async () => {
    const onReset = vi.fn()
    render(<ComputerList query={stubQuery({ data: [] })} onOpen={noop} onBook={noop} onReset={onReset} />)
    expect(screen.getByText('Свободных компьютеров не найдено')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сбросить фильтры' }))
    expect(onReset).toHaveBeenCalledOnce()
  })

  it('во время первой загрузки нет ни заглушки, ни карточек', () => {
    render(<ComputerList query={stubQuery()} onOpen={noop} onBook={noop} onReset={noop} />)
    expect(screen.queryByText('Свободных компьютеров не найдено')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Забронировать/ })).not.toBeInTheDocument()
  })

  it('ошибка загрузки: текст ошибки и «Повторить», а не заглушка «не найдено»; клик перезапрашивает', async () => {
    const refetch = vi.fn()
    render(
      <ComputerList
        query={stubQuery({ isError: true, error: new Error('Сервер недоступен'), refetch })}
        onOpen={noop}
        onBook={noop}
        onReset={noop}
      />,
    )
    expect(screen.getByText('Не удалось загрузить компьютеры')).toBeInTheDocument()
    expect(screen.getByText('Сервер недоступен')).toBeInTheDocument()
    expect(screen.queryByText('Свободных компьютеров не найдено')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Забронировать/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('карточки: показывает характеристики, бронь и «Подробнее» передают нужный ПК', async () => {
    const onBook = vi.fn()
    const onOpen = vi.fn()
    render(<ComputerList query={stubQuery({ data: computers })} onOpen={onOpen} onBook={onBook} onReset={noop} />)
    expect(screen.getByText('Ryzen 5 · 6 ядер')).toBeInTheDocument()
    expect(screen.getByText('RTX 4080')).toBeInTheDocument()

    await userEvent.click(screen.getAllByRole('button', { name: /Забронировать/ })[1])
    expect(onBook).toHaveBeenCalledWith(computers[1])

    await userEvent.click(screen.getAllByRole('button', { name: 'Подробнее' })[0])
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it.each([['карточки', false], ['компактный режим', true]])('%s: рейтинг мощности виден, у ПК без рейтинга его нет', (_, compact) => {
    const data = [makeComputer({ id: 1, name: 'PC-001', power_score: 62 }), makeComputer({ id: 2, name: 'VM-002', power_score: null })]
    render(<ComputerList query={stubQuery({ data })} compact={compact} onOpen={noop} onBook={noop} onReset={noop} />)
    const badge = screen.getByTitle(/Рейтинг мощности/)
    expect(badge).toHaveTextContent('62')
    expect(badge).toHaveClass('text-blue-700') // цвет категории (по умолчанию makeComputer — «Средний»)
    expect(screen.getAllByTitle(/Рейтинг мощности/)).toHaveLength(1)
    // рядом с кнопкой брони, а не у названия
    expect(badge.parentElement).toContainElement(screen.getAllByRole('button', { name: /Забронировать/ })[0])
  })

  it('компактный режим: краткая строка «процессор · ОЗУ · видеокарта»', async () => {
    const onBook = vi.fn()
    render(<ComputerList query={stubQuery({ data: computers })} compact onOpen={noop} onBook={onBook} onReset={noop} />)
    expect(screen.getByText('Ryzen 5 · 16 ГБ')).toBeInTheDocument()
    expect(screen.getByText('Core i9 · 64 ГБ · RTX 4080')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Забронировать' })[0])
    expect(onBook).toHaveBeenCalledWith(computers[0])
  })

  describe.each([['карточки', false], ['компактный режим', true]])('режим выбора: %s', (_, compact) => {
    const selection = (ids: number[], onToggle = vi.fn(), limit = 2) => ({ ids: new Set(ids), limit, onToggle })

    it('у каждого ПК отметка; «Забронировать» у строк скрыта; отметка зовёт onToggle', async () => {
      const onToggle = vi.fn()
      render(<ComputerList query={stubQuery({ data: computers })} compact={compact} onOpen={noop} onBook={noop} onReset={noop} selection={selection([1], onToggle)} />)
      expect(screen.getByRole('checkbox', { name: 'Выбрать PC-001' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'Выбрать PC-002' })).not.toBeChecked()
      expect(screen.queryByRole('button', { name: /Забронировать/ })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('checkbox', { name: 'Выбрать PC-002' }))
      expect(onToggle).toHaveBeenCalledWith(computers[1])
    })

    it('при достигнутом пределе неотмеченные недоступны, отмеченные можно снять', () => {
      render(<ComputerList query={stubQuery({ data: computers })} compact={compact} onOpen={noop} onBook={noop} onReset={noop} selection={selection([1], vi.fn(), 1)} />)
      expect(screen.getByRole('checkbox', { name: 'Выбрать PC-002' })).toBeDisabled()
      expect(screen.getByRole('checkbox', { name: 'Выбрать PC-001' })).toBeEnabled()
    })

    it('без режима выбора отметок нет, а «Забронировать» есть', () => {
      render(<ComputerList query={stubQuery({ data: computers })} compact={compact} onOpen={noop} onBook={noop} onReset={noop} />)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: /Забронировать/ })).toHaveLength(2)
    })
  })
})
