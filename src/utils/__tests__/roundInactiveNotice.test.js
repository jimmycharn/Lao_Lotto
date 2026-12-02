import { describe, it, expect } from 'vitest'
import {
  DEFAULT_INACTIVE_ROUND_MESSAGE,
  resolveRoundInactiveMessage,
  hasCustomInactiveMessage,
  shouldShowRoundInactiveNotice,
} from '../roundInactiveNotice'

describe('roundInactiveNotice helpers', () => {
  it('returns the default message when inactive_message is missing, null, or blank', () => {
    expect(DEFAULT_INACTIVE_ROUND_MESSAGE).toBe('ขณะนี้ระบบยังไม่เปิดรับแทง กรุณารอสักครู่')
    expect(resolveRoundInactiveMessage(null)).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE)
    expect(resolveRoundInactiveMessage({})).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE)
    expect(resolveRoundInactiveMessage({ inactive_message: '' })).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE)
    expect(resolveRoundInactiveMessage({ inactive_message: '   ' })).toBe(DEFAULT_INACTIVE_ROUND_MESSAGE)
  })

  it('returns trimmed custom message when dealer customized it', () => {
    const customRound = { inactive_message: '  วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ  ' }
    expect(resolveRoundInactiveMessage(customRound)).toBe('วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ')
    expect(hasCustomInactiveMessage(customRound)).toBe(true)
    expect(hasCustomInactiveMessage({ inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE })).toBe(false)
  })

  it('shows notice only when round is inactive (is_active === false), open, and not announced', () => {
    expect(shouldShowRoundInactiveNotice({ is_active: false, status: 'open', is_result_announced: false })).toBe(true)
    expect(shouldShowRoundInactiveNotice({ is_active: true, status: 'open', is_result_announced: false })).toBe(false)
    expect(shouldShowRoundInactiveNotice({ is_active: false, status: 'closed', is_result_announced: false })).toBe(false)
    expect(shouldShowRoundInactiveNotice({ is_active: false, status: 'open', is_result_announced: true })).toBe(false)
  })
})
