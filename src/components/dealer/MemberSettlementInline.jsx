import { useState, useMemo, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import {
    FiPlus,
    FiTrash2,
    FiCheck,
    FiX,
    FiZap,
    FiCalendar,
    FiDollarSign,
    FiFileText,
    FiEdit2,
    FiSend,
    FiClock,
    FiHash,
    FiCreditCard
} from 'react-icons/fi'
import {
    calculateMemberInitialBalance,
    calculateMemberCurrentBalance,
    getMemberSettlementStatus,
    getPaymentPresetAmount,
    calculateMemberPrizePaid
} from '../../utils/memberSettlementCalculator'
import { findMemberPastUnpaidRounds, getRoundCloseDate, parsePaymentNotes, buildPaymentNotes, formatThaiDate, isAutoSlipPayment, isOtherDiscountPayment, getSenderBankShortName, getSlipTransferTime, getSlipDestinationAccountNote } from '../../utils/crossRoundOffsetCalculator'
import { supabase } from '../../lib/supabase'
import {
    THAI_BANKS,
    matchBankOption,
    fetchSettlementBankAccountLists,
    formatBankAccountCompactLabel,
    buildSettlementDefaultNote,
    matchSavedAccountFromText,
    splitReceiverNoteFromRemarks
} from '../../utils/paymentNoticeHelper'
import CrossRoundOffsetModal from './CrossRoundOffsetModal'
import PaymentNoticeModal from './PaymentNoticeModal'
import './MemberSettlementInline.css'
import './CrossRoundOffsetModal.css'

const getTodayBangkok = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
const getCurrentTimeBangkok = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false })

