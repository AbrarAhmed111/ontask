import { beforeEach, describe, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => ({
  custom: vi.fn(() => 'toast-1'),
  dismiss: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: toast }))

import { ACCESS_LOST } from '@/lib/access'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

describe('showErrorToast', () => {
  beforeEach(() => vi.clearAllMocks())

  it('takes back a success the database then refused', () => {
    showSuccessToast('Goal created.')
    showErrorToast(ACCESS_LOST)
    expect(toast.dismiss).toHaveBeenCalledWith('toast-1')
    expect(toast.custom).toHaveBeenCalledTimes(2)
  })

  it('leaves it alone for any other error', () => {
    showSuccessToast('Goal created.')
    showErrorToast("Couldn't refresh.")
    expect(toast.dismiss).not.toHaveBeenCalled()
  })
})
