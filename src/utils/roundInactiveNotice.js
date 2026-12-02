export const DEFAULT_INACTIVE_ROUND_MESSAGE = 'ขณะนี้ระบบยังไม่เปิดรับแทง กรุณารอสักครู่'

/**
 * Resolve the member-facing notice text when a round has `is_active === false`.
 */
export function resolveRoundInactiveMessage(round) {
  const custom = typeof round?.inactive_message === 'string' ? round.inactive_message.trim() : ''
  return custom || DEFAULT_INACTIVE_ROUND_MESSAGE
}

/**
 * True when the dealer customized the inactive notice away from the default text.
 */
export function hasCustomInactiveMessage(round) {
  const custom = typeof round?.inactive_message === 'string' ? round.inactive_message.trim() : ''
  return Boolean(custom && custom !== DEFAULT_INACTIVE_ROUND_MESSAGE)
}

/**
 * True when an inactive round should surface its disabled notice to members
 * (only while status === 'open' and results have not been announced yet).
 */
export function shouldShowRoundInactiveNotice(round) {
  if (!round) return false
  return round.is_active === false && round.status === 'open' && !round.is_result_announced
}