export default function MemberSettlementInline({
    member,
    round,
    payments = [],
    settlementOverview,
    roundHistory = [],
    dealerId,
    dealerBankAccounts = [],
    lotteryTypeFilter = null,
    autoFocusPaymentBtn = false,
    onSavePayment,
    onUpdatePayment,
    onDeletePayment,
    onCrossRoundOffset,
    onClose
}) {
    const paymentBtnRef = useRef(null)
    const [showForm, setShowForm] = useState(false)
    const [saving, setSaving] = useState(false)
    const [deletingId, setDeletingId] = useState(null)

    useEffect(() => {
        if (autoFocusPaymentBtn && paymentBtnRef.current) {
            requestAnimationFrame(() => {
                paymentBtnRef.current?.focus()
            })
        }
    }, [autoFocusPaymentBtn])

    // Edit Modal states
    const [editingPayment, setEditingPayment] = useState(null)
    const [editPaymentType, setEditPaymentType] = useState('net_settlement')
    const [editIsDiscount, setEditIsDiscount] = useState(false)
    const [editDirection, setEditDirection] = useState('member_to_dealer')
    const [editAmount, setEditAmount] = useState('')
    const [editPaidAt, setEditPaidAt] = useState('')
    const [editPaidTime, setEditPaidTime] = useState('')
    const [editReferenceDoc, setEditReferenceDoc] = useState('')
    const [editSenderValue, setEditSenderValue] = useState('')
    const [editReceiverValue, setEditReceiverValue] = useState('')
    const [editCustomReceiverOption, setEditCustomReceiverOption] = useState('')
    const [editCustomNotes, setEditCustomNotes] = useState('')
    const [editOriginalPrefix, setEditOriginalPrefix] = useState('')
    const [editSaving, setEditSaving] = useState(false)
    const editDateInputRef = useRef(null)
    const editTimeInputRef = useRef(null)
    const [dealerAccounts, setDealerAccounts] = useState(() => (
        (dealerBankAccounts || []).filter(b => b && (b.bank_account || b.bank_name))
    ))
    const [defaultDealerAccount, setDefaultDealerAccount] = useState(() => {
        if (!dealerBankAccounts || dealerBankAccounts.length === 0) return null
        if (member?.assigned_bank_account_id) {
            const assigned = dealerBankAccounts.find(b => b.id === member.assigned_bank_account_id)
            if (assigned) return assigned
        }
        return dealerBankAccounts.find(b => b.is_default) || dealerBankAccounts[0] || null
    })
    const [memberAccounts, setMemberAccounts] = useState(() => (
        member?.member_bank ? [member.member_bank] : []
    ))
    const [defaultMemberAccount, setDefaultMemberAccount] = useState(() => member?.member_bank || null)

    // Preload saved bank account lists & per-lottery defaults from database
    useEffect(() => {
        let isMounted = true
        const loadBanks = async () => {
            try {
                const memberUserId = member?.user_id || member?.id || member?.userId
                const effectiveDealerId = dealerId || member?.dealer_id
                if (!memberUserId || !effectiveDealerId || !supabase) return

                const lists = await fetchSettlementBankAccountLists({
                    dealerId: effectiveDealerId,
                    memberUserId,
                    supabase,
                    cachedDealerBanks: dealerBankAccounts,
                    lotteryType: round?.lottery_type || null,
                    assignedBankAccountId: member?.assigned_bank_account_id || null,
                    assignedBankAccountsByType: member?.assigned_bank_accounts_by_type || null,
                    memberBankAccountId: member?.member_bank_account_id || null,
                    memberBankAccountsByType: member?.member_bank_accounts_by_type || null,
                    isUpstream: false
                })
                if (isMounted) {
                    setDealerAccounts(lists.dealerAccounts)
                    setDefaultDealerAccount(lists.defaultDealerAccount)
                    setMemberAccounts(lists.counterpartyAccounts)
                    setDefaultMemberAccount(lists.defaultCounterpartyAccount)
                }
            } catch (err) {
                console.error('Error preloading banks in MemberSettlementInline:', err)
            }
        }
        loadBanks()
        return () => { isMounted = false }
    }, [
        member?.user_id,
        member?.id,
        member?.userId,
        dealerId,
        member?.dealer_id,
        round?.lottery_type,
        member?.assigned_bank_account_id,
        member?.assigned_bank_accounts_by_type,
        member?.member_bank_account_id,
        member?.member_bank_accounts_by_type,
        dealerBankAccounts
    ])

    const editSenderAccounts = useMemo(() => (
        editDirection === 'dealer_to_member' ? dealerAccounts : memberAccounts
    ), [editDirection, dealerAccounts, memberAccounts])

    const editDefaultSenderAccount = useMemo(() => (
        editDirection === 'dealer_to_member' ? defaultDealerAccount : defaultMemberAccount
    ), [editDirection, defaultDealerAccount, defaultMemberAccount])

    const editReceiverAccounts = useMemo(() => (
        editDirection === 'dealer_to_member' ? memberAccounts : dealerAccounts
    ), [editDirection, dealerAccounts, memberAccounts])

    const editDefaultReceiverAccount = useMemo(() => (
        editDirection === 'dealer_to_member' ? defaultMemberAccount : defaultDealerAccount
    ), [editDirection, defaultDealerAccount, defaultMemberAccount])

    // If edit modal is open and sender bank is empty, auto-fill from sender's default account
    useEffect(() => {
        if (editingPayment && !editSenderValue) {
            if (isAutoSlipPayment(editingPayment?.notes, editingPayment?.direction)) {
                return
            }
            if (editDefaultSenderAccount?.id) {
                setEditSenderValue(`acc:${editDefaultSenderAccount.id}`)
            } else if (editDefaultSenderAccount?.bank_name) {
                setEditSenderValue(matchBankOption(editDefaultSenderAccount.bank_name, THAI_BANKS))
            }
        }
    }, [editingPayment, editDefaultSenderAccount, editSenderValue])

    // Form states
    const [paymentType, setPaymentType] = useState('net_settlement') // 'net_settlement' | 'prize_payout'
    const [direction, setDirection] = useState('member_to_dealer') // 'member_to_dealer' | 'dealer_to_member'
    const [amount, setAmount] = useState('')
    const [paidAt, setPaidAt] = useState(() => new Date().toISOString().split('T')[0])
    const [notes, setNotes] = useState('')

    // Balances
    const initialBalance = calculateMemberInitialBalance(member)
    const currentBalance = calculateMemberCurrentBalance(initialBalance, payments)
    const status = getMemberSettlementStatus(currentBalance)

    const netBetAmount = Math.round((member?.total_amount || 0) - (member?.total_commission || 0))
    const totalWinnings = Math.round(member?.total_winnings || 0)

    // Calculate total payments made
    const paidByMember = payments
        .filter(p => p.direction === 'member_to_dealer')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    const paidByDealer = payments
        .filter(p => p.direction === 'dealer_to_member')
        .reduce((sum, p) => sum + Number(p.amount || 0), 0)

    // Prize already paid in current round
    const prizePaid = useMemo(() => {
        return calculateMemberPrizePaid(payments)
    }, [payments])

    const isPrizeFullyPaid = totalWinnings > 0 && (prizePaid >= totalWinnings || Boolean(status.isSettled))
    const isPrizePartiallyPaid = totalWinnings > 0 && !status.isSettled && prizePaid > 0 && prizePaid < totalWinnings

    // Available prize from current round that can be used for cross-round offset
    const availableWinnings = Math.max(0, Math.round(totalWinnings - prizePaid))

    const todayStr = new Date().toISOString().split('T')[0]
    const getRoundDateIso = (r) => {
        if (!r) return null
        return getRoundCloseDate(r) || null
    }
    const roundDateIso = getRoundDateIso(round)

    // Cross-round offset detection
    const [showOffsetModal, setShowOffsetModal] = useState(false)
    const [showPaymentNoticeModal, setShowPaymentNoticeModal] = useState(false)

    const pastUnpaidRounds = useMemo(() => {
        const mergedPayments = [...(settlementOverview?.memberPayments || [])]
        if (Array.isArray(payments) && payments.length > 0) {
            const seenIds = new Set(mergedPayments.map(p => p.id).filter(Boolean))
            for (const p of payments) {
                if (!p.id || !seenIds.has(p.id)) {
                    mergedPayments.push(p)
                }
            }
        }

        return findMemberPastUnpaidRounds({
            userId: member?.user_id || member?.id,
            currentRoundId: round?.round_id || round?.id,
            currentRoundDate: roundDateIso,
            userHistories: settlementOverview?.userHistories || [],
            memberPayments: mergedPayments,
            roundHistory: roundHistory || [],
            lotteryType: (lotteryTypeFilter && lotteryTypeFilter !== 'all') ? lotteryTypeFilter : null
        })
    }, [member?.user_id, member?.id, round, roundDateIso, settlementOverview, roundHistory, lotteryTypeFilter, payments])

    const pastDebtsTotal = useMemo(() => {
        return pastUnpaidRounds
            .filter(r => Number(r.debt || 0) > 0)
            .reduce((sum, r) => sum + Number(r.debt || 0), 0)
    }, [pastUnpaidRounds])

    const pastPrizesTotal = useMemo(() => {
        return pastUnpaidRounds
            .filter(r => Number(r.debt || 0) < 0)
            .reduce((sum, r) => sum + Math.abs(Number(r.debt || 0)), 0)
    }, [pastUnpaidRounds])

    const pastDebtTotal = useMemo(() => {
        return pastUnpaidRounds.reduce((sum, r) => sum + (Number(r.debt) || 0), 0)
    }, [pastUnpaidRounds])

    // Member has debt if current round is not settled or has past unpaid rounds
    const hasDebt = !status.isSettled || pastUnpaidRounds.length > 0

    // Open form with prefilled defaults
    const handleOpenForm = (type, isTabSwitch = false) => {
        const targetType = type || (totalWinnings > 0 ? 'prize_payout' : 'net_settlement')
        setPaymentType(targetType)

        if (!isTabSwitch) {
            setPaidAt(roundDateIso || todayStr)
            setNotes('โอนแล้ว')
        } else {
            if (!paidAt) setPaidAt(roundDateIso || todayStr)
            if (!notes) setNotes('โอนแล้ว')
        }

        if (targetType === 'prize_payout') {
            setDirection('dealer_to_member')
            const presetPrize = getPaymentPresetAmount(member, payments, 'prize_payout', 'dealer_to_member')
            const prizeVal = presetPrize > 0 ? presetPrize : totalWinnings
            setAmount(prizeVal > 0 ? String(prizeVal) : '')
        } else {
            // Net settlement: default direction based on current balance
            const defDir = currentBalance >= 0 ? 'member_to_dealer' : 'dealer_to_member'
            setDirection(defDir)
            const presetNet = Math.abs(currentBalance)
            setAmount(presetNet > 0 ? String(presetNet) : '')
        }
        setShowForm(true)
    }

    // Quick Settle Modal states
    const [showQuickSettleModal, setShowQuickSettleModal] = useState(false)
    const [quickPaidAt, setQuickPaidAt] = useState(() => new Date().toISOString().split('T')[0])
    const [quickNotes, setQuickNotes] = useState('เคลียร์ยอดครบจำนวน')

    // Open Quick full settlement modal
    const handleOpenQuickSettle = () => {
        setQuickPaidAt(todayStr)
        setQuickNotes('เคลียร์ยอดครบจำนวน')
        setShowQuickSettleModal(true)
    }

    // Confirm and save Quick settlement
    const handleConfirmQuickSettle = async (e) => {
        if (e) e.preventDefault()
        if (currentBalance === 0) return
        const defDir = currentBalance > 0 ? 'member_to_dealer' : 'dealer_to_member'
        const settleAmount = Math.abs(currentBalance)

        setSaving(true)
        try {
            await onSavePayment({
                user_id: member.user_id,
                round_id: round.round_id || round.id,
                lottery_type: round.lottery_type,
                round_date: roundDateIso,
                payment_type: 'net_settlement',
                direction: defDir,
                amount: settleAmount,
                paid_at: quickPaidAt || todayStr,
                notes: quickNotes.trim() || 'เคลียร์ยอดครบจำนวน'
            })
            setShowQuickSettleModal(false)
        } catch (err) {
            console.error('Error in handleConfirmQuickSettle:', err)
        } finally {
            setSaving(false)
        }
    }

    const handleSubmit = async (e) => {
        e.preventDefault()
        const numAmount = Number(amount)
        if (!numAmount || numAmount <= 0) return

        setSaving(true)
        try {
            await onSavePayment({
                user_id: member.user_id,
                round_id: round.round_id || round.id,
                lottery_type: round.lottery_type,
                round_date: roundDateIso,
                payment_type: paymentType,
                direction: direction,
                amount: numAmount,
                paid_at: paidAt || todayStr,
                notes: notes.trim()
            })
            setShowForm(false)
            setAmount('')
            setNotes('')
        } catch (err) {
            console.error('Error saving settlement payment:', err)
        } finally {
            setSaving(false)
        }
    }

    const handleDelete = async (paymentId) => {
        if (!window.confirm('ยืนยันการลบรายการชำระเงินนี้? ยอดคงค้างจะถูกปรับปรุงย้อนกลับ')) return
        setDeletingId(paymentId)
        try {
            await onDeletePayment(paymentId)
        } finally {
            setDeletingId(null)
        }
    }

    // Handlers for Edit Modal
    const handleOpenEditModal = async (p) => {
        const dir = p.direction || 'member_to_dealer'
        const isDiscount = isOtherDiscountPayment(p)
        setEditingPayment(p)
        setEditPaymentType(p.payment_type || 'net_settlement')
        setEditIsDiscount(isDiscount)
        setEditDirection(dir)
        setEditAmount(p.amount ? String(p.amount) : '')
        setEditPaidAt(p.paid_at || roundDateIso || getTodayBangkok())

        const parsed = parsePaymentNotes(p.notes)
        setEditPaidTime(parsed.paidTime || '')
        setEditReferenceDoc(parsed.referenceDoc || '')
        setEditOriginalPrefix(isDiscount ? 'ส่วนลดอื่น' : (parsed.prefix || ''))

        const dirSenderAccounts = dir === 'dealer_to_member' ? dealerAccounts : memberAccounts
        const dirDefaultSender = dir === 'dealer_to_member' ? defaultDealerAccount : defaultMemberAccount
        const dirReceiverAccounts = dir === 'dealer_to_member' ? memberAccounts : dealerAccounts
        const dirDefaultReceiver = dir === 'dealer_to_member' ? defaultMemberAccount : defaultDealerAccount

        // 1. Resolve initial sender bank dropdown value (prefer saved account with account number)
        let initialSenderVal = ''
        if (parsed.senderBank) {
            const matchedAcc = matchSavedAccountFromText(parsed.senderBank, dirSenderAccounts)
            if (matchedAcc) {
                initialSenderVal = `acc:${matchedAcc.id}`
            } else {
                initialSenderVal = matchBankOption(parsed.senderBank, THAI_BANKS)
            }
        } else if (!isAutoSlipPayment(p.notes, p.direction)) {
            if (dirDefaultSender?.id) {
                initialSenderVal = `acc:${dirDefaultSender.id}`
            } else if (dirDefaultSender?.bank_name) {
                initialSenderVal = matchBankOption(dirDefaultSender.bank_name, THAI_BANKS)
            }
        }
        setEditSenderValue(initialSenderVal)

        // 2. Split receiver bank ("โอนไป ...") out from free-form remarks
        const splitRes = splitReceiverNoteFromRemarks(parsed.customNotes, dirReceiverAccounts)
        setEditCustomNotes(splitRes.remark)
        if (splitRes.matchedAccount?.id) {
            setEditReceiverValue(splitRes.matchedAccount.id)
            setEditCustomReceiverOption('')
        } else if (splitRes.receiverText) {
            const cleanCustom = splitRes.receiverText.replace(/^โอนไป\s*/, '').trim()
            setEditCustomReceiverOption(cleanCustom)
            setEditReceiverValue(`custom:${cleanCustom}`)
        } else if (dirDefaultReceiver?.id) {
            setEditReceiverValue(dirDefaultReceiver.id)
            setEditCustomReceiverOption('')
        } else {
            setEditReceiverValue('')
            setEditCustomReceiverOption('')
        }

        // If it's an auto-slip payment and we're missing senderBank, paidTime, or receiver note, fetch from used_slips!
        if (parsed.referenceDoc && (!initialSenderVal || !parsed.paidTime || !splitRes.receiverText) && (isAutoSlipPayment(p.notes, p.direction) || p.notes?.includes('#'))) {
            try {
                const { data: slipRecord } = await supabase
                    .from('used_slips')
                    .select('slip_data')
                    .eq('trans_ref', parsed.referenceDoc)
                    .maybeSingle()

                if (slipRecord?.slip_data) {
                    if (!initialSenderVal) {
                        const sBank = getSenderBankShortName(slipRecord.slip_data)
                        if (sBank) {
                            const matchedAcc = matchSavedAccountFromText(sBank, dirSenderAccounts)
                            setEditSenderValue(matchedAcc ? `acc:${matchedAcc.id}` : matchBankOption(sBank, THAI_BANKS))
                        }
                    }
                    if (!parsed.paidTime) {
                        const sTime = getSlipTransferTime(slipRecord.slip_data)
                        if (sTime) {
                            setEditPaidTime(sTime)
                        }
                    }
                    if (!splitRes.receiverText) {
                        const destNote = getSlipDestinationAccountNote(slipRecord.slip_data?.receiver, dealerBankAccounts)
                        if (destNote) {
                            const destSplit = splitReceiverNoteFromRemarks(destNote, dirReceiverAccounts)
                            if (destSplit.matchedAccount?.id) {
                                setEditReceiverValue(destSplit.matchedAccount.id)
                                setEditCustomReceiverOption('')
                            } else if (destSplit.receiverText) {
                                const cleanCustom = destSplit.receiverText.replace(/^โอนไป\s*/, '').trim()
                                setEditCustomReceiverOption(cleanCustom)
                                setEditReceiverValue(`custom:${cleanCustom}`)
                            }
                        }
                    }
                }
            } catch (err) {
                console.warn('Failed to load slip data for edit modal:', err)
            }
        }
    }

    const handleConfirmEditPayment = async (e) => {
        if (e) e.preventDefault()
        if (!editingPayment) return
        const numAmount = Number(editAmount)
        if (!numAmount || numAmount <= 0) return

        let effectiveSenderBankText = ''
        if (!editIsDiscount) {
            if (editSenderValue && editSenderValue.startsWith('acc:')) {
                const accId = editSenderValue.slice(4)
                const matched = editSenderAccounts.find(a => a.id === accId)
                if (matched) {
                    effectiveSenderBankText = [
                        matched.bank_name ? String(matched.bank_name).replace(/^ธนาคาร\s*/, '').trim() : '',
                        matched.bank_account ? String(matched.bank_account).trim() : ''
                    ].filter(Boolean).join(' ')
                }
            } else if (editSenderValue) {
                effectiveSenderBankText = editSenderValue
            }
        }

        let receiverNote = ''
        if (!editIsDiscount) {
            if (editReceiverValue && editReceiverValue.startsWith('custom:')) {
                const customLabel = editReceiverValue.slice(7).trim()
                if (customLabel) receiverNote = `โอนไป ${customLabel}`
            } else if (editReceiverValue) {
                const matchedReceiver = editReceiverAccounts.find(a => a.id === editReceiverValue)
                if (matchedReceiver) {
                    receiverNote = buildSettlementDefaultNote(matchedReceiver)
                }
            }
        }

        const combinedNotes = [receiverNote, editCustomNotes.trim()].filter(Boolean).join(' ')

        const fullNotes = buildPaymentNotes({
            paymentType: editIsDiscount ? 'net_settlement' : editPaymentType,
            direction: editIsDiscount ? 'member_to_dealer' : editDirection,
            isUpstream: false,
            customNotes: combinedNotes,
            paidTime: editPaidTime,
            referenceDoc: editReferenceDoc,
            originalPrefix: editIsDiscount ? 'ส่วนลดอื่น' : editOriginalPrefix,
            senderBank: effectiveSenderBankText
        })

        setEditSaving(true)
        try {
            if (onUpdatePayment) {
                const ok = await onUpdatePayment(editingPayment.id, {
                    payment_type: editIsDiscount ? 'net_settlement' : editPaymentType,
                    direction: editIsDiscount ? 'member_to_dealer' : editDirection,
                    amount: numAmount,
                    paid_at: editPaidAt || todayStr,
                    notes: fullNotes
                })
                if (ok !== false) {
                    setEditingPayment(null)
                }
            }
        } catch (err) {
            console.error('Error confirming edit payment:', err)
        } finally {
            setEditSaving(false)
        }
    }

    const memberName = member?.profiles?.full_name || member?.profiles?.line_display_name || member?.profiles?.email || 'สมาชิก'

    return (
        <div className="member-settlement-inline">
            {/* Smart Detection Banner: when member has past unpaid rounds (compact & concise) */}
            {pastUnpaidRounds.length > 0 && (
                <div className="cross-round-smart-banner">
                    <span className="banner-icon"><FiZap color="#facc15" size={14} /></span>
                    <span className="banner-text-compact">
                        <strong>ค้างงวดก่อน ({pastUnpaidRounds.length} งวด):</strong>{' '}
                        {pastDebtsTotal > 0 && pastPrizesTotal > 0 ? (
                            <>ค้างส่ง <strong style={{ color: '#ef4444' }}>฿{pastDebtsTotal.toLocaleString()}</strong> | ค้างรางวัล <strong style={{ color: '#22c55e' }}>฿{pastPrizesTotal.toLocaleString()}</strong></>
                        ) : pastDebtsTotal > 0 ? (
                            <>ค้างส่งรวม <strong style={{ color: '#ef4444' }}>฿{pastDebtsTotal.toLocaleString()}</strong></>
                        ) : (
                            <>ค้างรางวัลรวม <strong style={{ color: '#22c55e' }}>฿{pastPrizesTotal.toLocaleString()}</strong></>
                        )}
                    </span>
                </div>
            )}

            {/* Actions Header (Aligned Left for mobile accessibility) */}
            <div className="settlement-actions-header">
                <div className="settlement-btn-group">
                    {hasDebt && (
                        <button
                            type="button"
                            className="btn-settle-action btn-settle-notice"
                            onClick={() => setShowPaymentNoticeModal(true)}
                            title="ส่งใบแจ้งชำระเงิน / คัดลอกใบแจ้งหนี้ให้สมาชิก"
                        >
                            <FiSend size={14} /> แจ้งชำระเงิน
                        </button>
                    )}
                    <button
                        ref={paymentBtnRef}
                        type="button"
                        className="btn-settle-action btn-cross-offset-action"
                        onClick={() => setShowOffsetModal(true)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                e.stopPropagation()
                                setShowOffsetModal(true)
                            }
                        }}
                        title="บันทึกชำระเงิน"
                        style={{
                            background: 'rgba(250, 204, 21, 0.12)',
                            color: '#facc15',
                            border: '1px solid rgba(250, 204, 21, 0.35)',
                            fontWeight: 600
                        }}
                    >
                        <FiZap size={14} /> บันทึกชำระเงิน{pastUnpaidRounds.length > 0 ? ` (${pastUnpaidRounds.length})` : ''}
                    </button>
                </div>
            </div>

            {/* 3. Inline Payment Form */}
            {showForm && (
                <form className="settlement-form-box" onSubmit={handleSubmit}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '0.5rem' }}>
                        <span style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--color-primary)' }}>
                            📝 บันทึกรายการเงิน
                        </span>
                        {totalWinnings > 0 && (
                            <div style={{ display: 'flex', gap: '0.35rem' }}>
                                <button
                                    type="button"
                                    className="preset-pill-btn"
                                    style={{
                                        background: paymentType === 'net_settlement' ? 'var(--color-primary)' : undefined,
                                        color: paymentType === 'net_settlement' ? '#000' : undefined,
                                        fontWeight: paymentType === 'net_settlement' ? 700 : 400
                                    }}
                                    onClick={() => handleOpenForm('net_settlement', true)}
                                >
                                    เคลียร์ยอดสุทธิ
                                </button>
                                <button
                                    type="button"
                                    className="preset-pill-btn"
                                    style={{
                                        background: paymentType === 'prize_payout' ? 'var(--color-danger)' : undefined,
                                        color: paymentType === 'prize_payout' ? '#fff' : undefined,
                                        fontWeight: paymentType === 'prize_payout' ? 700 : 400
                                    }}
                                    onClick={() => handleOpenForm('prize_payout', true)}
                                >
                                    จ่ายเฉพาะเงินรางวัล
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="settlement-form-grid">
                        {/* Direction selector (only if net_settlement) */}
                        {paymentType === 'net_settlement' ? (
                            <div className="settlement-form-field">
                                <label>ทิศทางการเงิน</label>
                                <select
                                    value={direction}
                                    onChange={(e) => setDirection(e.target.value)}
                                >
                                    <option value="member_to_dealer">🟢 คนส่งเลขจ่ายให้เจ้ามือ (รับชำระ)</option>
                                    <option value="dealer_to_member">🔴 เจ้ามือจ่ายให้คนส่งเลข (เคลียร์ยอด)</option>
                                </select>
                            </div>
                        ) : (
                            <div className="settlement-form-field">
                                <label>ประเภท</label>
                                <div style={{ fontSize: '0.85rem', color: 'var(--color-danger)', fontWeight: 600, paddingTop: '0.4rem' }}>
                                    🏆 เจ้ามือจ่ายเงินถูกรางวัล
                                </div>
                            </div>
                        )}

                        {/* Amount */}
                        <div className="settlement-form-field">
                            <label>จำนวนเงิน (บาท) *</label>
                            <input
                                type="number"
                                min="0.01"
                                step="any"
                                required
                                placeholder="0.00"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                autoFocus
                            />
                            <div className="settlement-presets">
                                {Math.abs(currentBalance) > 0 && (
                                    <button
                                        type="button"
                                        className={`preset-pill-btn ${Number(amount) === Math.abs(currentBalance) ? 'active' : ''}`}
                                        onClick={() => setAmount(String(Math.abs(currentBalance)))}
                                    >
                                        ยอดคงค้าง ฿{Math.abs(currentBalance).toLocaleString()}
                                    </button>
                                )}
                                {totalWinnings > 0 && (
                                    <button
                                        type="button"
                                        className={`preset-pill-btn ${Number(amount) === totalWinnings ? 'active' : ''}`}
                                        onClick={() => setAmount(String(totalWinnings))}
                                    >
                                        เงินรางวัล ฿{totalWinnings.toLocaleString()}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Date */}
                        <div className="settlement-form-field">
                            <label>วันที่จ่าย</label>
                            <input
                                type="date"
                                value={paidAt}
                                onChange={(e) => setPaidAt(e.target.value)}
                            />
                            <div className="settlement-presets">
                                <button
                                    type="button"
                                    className={`preset-pill-btn ${paidAt === todayStr ? 'active' : ''}`}
                                    onClick={() => setPaidAt(todayStr)}
                                >
                                    วันนี้
                                </button>
                                {roundDateIso && (
                                    <button
                                        type="button"
                                        className={`preset-pill-btn ${paidAt === roundDateIso ? 'active' : ''}`}
                                        onClick={() => setPaidAt(roundDateIso)}
                                        title={`วันที่งวดหวย (${roundDateIso})`}
                                    >
                                        วันที่งวดหวย
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Notes */}
                        <div className="settlement-form-field">
                            <label>หมายเหตุ (ถ้ามี)</label>
                            <input
                                type="text"
                                placeholder="เช่น โอน SCB, เงินสด"
                                value={notes}
                                onChange={(e) => setNotes(e.target.value)}
                            />
                            <div className="settlement-presets">
                                <button
                                    type="button"
                                    className={`preset-pill-btn ${notes === 'โอนแล้ว' ? 'active' : ''}`}
                                    onClick={() => setNotes('โอนแล้ว')}
                                >
                                    โอนแล้ว
                                </button>
                                <button
                                    type="button"
                                    className={`preset-pill-btn ${notes === 'เงินสด' ? 'active' : ''}`}
                                    onClick={() => setNotes('เงินสด')}
                                >
                                    เงินสด
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="settlement-form-actions">
                        <button
                            type="button"
                            className="btn-settle-action btn-settle-add"
                            onClick={() => setShowForm(false)}
                            disabled={saving}
                        >
                            ยกเลิก
                        </button>
                        <button
                            type="submit"
                            className="btn-settle-action btn-settle-quick"
                            disabled={saving || !Number(amount)}
                        >
                            <FiCheck size={14} /> {saving ? 'กำลังบันทึก...' : 'บันทึกรายการ'}
                        </button>
                    </div>
                </form>
            )}

            {/* 4. Payment History Logs Table */}
            <div className="settlement-logs-container">
                <span className="settlement-logs-title">
                    📜 ประวัติการรับ-จ่ายเงินในงวดนี้ ({payments.length} รายการ)
                </span>
                {payments.length === 0 ? (
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', fontStyle: 'italic', padding: '0.35rem 0' }}>
                        ยังไม่มีบันทึกการชำระเงินสำหรับสมาชิกรายนี้
                    </div>
                ) : (
                    <div className="settlement-logs-table-wrapper">
                        <table className="settlement-logs-table">
                            <colgroup>
                                <col className="col-log-date" />
                                <col className="col-log-type" />
                                <col className="col-log-direction" />
                                <col className="col-log-amount" />
                                <col className="col-log-notes" />
                                <col className="col-log-actions" />
                            </colgroup>
                            <thead>
                                <tr>
                                    <th className="col-log-date">วันที่จ่าย</th>
                                    <th className="col-log-type">ประเภทรายการ</th>
                                    <th className="col-log-direction">ทิศทาง</th>
                                    <th className="col-log-amount" style={{ textAlign: 'right' }}>จำนวนเงิน</th>
                                    <th className="col-log-notes">หมายเหตุ</th>
                                    <th className="col-log-actions" style={{ textAlign: 'center' }}>จัดการ</th>
                                </tr>
                            </thead>
                            <tbody>
                                {payments.map((p) => {
                                    const isMemberPay = p.direction === 'member_to_dealer'
                                    const isPrize = p.payment_type === 'prize_payout'
                                    const isDiscount = isOtherDiscountPayment(p)
                                    return (
                                        <tr key={p.id}>
                                            <td className="col-log-date" style={{ color: 'var(--color-text-muted)' }}>
                                                {p.paid_at || '-'}
                                            </td>
                                            <td className="col-log-type">
                                                {isDiscount ? (
                                                    <span style={{ color: '#a78bfa', fontWeight: 600 }}>
                                                        🏷️ ส่วนลดอื่น
                                                    </span>
                                                ) : isPrize ? (
                                                    <span style={{ color: 'var(--color-danger)', fontWeight: 600 }}>
                                                        จ่ายเงินรางวัล
                                                    </span>
                                                ) : (
                                                    <span>เคลียร์ยอดสุทธิ</span>
                                                )}
                                            </td>
                                            <td className="col-log-direction">
                                                {isDiscount ? (
                                                    <span style={{ color: '#a78bfa', fontWeight: 600 }}>
                                                        🏷️ เจ้ามือให้ส่วนลด
                                                    </span>
                                                ) : isMemberPay ? (
                                                    <span style={{ color: 'var(--color-success)', fontWeight: 600 }}>
                                                        🟢 คนส่งจ่ายเจ้ามือ
                                                    </span>
                                                ) : (
                                                    <span style={{ color: 'var(--color-danger)', fontWeight: 600 }}>
                                                        🔴 เจ้ามือจ่ายคนส่ง
                                                    </span>
                                                )}
                                            </td>
                                            <td className="col-log-amount" style={{ textAlign: 'right', fontWeight: 700 }}>
                                                ฿{Number(p.amount || 0).toLocaleString()}
                                            </td>
                                            <td className="col-log-notes" style={{ color: 'var(--color-text-muted)', fontSize: '0.75rem' }}>
                                                <div
                                                    className="settlement-log-notes-cell"
                                                    title={p.notes || ''}
                                                >
                                                    {isAutoSlipPayment(p.notes, p.direction) && (
                                                        <span style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px',
                                                            padding: '1px 6px',
                                                            borderRadius: '4px',
                                                            fontSize: '0.7rem',
                                                            fontWeight: 600,
                                                            background: 'rgba(34, 197, 94, 0.15)',
                                                            color: '#22c55e',
                                                            border: '1px solid rgba(34, 197, 94, 0.3)',
                                                            marginRight: '6px'
                                                        }}>
                                                            🤖 สลิปอัตโนมัติ
                                                        </span>
                                                    )}
                                                    {(() => {
                                                        const isAuto = isAutoSlipPayment(p.notes, p.direction)
                                                        const clean = (p.notes || '').replace(/\[?สลิปอัตโนมัติ\]?\s*/g, '').trim()
                                                        return clean || (isAuto ? 'สลิปโอนเงิน' : '-')
                                                    })()}
                                                </div>
                                            </td>
                                            <td className="col-log-actions" style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                                    <button
                                                        type="button"
                                                        className="btn-edit-log"
                                                        title="แก้ไขรายการนี้"
                                                        onClick={() => handleOpenEditModal(p)}
                                                    >
                                                        <FiEdit2 size={13} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-delete-log"
                                                        title="ลบรายการนี้"
                                                        disabled={deletingId === p.id}
                                                        onClick={() => handleDelete(p.id)}
                                                    >
                                                        <FiTrash2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* 5. Quick Settle Confirmation Modal */}
            {showQuickSettleModal && typeof document !== 'undefined' && createPortal(
                <div 
                    className="modal-overlay nested" 
                    style={{ 
                        zIndex: 99999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '0.75rem'
                    }}
                    onClick={() => setShowQuickSettleModal(false)}
                >
                    <div className="modal modal-sm quick-settle-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>
                                <FiZap style={{ color: 'var(--color-success, #10b981)' }} /> เคลียร์ยอดคงค้างครบ
                            </h3>
                            <button type="button" className="modal-close" onClick={() => setShowQuickSettleModal(false)}>
                                <FiX />
                            </button>
                        </div>
                        <form onSubmit={handleConfirmQuickSettle}>
                            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                {/* Summary Info Box */}
                                <div style={{
                                    background: 'rgba(0, 0, 0, 0.35)',
                                    border: '1px solid rgba(255, 255, 255, 0.08)',
                                    borderRadius: '8px',
                                    padding: '0.65rem 0.85rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.35rem'
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                                        <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>สมาชิก:</span>
                                        <span style={{ fontWeight: 600 }}>{memberName}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                                        <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>ทิศทาง:</span>
                                        <span style={{ 
                                            fontWeight: 600, 
                                            color: currentBalance > 0 ? 'var(--color-warning, #f59e0b)' : 'var(--color-danger, #ef4444)' 
                                        }}>
                                            {currentBalance > 0 ? '🟢 คนส่งจ่ายให้เจ้ามือ (รับชำระ)' : '🔴 เจ้ามือจ่ายให้คนส่ง (เคลียร์ยอด)'}
                                        </span>
                                    </div>
                                    <div style={{ 
                                        display: 'flex', 
                                        justifyContent: 'space-between', 
                                        alignItems: 'center', 
                                        marginTop: '0.2rem', 
                                        paddingTop: '0.35rem', 
                                        borderTop: '1px solid rgba(255,255,255,0.06)' 
                                    }}>
                                        <span style={{ color: 'var(--color-text-muted, #94a3b8)', fontSize: '0.82rem' }}>ยอดเคลียร์ครบ:</span>
                                        <span style={{ 
                                            fontSize: '1.25rem', 
                                            fontWeight: 700, 
                                            color: 'var(--color-success, #10b981)' 
                                        }}>
                                            ฿{Math.abs(currentBalance).toLocaleString()}
                                        </span>
                                    </div>
                                </div>

                                {/* Date Picker with Quick Chips */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem' }}>
                                        <FiCalendar /> วันที่ชำระ:
                                    </label>
                                    <input
                                        type="date"
                                        value={quickPaidAt}
                                        onChange={e => setQuickPaidAt(e.target.value)}
                                        required
                                        style={{ padding: '0.4rem 0.6rem', fontSize: '0.85rem' }}
                                    />
                                    <div className="settlement-presets">
                                        <button
                                            type="button"
                                            className={`preset-pill-btn ${quickPaidAt === todayStr ? 'active' : ''}`}
                                            onClick={() => setQuickPaidAt(todayStr)}
                                        >
                                            วันนี้
                                        </button>
                                        {roundDateIso && (
                                            <button
                                                type="button"
                                                className={`preset-pill-btn ${quickPaidAt === roundDateIso ? 'active' : ''}`}
                                                onClick={() => setQuickPaidAt(roundDateIso)}
                                                title={`วันที่งวดหวย (${roundDateIso})`}
                                            >
                                                วันที่งวดหวย
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Notes with Quick Chips */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem' }}>
                                        <FiFileText /> หมายเหตุ:
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="ระบุหมายเหตุ (เช่น โอน SCB, เงินสด ฯลฯ)"
                                        value={quickNotes}
                                        onChange={e => setQuickNotes(e.target.value)}
                                        style={{ padding: '0.4rem 0.6rem', fontSize: '0.85rem' }}
                                    />
                                    <div className="settlement-presets">
                                        <button
                                            type="button"
                                            className={`preset-pill-btn ${quickNotes === 'เคลียร์ยอดครบจำนวน' ? 'active' : ''}`}
                                            onClick={() => setQuickNotes('เคลียร์ยอดครบจำนวน')}
                                        >
                                            เคลียร์ยอดครบจำนวน
                                        </button>
                                        <button
                                            type="button"
                                            className={`preset-pill-btn ${quickNotes === 'โอนแล้ว' ? 'active' : ''}`}
                                            onClick={() => setQuickNotes('โอนแล้ว')}
                                        >
                                            โอนแล้ว
                                        </button>
                                        <button
                                            type="button"
                                            className={`preset-pill-btn ${quickNotes === 'เงินสด' ? 'active' : ''}`}
                                            onClick={() => setQuickNotes('เงินสด')}
                                        >
                                            เงินสด
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <div className="modal-footer" style={{ 
                                display: 'flex', 
                                justifyContent: 'flex-end', 
                                gap: '0.5rem', 
                                padding: '0.75rem 1.15rem', 
                                borderTop: '1px solid rgba(255,255,255,0.08)',
                                background: 'rgba(0,0,0,0.2)' 
                            }}>
                                <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => setShowQuickSettleModal(false)}
                                    disabled={saving}
                                >
                                    ยกเลิก
                                </button>
                                <button
                                    type="submit"
                                    className="btn btn-success btn-sm"
                                    disabled={saving}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.35rem',
                                        fontWeight: 600
                                    }}
                                >
                                    {saving ? (
                                        <>กำลังบันทึก...</>
                                    ) : (
                                        <>
                                            <FiCheck /> ยืนยันเคลียร์ครบ (฿{Math.abs(currentBalance).toLocaleString()})
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>,
                document.body
            )}

            {/* 6. Edit Payment Modal */}
            {editingPayment && typeof document !== 'undefined' && createPortal(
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
                    onClick={() => !editSaving && setEditingPayment(null)}
                >
                    <div className="cross-round-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>
                                <FiEdit2 color="#facc15" /> แก้ไขรายการชำระเงิน
                            </h3>
                            <button
                                type="button"
                                className="modal-close"
                                onClick={() => !editSaving && setEditingPayment(null)}
                                title="ปิด"
                            >
                                <FiX size={18} />
                            </button>
                        </div>
                        <form onSubmit={handleConfirmEditPayment} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                            <div className="modal-body">
                                {/* 1. Member Info Bar */}
                                <div className="cross-round-box" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>สมาชิก: </span>
                                        <strong>{memberName}</strong>
                                    </div>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted, #94a3b8)' }}>งวดวันที่: </span>
                                        <strong style={{ color: 'var(--color-primary, #facc15)' }}>
                                            {formatThaiDate(roundDateIso || getRoundCloseDate(round))}
                                        </strong>
                                    </div>
                                </div>

                                {/* 2. Payment Type (รูปแบบการชำระเงิน) */}
                                <div className="cross-round-box">
                                    <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: '0.35rem' }}>
                                        รูปแบบการชำระเงิน
                                    </label>
                                    <div className="cross-round-modes-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                                        <div
                                            className={`cross-round-mode-card ${!editIsDiscount && editPaymentType === 'net_settlement' ? 'active' : ''}`}
                                            onClick={() => {
                                                setEditIsDiscount(false)
                                                setEditPaymentType('net_settlement')
                                                if (editOriginalPrefix === 'ส่วนลดอื่น') setEditOriginalPrefix('')
                                                if (editDirection === 'dealer_to_member' && currentBalance >= 0) {
                                                    setEditDirection('member_to_dealer')
                                                }
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                className="cross-round-mode-checkbox"
                                                checked={!editIsDiscount && editPaymentType === 'net_settlement'}
                                                onChange={() => {
                                                    setEditIsDiscount(false)
                                                    setEditPaymentType('net_settlement')
                                                    if (editOriginalPrefix === 'ส่วนลดอื่น') setEditOriginalPrefix('')
                                                    if (editDirection === 'dealer_to_member' && currentBalance >= 0) {
                                                        setEditDirection('member_to_dealer')
                                                    }
                                                }}
                                            />
                                            <span>จ่ายหนี้งวดนี้</span>
                                        </div>
                                        <div
                                            className={`cross-round-mode-card ${!editIsDiscount && editPaymentType === 'prize_payout' ? 'active' : ''}`}
                                            onClick={() => {
                                                setEditIsDiscount(false)
                                                setEditPaymentType('prize_payout')
                                                setEditDirection('dealer_to_member')
                                                if (editOriginalPrefix === 'ส่วนลดอื่น') setEditOriginalPrefix('')
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                className="cross-round-mode-checkbox"
                                                checked={!editIsDiscount && editPaymentType === 'prize_payout'}
                                                onChange={() => {
                                                    setEditIsDiscount(false)
                                                    setEditPaymentType('prize_payout')
                                                    setEditDirection('dealer_to_member')
                                                    if (editOriginalPrefix === 'ส่วนลดอื่น') setEditOriginalPrefix('')
                                                }}
                                            />
                                            <span>รางวัลงวดนี้</span>
                                        </div>
                                        <div
                                            className={`cross-round-mode-card ${editIsDiscount ? 'active' : ''}`}
                                            onClick={() => {
                                                setEditIsDiscount(true)
                                                setEditPaymentType('net_settlement')
                                                setEditDirection('member_to_dealer')
                                                setEditOriginalPrefix('ส่วนลดอื่น')
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                className="cross-round-mode-checkbox"
                                                checked={editIsDiscount}
                                                onChange={() => {
                                                    setEditIsDiscount(true)
                                                    setEditPaymentType('net_settlement')
                                                    setEditDirection('member_to_dealer')
                                                    setEditOriginalPrefix('ส่วนลดอื่น')
                                                }}
                                            />
                                            <span>ส่วนลดอื่น</span>
                                        </div>
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '0.4rem', fontStyle: 'italic' }}>
                                        {editIsDiscount && 'ℹ️ บันทึกส่วนลดอื่นเพิ่มเติมให้สมาชิก เพื่อหักลดยอดคงค้างของงวดปัจจุบัน'}
                                        {!editIsDiscount && editPaymentType === 'net_settlement' && 'ℹ️ รายการชำระหนี้/เคลียร์ยอดคงค้างของงวดปัจจุบัน'}
                                        {!editIsDiscount && editPaymentType === 'prize_payout' && 'ℹ️ รายการจ่ายเงินถูกรางวัลของงวดปัจจุบัน'}
                                    </div>
                                </div>

                                {/* 3. Direction (ทิศทางการเงิน) - Only for non-discount net_settlement */}
                                {!editIsDiscount && editPaymentType === 'net_settlement' && (
                                    <div className="cross-round-box">
                                        <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', display: 'block', marginBottom: '0.35rem' }}>
                                            ทิศทางการเงิน
                                        </label>
                                        <div className="cross-round-modes-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                                            <div
                                                className={`cross-round-mode-card ${editDirection === 'member_to_dealer' ? 'active' : ''}`}
                                                onClick={() => {
                                                    setEditDirection('member_to_dealer')
                                                    if (!editSenderBank) {
                                                        const memberBankName = member?.bank_name || member?.profiles?.bank_name || ''
                                                        setEditSenderBank(matchBankOption(memberBankName, THAI_BANKS))
                                                    }
                                                }}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="cross-round-mode-checkbox"
                                                    checked={editDirection === 'member_to_dealer'}
                                                    onChange={() => {
                                                        setEditDirection('member_to_dealer')
                                                        if (!editSenderBank) {
                                                            const memberBankName = member?.bank_name || member?.profiles?.bank_name || ''
                                                            setEditSenderBank(matchBankOption(memberBankName, THAI_BANKS))
                                                        }
                                                    }}
                                                />
                                                <span>🟢 คนส่งจ่ายเจ้ามือ</span>
                                            </div>
                                            <div
                                                className={`cross-round-mode-card ${editDirection === 'dealer_to_member' ? 'active' : ''}`}
                                                onClick={() => {
                                                    setEditDirection('dealer_to_member')
                                                    if (!editSenderBank && resolvedDealerBank?.bank_name) {
                                                        setEditSenderBank(matchBankOption(resolvedDealerBank.bank_name, THAI_BANKS))
                                                    }
                                                }}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="cross-round-mode-checkbox"
                                                    checked={editDirection === 'dealer_to_member'}
                                                    onChange={() => {
                                                        setEditDirection('dealer_to_member')
                                                        if (!editSenderBank && resolvedDealerBank?.bank_name) {
                                                            setEditSenderBank(matchBankOption(resolvedDealerBank.bank_name, THAI_BANKS))
                                                        }
                                                    }}
                                                />
                                                <span>🔴 เจ้ามือจ่ายคนส่ง</span>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* 4. Direction & Amount Summary Box */}
                                <div className="cross-round-box" style={{ background: 'rgba(250, 204, 21, 0.05)', borderColor: 'rgba(250, 204, 21, 0.2)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                            {editIsDiscount
                                                ? '🏷️ เจ้ามือให้ส่วนลดอื่น:'
                                                : (editDirection === 'member_to_dealer'
                                                    ? '🟢 คนส่งโอนชำระให้เจ้ามือ:'
                                                    : (editPaymentType === 'prize_payout'
                                                        ? '🔴 เจ้ามือต้องโอนจ่ายรางวัลให้สมาชิก:'
                                                        : '🔴 เจ้ามือต้องโอนจ่ายให้คนส่ง:'))}
                                        </span>
                                        <span style={{
                                            fontSize: '1.1rem',
                                            fontWeight: 800,
                                            color: editIsDiscount ? '#a78bfa' : (editDirection === 'member_to_dealer' ? 'var(--color-warning, #f59e0b)' : 'var(--color-danger, #ef4444)')
                                        }}>
                                            ฿{Number(editAmount || 0).toLocaleString()}
                                        </span>
                                    </div>
                                </div>

                                {/* 5. 3 Columns: Amount, Date, Time */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.5rem', alignItems: 'start' }}>
                                    <div className="settlement-form-field">
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem' }}>
                                            <FiDollarSign /> จำนวนเงิน
                                        </label>
                                        <input
                                            type="number"
                                            className="settlement-input"
                                            min="0.01"
                                            step="any"
                                            value={editAmount}
                                            onChange={e => setEditAmount(e.target.value)}
                                            required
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
                                                try { editDateInputRef.current?.showPicker?.() } catch {}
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
                                                ref={editDateInputRef}
                                                type="date"
                                                className="settlement-input-with-action"
                                                value={editPaidAt}
                                                onChange={e => setEditPaidAt(e.target.value)}
                                                onDoubleClick={() => {
                                                    try { editDateInputRef.current?.showPicker?.() } catch {}
                                                }}
                                                required
                                            />
                                            <button
                                                type="button"
                                                className={`btn-input-trailing-action ${editPaidAt === getTodayBangkok() ? 'active' : ''}`}
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    setEditPaidAt(getTodayBangkok())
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
                                                try { editTimeInputRef.current?.showPicker?.() } catch {}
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
                                                ref={editTimeInputRef}
                                                type="time"
                                                className="settlement-input-with-action"
                                                value={editPaidTime}
                                                onChange={e => setEditPaidTime(e.target.value)}
                                                onDoubleClick={() => {
                                                    try { editTimeInputRef.current?.showPicker?.() } catch {}
                                                }}
                                            />
                                            <button
                                                type="button"
                                                className={`btn-input-trailing-action ${editPaidTime ? 'active' : ''}`}
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    setEditPaidTime(getCurrentTimeBangkok())
                                                }}
                                                title="คลิกเพื่อตั้งเป็นเวลาปัจจุบัน"
                                            >
                                                <FiClock size={14} />
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {/* 6 & 7. Sender & Receiver Bank Dropdowns (hidden when editing other_discount) */}
                                {!editIsDiscount && (
                                    <>
                                        {/* 6. Sender Bank Dropdown */}
                                        <div className="settlement-form-field">
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                                <FiCreditCard /> ธนาคารผู้โอน
                                            </label>
                                            <select
                                                className="settlement-select"
                                                value={editSenderValue}
                                                onChange={e => setEditSenderValue(e.target.value)}
                                                style={{ height: '36px', boxSizing: 'border-box' }}
                                            >
                                                <option value="">-- เลือกบัญชีผู้โอน --</option>
                                                {editSenderAccounts.length > 0 && (
                                                    <optgroup label="บัญชีที่บันทึกไว้">
                                                        {editSenderAccounts.map(acc => (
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

                                        {/* 7. Receiver Bank Dropdown */}
                                        <div className="settlement-form-field">
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                                <FiCreditCard /> บัญชีผู้รับโอน
                                            </label>
                                            <select
                                                className="settlement-select"
                                                value={editReceiverValue}
                                                onChange={e => setEditReceiverValue(e.target.value)}
                                                style={{ height: '36px', boxSizing: 'border-box' }}
                                            >
                                                <option value="">
                                                    {editReceiverAccounts.length > 0 || editCustomReceiverOption ? '-- เลือกบัญชีผู้รับโอน --' : '-- ยังไม่มีบัญชีที่บันทึกไว้ --'}
                                                </option>
                                                {editCustomReceiverOption && (
                                                    <option value={`custom:${editCustomReceiverOption}`}>
                                                        {editCustomReceiverOption} (เดิม)
                                                    </option>
                                                )}
                                                {editReceiverAccounts.map(acc => (
                                                    <option key={acc.id} value={acc.id}>
                                                        {formatBankAccountCompactLabel(acc)}{acc.is_default ? ' ★' : ''}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </>
                                )}

                                {/* 8. Reference Document */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem', whiteSpace: 'nowrap', minHeight: '20px' }}>
                                        <FiHash /> เอกสารอ้างอิง <span style={{ opacity: 0.7, fontSize: '0.72rem' }}>(ถ้ามี)</span>
                                    </label>
                                    <input
                                        type="text"
                                        className="settlement-input"
                                        placeholder="เช่น เลขที่สลิป หรือ รหัสอ้างอิงการโอน"
                                        value={editReferenceDoc}
                                        onChange={e => setEditReferenceDoc(e.target.value)}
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

                                {/* 9. Notes (separate from receiver bank) */}
                                <div className="settlement-form-field">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-muted, #94a3b8)', marginBottom: '0.2rem' }}>
                                        <FiFileText /> หมายเหตุเพิ่มเติม (ระบุหรือไม่ก็ได้)
                                    </label>
                                    <input
                                        type="text"
                                        className="settlement-input"
                                        placeholder="พิมพ์หมายเหตุเพิ่มเติม (ถ้ามี)"
                                        value={editCustomNotes}
                                        onChange={e => setEditCustomNotes(e.target.value)}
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
                            </div>

                            <div className="modal-footer">
                                <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => setEditingPayment(null)}
                                    disabled={editSaving}
                                >
                                    ยกเลิก
                                </button>
                                <button
                                    type="submit"
                                    className="btn btn-primary btn-sm"
                                    disabled={editSaving || !Number(editAmount)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.35rem',
                                        fontWeight: 600
                                    }}
                                >
                                    {editSaving ? (
                                        <>กำลังบันทึก...</>
                                    ) : (
                                        <>
                                            <FiCheck size={14} /> บันทึกการแก้ไข
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>,
                document.body
            )}

            {showOffsetModal && (
                <CrossRoundOffsetModal
                    isOpen={showOffsetModal}
                    onClose={() => setShowOffsetModal(false)}
                    onConfirmOffset={async (allocations) => {
                        if (onCrossRoundOffset) {
                            await onCrossRoundOffset(allocations)
                        }
                    }}
                    currentRound={round}
                    member={{ ...member, name: memberName }}
                    dealerId={dealerId}
                    cachedDealerBanks={dealerBankAccounts}
                    pastUnpaidRounds={pastUnpaidRounds}
                    currentBalance={currentBalance}
                    currentWinnings={totalWinnings}
                    availableWinnings={availableWinnings}
                    isUpstream={false}
                />
            )}

            {showPaymentNoticeModal && (
                <PaymentNoticeModal
                    isOpen={showPaymentNoticeModal}
                    onClose={() => setShowPaymentNoticeModal(false)}
                    member={{
                        ...member,
                        name: memberName,
                        line_user_id: member?.line_user_id || member?.profiles?.line_user_id || ''
                    }}
                    round={round}
                    dealerId={dealerId}
                    cachedDealerBanks={dealerBankAccounts}
                    pastUnpaidRounds={pastUnpaidRounds}
                    currentBalance={currentBalance}
                    currentWinnings={totalWinnings}
                    availableWinnings={availableWinnings}
                    roundHistory={roundHistory}
                />
            )}
        </div>
    )
}
