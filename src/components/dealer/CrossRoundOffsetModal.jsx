import React, { useState, useMemo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { FiZap, FiX, FiCheck, FiCalendar, FiDollarSign, FiFileText, FiClock, FiHash, FiCreditCard } from 'react-icons/fi'
import {
    calculateCrossRoundPaymentSummary,
    allocateSettlementPaymentsByMode,
    getRoundCloseDate,
    formatThaiDate
} from '../../utils/crossRoundOffsetCalculator'
import { supabase } from '../../lib/supabase'
import {
    calculatePaymentNoticeSummary,
    fetchSettlementBankAccountLists,
    formatBankAccountCompactLabel,
    buildSettlementDefaultNote,
    THAI_BANKS,
    matchBankOption
} from '../../utils/paymentNoticeHelper'
import './CrossRoundOffsetModal.css'

export default function CrossRoundOffsetModal({
    isOpen,
    onClose,
    onConfirmOffset,
    currentRound,
    member,
    dealerId,
    cachedDealerBanks = [],
    pastUnpaidRounds = [],
    currentBalance = 0,
    currentWinnings = 0,
    availableWinnings,
    isUpstream = false,
    upstreamDealerName = null
}) {
    if (!isOpen || typeof document === 'undefined') return null

    // Sort past unpaid rounds descending (most recent past round on top, down to oldest)
    const sortedPastRounds = useMemo(() => {
        return [...pastUnpaidRounds].sort((a, b) => {
            const dateA = a.roundDate || getRoundCloseDate(a) || a.round_date || ''
            const dateB = b.roundDate || getRoundCloseDate(b) || b.round_date || ''
            return dateB.localeCompare(dateA)
        })
    }, [pastUnpaidRounds])

    const hasPastRounds = sortedPastRounds.length > 0
    const effectiveAvailableWinnings = (availableWinnings !== undefined && availableWinnings !== null)
        ? availableWinnings
        : currentWinnings
    const prizeToOffset = Math.max(0, Number(effectiveAvailableWinnings) || 0)
    const hasPrizeToPay = prizeToOffset > 0
    const curBal = Number(currentBalance || 0)

    // 4 Modes: 'current_debt' | 'current_prize' | 'offset_prize_past_debt' | 'combine_all'
    // Default to 'offset_prize_past_debt' when prizes exist, or 'combine_all' when pure debt
    const [mode, setMode] = useState(() => {
        if (hasPastRounds) {
            return (prizeToOffset > 0 || sortedPastRounds.some(r => (r.netWinnings || 0) > 0)) ? 'offset_prize_past_debt' : 'combine_all'
        }
        if (curBal > 0) return 'current_debt'
        if (hasPrizeToPay) return 'current_prize'
        return 'current_debt'
    })

    // Sync mode if member has no past unpaid rounds or current mode is disabled
    useEffect(() => {
        if (!hasPastRounds && (mode === 'offset_prize_past_debt' || mode === 'combine_all')) {
            setMode(curBal > 0 ? 'current_debt' : (hasPrizeToPay ? 'current_prize' : 'current_debt'))
        } else if (mode === 'current_prize' && !hasPrizeToPay) {
            setMode(hasPastRounds ? ((prizeToOffset > 0 || sortedPastRounds.some(r => (r.netWinnings || 0) > 0)) ? 'offset_prize_past_debt' : 'combine_all') : 'current_debt')
        }
    }, [hasPastRounds, curBal, hasPrizeToPay, mode, prizeToOffset, sortedPastRounds])

    // Default select all past unpaid rounds
    const [selectedRoundIds, setSelectedRoundIds] = useState(() =>
        sortedPastRounds.map(r => r.roundId)
    )
    const getTodayBangkok = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
    const getCurrentTimeBangkok = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })
    const roundCloseDate = useMemo(() => {
        return getRoundCloseDate(currentRound) || getTodayBangkok()
    }, [currentRound])

    const dateInputRef = useRef(null)
    const timeInputRef = useRef(null)
    const modeCardRefs = useRef({})

    const enabledModes = useMemo(() => {
        return ['current_debt', 'current_prize', 'offset_prize_past_debt', 'combine_all', 'other_discount'].filter(m => {
            if (m === 'current_debt') return true
            if (m === 'current_prize') return hasPrizeToPay
            if (m === 'offset_prize_past_debt') return hasPastRounds
            if (m === 'combine_all') return hasPastRounds
            if (m === 'other_discount') return true
            return false
        })
    }, [hasPrizeToPay, hasPastRounds])

    // Auto-focus active mode card when modal opens
    useEffect(() => {
        const timer = setTimeout(() => {
            if (modeCardRefs.current[mode]) {
                modeCardRefs.current[mode]?.focus()
            }
        }, 60)
        return () => clearTimeout(timer)
    }, [])

    const handleModeCardKeyDown = (e, cardMode) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault()
            const currentIdx = enabledModes.indexOf(cardMode)
            if (currentIdx !== -1 && enabledModes.length > 0) {
                const nextMode = enabledModes[(currentIdx + 1) % enabledModes.length]
                handleModeChange(nextMode)
                modeCardRefs.current[nextMode]?.focus()
            }
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault()
            const currentIdx = enabledModes.indexOf(cardMode)
            if (currentIdx !== -1 && enabledModes.length > 0) {
                const prevMode = enabledModes[(currentIdx - 1 + enabledModes.length) % enabledModes.length]
                handleModeChange(prevMode)
                modeCardRefs.current[prevMode]?.focus()
            }
        } else if (e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault()
            handleModeChange(cardMode)
        }
    }

    const [customSlipAmount, setCustomSlipAmount] = useState('')
    const [paidAt, setPaidAt] = useState(() => roundCloseDate)
    const [paidTime, setPaidTime] = useState('')
    const [referenceDoc, setReferenceDoc] = useState('')
    // Sender & receiver bank selection (stores account id prefixed with "acc:" or plain bank name for sender)
    const [selectedSenderValue, setSelectedSenderValue] = useState('')
    const [selectedReceiverId, setSelectedReceiverId] = useState('')
    const isUserSenderBankSelected = useRef(false)
    const isUserReceiverBankSelected = useRef(false)
    const [customNotes, setCustomNotes] = useState('')
    const [saving, setSaving] = useState(false)
    const [errorMsg, setErrorMsg] = useState(null)

    // Sync paidAt if round date changes
    useEffect(() => {
        if (roundCloseDate) {
            setPaidAt(roundCloseDate)
        }
    }, [roundCloseDate])

    const effectiveDealerId = dealerId || member?.dealer_id || currentRound?.dealer_id || null
    const effectiveMemberUserId = member?.user_id || member?.id || member?.userId || null
    const roundLotteryType = currentRound?.lottery_type || null

    const [dealerAccounts, setDealerAccounts] = useState(() => (
        (cachedDealerBanks || []).filter(b => b && (b.bank_account || b.bank_name))
    ))
    const [defaultDealerAccount, setDefaultDealerAccount] = useState(() => {
        if (!cachedDealerBanks || cachedDealerBanks.length === 0) return null
        if (member?.assigned_bank_account_id) {
            const assigned = cachedDealerBanks.find(b => b.id === member.assigned_bank_account_id)
            if (assigned) return assigned
        }
        return cachedDealerBanks.find(b => b.is_default) || cachedDealerBanks[0] || null
    })
    const [counterpartyAccounts, setCounterpartyAccounts] = useState(() => (
        member?.member_bank ? [member.member_bank] : []
    ))
    const [defaultCounterpartyAccount, setDefaultCounterpartyAccount] = useState(() => member?.member_bank || null)

    const masterCheckboxRef = useRef(null)

    // Reset selection if pastUnpaidRounds change
    useEffect(() => {
        setSelectedRoundIds(sortedPastRounds.map(r => r.roundId))
    }, [sortedPastRounds])

    // Set indeterminate status on master checkbox
    const isAllSelected = sortedPastRounds.length > 0 && selectedRoundIds.length === sortedPastRounds.length
    const isIndeterminate = selectedRoundIds.length > 0 && selectedRoundIds.length < sortedPastRounds.length

    useEffect(() => {
        if (masterCheckboxRef.current) {
            masterCheckboxRef.current.indeterminate = isIndeterminate
        }
    }, [isIndeterminate])

    // Keyboard escape listener
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && !saving) {
                onClose()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [saving, onClose])

    // Calculate selected past debt and prize credits
    const selectedPastRounds = useMemo(() => {
        return sortedPastRounds.filter(r => selectedRoundIds.includes(r.roundId))
    }, [sortedPastRounds, selectedRoundIds])

    const pastDebtsTotal = useMemo(() => {
        return selectedPastRounds
            .filter(r => Number(r.debt || 0) > 0)
            .reduce((sum, r) => sum + Number(r.debt || 0), 0)
    }, [selectedPastRounds])

    const pastPrizesTotal = useMemo(() => {
        return selectedPastRounds
            .filter(r => Number(r.debt || 0) < 0)
            .reduce((sum, r) => sum + Math.abs(Number(r.debt || 0)), 0)
    }, [selectedPastRounds])

    // Summary calculation for the 4 modes
    const summary = useMemo(() => {
        return calculateCrossRoundPaymentSummary({
            mode,
            currentBalance: curBal,
            currentWinnings,
            availableWinnings,
            selectedPastRounds,
            isUpstream
        })
    }, [mode, curBal, currentWinnings, availableWinnings, selectedPastRounds, isUpstream])

    // Preload bank account lists & per-lottery defaults for both dealer and counterparty
    useEffect(() => {
        let isMounted = true
        async function loadBanks() {
            try {
                const lists = await fetchSettlementBankAccountLists({
                    dealerId: effectiveDealerId,
                    memberUserId: effectiveMemberUserId,
                    supabase,
                    cachedDealerBanks,
                    lotteryType: roundLotteryType,
                    assignedBankAccountId: member?.assigned_bank_account_id || null,
                    assignedBankAccountsByType: member?.assigned_bank_accounts_by_type || null,
                    memberBankAccountId: member?.member_bank_account_id || null,
                    memberBankAccountsByType: member?.member_bank_accounts_by_type || null,
                    isUpstream,
                    upstreamDealerId: member?.upstream_dealer_id || null,
                    upstreamDealerName: upstreamDealerName || member?.target_dealer_name || member?.upstream_dealer_name || member?.dealerName || null,
                    connectionId: member?.connection_id || null
                })
                if (isMounted) {
                    setDealerAccounts(lists.dealerAccounts)
                    setDefaultDealerAccount(lists.defaultDealerAccount)
                    setCounterpartyAccounts(lists.counterpartyAccounts)
                    setDefaultCounterpartyAccount(lists.defaultCounterpartyAccount)
                }
            } catch (err) {
                console.error('Error preloading bank accounts in CrossRoundOffsetModal:', err)
            }
        }
        loadBanks()
        return () => {
            isMounted = false
        }
    }, [
        effectiveDealerId,
        effectiveMemberUserId,
        roundLotteryType,
        isUpstream,
        member?.assigned_bank_account_id,
        member?.assigned_bank_accounts_by_type,
        member?.member_bank_account_id,
        member?.member_bank_accounts_by_type,
        member?.upstream_dealer_id,
        member?.connection_id,
        upstreamDealerName,
        cachedDealerBanks
    ])

    // Determine sender & receiver account lists based on payment direction
    const isDealerPaying = summary.direction === 'dealer_to_member' || summary.direction === 'dealer_to_upstream'
    const isCounterpartyPaying = summary.direction === 'member_to_dealer' || summary.direction === 'upstream_to_dealer'

    const senderAccounts = useMemo(() => {
        if (isDealerPaying) return dealerAccounts
        if (isCounterpartyPaying) return counterpartyAccounts
        return []
    }, [isDealerPaying, isCounterpartyPaying, dealerAccounts, counterpartyAccounts])

    const defaultSenderAccount = useMemo(() => {
        if (isDealerPaying) return defaultDealerAccount
        if (isCounterpartyPaying) return defaultCounterpartyAccount
        return null
    }, [isDealerPaying, isCounterpartyPaying, defaultDealerAccount, defaultCounterpartyAccount])

    const receiverAccounts = useMemo(() => {
        if (isDealerPaying) return counterpartyAccounts
        if (isCounterpartyPaying) return dealerAccounts
        return []
    }, [isDealerPaying, isCounterpartyPaying, dealerAccounts, counterpartyAccounts])

    const defaultReceiverAccount = useMemo(() => {
        if (isDealerPaying) return defaultCounterpartyAccount
        if (isCounterpartyPaying) return defaultDealerAccount
        return null
    }, [isDealerPaying, isCounterpartyPaying, defaultDealerAccount, defaultCounterpartyAccount])

    // Sync default sender bank when direction or loaded accounts change
    useEffect(() => {
        if (isUserSenderBankSelected.current) return
        if (summary.direction === 'even') {
            setSelectedSenderValue('')
            return
        }
        if (defaultSenderAccount?.id) {
            setSelectedSenderValue(`acc:${defaultSenderAccount.id}`)
        } else if (defaultSenderAccount?.bank_name) {
            setSelectedSenderValue(matchBankOption(defaultSenderAccount.bank_name, THAI_BANKS))
        } else {
            setSelectedSenderValue('')
        }
    }, [summary.direction, defaultSenderAccount])

    // Sync default receiver bank when direction or loaded accounts change
    useEffect(() => {
        if (isUserReceiverBankSelected.current) return
        if (summary.direction === 'even') {
            setSelectedReceiverId('')
            return
        }
        if (defaultReceiverAccount?.id) {
            setSelectedReceiverId(defaultReceiverAccount.id)
        } else {
            setSelectedReceiverId('')
        }
    }, [summary.direction, defaultReceiverAccount])

    const selectedSenderAccountObj = useMemo(() => {
        if (!selectedSenderValue || !selectedSenderValue.startsWith('acc:')) return null
        const accId = selectedSenderValue.slice(4)
        return senderAccounts.find(b => b.id === accId) || null
    }, [selectedSenderValue, senderAccounts])

    const selectedReceiverAccountObj = useMemo(() => {
        if (!selectedReceiverId) return null
        return receiverAccounts.find(b => b.id === selectedReceiverId) || null
    }, [selectedReceiverId, receiverAccounts])

    const activeSlipAmount = customSlipAmount !== '' ? Number(customSlipAmount) : summary.suggestedSlipAmount

    const handleModeChange = (newMode) => {
        if (newMode === mode) return
        if (newMode === 'current_prize' && !hasPrizeToPay) return
        if ((newMode === 'offset_prize_past_debt' || newMode === 'combine_all') && !hasPastRounds) return
        setMode(newMode)
        setCustomSlipAmount('') // reset custom amount so it defaults to the new mode's suggested amount
        isUserSenderBankSelected.current = false
        isUserReceiverBankSelected.current = false
    }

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

    const needsPastRounds = mode === 'offset_prize_past_debt' || mode === 'combine_all'

    const isDiscountMode = mode === 'other_discount'

    // Check if the total amount to transfer/settle is 0
    const isAmountZero = (() => {
        if (mode === 'other_discount') {
            return activeSlipAmount <= 0
        }
        if (mode === 'current_debt') {
            return activeSlipAmount <= 0
        }
        if (mode === 'current_prize') {
            return activeSlipAmount <= 0
        }
        if (mode === 'offset_prize_past_debt') {
            const hasPrizeToOffset = prizeToOffset > 0 && selectedPastRounds.length > 0
            const hasPastPrizeCredit = pastPrizesTotal > 0 && selectedPastRounds.length > 0
            return activeSlipAmount <= 0 && !hasPrizeToOffset && !hasPastPrizeCredit
        }
        if (mode === 'combine_all') {
            return activeSlipAmount <= 0 && pastPrizesTotal <= 0
        }
        return activeSlipAmount <= 0
    })()

    const isSubmitDisabled = saving || (needsPastRounds && selectedPastRounds.length === 0) || isAmountZero

    const handleFormKeyDown = (e) => {
        if (e.key === 'Enter') {
            const active = document.activeElement
            // Do not submit if user is currently focusing a cancel/close button
            if (active && (
                active.classList.contains('modal-close') ||
                active.classList.contains('btn-secondary') ||
                active.title === 'ปิด' ||
                active.textContent?.trim() === 'ยกเลิก'
            )) {
                return
            }
            if (isSubmitDisabled) {
                e.preventDefault()
                return
            }
            e.preventDefault()
            handleSubmit(e)
        }
    }

    const handleSubmit = async (e) => {
        e.preventDefault()
        if (isSubmitDisabled) return
        setErrorMsg(null)

        const targetUpstreamName = upstreamDealerName || member?.name || member?.user_name || member?.dealerName
        const effectiveDealerId = dealerId || member?.dealer_id || currentRound?.dealer_id || null
        const effectiveMemberUserId = member?.user_id || member?.id || member?.userId || null

        const effectiveSenderBankText = isDiscountMode
            ? ''
            : (selectedSenderAccountObj
                ? [
                    selectedSenderAccountObj.bank_name ? String(selectedSenderAccountObj.bank_name).replace(/^ธนาคาร\s*/, '').trim() : '',
                    selectedSenderAccountObj.bank_account ? String(selectedSenderAccountObj.bank_account).trim() : ''
                ].filter(Boolean).join(' ')
                : (selectedSenderValue && !selectedSenderValue.startsWith('acc:') ? selectedSenderValue : ''))

        const receiverNote = (!isDiscountMode && selectedReceiverAccountObj)
            ? buildSettlementDefaultNote(selectedReceiverAccountObj)
            : ''
        const combinedNotes = [receiverNote, customNotes.trim()].filter(Boolean).join(' ')

        const allocations = allocateSettlementPaymentsByMode({
            mode,
            selectedPastRounds,
            currentBalance: curBal,
            currentWinnings,
            availableWinnings,
            actualSlipAmount: activeSlipAmount,
            paidAt,
            paidTime,
            referenceDoc,
            currentRound,
            memberUserId: effectiveMemberUserId,
            dealerId: effectiveDealerId,
            isUpstream,
            upstreamDealerName: targetUpstreamName,
            upstreamDealerId: member?.upstream_dealer_id || null,
            customNotes: combinedNotes,
            senderBank: effectiveSenderBankText
        })

        setSaving(true)
        try {
            await onConfirmOffset(allocations)
            onClose()
        } catch (err) {
            console.error('Error confirming settlement payment:', err)
            setErrorMsg(err?.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล กรุณาลองใหม่อีกครั้ง')
        } finally {
            setSaving(false)
        }
    }

    const targetDisplayName =
        member?.profiles?.full_name ||
        member?.profiles?.line_display_name ||
        member?.profiles?.email ||
        member?.name ||
        member?.user_name ||
        member?.dealerName ||
        (isUpstream ? 'เจ้ามือรับตีออก' : 'สมาชิก')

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
            onClick={() => !saving && onClose()}
        >
            <div className={`cross-round-modal mode-${mode}`} onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3>
                        <FiZap color="#facc15" /> บันทึกชำระเงิน
                    </h3>
                    <button
                        type="button"
                        className="modal-close"
                        onClick={() => !saving && onClose()}
                        title="ปิด"
                    >
                        <FiX size={18} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                    <div className="modal-body">
                        {/* Target Info & Prize Available */}
                        <div className="cross-round-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                            <div>
                                <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>{isUpstream ? 'เจ้ามือรับตีออก: ' : 'สมาชิก: '}</span>
                                <strong>{targetDisplayName}</strong>
                            </div>
                            <div>
                                <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>{isUpstream ? 'ยอดถูกที่นำมาหักล้าง: ' : 'รางวัลงวดนี้ที่นำมาหักล้าง: '}</span>
                                <strong style={{ color: 'var(--color-primary, #facc15)', fontSize: '0.9rem' }}>฿{Number(prizeToOffset).toLocaleString()}</strong>
                            </div>
                        </div>

                        {/* 4 Settlement Modes Selection Grid */}
                        <div className="cross-round-box">
                            <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: '0.35rem' }}>
                                รูปแบบการชำระเงิน
                            </label>
                            <div className="cross-round-modes-grid" role="radiogroup" aria-label="รูปแบบการชำระเงิน">
                                <div
                                    ref={el => modeCardRefs.current['current_debt'] = el}
                                    role="radio"
                                    aria-checked={mode === 'current_debt'}
                                    tabIndex={0}
                                    className={`cross-round-mode-card ${mode === 'current_debt' ? 'active' : ''}`}
                                    onClick={() => handleModeChange('current_debt')}
                                    onKeyDown={(e) => handleModeCardKeyDown(e, 'current_debt')}
                                >
                                    <input
                                        type="checkbox"
                                        className="cross-round-mode-checkbox"
                                        checked={mode === 'current_debt'}
                                        tabIndex={-1}
                                        onChange={() => handleModeChange('current_debt')}
                                    />
                                    <span>จ่ายหนี้งวดนี้</span>
                                </div>
                                <div
                                    ref={el => modeCardRefs.current['current_prize'] = el}
                                    role="radio"
                                    aria-checked={mode === 'current_prize'}
                                    aria-disabled={!hasPrizeToPay}
                                    tabIndex={hasPrizeToPay ? 0 : -1}
                                    className={`cross-round-mode-card ${mode === 'current_prize' ? 'active' : ''} ${!hasPrizeToPay ? 'disabled' : ''}`}
                                    onClick={() => hasPrizeToPay && handleModeChange('current_prize')}
                                    onKeyDown={(e) => hasPrizeToPay && handleModeCardKeyDown(e, 'current_prize')}
                                    style={!hasPrizeToPay ? { opacity: 0.4, cursor: 'not-allowed' } : {}}
                                    title={!hasPrizeToPay ? (isUpstream ? 'ไม่มีเงินรางวัลค้างรับในงวดนี้' : 'ไม่มีเงินรางวัลค้างจ่ายในงวดนี้') : ''}
                                >
                                    <input
                                        type="checkbox"
                                        className="cross-round-mode-checkbox"
                                        checked={mode === 'current_prize'}
                                        disabled={!hasPrizeToPay}
                                        tabIndex={-1}
                                        onChange={() => hasPrizeToPay && handleModeChange('current_prize')}
                                    />
                                    <span>{isUpstream ? 'รับคืนรางวัลงวดนี้' : 'รางวัลงวดนี้'}</span>
                                </div>
                                <div
                                    ref={el => modeCardRefs.current['offset_prize_past_debt'] = el}
                                    role="radio"
                                    aria-checked={mode === 'offset_prize_past_debt'}
                                    aria-disabled={!hasPastRounds}
                                    tabIndex={hasPastRounds ? 0 : -1}
                                    className={`cross-round-mode-card ${mode === 'offset_prize_past_debt' ? 'active' : ''} ${!hasPastRounds ? 'disabled' : ''}`}
                                    onClick={() => hasPastRounds && handleModeChange('offset_prize_past_debt')}
                                    onKeyDown={(e) => hasPastRounds && handleModeCardKeyDown(e, 'offset_prize_past_debt')}
                                    style={!hasPastRounds ? { opacity: 0.4, cursor: 'not-allowed' } : {}}
                                    title={!hasPastRounds ? (isUpstream ? 'ไม่มีรายการคงค้างงวดเก่า' : 'ไม่มีรายการหนี้งวดเก่า') : ''}
                                >
                                    <input
                                        type="checkbox"
                                        className="cross-round-mode-checkbox"
                                        checked={mode === 'offset_prize_past_debt'}
                                        disabled={!hasPastRounds}
                                        tabIndex={-1}
                                        onChange={() => hasPastRounds && handleModeChange('offset_prize_past_debt')}
                                    />
                                    <span>หักลบรางวัลกับหนี้เก่า</span>
                                </div>
                                <div
                                    ref={el => modeCardRefs.current['combine_all'] = el}
                                    role="radio"
                                    aria-checked={mode === 'combine_all'}
                                    aria-disabled={!hasPastRounds}
                                    tabIndex={hasPastRounds ? 0 : -1}
                                    className={`cross-round-mode-card ${mode === 'combine_all' ? 'active' : ''} ${!hasPastRounds ? 'disabled' : ''}`}
                                    onClick={() => hasPastRounds && handleModeChange('combine_all')}
                                    onKeyDown={(e) => hasPastRounds && handleModeCardKeyDown(e, 'combine_all')}
                                    style={!hasPastRounds ? { opacity: 0.4, cursor: 'not-allowed' } : {}}
                                    title={!hasPastRounds ? (isUpstream ? 'ไม่มีรายการคงค้างงวดเก่า' : 'ไม่มีรายการหนี้งวดเก่า') : ''}
                                >
                                    <input
                                        type="checkbox"
                                        className="cross-round-mode-checkbox"
                                        checked={mode === 'combine_all'}
                                        disabled={!hasPastRounds}
                                        tabIndex={-1}
                                        onChange={() => hasPastRounds && handleModeChange('combine_all')}
                                    />
                                    <span>หักลบหนี้ทั้งหมด</span>
                                </div>
                                <div
                                    ref={el => modeCardRefs.current['other_discount'] = el}
                                    role="radio"
                                    aria-checked={mode === 'other_discount'}
                                    tabIndex={0}
                                    className={`cross-round-mode-card ${mode === 'other_discount' ? 'active' : ''}`}
                                    onClick={() => handleModeChange('other_discount')}
                                    onKeyDown={(e) => handleModeCardKeyDown(e, 'other_discount')}
                                    title="บันทึกส่วนลดอื่นเพิ่มเติมให้สมาชิก"
                                >
                                    <input
                                        type="checkbox"
                                        className="cross-round-mode-checkbox"
                                        checked={mode === 'other_discount'}
                                        tabIndex={-1}
                                        onChange={() => handleModeChange('other_discount')}
                                    />
                                    <span>ส่วนลดอื่น</span>
                                </div>
                            </div>
                            <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '0.4rem', fontStyle: 'italic' }}>
                                {mode === 'current_debt' && 'ℹ️ บันทึกชำระเฉพาะยอดคงค้างของงวดปัจจุบันเท่านั้น (ไม่รวมยอดงวดเก่า)'}
                                {mode === 'current_prize' && (isUpstream ? 'ℹ️ บันทึกรับเฉพาะเงินถูกรางวัลของงวดปัจจุบันเท่านั้น' : 'ℹ️ บันทึกจ่ายเฉพาะเงินถูกรางวัลของงวดปัจจุบันเท่านั้น')}
                                {mode === 'offset_prize_past_debt' && (isUpstream ? 'ℹ️ นำเงินรางวัลจากงวดนี้ไปหักลบกับยอดคงค้างงวดก่อนหน้าที่เลือก' : 'ℹ️ นำเงินรางวัลจากงวดนี้ไปหักลบกับหนี้งวดก่อนหน้าที่เลือก')}
                                {mode === 'combine_all' && (isUpstream ? 'ℹ️ รวมยอดคงค้างงวดนี้และงวดก่อนหน้าเข้าด้วยกันเพื่อเคลียร์ทั้งหมด' : 'ℹ️ รวมยอดคงค้างงวดนี้และหนี้งวดก่อนหน้าเข้าด้วยกันเพื่อเคลียร์ทั้งหมด')}
                                {mode === 'other_discount' && (isUpstream ? 'ℹ️ บันทึกส่วนลดอื่นเพิ่มเติม เพื่อหักลดยอดคงค้างของงวดปัจจุบัน' : 'ℹ️ บันทึกส่วนลดอื่นเพิ่มเติมให้สมาชิก เพื่อหักลดยอดคงค้างของงวดปัจจุบัน')}
                            </div>
                        </div>

                        {/* Past Rounds Selector (only when mode requires past rounds) */}
                        {needsPastRounds && (
                            <div className="cross-round-box">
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

                                <div className="past-rounds-list">
                                    {sortedPastRounds.map(r => {
                                        const isChecked = selectedRoundIds.includes(r.roundId)
                                        const roundDebtNum = Number(r.debt || 0)
                                        const isDebtPositive = roundDebtNum > 0
                                        const isDebtNegative = roundDebtNum < 0

                                        return (
                                            <div
                                                key={r.roundId}
                                                className={`past-round-row ${isChecked ? 'selected' : ''}`}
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
                                                        {isUpstream ? 'เจ้ามือค้างเรา' : 'ค้างจ่าย'} -฿{Math.abs(roundDebtNum).toLocaleString()}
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
                        )}

                        {/* Offset Calculation Box */}
                        <div className="cross-round-box" style={{ background: 'rgba(250, 204, 21, 0.05)', borderColor: 'rgba(250, 204, 21, 0.2)' }}>
                            {/* Mode 1: current_debt */}
                            {mode === 'current_debt' && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)' }}>
                                    <span>ยอดคงค้างงวดปัจจุบัน:</span>
                                    <span style={{ fontWeight: 600, color: curBal > 0 ? 'var(--color-warning, #f59e0b)' : 'inherit' }}>
                                        ฿{Math.abs(curBal).toLocaleString()}
                                    </span>
                                </div>
                            )}

                            {/* Mode 2: current_prize */}
                            {mode === 'current_prize' && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)' }}>
                                    <span>{isUpstream ? 'ยอดถูกรางวัลงวดนี้:' : 'เงินถูกรางวัลงวดนี้:'}</span>
                                    <span style={{ fontWeight: 600, color: 'var(--color-primary, #facc15)' }}>
                                        ฿{prizeToOffset.toLocaleString()}
                                    </span>
                                </div>
                            )}

                            {/* Mode 3: offset_prize_past_debt */}
                            {mode === 'offset_prize_past_debt' && (
                                <>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)' }}>
                                        <span>รวมหนี้เก่าที่เลือก:</span>
                                        <span style={{ fontWeight: 600 }}>฿{pastDebtsTotal.toLocaleString()}</span>
                                    </div>
                                    {pastPrizesTotal > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)', marginTop: '0.2rem' }}>
                                            <span>{isUpstream ? 'หักลบยอดถูกรางวัลงวดเก่า (เจ้ามือค้างเรา):' : 'หักลบยอดค้างจ่ายรางวัลเก่า (ให้สมาชิก):'}</span>
                                            <span style={{ color: 'var(--color-success, #22c55e)', fontWeight: 600 }}>-฿{pastPrizesTotal.toLocaleString()}</span>
                                        </div>
                                    )}
                                    {prizeToOffset > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)', marginTop: '0.2rem' }}>
                                            <span>{isUpstream ? 'หักลบยอดถูกรางวัลงวดนี้:' : 'หักลบเงินรางวัลงวดนี้:'}</span>
                                            <span style={{ color: 'var(--color-primary, #facc15)', fontWeight: 600 }}>-฿{prizeToOffset.toLocaleString()}</span>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Mode 4: combine_all */}
                            {mode === 'combine_all' && (
                                <>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)' }}>
                                        <span>ยอดคงค้างงวดปัจจุบัน:</span>
                                        <span style={{ fontWeight: 600, color: curBal > 0 ? '#ef4444' : curBal < 0 ? '#22c55e' : 'inherit' }}>
                                            {curBal > 0 ? `฿${curBal.toLocaleString()}` : curBal < 0 ? `-฿${Math.abs(curBal).toLocaleString()}` : '฿0'}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)', marginTop: '0.2rem' }}>
                                        <span>รวมหนี้เก่าที่เลือก:</span>
                                        <span style={{ fontWeight: 600 }}>฿{pastDebtsTotal.toLocaleString()}</span>
                                    </div>
                                    {pastPrizesTotal > 0 && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)', marginTop: '0.2rem' }}>
                                            <span>{isUpstream ? 'หักลบยอดถูกรางวัลงวดเก่า:' : 'หักลบยอดค้างจ่ายรางวัลเก่า:'}</span>
                                            <span style={{ color: 'var(--color-success, #22c55e)', fontWeight: 600 }}>-฿{pastPrizesTotal.toLocaleString()}</span>
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Mode 5: other_discount */}
                            {mode === 'other_discount' && (
                                <>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)' }}>
                                        <span>ยอดคงค้างงวดปัจจุบัน:</span>
                                        <span style={{ fontWeight: 600, color: curBal > 0 ? 'var(--color-warning, #f59e0b)' : 'inherit' }}>
                                            {curBal < 0 ? `-฿${Math.abs(curBal).toLocaleString()}` : `฿${curBal.toLocaleString()}`}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--color-text-muted, #94a3b8)', marginTop: '0.2rem' }}>
                                        <span>หักส่วนลดอื่น:</span>
                                        <span style={{ color: '#a78bfa', fontWeight: 600 }}>
                                            -฿{Math.max(0, Number(activeSlipAmount || 0)).toLocaleString()}
                                        </span>
                                    </div>
                                </>
                            )}

                            {/* Net difference and direction line */}
                            <div style={{ borderTop: '1px dashed rgba(255,255,255,0.1)', marginTop: '0.4rem', paddingTop: '0.4rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                {mode === 'other_discount' ? (
                                    <>
                                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                            🏷️ ยอดคงค้างหลังหักส่วนลด:
                                        </span>
                                        <span style={{
                                            fontSize: '1.1rem',
                                            fontWeight: 800,
                                            color: '#a78bfa'
                                        }}>
                                            {(() => {
                                                const afterDiscount = curBal - Math.max(0, Number(activeSlipAmount || 0))
                                                return afterDiscount < 0
                                                    ? `-฿${Math.abs(afterDiscount).toLocaleString()}`
                                                    : `฿${afterDiscount.toLocaleString()}`
                                            })()}
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                            {!isUpstream ? (
                                                <>
                                                    {summary.direction === 'member_to_dealer' && (mode === 'combine_all' ? '🟢 สมาชิกต้องโอนชำระรวม:' : '🟢 สมาชิกต้องโอนชำระ:')}
                                                    {summary.direction === 'dealer_to_member' && (mode === 'current_prize' ? '🔴 เจ้ามือต้องโอนจ่ายรางวัลให้สมาชิก:' : mode === 'combine_all' ? '🔴 เจ้ามือต้องโอนคืนรวม:' : '🔴 เจ้ามือต้องโอนคืนสมาชิก:')}
                                                    {summary.direction === 'even' && '⚪ ยอดหักล้างกันพอดี (ไม่ต้องโอน):'}
                                                </>
                                            ) : (
                                                <>
                                                    {summary.direction === 'dealer_to_upstream' && (mode === 'combine_all' ? '🔴 เจ้ามือต้องโอนชำระรวม:' : '🔴 เจ้ามือต้องโอนชำระ:')}
                                                    {summary.direction === 'upstream_to_dealer' && (mode === 'current_prize' ? '🟢 เจ้ามือรับตีออกต้องโอนจ่ายคืน:' : mode === 'combine_all' ? '🟢 เจ้ามือรับตีออกต้องโอนจ่ายรวม:' : '🟢 เจ้ามือรับตีออกต้องโอนจ่าย:')}
                                                    {summary.direction === 'even' && '⚪ ยอดหักล้างกันพอดี (ไม่ต้องโอน):'}
                                                </>
                                            )}
                                        </span>
                                        <span style={{
                                            fontSize: '1.1rem',
                                            fontWeight: 800,
                                            color: summary.direction === 'even' ? '#f8fafc' : (summary.direction === 'dealer_to_member' && mode === 'current_prize') ? 'var(--color-danger, #ef4444)' : 'var(--color-warning, #f59e0b)'
                                        }}>
                                            ฿{summary.suggestedSlipAmount.toLocaleString()}
                                        </span>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Actual Slip Amount, Date & Time (3 columns) */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.5rem', alignItems: 'start' }}>
                            <div className="settlement-form-field">
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem' }}>
                                    <FiDollarSign /> {isDiscountMode ? 'จำนวนเงินส่วนลด' : 'จำนวนเงิน'}
                                </label>
                                <input
                                    type="number"
                                    className="settlement-input"
                                    min="0"
                                    step="any"
                                    placeholder={isDiscountMode ? 'ระบุยอดส่วนลด' : undefined}
                                    value={isDiscountMode ? customSlipAmount : (customSlipAmount !== '' ? customSlipAmount : summary.suggestedSlipAmount)}
                                    onChange={e => setCustomSlipAmount(e.target.value)}
                                    style={{
                                        width: '100%',
                                        height: '36px',
                                        padding: '0.38rem 0.55rem',
                                        fontSize: '0.85rem',
                                        background: 'rgba(0, 0, 0, 0.3)',
                                        border: '1px solid rgba(255, 255, 255, 0.15)',
                                        borderRadius: '6px',
                                        color: '#f8fafc',
                                        boxSizing: 'border-box'
                                    }}
                                />
                            </div>
                            <div className="settlement-form-field">
                                <label
                                    onClick={() => {
                                        try { dateInputRef.current?.showPicker?.() } catch {}
                                    }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.35rem',
                                        fontSize: '0.78rem',
                                        color: 'var(--color-text-muted, #94a3b8)',
                                        marginBottom: '0.2rem',
                                        cursor: 'pointer'
                                    }}
                                    title="คลิกเพื่อเปิดปฏิทินเลือกวันที่"
                                >
                                    <FiCalendar /> วันที่ชำระ
                                </label>
                                <div className="settlement-input-icon-wrapper">
                                    <input
                                        ref={dateInputRef}
                                        type="date"
                                        className="settlement-input-with-action"
                                        value={paidAt}
                                        onChange={e => setPaidAt(e.target.value)}
                                        onDoubleClick={() => {
                                            try { dateInputRef.current?.showPicker?.() } catch {}
                                        }}
                                        required
                                    />
                                    <button
                                        type="button"
                                        className={`btn-input-trailing-action ${paidAt === getTodayBangkok() ? 'active' : ''}`}
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            setPaidAt(getTodayBangkok())
                                        }}
                                        title="คลิกเพื่อตั้งเป็นวันที่ปัจจุบัน (วันนี้)"
                                    >
                                        <FiCalendar size={14} />
                                    </button>
                                </div>
                            </div>
                            <div className="settlement-form-field">
                                <label
                                    onClick={() => {
                                        try { timeInputRef.current?.showPicker?.() } catch {}
                                    }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '0.35rem',
                                        fontSize: '0.78rem',
                                        color: 'var(--color-text-muted, #94a3b8)',
                                        marginBottom: '0.2rem',
                                        cursor: 'pointer'
                                    }}
                                    title="คลิกเพื่อเปิดตัวเลือกเวลา"
                                >
                                    <FiClock /> เวลาโอน
                                </label>
                                <div className="settlement-input-icon-wrapper">
                                    <input
                                        ref={timeInputRef}
                                        type="time"
                                        className="settlement-input-with-action"
                                        value={paidTime}
                                        onChange={e => setPaidTime(e.target.value)}
                                        onDoubleClick={() => {
                                            try { timeInputRef.current?.showPicker?.() } catch {}
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className={`btn-input-trailing-action ${paidTime ? 'active' : ''}`}
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            setPaidTime(getCurrentTimeBangkok())
                                        }}
                                        title="คลิกเพื่อตั้งเป็นเวลาปัจจุบัน"
                                    >
                                        <FiClock size={14} />
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Sender & Receiver Bank Dropdowns (hidden for other_discount since no bank transfer occurs) */}
                        {!isDiscountMode && (
                            <>
                                {/* Sender Bank Dropdown (full width so bank name + account number are clearly visible) */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                        <FiCreditCard /> ธนาคารผู้โอน
                                    </label>
                                    <select
                                        className="settlement-select"
                                        value={selectedSenderValue}
                                        onChange={e => {
                                            isUserSenderBankSelected.current = true
                                            setSelectedSenderValue(e.target.value)
                                        }}
                                        style={{ height: '36px', boxSizing: 'border-box' }}
                                    >
                                        <option value="">-- เลือกบัญชีผู้โอน --</option>
                                        {senderAccounts.length > 0 && (
                                            <optgroup label="บัญชีที่บันทึกไว้">
                                                {senderAccounts.map(acc => (
                                                    <option key={acc.id} value={`acc:${acc.id}`}>
                                                        {formatBankAccountCompactLabel(acc)}{acc.is_default ? ' ★' : ''}
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                        <optgroup label="เลือกเฉพาะชื่อธนาคาร">
                                            {THAI_BANKS.map(bank => (
                                                <option key={bank} value={bank}>{bank}</option>
                                            ))}
                                        </optgroup>
                                    </select>
                                </div>

                                {/* Receiver Bank Dropdown */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                        <FiCreditCard /> บัญชีผู้รับโอน
                                    </label>
                                    <select
                                        className="settlement-select"
                                        value={selectedReceiverId}
                                        onChange={e => {
                                            isUserReceiverBankSelected.current = true
                                            setSelectedReceiverId(e.target.value)
                                        }}
                                        style={{ height: '36px', boxSizing: 'border-box' }}
                                    >
                                        <option value="">
                                            {receiverAccounts.length > 0 ? '-- เลือกบัญชีผู้รับโอน --' : '-- ยังไม่มีบัญชีที่บันทึกไว้ --'}
                                        </option>
                                        {receiverAccounts.map(acc => (
                                            <option key={acc.id} value={acc.id}>
                                                {formatBankAccountCompactLabel(acc)}{acc.is_default ? ' ★' : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </>
                        )}

                        {/* Reference Document */}
                        <div className="settlement-form-field">
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                <FiHash /> เอกสารอ้างอิง <span style={{ opacity: 0.7, fontSize: '0.72rem' }}>(ถ้ามี)</span>
                            </label>
                            <input
                                type="text"
                                className="settlement-input"
                                placeholder="เช่น เลขที่สลิป หรือ รหัสอ้างอิงการโอน"
                                value={referenceDoc}
                                onChange={e => setReferenceDoc(e.target.value)}
                                style={{
                                    width: '100%',
                                    height: '36px',
                                    padding: '0.38rem 0.55rem',
                                    fontSize: '0.85rem',
                                    background: 'rgba(0, 0, 0, 0.3)',
                                    border: '1px solid rgba(255, 255, 255, 0.15)',
                                    borderRadius: '6px',
                                    color: '#f8fafc',
                                    boxSizing: 'border-box'
                                }}
                            />
                        </div>

                        {/* Notes (always starts empty for user remarks) */}
                        <div className="settlement-form-field">
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem' }}>
                                <FiFileText /> หมายเหตุเพิ่มเติม (ระบุหรือไม่ก็ได้)
                            </label>
                            <input
                                type="text"
                                className="settlement-input"
                                placeholder="พิมพ์หมายเหตุเพิ่มเติม (ถ้ามี)"
                                value={customNotes}
                                onChange={e => setCustomNotes(e.target.value)}
                                style={{
                                    width: '100%',
                                    height: '36px',
                                    padding: '0.38rem 0.55rem',
                                    fontSize: '0.85rem',
                                    background: 'rgba(0, 0, 0, 0.3)',
                                    border: '1px solid rgba(255, 255, 255, 0.15)',
                                    borderRadius: '6px',
                                    color: '#f8fafc',
                                    boxSizing: 'border-box'
                                }}
                            />
                        </div>

                        {errorMsg && (
                            <div style={{
                                background: 'rgba(239, 68, 68, 0.15)',
                                border: '1px solid rgba(239, 68, 68, 0.4)',
                                borderRadius: '8px',
                                padding: '0.6rem 0.85rem',
                                color: '#fca5a5',
                                fontSize: '0.82rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem'
                            }}>
                                <span style={{ fontSize: '1rem' }}>⚠️</span>
                                <span>{errorMsg}</span>
                            </div>
                        )}
                    </div>

                    <div className="modal-footer">
                        <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={onClose}
                            disabled={saving}
                        >
                            ยกเลิก
                        </button>
                        <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={isSubmitDisabled}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}
                        >
                            <FiCheck size={14} /> {saving ? 'กำลังบันทึก...' : (isDiscountMode ? 'ยืนยันบันทึกส่วนลด' : 'ยืนยันบันทึกชำระเงิน')}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body
    )
}
