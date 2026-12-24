import React, { useState, useMemo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
    FiSend,
    FiX,
    FiCheck,
    FiCalendar,
    FiCreditCard,
    FiCopy,
    FiAlertCircle,
    FiCheckCircle
} from 'react-icons/fi'
import { supabase } from '../../lib/supabase'
import {
    calculatePaymentNoticeSummary,
    fetchSettlementBankAccountLists,
    formatBankAccountLabel,
    formatPaymentNoticeMessage
} from '../../utils/paymentNoticeHelper'
import { getRoundCloseDate, formatThaiDate } from '../../utils/crossRoundOffsetCalculator'
import { useToast } from '../../contexts/ToastContext'
import './PaymentNoticeModal.css'

export default function PaymentNoticeModal({
    isOpen,
    onClose,
    member,
    round,
    dealerId,
    cachedDealerBanks = [],
    pastUnpaidRounds = [],
    currentBalance = 0,
    currentWinnings = 0,
    availableWinnings,
    roundHistory = [],
    isUpstream = false,
    upstreamDealerName = null,
    upstreamDealerId = null,
    connectionId = null,
    transfer = null
}) {
    if (!isOpen || typeof document === 'undefined') return null

    const { toast } = useToast()

    // Sort past unpaid rounds descending by close date
    const sortedPastRounds = useMemo(() => {
        return [...pastUnpaidRounds].sort((a, b) => {
            const dateA = a.roundDate || getRoundCloseDate(a) || a.round_date || ''
            const dateB = b.roundDate || getRoundCloseDate(b) || b.round_date || ''
            return dateB.localeCompare(dateA)
        })
    }, [pastUnpaidRounds])

    const hasPastRounds = sortedPastRounds.length > 0

    // Modes: 'current_debt' (หนี้งวดนี้ / ยอดงวดนี้), 'offset_prize_past_debt' (หักลบรางวัลกับหนี้เก่า / ยอดเก่า), 'combine_all' (หักลบทั้งหมด)
    // Default to 'current_debt' if no past unpaid rounds, otherwise 'offset_prize_past_debt'
    const [mode, setMode] = useState(() => (
        hasPastRounds ? 'offset_prize_past_debt' : 'current_debt'
    ))

    // Sync mode if member has no past unpaid rounds
    useEffect(() => {
        if (!hasPastRounds) {
            setMode('current_debt')
        }
    }, [hasPastRounds])

    const [selectedRoundIds, setSelectedRoundIds] = useState(() =>
        sortedPastRounds.map(r => r.roundId)
    )

    const [noticeDate, setNoticeDate] = useState(() => new Date().toISOString().split('T')[0])
    const [customNotes, setCustomNotes] = useState('')

    // Bank account state (lists for dealer & counterparty, plus selected dropdown value)
    const [dealerAccounts, setDealerAccounts] = useState(() => (
        (cachedDealerBanks || []).filter(b => b && (b.bank_account || b.bank_name))
    ))
    const [defaultDealerAccount, setDefaultDealerAccount] = useState(null)
    const [counterpartyAccounts, setCounterpartyAccounts] = useState([])
    const [defaultCounterpartyAccount, setDefaultCounterpartyAccount] = useState(null)
    const [selectedBankId, setSelectedBankId] = useState('')
    const [resolvedBank, setResolvedBank] = useState(null)
    const [bankAccountText, setBankAccountText] = useState('')
    const [loadingBank, setLoadingBank] = useState(true)
    const isUserBankChanged = useRef(false)

    // Member LINE User ID state
    const [lineUserId, setLineUserId] = useState(() => (
        member?.line_user_id ||
        member?.profiles?.line_user_id ||
        ''
    ).trim())
    const [loadingProfile, setLoadingProfile] = useState(false)

    // Send state
    const [sending, setSending] = useState(false)
    const [copied, setCopied] = useState(false)

    const masterCheckboxRef = useRef(null)

    // Fetch fresh profile to ensure up-to-date line_user_id
    useEffect(() => {
        let isMounted = true
        async function fetchProfile() {
            const targetId = isUpstream
                ? (upstreamDealerId || member?.upstream_dealer_id || transfer?.upstream_dealer_id)
                : (member?.user_id || member?.id || member?.userId)
            if (!targetId) return

            if (!lineUserId) {
                setLoadingProfile(true)
            }
            try {
                const { data: profile } = await supabase
                    .from('profiles')
                    .select('id, line_user_id, full_name')
                    .eq('id', targetId)
                    .maybeSingle()

                if (isMounted && profile?.line_user_id) {
                    setLineUserId(profile.line_user_id.trim())
                }
            } catch (err) {
                console.error('Error fetching line_user_id in modal:', err)
            } finally {
                if (isMounted) {
                    setLoadingProfile(false)
                }
            }
        }

        fetchProfile()
        return () => {
            isMounted = false
        }
    }, [member, isUpstream, upstreamDealerId, transfer])

    // Reset round selection when past rounds change
    useEffect(() => {
        setSelectedRoundIds(sortedPastRounds.map(r => r.roundId))
    }, [sortedPastRounds])

    // Filter selected past rounds
    const selectedPastRounds = useMemo(() => {
        return sortedPastRounds.filter(r => selectedRoundIds.includes(r.roundId))
    }, [sortedPastRounds, selectedRoundIds])

    // Master checkbox indeterminate state
    const isAllSelected = sortedPastRounds.length > 0 && selectedRoundIds.length === sortedPastRounds.length
    const isIndeterminate = selectedRoundIds.length > 0 && selectedRoundIds.length < sortedPastRounds.length

    useEffect(() => {
        if (masterCheckboxRef.current) {
            masterCheckboxRef.current.indeterminate = isIndeterminate
        }
    }, [isIndeterminate])

    // Calculate live summary based on mode & selection
    const prizeToOffset = (availableWinnings !== undefined && availableWinnings !== null)
        ? availableWinnings
        : currentWinnings
    const summary = useMemo(() => {
        return calculatePaymentNoticeSummary({
            mode,
            currentBalance,
            currentWinnings: prizeToOffset,
            selectedPastRounds: mode === 'current_debt' ? [] : selectedPastRounds,
            isUpstream
        })
    }, [mode, currentBalance, prizeToOffset, selectedPastRounds, isUpstream])

    // Load all saved bank accounts & per-lottery defaults for both dealer and counterparty
    useEffect(() => {
        let isMounted = true
        async function loadBanks() {
            setLoadingBank(true)
            const memberUserId = member?.user_id || member?.id || member?.userId
            const effDealerId = dealerId || member?.dealer_id || round?.dealer_id

            const effUpstreamDealerId = upstreamDealerId ||
                transfer?.upstream_dealer_id ||
                member?.upstream_dealer_id ||
                (isUpstream ? memberUserId : null)

            const effUpstreamDealerName = upstreamDealerName ||
                transfer?.target_dealer_name ||
                transfer?.upstream_dealer_name ||
                transfer?.dealerName ||
                member?.target_dealer_name ||
                member?.upstream_dealer_name

            const effConnectionId = connectionId ||
                transfer?.connection_id ||
                member?.connection_id

            const lists = await fetchSettlementBankAccountLists({
                dealerId: effDealerId,
                memberUserId,
                supabase,
                cachedDealerBanks,
                lotteryType: round?.lottery_type || null,
                assignedBankAccountId: member?.assigned_bank_account_id || null,
                assignedBankAccountsByType: member?.assigned_bank_accounts_by_type || null,
                memberBankAccountId: member?.member_bank_account_id || null,
                memberBankAccountsByType: member?.member_bank_accounts_by_type || null,
                isUpstream,
                upstreamDealerId: effUpstreamDealerId,
                upstreamDealerName: effUpstreamDealerName,
                connectionId: effConnectionId
            })

            if (isMounted) {
                setDealerAccounts(lists.dealerAccounts)
                setDefaultDealerAccount(lists.defaultDealerAccount)
                setCounterpartyAccounts(lists.counterpartyAccounts)
                setDefaultCounterpartyAccount(lists.defaultCounterpartyAccount)
                setLoadingBank(false)
            }
        }

        loadBanks()
        return () => {
            isMounted = false
        }
    }, [dealerId, member, round, cachedDealerBanks, isUpstream, upstreamDealerId, upstreamDealerName, connectionId, transfer])

    // Active recipient bank list depends on who receives the transfer
    const isDealerReceiving = summary.direction === 'member_to_dealer' || summary.direction === 'upstream_to_dealer'
    const isCounterpartyReceiving = summary.direction === 'dealer_to_member' || summary.direction === 'dealer_to_upstream'

    const recipientAccounts = useMemo(() => {
        if (isDealerReceiving) return dealerAccounts
        if (isCounterpartyReceiving) return counterpartyAccounts
        return []
    }, [isDealerReceiving, isCounterpartyReceiving, dealerAccounts, counterpartyAccounts])

    const defaultRecipientAccount = useMemo(() => {
        if (isDealerReceiving) return defaultDealerAccount
        if (isCounterpartyReceiving) return defaultCounterpartyAccount
        return null
    }, [isDealerReceiving, isCounterpartyReceiving, defaultDealerAccount, defaultCounterpartyAccount])

    // Reset manual override when direction changes
    useEffect(() => {
        isUserBankChanged.current = false
    }, [summary.direction])

    // Sync selected recipient bank & formatted text when direction or loaded accounts change
    useEffect(() => {
        if (isUserBankChanged.current) return
        if (summary.direction === 'even') {
            setSelectedBankId('')
            setResolvedBank(null)
            setBankAccountText('')
            return
        }
        if (defaultRecipientAccount) {
            setSelectedBankId(defaultRecipientAccount.id)
            setResolvedBank(defaultRecipientAccount)
            setBankAccountText(formatBankAccountLabel(defaultRecipientAccount))
        } else if (recipientAccounts.length > 0) {
            const first = recipientAccounts[0]
            setSelectedBankId(first.id)
            setResolvedBank(first)
            setBankAccountText(formatBankAccountLabel(first))
        } else {
            setSelectedBankId('__custom__')
            setResolvedBank(null)
            setBankAccountText('')
        }
    }, [summary.direction, defaultRecipientAccount, recipientAccounts])

    const handleSelectBankAccount = (val) => {
        isUserBankChanged.current = true
        setSelectedBankId(val)
        if (val === '__custom__') {
            setResolvedBank(null)
            return
        }
        const matched = recipientAccounts.find(b => b.id === val) || null
        setResolvedBank(matched)
        setBankAccountText(matched ? formatBankAccountLabel(matched) : '')
    }

    // Escape key listener
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && !sending) {
                onClose()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [sending, onClose])

    const toggleRound = (roundId) => {
        setSelectedRoundIds(prev =>
            prev.includes(roundId) ? prev.filter(id => id !== roundId) : [...prev, roundId]
        )
    }

    const toggleSelectAll = () => {
        if (selectedRoundIds.length === sortedPastRounds.length) {
            setSelectedRoundIds([])
        } else {
            setSelectedRoundIds(sortedPastRounds.map(r => r.roundId))
        }
    }

    // Target display metadata
    const targetDisplayName = isUpstream
        ? (upstreamDealerName ||
           transfer?.target_dealer_name ||
           transfer?.upstream_dealer_name ||
           transfer?.dealerName ||
           member?.target_dealer_name ||
           member?.upstream_dealer_name ||
           member?.dealerName ||
           member?.name ||
           'เจ้ามือรับตีออก')
        : (member?.profiles?.full_name ||
           member?.profiles?.line_display_name ||
           member?.profiles?.email ||
           member?.name ||
           member?.user_name ||
           'สมาชิก')

    const roundDateIso = round ? (getRoundCloseDate(round) || round.round_date || '') : ''
    const lotteryType = round?.lottery_type || 'thai'
    const lotteryName = lotteryType === 'thai' ? 'หวยไทย' : lotteryType === 'lao' ? 'หวยลาว' : lotteryType

    const effectiveLineUserId = (
        lineUserId ||
        member?.line_user_id ||
        member?.profiles?.line_user_id ||
        ''
    ).trim()

    const [sendError, setSendError] = useState(null)

    // Format full notice message
    const formattedMessage = useMemo(() => {
        return formatPaymentNoticeMessage({
            memberName: targetDisplayName,
            roundDate: formatThaiDate(roundDateIso) || roundDateIso,
            lotteryTypeName: lotteryName,
            mode,
            summary,
            selectedPastRounds: mode === 'current_debt' ? [] : selectedPastRounds,
            bankAccount: bankAccountText ? {
                bank_name: bankAccountText,
                bank_account: '',
                account_name: ''
            } : resolvedBank,
            customNotes,
            isUpstream
        })
    }, [targetDisplayName, roundDateIso, lotteryName, mode, summary, selectedPastRounds, bankAccountText, resolvedBank, customNotes, isUpstream])

    // Copy to clipboard with multi-layer fallback (supports HTTP, mobile, iframe, and modern clipboard API)
    const handleCopyNotice = async (e) => {
        if (e) {
            e.preventDefault()
            e.stopPropagation()
        }

        let success = false

        // 1. Try modern clipboard API
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(formattedMessage)
                success = true
            }
        } catch (clipErr) {
            console.warn('navigator.clipboard.writeText failed, falling back...', clipErr)
        }

        // 2. Fallback using invisible textarea (works everywhere: HTTP, Safari, Android, desktop)
        if (!success) {
            try {
                const textArea = document.createElement('textarea')
                textArea.value = formattedMessage
                textArea.style.position = 'fixed'
                textArea.style.top = '0'
                textArea.style.left = '0'
                textArea.style.width = '2em'
                textArea.style.height = '2em'
                textArea.style.padding = '0'
                textArea.style.border = 'none'
                textArea.style.outline = 'none'
                textArea.style.boxShadow = 'none'
                textArea.style.background = 'transparent'
                document.body.appendChild(textArea)
                textArea.focus()
                textArea.select()
                textArea.setSelectionRange(0, formattedMessage.length)
                success = document.execCommand('copy')
                document.body.removeChild(textArea)
            } catch (fallbackErr) {
                console.error('Fallback execCommand copy failed:', fallbackErr)
            }
        }

        if (success) {
            setCopied(true)
            toast?.success('คัดลอกข้อความแจ้งชำระเงินเรียบร้อยแล้ว')
            setTimeout(() => setCopied(false), 2500)
        } else {
            toast?.error('ไม่สามารถคัดลอกข้อความได้ กรุณาลองใหม่อีกครั้ง')
        }
    }

    // Submit / Send notice via LINE Bot
    const handleSendNotice = async (e) => {
        e.preventDefault()
        if (sending) return

        if (!effectiveLineUserId) {
            toast?.error('สมาชิกยังไม่ได้ผูกบัญชี LINE (สามารถกดคัดลอกข้อความเพื่อส่งเองได้)')
            return
        }

        setSending(true)
        setSendError(null)
        try {
            const { data, error } = await supabase.functions.invoke('line-bot', {
                body: {
                    action: 'send_payment_notice',
                    line_user_id: effectiveLineUserId,
                    message_text: formattedMessage
                }
            })

            if (error) throw error
            if (data && data.success === false) {
                throw new Error(data.error || 'เกิดข้อผิดพลาดในการส่งข้อความ')
            }

            toast?.success(`ส่งใบแจ้งชำระเงินไปยัง LINE ของ ${targetDisplayName} เรียบร้อยแล้ว`)
            onClose()
        } catch (err) {
            console.error('Error sending payment notice via LINE:', err)
            const errorMsg = err.message || 'กรุณาลองใหม่อีกครั้ง'
            setSendError(errorMsg)
            toast?.error(`ส่งข้อความไม่สำเร็จ: ${errorMsg}`, 6000)
        } finally {
            setSending(false)
        }
    }

    return createPortal(
        <div
            className="modal-overlay nested"
            style={{
                zIndex: 99999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0.75rem',
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.75)',
                backdropFilter: 'blur(4px)'
            }}
            onClick={() => !sending && onClose()}
        >
            <div className="payment-notice-modal" onClick={e => e.stopPropagation()}>
                {/* Header */}
                <div className="modal-header">
                    <h3>
                        <FiSend color="#eab308" /> {isUpstream ? 'แจ้งชำระเงิน (เจ้ามือรับตีออก)' : 'แจ้งชำระเงิน'}
                    </h3>
                    <button
                        type="button"
                        className="modal-close"
                        onClick={() => !sending && onClose()}
                        title="ปิด"
                    >
                        <FiX size={18} />
                    </button>
                </div>

                <form onSubmit={handleSendNotice} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                    <div className="modal-body">
                        {/* Member and Current Prize Info */}
                        <div className="notice-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem' }}>
                            <div>
                                <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>{isUpstream ? 'เจ้ามือรับตีออก: ' : 'สมาชิก: '}</span>
                                <strong>{targetDisplayName}</strong>
                            </div>
                            <div>
                                <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>{isUpstream ? 'ถูกรางวัลคืนงวดนี้: ' : 'รางวัลงวดนี้ที่นำมาหักล้าง: '}</span>
                                <strong style={{ color: 'var(--color-primary, #facc15)', fontSize: '0.9rem' }}>
                                    ฿{Number(prizeToOffset).toLocaleString()}
                                </strong>
                            </div>
                        </div>

                        {/* 3 Modes Selection Checkboxes */}
                        <div className="notice-box">
                            <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: '0.35rem' }}>
                                รูปแบบใบแจ้งชำระเงิน
                            </label>
                            <div className="notice-modes-grid">
                                <div
                                    className={`notice-mode-card ${mode === 'current_debt' ? 'active' : ''}`}
                                    onClick={() => setMode('current_debt')}
                                >
                                    <input
                                        type="checkbox"
                                        className="notice-mode-checkbox"
                                        checked={mode === 'current_debt'}
                                        onChange={() => setMode('current_debt')}
                                    />
                                    <span>{isUpstream ? 'ยอดงวดนี้' : 'หนี้งวดนี้'}</span>
                                </div>
                                <div
                                    className={`notice-mode-card ${mode === 'offset_prize_past_debt' ? 'active' : ''} ${!hasPastRounds ? 'disabled' : ''}`}
                                    onClick={() => hasPastRounds && setMode('offset_prize_past_debt')}
                                    style={!hasPastRounds ? { opacity: 0.4, cursor: 'not-allowed' } : {}}
                                    title={!hasPastRounds ? (isUpstream ? 'ไม่มีรายการยอดค้างงวดเก่า' : 'ไม่มีรายการหนี้งวดเก่า') : ''}
                                >
                                    <input
                                        type="checkbox"
                                        className="notice-mode-checkbox"
                                        checked={mode === 'offset_prize_past_debt'}
                                        disabled={!hasPastRounds}
                                        onChange={() => hasPastRounds && setMode('offset_prize_past_debt')}
                                    />
                                    <span>{isUpstream ? 'หักลบรางวัลกับยอดค้างชำระ' : 'หักลบรางวัลกับหนี้เก่า'}</span>
                                </div>
                                <div
                                    className={`notice-mode-card ${mode === 'combine_all' ? 'active' : ''} ${!hasPastRounds ? 'disabled' : ''}`}
                                    onClick={() => hasPastRounds && setMode('combine_all')}
                                    style={!hasPastRounds ? { opacity: 0.4, cursor: 'not-allowed' } : {}}
                                    title={!hasPastRounds ? (isUpstream ? 'ไม่มีรายการยอดค้างงวดเก่า' : 'ไม่มีรายการหนี้งวดเก่า') : ''}
                                >
                                    <input
                                        type="checkbox"
                                        className="notice-mode-checkbox"
                                        checked={mode === 'combine_all'}
                                        disabled={!hasPastRounds}
                                        onChange={() => hasPastRounds && setMode('combine_all')}
                                    />
                                    <span>หักลบทั้งหมด</span>
                                </div>
                            </div>
                        </div>

                        {/* Past Rounds Selector (only when mode is not current_debt) */}
                        {mode !== 'current_debt' ? (
                            <div className="notice-box">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                                    <label style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.45rem',
                                        cursor: 'pointer',
                                        fontSize: '0.8rem',
                                        fontWeight: 600,
                                        color: '#f8fafc',
                                        userSelect: 'none'
                                    }}>
                                        <input
                                            ref={masterCheckboxRef}
                                            type="checkbox"
                                            checked={isAllSelected}
                                            onChange={toggleSelectAll}
                                            style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                                        />
                                        <span>เลือกงวดเก่าที่ต้องการหักล้าง ({selectedRoundIds.length}/{sortedPastRounds.length})</span>
                                    </label>
                                    <button
                                        type="button"
                                        onClick={toggleSelectAll}
                                        style={{
                                            background: 'none',
                                            border: 'none',
                                            color: 'var(--color-primary, #facc15)',
                                            fontSize: '0.75rem',
                                            cursor: 'pointer',
                                            fontWeight: 600,
                                            padding: '0 0.2rem'
                                        }}
                                    >
                                        {isAllSelected ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
                                    </button>
                                </div>

                                <div className="notice-past-rounds-list">
                                    {sortedPastRounds.map(r => {
                                        const isChecked = selectedRoundIds.includes(r.roundId)
                                        const roundDebtNum = Number(r.debt || 0)
                                        const isDebtPositive = roundDebtNum > 0
                                        const isDebtNegative = roundDebtNum < 0

                                        return (
                                            <div
                                                key={r.roundId}
                                                className={`notice-round-row ${isChecked ? 'selected' : ''}`}
                                                onClick={() => toggleRound(r.roundId)}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={() => {}}
                                                        style={{ cursor: 'pointer' }}
                                                    />
                                                    <span>
                                                        งวดวันที่ <strong>{formatThaiDate(r.roundDate || getRoundCloseDate(r) || r.round_date)}</strong>
                                                        {r.lotteryType && (
                                                             <span style={{ fontSize: '0.75rem', opacity: 0.75, marginLeft: '0.35rem' }}>
                                                                ({r.lotteryType === 'thai' ? 'หวยไทย' : r.lotteryType === 'lao' ? 'หวยลาว' : r.lotteryType})
                                                            </span>
                                                        )}
                                                    </span>
                                                </div>
                                                {isDebtPositive ? (
                                                    <span style={{ color: '#ef4444', fontWeight: 600 }}>
                                                        {isUpstream ? 'เราค้าง' : 'ค้าง'} ฿{roundDebtNum.toLocaleString()}
                                                    </span>
                                                ) : isDebtNegative ? (
                                                    <span style={{ color: '#22c55e', fontWeight: 600 }}>
                                                        {isUpstream ? 'เจ้ามือค้างจ่าย' : 'ค้างจ่าย'} -฿{Math.abs(roundDebtNum).toLocaleString()}
                                                    </span>
                                                ) : (
                                                    <span style={{ color: '#94a3b8', fontWeight: 600 }}>
                                                        ฿0
                                                    </span>
                                                )}
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        ) : (
                            <div className="notice-box" style={{ fontSize: '0.8rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                <FiAlertCircle size={15} color="#38bdf8" />
                                <span>โหมดนี้จะออกใบแจ้งยอดเฉพาะยอดค้างชำระของงวดปัจจุบันเท่านั้น (ไม่รวมยอดงวดเก่า)</span>
                            </div>
                        )}

                        {/* Calculation Summary Box */}
                        <div className="notice-box" style={{ background: 'rgba(234, 179, 8, 0.05)', borderColor: 'rgba(234, 179, 8, 0.2)' }}>
                            {mode === 'current_debt' && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8' }}>
                                    <span>{isUpstream ? 'ยอดตีออกค้างงวดปัจจุบัน:' : 'ยอดค้างชำระงวดปัจจุบัน:'}</span>
                                    <span style={{ fontWeight: 600 }}>฿{Number(summary.currentRoundDebt || 0).toLocaleString()}</span>
                                </div>
                            )}

                            {mode === 'offset_prize_past_debt' && (
                                <>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8' }}>
                                        <span>{isUpstream ? 'รวมยอดค้างเก่าที่เลือก:' : 'รวมหนี้เก่าที่เลือก:'}</span>
                                        <span style={{ fontWeight: 600 }}>฿{Number(summary.selectedPastDebt || 0).toLocaleString()}</span>
                                    </div>
                                    {summary.currentRoundPrize > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                                            <span>{isUpstream ? 'หักลบยอดถูกรางวัลคืนงวดนี้:' : 'หักลบเงินรางวัลงวดนี้:'}</span>
                                            <span style={{ color: 'var(--color-primary, #facc15)', fontWeight: 600 }}>
                                                -฿{Number(summary.currentRoundPrize).toLocaleString()}
                                            </span>
                                        </div>
                                    )}
                                </>
                            )}

                            {mode === 'combine_all' && (
                                <>
                                    {summary.currentRoundPrize > 0 ? (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8' }}>
                                            <span>{isUpstream ? 'ยอดถูกรางวัลงวดปัจจุบัน (คืน):' : 'ยอดงวดปัจจุบัน (เจ้ามือจ่าย):'}</span>
                                            <span style={{ color: '#22c55e', fontWeight: 600 }}>-฿{Number(summary.currentRoundPrize).toLocaleString()}</span>
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8' }}>
                                            <span>{isUpstream ? 'ยอดตีออกค้างงวดปัจจุบัน:' : 'ยอดค้างงวดปัจจุบัน:'}</span>
                                            <span style={{ fontWeight: 600 }}>฿{Number(summary.currentRoundDebt || 0).toLocaleString()}</span>
                                        </div>
                                    )}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                                        <span>{isUpstream ? 'รวมยอดค้างเก่าที่เลือก:' : 'รวมหนี้เก่าที่เลือก:'}</span>
                                        <span style={{ fontWeight: 600 }}>฿{Number(summary.selectedPastDebt || 0).toLocaleString()}</span>
                                    </div>
                                </>
                            )}

                            <div style={{ borderTop: '1px dashed rgba(255,255,255,0.1)', marginTop: '0.4rem', paddingTop: '0.4rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                    {isUpstream ? (
                                        <>
                                            {summary.direction === 'dealer_to_upstream' && '🔴 เราต้องโอนให้เจ้ามือ:'}
                                            {summary.direction === 'upstream_to_dealer' && '🟢 เจ้ามือต้องโอนคืนให้เรา:'}
                                            {summary.direction === 'even' && '⚪ ยอดหักล้างพอดี (ไม่ต้องโอน):'}
                                        </>
                                    ) : (
                                        <>
                                            {summary.direction === 'member_to_dealer' && '🟢 สมาชิกต้องโอนชำระ:'}
                                            {summary.direction === 'dealer_to_member' && '🔴 เจ้ามือต้องโอนคืนสมาชิก:'}
                                            {summary.direction === 'even' && '⚪ ยอดหักล้างพอดี (ไม่ต้องโอน):'}
                                        </>
                                    )}
                                </span>
                                <span style={{
                                    fontSize: '1.15rem',
                                    fontWeight: 800,
                                    color: summary.direction === 'even' ? '#f8fafc' : '#facc15'
                                }}>
                                    ฿{Number(summary.netAmount).toLocaleString()}
                                </span>
                            </div>
                        </div>

                        {/* Payment Date input */}
                        <div className="notice-bank-field">
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: '#94a3b8' }}>
                                <FiCalendar /> วันที่ชำระ
                            </label>
                            <input
                                type="date"
                                value={noticeDate}
                                onChange={e => setNoticeDate(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.38rem 0.55rem',
                                    fontSize: '0.85rem',
                                    background: 'rgba(0, 0, 0, 0.3)',
                                    border: '1px solid rgba(255, 255, 255, 0.15)',
                                    borderRadius: '6px',
                                    color: '#f8fafc'
                                }}
                            />
                        </div>

                        {/* Recipient Bank Account Dropdown */}
                        <div className="notice-bank-field">
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: '#94a3b8' }}>
                                <FiCreditCard />
                                {isUpstream ? (
                                    summary.direction === 'dealer_to_upstream'
                                        ? 'บัญชีรับโอนเงิน (บัญชีเจ้ามือตีออก)'
                                        : summary.direction === 'upstream_to_dealer'
                                        ? 'บัญชีรับโอนเงิน (บัญชีของเรา)'
                                        : 'บัญชีรับโอนเงิน'
                                ) : (
                                    'บัญชีรับโอนเงิน'
                                )}
                            </label>
                            {recipientAccounts.length > 0 ? (
                                <>
                                    <select
                                        className="notice-bank-input"
                                        value={selectedBankId}
                                        onChange={e => handleSelectBankAccount(e.target.value)}
                                        disabled={loadingBank}
                                        style={{ cursor: 'pointer' }}
                                    >
                                        {recipientAccounts.map(acc => (
                                            <option key={acc.id} value={acc.id} style={{ background: '#0f172a', color: '#f8fafc' }}>
                                                {formatBankAccountLabel(acc)}{acc.is_default ? ' ★' : ''}
                                            </option>
                                        ))}
                                        <option value="__custom__" style={{ background: '#0f172a', color: '#94a3b8' }}>
                                            -- ระบุบัญชีอื่นเอง --
                                        </option>
                                    </select>
                                    {selectedBankId === '__custom__' && (
                                        <input
                                            type="text"
                                            className="notice-bank-input"
                                            value={bankAccountText}
                                            onChange={e => setBankAccountText(e.target.value)}
                                            placeholder="เช่น ธนาคารไทยพาณิชย์ 9972081291 (ชื่อบัญชี)"
                                            style={{ marginTop: '0.35rem' }}
                                        />
                                    )}
                                </>
                            ) : (
                                <input
                                    type="text"
                                    className="notice-bank-input"
                                    value={bankAccountText}
                                    onChange={e => {
                                        isUserBankChanged.current = true
                                        setBankAccountText(e.target.value)
                                    }}
                                    placeholder={loadingBank ? 'กำลังโหลดบัญชี...' : 'เช่น ไทยพาณิชย์ 9972081291'}
                                />
                            )}
                        </div>

                        {/* LINE Status Fallback (แสดงเฉพาะเมื่อยังไม่ได้ผูก LINE UID) */}
                        {!effectiveLineUserId && !loadingProfile && (
                            <div style={{
                                background: 'rgba(239, 68, 68, 0.1)',
                                border: '1px solid rgba(239, 68, 68, 0.25)',
                                borderRadius: '6px',
                                padding: '0.5rem 0.75rem',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                fontSize: '0.8rem',
                                color: '#fca5a5'
                            }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                    <FiAlertCircle size={15} /> {isUpstream ? 'เจ้ามือยังไม่ได้ผูก LINE UID' : 'สมาชิกยังไม่ได้ผูก LINE UID'}
                                </span>
                                <span style={{ fontSize: '0.75rem', color: '#cbd5e1' }}>
                                    (ใช้ปุ่มคัดลอกข้อความเพื่อส่งเอง)
                                </span>
                            </div>
                        )}

                        {/* Error Alert (เช่น โควตา Push Message หมด หรือ LINE API ปฏิเสธ) */}
                        {sendError && (
                            <div style={{
                                background: 'rgba(239, 68, 68, 0.12)',
                                border: '1px solid rgba(239, 68, 68, 0.3)',
                                borderRadius: '6px',
                                padding: '0.6rem 0.85rem',
                                fontSize: '0.82rem',
                                color: '#fca5a5',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.35rem'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                                    <FiAlertCircle size={16} color="#ef4444" />
                                    <span>ส่งข้อความไม่สำเร็จ</span>
                                </div>
                                <div style={{ fontSize: '0.78rem', color: '#fecaca', lineHeight: 1.4 }}>
                                    {sendError}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '0.15rem' }}>
                                    💡 กดปุ่ม <strong>"คัดลอกข้อความ"</strong> ด้านล่างเพื่อนำไปส่งให้{isUpstream ? 'เจ้ามือ' : 'สมาชิก'}ในแชทได้ทันที
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="modal-footer">
                        <button
                            type="button"
                            className="btn-notice-cancel"
                            onClick={() => !sending && onClose()}
                        >
                            ยกเลิก
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <button
                                type="button"
                                className="btn-notice-copy"
                                onClick={handleCopyNotice}
                                title="คัดลอกข้อความเพื่อนำไปส่งเองใน LINE"
                            >
                                {copied ? <FiCheckCircle color="#22c55e" size={15} /> : <FiCopy size={15} />}
                                {copied ? 'คัดลอกแล้ว' : 'คัดลอกข้อความ'}
                            </button>
                            <button
                                type="submit"
                                className="btn-notice-send"
                                disabled={sending || !effectiveLineUserId}
                                title={!effectiveLineUserId ? `${isUpstream ? 'เจ้ามือ' : 'สมาชิก'}ยังไม่ได้ผูก LINE UID` : `ส่งข้อความเข้า LINE ${isUpstream ? 'เจ้ามือ' : 'สมาชิก'}ผ่านบอท`}
                            >
                                <FiSend size={15} />
                                {sending ? 'กำลังส่ง...' : 'ส่งใบแจ้งชำระ'}
                            </button>
                        </div>
                    </div>
                </form>
            </div>
        </div>,
        document.body
    )
}
