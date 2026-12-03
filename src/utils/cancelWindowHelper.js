/**
 * Frontend cancel/edit window validator & message builder.
 * Mirrors supabase/functions/line-bot/cancelWindowHelper.ts so web and LINE Bot
 * enforce identical conditions.
 */

function formatThaiClockTime(date) {
    try {
        return date.toLocaleTimeString('th-TH', {
            timeZone: 'Asia/Bangkok',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        })
    } catch {
        return date.toISOString().slice(11, 16)
    }
}

export function evaluateBillCancelEligibility({ round, billCreatedAt, now = new Date() }) {
    const deleteAfterSubmitMinutes = Math.max(0, Number(round?.delete_after_submit_minutes || 0))
    const deleteBeforeMinutes = Math.max(0, Number(round?.delete_before_minutes || 0))

    const closeDate = round?.close_time ? new Date(round.close_time) : null
    const hasValidClose = Boolean(closeDate && !isNaN(closeDate.getTime()))
    const closeTimeFormatted = hasValidClose && closeDate ? formatThaiClockTime(closeDate) : null

    const createdDate = billCreatedAt ? new Date(billCreatedAt) : null
    const hasValidCreated = Boolean(createdDate && !isNaN(createdDate.getTime()))
    const elapsedMinutes = hasValidCreated && createdDate
        ? Math.max(0, Math.floor((now.getTime() - createdDate.getTime()) / 60000))
        : null

    const remainingBeforeCloseMs = hasValidClose && closeDate
        ? closeDate.getTime() - now.getTime()
        : null
    const remainingBeforeCloseMinutes = remainingBeforeCloseMs !== null
        ? Math.max(0, Math.floor(remainingBeforeCloseMs / 60000))
        : null

    if (!round || round.status !== 'open') {
        return {
            allowed: false,
            reason: 'round_closed',
            deleteAfterSubmitMinutes,
            deleteBeforeMinutes,
            elapsedMinutes,
            remainingBeforeCloseMinutes,
            closeTimeFormatted
        }
    }

    if (remainingBeforeCloseMs !== null && remainingBeforeCloseMs <= 0) {
        return {
            allowed: false,
            reason: 'round_closed',
            deleteAfterSubmitMinutes,
            deleteBeforeMinutes,
            elapsedMinutes,
            remainingBeforeCloseMinutes: 0,
            closeTimeFormatted
        }
    }

    // Condition 1: Within delete_after_submit_minutes after submission (if > 0)
    if (deleteAfterSubmitMinutes > 0 && hasValidCreated && createdDate) {
        const afterDeadlineMs = createdDate.getTime() + deleteAfterSubmitMinutes * 60000
        if (now.getTime() > afterDeadlineMs) {
            return {
                allowed: false,
                reason: 'after_submit_expired',
                deleteAfterSubmitMinutes,
                deleteBeforeMinutes,
                elapsedMinutes,
                remainingBeforeCloseMinutes,
                closeTimeFormatted
            }
        }
    }

    // Condition 2: Remaining time before close must be strictly GREATER than deleteBeforeMinutes
    if (deleteBeforeMinutes > 0 && remainingBeforeCloseMs !== null) {
        if (remainingBeforeCloseMs <= deleteBeforeMinutes * 60000) {
            return {
                allowed: false,
                reason: 'before_close_expired',
                deleteAfterSubmitMinutes,
                deleteBeforeMinutes,
                elapsedMinutes,
                remainingBeforeCloseMinutes,
                closeTimeFormatted
            }
        }
    }

    return {
        allowed: true,
        reason: 'ok',
        deleteAfterSubmitMinutes,
        deleteBeforeMinutes,
        elapsedMinutes,
        remainingBeforeCloseMinutes,
        closeTimeFormatted
    }
}

export function formatCancelConditionsInline(round) {
    const afterMin = Math.max(0, Number(round?.delete_after_submit_minutes || 0))
    const beforeMin = Math.max(0, Number(round?.delete_before_minutes || 0))
    const closeDate = round?.close_time ? new Date(round.close_time) : null
    const closeStr = closeDate && !isNaN(closeDate.getTime()) ? formatThaiClockTime(closeDate) : ''

    const afterText = afterMin > 0
        ? `หลังป้อนภายใน ${afterMin} นาที`
        : 'ไม่จำกัดเวลาหลังป้อน'
    const beforeText = beforeMin > 0
        ? `ก่อนปิดรับมากกว่า ${beforeMin} นาที`
        : 'ก่อนเวลาปิดรับ'

    return `${afterText} • ${beforeText}${closeStr ? ` (ปิด ${closeStr} น.)` : ''}`
}

export function formatCancelDeniedMessage({ billCode, actionLabel = 'ยกเลิกใบโพย', eligibility }) {
    const targetLabel = billCode ? `${actionLabel} ${billCode}` : actionLabel
    let header = `ไม่สามารถ${targetLabel}ได้`

    if (eligibility.reason === 'round_closed') {
        header = `ไม่สามารถ${targetLabel}ได้ เนื่องจากงวดหวยปิดรับแล้ว`
    } else if (eligibility.reason === 'after_submit_expired') {
        const elapsedHint = eligibility.elapsedMinutes !== null ? ` (ป้อนผ่านมาแล้ว ${eligibility.elapsedMinutes} นาที)` : ''
        header = `ไม่สามารถ${targetLabel}ได้ เกินเวลาหลังป้อนที่กำหนดแล้ว${elapsedHint}`
    } else if (eligibility.reason === 'before_close_expired') {
        const remainHint = eligibility.remainingBeforeCloseMinutes !== null ? ` (เหลืออีก ${eligibility.remainingBeforeCloseMinutes} นาที)` : ''
        header = `ไม่สามารถ${targetLabel}ได้ ใกล้ถึงเวลาปิดรับแล้ว${remainHint}`
    }

    const afterText = eligibility.deleteAfterSubmitMinutes > 0
        ? `ภายใน ${eligibility.deleteAfterSubmitMinutes} นาที`
        : 'ไม่จำกัด'
    const beforeText = eligibility.deleteBeforeMinutes > 0
        ? `มากกว่า ${eligibility.deleteBeforeMinutes} นาที`
        : 'ก่อนเวลาปิดรับ'
    const closeSuffix = eligibility.closeTimeFormatted ? ` (ปิด ${eligibility.closeTimeFormatted} น.)` : ''

    return `${header} — เงื่อนไขงวดนี้: ยกเลิกหลังป้อน${afterText} และก่อนปิดรับ${beforeText}${closeSuffix}`
}
