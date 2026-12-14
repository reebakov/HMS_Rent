import { describe, expect, it } from 'vitest'
import { canExecute, canExtendVm, canReleaseVm, requirementLabels, ROLE_LABELS, VM_STATUS } from './dictionaries'
import { makeProfile } from '@/test/helpers'
import type { VmStatus } from './types'

describe('VM_STATUS', () => {
  it('словарь подписей содержит все статусы ВМ', () => {
    expect(Object.keys(VM_STATUS).sort()).toEqual(['checking', 'creating', 'deleted', 'deleting', 'failed', 'queued', 'ready'])
  })
})

describe('canReleaseVm', () => {
  it.each([
    ['queued', true],
    ['checking', true],
    ['ready', true],
    ['failed', true],
    ['creating', false],
    ['deleting', false],
    ['deleted', false],
  ] as [VmStatus, boolean][])('%s -> %s', (status, expected) => {
    expect(canReleaseVm(status)).toBe(expected)
  })
})

describe('canExtendVm', () => {
  it.each([
    ['queued', true],
    ['creating', true],
    ['ready', true],
    ['failed', true],
    ['deleting', false],
    ['deleted', false],
  ] as [VmStatus, boolean][])('%s -> %s', (status, expected) => {
    expect(canExtendVm(status)).toBe(expected)
  })
})

describe('роли', () => {
  it('раздел «Исполнитель» — исполнителю и админу, сотруднику нет', () => {
    expect(canExecute('executor')).toBe(true)
    expect(canExecute('admin')).toBe(true)
    expect(canExecute('user')).toBe(false)
  })

  it('у каждой роли есть подпись', () => {
    expect(ROLE_LABELS).toEqual({ user: 'сотрудник', executor: 'исполнитель', admin: 'администратор' })
  })
})

describe('requirementLabels', () => {
  it('без требований — пусто', () => expect(requirementLabels(makeProfile())).toEqual([]))

  it('все требования словами, в порядке: процессор, ОЗУ, видеокарта, диск, объём, рейтинг', () => {
    const p = makeProfile({
      min_cpu: 'i5-10400', min_ram_gb: 16, gpu_required: true, min_gpu: 'GTX 1650', min_disk_kind: 'nvme', min_disk_gb: 256, min_score: 30,
    })
    expect(requirementLabels(p)).toEqual([
      'процессор не слабее i5-10400', 'ОЗУ от 16 ГБ', 'видеокарта не слабее GTX 1650', 'диск NVMe или быстрее', 'диск от 256 ГБ', 'рейтинг от 30',
    ])
  })

  it('дискретная видеокарта без модели', () => {
    expect(requirementLabels(makeProfile({ gpu_required: true }))).toEqual(['дискретная видеокарта'])
  })
})
