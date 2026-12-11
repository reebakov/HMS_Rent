import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TierBadge, VmStatusBadge } from './badge'

describe('VmStatusBadge', () => {
  it.each([
    ['queued', 'В очереди', true],
    ['creating', 'Создаётся', true],
    ['checking', 'Проверяется', true],
    ['ready', 'Готова', false],
    ['failed', 'Ошибка', false],
    ['deleting', 'Удаляется', true],
    ['deleted', 'Удалена', false],
  ] as const)('%s — «%s»: занятые статусы со спиннером, остальные с точкой', (status, label, busy) => {
    render(<VmStatusBadge status={status} />)
    const badge = screen.getByText(label)
    expect(!!badge.querySelector('svg.animate-spin')).toBe(busy)
    expect(!!badge.querySelector('span.rounded-full')).toBe(!busy)
  })
})

describe('TierBadge', () => {
  it('с рейтингом — «категория · число» и подсказка, без рейтинга — только категория', () => {
    const { rerender } = render(<TierBadge tier="medium" score={38} />)
    expect(screen.getByText('· 38')).toBeInTheDocument()
    expect(screen.getByTitle(/Рейтинг мощности: от 0 до 100/)).toBeInTheDocument()
    rerender(<TierBadge tier="vm" score={null} />)
    expect(screen.queryByText(/·/)).not.toBeInTheDocument()
    expect(screen.queryByTitle(/Рейтинг мощности/)).not.toBeInTheDocument()
  })

  it('рейтинг 0 тоже показывается', () => {
    render(<TierBadge tier="weak" score={0} />)
    expect(screen.getByText('· 0')).toBeInTheDocument()
  })
})
