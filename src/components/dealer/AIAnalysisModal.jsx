import { useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { BET_TYPES } from '../../constants/lotteryTypes'
import { resolveEffectivePayoutPercent } from '../../utils/numberLimits'
import { FiCpu, FiAlertTriangle, FiCheckCircle, FiArrowRight, FiZap, FiUsers } from 'react-icons/fi'
// scenarioCalculator runs inside a Web Worker to avoid blocking the main thread

const RISK_COLORS = {
    low: '#22c55e',
    medium: '#eab308',
    high: '#f97316',
    critical: '#ef4444'
}

const RISK_LABELS = {
    low: 'ต่ำ',
    medium: 'ปานกลาง',
    high: 'สูง',
    critical: 'วิกฤต'
}

function getRiskLevel(worstNetLoss, budget) {
    // worstNetLoss is negative when dealer loses money
    const loss = Math.max(0, -worstNetLoss) // convert to positive loss amount
    if (loss <= 0) return 'low'
    const ratio = loss / budget
    if (ratio <= 0.5) return 'low'
    if (ratio <= 1.0) return 'medium'
    if (ratio <= 2.0) return 'high'
    return 'critical'
}

export default function AIAnalysisModal({ 
    show, 
    onClose, 
    round, 
    user,
    submissions,
    transfers,
    numberLimits = [],
    isLoadingSubmissions = false,
    userSettingsMap,
    onApplyRecommendations 
}) {
    const [budget, setBudget] = useState('')
    const [loading, setLoading] = useState(false)
    const [mode, setMode] = useState(null) // null | 'formula' | 'ai'
    const [result, setResult] = useState(null)
    const [error, setError] = useState(null)
    const [selectedRecs, setSelectedRecs] = useState({})
    const [memberFilterMode, setMemberFilterMode] = useState('exclude') // 'exclude' (default: everyone except picked) | 'include' (only picked)
    const [pickedMemberIds, setPickedMemberIds] = useState({}) // { [memberKey]: true } -> empty = calculate from everyone
    const [deductExistingTransfers, setDeductExistingTransfers] = useState(true)
    const [payoutMode, setPayoutMode] = useState('actual') // 'actual' (includes 50%/reduced limits) | 'full' (100%)
    const [memberSearch, setMemberSearch] = useState('')
    const [isMemberDropdownOpen, setIsMemberDropdownOpen] = useState(false)
    const [highlightedMemberIdx, setHighlightedMemberIdx] = useState(0)
    const memberInputRef = useRef(null)
    const memberOptionRefs = useRef([])

    const getMemberKey = (s) => s?.user_id || s?.profiles?.full_name || s?.profiles?.email || 'unknown'

    const submittedMembers = useMemo(() => {
        if (!Array.isArray(submissions) || submissions.length === 0) return []
        const byMember = new Map()
        for (const s of submissions) {
            if (!s || s.is_deleted) continue
            const key = getMemberKey(s)
            if (!byMember.has(key)) {
                byMember.set(key, {
                    id: key,
                    name: s.profiles?.full_name || s.profiles?.email || 'ไม่ระบุ',
                    totalAmount: 0,
                    count: 0
                })
            }
            const entry = byMember.get(key)
            entry.totalAmount += Number(s.amount) || 0
            entry.count += 1
        }
        return [...byMember.values()].sort((a, b) => b.totalAmount - a.totalAmount)
    }, [submissions])

    const pickedMembers = useMemo(
        () => submittedMembers.filter(m => !!pickedMemberIds[m.id]),
        [submittedMembers, pickedMemberIds]
    )

    const hasPickedMembers = pickedMembers.length > 0

    const includedMembers = useMemo(() => {
        if (!hasPickedMembers) return submittedMembers
        if (memberFilterMode === 'exclude') {
            return submittedMembers.filter(m => !pickedMemberIds[m.id])
        }
        return submittedMembers.filter(m => !!pickedMemberIds[m.id])
    }, [submittedMembers, pickedMemberIds, memberFilterMode, hasPickedMembers])

    const filteredSubmissions = useMemo(() => {
        if (!Array.isArray(submissions)) return []
        if (!hasPickedMembers) return submissions
        if (memberFilterMode === 'exclude') {
            return submissions.filter(s => s && !pickedMemberIds[getMemberKey(s)])
        }
        return submissions.filter(s => s && !!pickedMemberIds[getMemberKey(s)])
    }, [submissions, pickedMemberIds, memberFilterMode, hasPickedMembers])

    const includedTotalAmount = useMemo(
        () => includedMembers.reduce((sum, m) => sum + m.totalAmount, 0),
        [includedMembers]
    )

    const dropdownMembers = useMemo(() => {
        const q = memberSearch.trim().toLowerCase()
        return submittedMembers.filter(m => {
            if (pickedMemberIds[m.id]) return false
            if (!q) return true
            return m.name.toLowerCase().includes(q)
        })
    }, [submittedMembers, pickedMemberIds, memberSearch])

    if (!show) return null

    const currencySymbol = round?.currency_symbol || '฿'
    const setPrice = round?.set_prices?.['4_top'] || 120

    const handlePickMember = (memberId) => {
        setPickedMemberIds(prev => ({ ...prev, [memberId]: true }))
        setMemberSearch('')
        setHighlightedMemberIdx(0)
    }

    const handleMemberSearchKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault()
            if (!isMemberDropdownOpen) {
                setIsMemberDropdownOpen(true)
                setHighlightedMemberIdx(0)
                return
            }
            if (dropdownMembers.length === 0) return
            const nextIdx = (highlightedMemberIdx + 1) % dropdownMembers.length
            setHighlightedMemberIdx(nextIdx)
            memberOptionRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' })
        } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            if (!isMemberDropdownOpen) {
                setIsMemberDropdownOpen(true)
                setHighlightedMemberIdx(Math.max(0, dropdownMembers.length - 1))
                return
            }
            if (dropdownMembers.length === 0) return
            const nextIdx = (highlightedMemberIdx - 1 + dropdownMembers.length) % dropdownMembers.length
            setHighlightedMemberIdx(nextIdx)
            memberOptionRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' })
        } else if (e.key === 'Enter') {
            if (!isMemberDropdownOpen || dropdownMembers.length === 0) return
            e.preventDefault()
            const safeIdx = Math.min(highlightedMemberIdx, dropdownMembers.length - 1)
            const chosen = dropdownMembers[safeIdx]
            if (chosen) handlePickMember(chosen.id)
        } else if (e.key === 'Escape') {
            if (isMemberDropdownOpen) {
                e.preventDefault()
                setIsMemberDropdownOpen(false)
            }
        }
    }

    const handleUnpickMember = (memberId) => {
        setPickedMemberIds(prev => {
            const next = { ...prev }
            delete next[memberId]
            return next
        })
    }

    const handleClearPickedMembers = () => {
        setPickedMemberIds({})
        setMemberSearch('')
    }

    const handleSwitchMemberFilterMode = (nextMode) => {
        if (nextMode === memberFilterMode) return
        setMemberFilterMode(nextMode)
        setPickedMemberIds({})
        setMemberSearch('')
        setIsMemberDropdownOpen(false)
    }

    // ---- Formula-based analysis (runs in Web Worker to avoid blocking UI) ----
    const handleFormulaAnalyze = () => {
        const budgetNum = parseInt(budget)
        if (!budgetNum || budgetNum <= 0) { setError('กรุณากรอกวงเงินสู้'); return }
        if (submittedMembers.length > 0 && includedMembers.length === 0) {
            setError('กรุณาเหลือสมาชิกอย่างน้อย 1 คนเพื่อนำมาคำนวณ')
            return
        }

        const memberFilterNote = submittedMembers.length > 0
            ? (!hasPickedMembers
                ? `คำนวณจากทุกคน (${submittedMembers.length} คน)`
                : memberFilterMode === 'exclude'
                    ? `คำนวณจาก ${includedMembers.length}/${submittedMembers.length} คน (ยกเว้น ${pickedMembers.length} คน)`
                    : `คำนวณเฉพาะ ${includedMembers.length}/${submittedMembers.length} คน`)
            : null

        setLoading(true); setError(null); setResult(null); setMode('formula')

        const worker = new Worker(
            new URL('../../utils/scenarioWorker.js', import.meta.url),
            { type: 'module' }
        )

        worker.onmessage = (e) => {
            worker.terminate()
            const { success, result: res, error: errMsg } = e.data
            if (!success) {
                console.error('Formula worker error:', errMsg)
                setError(errMsg || 'เกิดข้อผิดพลาดในการคำนวณ')
                setLoading(false)
                return
            }
            const pre = res.pre_transfer
            const risk = getRiskLevel(pre.worst_case_net, budgetNum)
            setResult({
                source: 'formula',
                data: {
                    analysis: {
                        budget: budgetNum, risk_level: risk,
                        worst_case_payout: pre.worst_case_payout,
                        worst_case_number: pre.worst_case_number,
                        worst_case_net: pre.worst_case_net,
                        best_case_payout: pre.best_case_payout,
                        best_case_number: pre.best_case_number,
                        best_case_net: pre.best_case_net,
                        summary: pre.scenarios_over_budget > 0
                            ? `มี ${pre.scenarios_over_budget} scenarios เกินงบ แนะนำตีออก ${res.recommendations.length} รายการ`
                            : 'ทุก scenario อยู่ในวงเงินสู้ ไม่ต้องตีออก'
                    },
                    recommendations: res.recommendations
                },
                meta: {
                    total_bet: pre.total_income, total_commission: pre.total_commission,
                    base_profit: pre.base_profit,
                    worst_case_payout: pre.worst_case_payout,
                    worst_case_number: pre.worst_case_number,
                    scenario_count: pre.total_scenarios,
                    scenarios_over_budget: pre.scenarios_over_budget,
                    item_count: res.betItems.length
                },
                post_transfer: res.post_transfer,
                memberFilterNote,
                deductedTransfers: deductExistingTransfers,
                payoutMode
            })
            const autoSelect = {}
            res.recommendations.forEach((_, i) => { autoSelect[i] = true })
            setSelectedRecs(autoSelect)
            setLoading(false)
        }

        worker.onerror = (e) => {
            worker.terminate()
            console.error('Formula worker error:', e)
            setError('เกิดข้อผิดพลาดในการคำนวณ')
            setLoading(false)
        }

        const annotatedSubmissions = filteredSubmissions.map(s => ({
            ...s,
            effective_payout_percent: resolveEffectivePayoutPercent(s, numberLimits)
        }))

        worker.postMessage({
            submissions: annotatedSubmissions,
            transfers: deductExistingTransfers ? (transfers || []) : [],
            userSettingsMap: userSettingsMap || {},
            lotteryType: round.lottery_type,
            budget: budgetNum,
            setPrice,
            payoutMode
        })
    }

    // ---- AI-based analysis (calls Edge Function) ----
    const handleAIAnalyze = async () => {
        const budgetNum = parseInt(budget)
        if (!budgetNum || budgetNum <= 0) { setError('กรุณากรอกวงเงินสู้'); return }

        setLoading(true); setError(null); setResult(null); setMode('ai')
        try {
            const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
            const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
            const response = await fetch(`${supabaseUrl}/functions/v1/ai-analyze-transfers`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${supabaseAnonKey}`,
                    'apikey': supabaseAnonKey
                },
                body: JSON.stringify({
                    round_id: round.id, budget: budgetNum,
                    dealer_id: user.id, lottery_type: round.lottery_type,
                    currency_symbol: currencySymbol
                })
            })
            const data = await response.json()
            if (!data?.success) throw new Error(data?.message || 'AI analysis failed')
            setResult({ ...data, source: 'ai' })
            const autoSelect = {}
            data.data?.recommendations?.forEach((_, i) => { autoSelect[i] = true })
            setSelectedRecs(autoSelect)
        } catch (err) {
            console.error('AI error:', err)
            setError(err.message || 'เกิดข้อผิดพลาดในการวิเคราะห์')
        } finally { setLoading(false) }
    }

    const toggleRec = (index) => {
        setSelectedRecs(prev => ({ ...prev, [index]: !prev[index] }))
    }

    const toggleSelectAll = () => {
        const recs = result?.data?.recommendations || []
        const allSelected = recs.every((_, i) => selectedRecs[i])
        const newSelected = {}
        if (!allSelected) {
            recs.forEach((_, i) => { newSelected[i] = true })
        }
        setSelectedRecs(newSelected)
    }

    const handleApply = () => {
        if (!result?.data?.recommendations) return
        const selected = result.data.recommendations.filter((_, i) => selectedRecs[i])
        if (selected.length === 0) return
        onApplyRecommendations(selected)
        onClose()
    }

    const resetAnalysis = () => { setResult(null); setSelectedRecs({}); setMode(null); setError(null) }

    const selectedCount = Object.values(selectedRecs).filter(Boolean).length
    const totalTransferAmount = result?.data?.recommendations
        ?.filter((_, i) => selectedRecs[i])
        ?.reduce((sum, r) => sum + (r.transfer_amount || 0), 0) || 0

    const analysis = result?.data?.analysis
    const recommendations = result?.data?.recommendations || []
    const meta = result?.meta
    const postTransfer = result?.post_transfer

    return (
        <div className="modal-overlay ai-analysis-modal-overlay" onClick={onClose}>
            <div className="modal-content ai-analysis-modal-content" onClick={e => e.stopPropagation()}>
                <div className="ai-analysis-modal-header">
                    <h3 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
                        <FiCpu style={{ color: 'var(--color-primary)' }} /> วิเคราะห์ตีออก
                    </h3>
                    <button className="btn btn-ghost" onClick={onClose} style={{ fontSize: '1.25rem', padding: '0.25rem' }}>✕</button>
                </div>

                <div className="ai-analysis-modal-body">

                {/* Budget Input + Mode Selection */}
                {!result && !loading && (
                    <div style={{ marginBottom: '1.5rem' }}>
                        <p style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem', marginBottom: '1rem' }}>
                            กรอกวงเงินที่คุณพร้อมสู้ แล้วกดคำนวณตีออก
                        </p>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>
                            วงเงินสู้ ({currencySymbol})
                        </label>
                        <input
                            type="number"
                            className="form-input"
                            placeholder="เช่น 500000"
                            value={budget}
                            onChange={e => setBudget(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleFormulaAnalyze()}
                            style={{ width: '100%', fontSize: '1.1rem', marginBottom: '0.75rem' }}
                            autoFocus
                        />

                        {/* Quick budget buttons */}
                        <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                            {[100000, 200000, 500000, 1000000, 2000000].map(amt => (
                                <button 
                                    key={amt}
                                    className="btn btn-outline" 
                                    onClick={() => setBudget(amt.toString())}
                                    style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem' }}
                                >
                                    {currencySymbol}{amt.toLocaleString()}
                                </button>
                            ))}
                        </div>

                        {/* Member Chip Filter (Include all by default; click chip to exclude/include) */}
                        {isLoadingSubmissions && submittedMembers.length === 0 ? (
                            <div style={{
                                marginBottom: '1.1rem',
                                padding: '0.9rem 1rem',
                                borderRadius: '10px',
                                background: 'rgba(6, 182, 212, 0.08)',
                                border: '1px solid rgba(6, 182, 212, 0.3)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.7rem',
                                fontSize: '0.84rem',
                                color: '#67e8f9',
                                fontWeight: 500
                            }}>
                                <span
                                    aria-hidden="true"
                                    style={{
                                        width: '18px',
                                        height: '18px',
                                        flexShrink: 0,
                                        borderRadius: '50%',
                                        border: '2.5px solid rgba(103, 232, 249, 0.25)',
                                        borderTopColor: '#22d3ee',
                                        display: 'inline-block',
                                        animation: 'spin 0.8s linear infinite'
                                    }}
                                />
                                <span>กำลังโหลดโพยและรายชื่อสมาชิกของงวดนี้... (สามารถกรอกวงเงินสู้รอไว้ได้เลย)</span>
                            </div>
                        ) : submittedMembers.length > 0 && (
                            <div style={{
                                marginBottom: '1.1rem',
                                padding: '0.75rem 0.85rem',
                                borderRadius: '10px',
                                background: 'rgba(255, 255, 255, 0.03)',
                                border: '1px solid var(--color-border)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.55rem'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.45rem' }}>
                                    <span style={{ fontSize: '0.84rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                                        <FiUsers size={14} style={{ color: 'var(--color-primary, #f59e0b)' }} />
                                        {!hasPickedMembers
                                            ? `สมาชิกที่นำมาคำนวณ: ทุกคน (${submittedMembers.length} คน)`
                                            : memberFilterMode === 'exclude'
                                                ? `คำนวณ ${includedMembers.length}/${submittedMembers.length} คน (ยกเว้น ${pickedMembers.length} คน)`
                                                : `คำนวณเฉพาะ ${includedMembers.length}/${submittedMembers.length} คน`}
                                    </span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                        <div style={{
                                            display: 'inline-flex',
                                            borderRadius: '7px',
                                            border: '1px solid var(--color-border)',
                                            overflow: 'hidden',
                                            background: 'var(--color-surface, #0f172a)'
                                        }}>
                                            <button
                                                type="button"
                                                onClick={() => handleSwitchMemberFilterMode('exclude')}
                                                style={{
                                                    padding: '0.2rem 0.55rem',
                                                    fontSize: '0.72rem',
                                                    fontWeight: memberFilterMode === 'exclude' ? 700 : 400,
                                                    border: 'none',
                                                    cursor: 'pointer',
                                                    background: memberFilterMode === 'exclude' ? 'rgba(239, 68, 68, 0.2)' : 'transparent',
                                                    color: memberFilterMode === 'exclude' ? '#f87171' : 'var(--color-text-muted)'
                                                }}
                                            >
                                                ยกเว้น
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleSwitchMemberFilterMode('include')}
                                                style={{
                                                    padding: '0.2rem 0.55rem',
                                                    fontSize: '0.72rem',
                                                    fontWeight: memberFilterMode === 'include' ? 700 : 400,
                                                    border: 'none',
                                                    borderLeft: '1px solid var(--color-border)',
                                                    cursor: 'pointer',
                                                    background: memberFilterMode === 'include' ? 'rgba(16, 185, 129, 0.22)' : 'transparent',
                                                    color: memberFilterMode === 'include' ? '#34d399' : 'var(--color-text-muted)'
                                                }}
                                            >
                                                เลือกเฉพาะ
                                            </button>
                                        </div>
                                        {hasPickedMembers && (
                                            <button
                                                type="button"
                                                className="btn btn-outline btn-sm"
                                                onClick={handleClearPickedMembers}
                                                style={{ fontSize: '0.72rem', padding: '0.18rem 0.5rem' }}
                                            >
                                                ล้าง
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)' }}>
                                    {memberFilterMode === 'exclude'
                                        ? 'ค่าเริ่มต้นคำนวณจากทุกคน — ค้นหาหรือเลือกชื่อด้านล่างเฉพาะคนที่ไม่ต้องการนำมาคำนวณ'
                                        : 'ค่าเริ่มต้นคำนวณจากทุกคน — ค้นหาหรือเลือกชื่อด้านล่างเพื่อคำนวณเฉพาะสมาชิกที่ระบุ'}
                                </div>

                                {/* Searchable Member Picker Dropdown */}
                                <div style={{ position: 'relative' }}>
                                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                        <input
                                            ref={memberInputRef}
                                            type="text"
                                            className="form-input"
                                            placeholder={memberFilterMode === 'exclude'
                                                ? 'ค้นหาหรือคลิกเลือกสมาชิกที่ต้องการยกเว้น...'
                                                : 'ค้นหาหรือคลิกเลือกสมาชิกที่ต้องการนำมาคำนวณ...'}
                                            value={memberSearch}
                                            onFocus={() => {
                                                setIsMemberDropdownOpen(true)
                                                setHighlightedMemberIdx(0)
                                            }}
                                            onBlur={() => setTimeout(() => setIsMemberDropdownOpen(false), 160)}
                                            onKeyDown={handleMemberSearchKeyDown}
                                            onChange={e => {
                                                setMemberSearch(e.target.value)
                                                setHighlightedMemberIdx(0)
                                                setIsMemberDropdownOpen(true)
                                            }}
                                            style={{
                                                fontSize: '0.82rem',
                                                padding: memberSearch ? '0.42rem 2rem 0.42rem 0.65rem' : '0.42rem 0.65rem',
                                                width: '100%',
                                                boxSizing: 'border-box'
                                            }}
                                        />
                                        {memberSearch && (
                                            <button
                                                type="button"
                                                aria-label="ล้างคำค้นหา"
                                                title="ล้างคำค้นหา"
                                                onMouseDown={(e) => {
                                                    e.preventDefault()
                                                    setMemberSearch('')
                                                    setHighlightedMemberIdx(0)
                                                    setIsMemberDropdownOpen(true)
                                                    memberInputRef.current?.focus()
                                                }}
                                                style={{
                                                    position: 'absolute',
                                                    right: '0.45rem',
                                                    width: '20px',
                                                    height: '20px',
                                                    borderRadius: '50%',
                                                    border: 'none',
                                                    background: 'rgba(255, 255, 255, 0.14)',
                                                    color: 'var(--color-text-muted)',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    fontSize: '0.8rem',
                                                    lineHeight: 1,
                                                    cursor: 'pointer',
                                                    padding: 0
                                                }}
                                            >
                                                ×
                                            </button>
                                        )}
                                    </div>
                                    {isMemberDropdownOpen && (
                                        <div style={{
                                            position: 'absolute',
                                            top: 'calc(100% + 4px)',
                                            left: 0,
                                            right: 0,
                                            maxHeight: '190px',
                                            overflowY: 'auto',
                                            background: 'var(--color-card, #1e293b)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: '8px',
                                            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                                            zIndex: 30
                                        }}>
                                            {dropdownMembers.length === 0 ? (
                                                <div style={{ padding: '0.6rem 0.75rem', fontSize: '0.78rem', color: 'var(--color-text-muted)', textAlign: 'center' }}>
                                                    {memberSearch.trim() ? 'ไม่พบรายชื่อที่ค้นหา' : 'เลือกครบทุกคนแล้ว'}
                                                </div>
                                            ) : (
                                                dropdownMembers.map((member, idx) => {
                                                    const activeIdx = Math.min(highlightedMemberIdx, dropdownMembers.length - 1)
                                                    const isHighlighted = idx === activeIdx
                                                    return (
                                                        <button
                                                            key={member.id}
                                                            ref={(el) => { memberOptionRefs.current[idx] = el }}
                                                            type="button"
                                                            onMouseEnter={() => setHighlightedMemberIdx(idx)}
                                                            onMouseDown={(e) => {
                                                                e.preventDefault()
                                                                handlePickMember(member.id)
                                                            }}
                                                            style={{
                                                                width: '100%',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'space-between',
                                                                gap: '0.5rem',
                                                                padding: '0.48rem 0.75rem',
                                                                background: isHighlighted
                                                                    ? (memberFilterMode === 'exclude' ? 'rgba(239, 68, 68, 0.16)' : 'rgba(16, 185, 129, 0.18)')
                                                                    : 'transparent',
                                                                border: 'none',
                                                                borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
                                                                color: isHighlighted ? '#fff' : 'var(--color-text-main)',
                                                                fontSize: '0.8rem',
                                                                fontWeight: isHighlighted ? 600 : 400,
                                                                cursor: 'pointer',
                                                                textAlign: 'left'
                                                            }}
                                                        >
                                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {memberFilterMode === 'exclude' ? '🚫 ' : '✓ '}{member.name}
                                                            </span>
                                                            <span style={{ fontSize: '0.74rem', color: isHighlighted ? 'rgba(255,255,255,0.85)' : 'var(--color-text-muted)', flexShrink: 0 }}>
                                                                {currencySymbol}{Math.round(member.totalAmount).toLocaleString()}
                                                            </span>
                                                        </button>
                                                    )
                                                })
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Only render chips for explicitly excluded/included members */}
                                {hasPickedMembers && (
                                    <div className="ai-analysis-member-chips">
                                        {pickedMembers.map(member => {
                                            const isExclude = memberFilterMode === 'exclude'
                                            return (
                                                <button
                                                    key={member.id}
                                                    type="button"
                                                    onClick={() => handleUnpickMember(member.id)}
                                                    title={isExclude
                                                        ? `คลิกเพื่อนำยอดของ ${member.name} กลับมาคำนวณ`
                                                        : `คลิกเพื่อเอา ${member.name} ออกจากรายการที่เลือก`}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '0.35rem',
                                                        padding: '0.28rem 0.62rem',
                                                        borderRadius: '999px',
                                                        fontSize: '0.77rem',
                                                        fontWeight: 600,
                                                        cursor: 'pointer',
                                                        transition: 'all 0.15s ease',
                                                        background: isExclude ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.16)',
                                                        border: `1px solid ${isExclude ? 'rgba(239, 68, 68, 0.45)' : 'rgba(16, 185, 129, 0.45)'}`,
                                                        color: isExclude ? '#f87171' : '#34d399'
                                                    }}
                                                >
                                                    <span>{isExclude ? '🚫' : '✓'}</span>
                                                    <span>{member.name}</span>
                                                    <span style={{ fontSize: '0.71rem', opacity: 0.85 }}>
                                                        ({currencySymbol}{Math.round(member.totalAmount).toLocaleString()})
                                                    </span>
                                                    <span style={{ marginLeft: '0.1rem', opacity: 0.85 }}>×</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}

                                <div style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    flexWrap: 'wrap',
                                    gap: '0.5rem',
                                    paddingTop: '0.45rem',
                                    borderTop: '1px dashed rgba(255, 255, 255, 0.08)',
                                    fontSize: '0.78rem'
                                }}>
                                    <span style={{ color: 'var(--color-text-muted)' }}>
                                        ยอดรับที่จะคำนวณ:{' '}
                                        <strong style={{ color: 'var(--color-warning, #fbbf24)' }}>
                                            {currencySymbol}{Math.round(includedTotalAmount).toLocaleString()}
                                        </strong>
                                    </span>
                                    {(transfers || []).length > 0 && (
                                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', color: 'var(--color-text-main)', userSelect: 'none' }}>
                                            <input
                                                type="checkbox"
                                                checked={deductExistingTransfers}
                                                onChange={e => setDeductExistingTransfers(e.target.checked)}
                                                style={{ width: '14px', height: '14px', accentColor: '#06b6d4', cursor: 'pointer', margin: 0 }}
                                            />
                                            <span>หักยอดที่เคยตีออกแล้ว</span>
                                        </label>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Payout Rate Mode Toggle (Actual reduced limits vs Full 100%) */}
                        <div style={{
                            marginBottom: '1.1rem',
                            padding: '0.65rem 0.85rem',
                            borderRadius: '10px',
                            background: 'rgba(255, 255, 255, 0.03)',
                            border: '1px solid var(--color-border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.5rem'
                        }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
                                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>อัตราจ่ายที่ใช้คำนวณ</span>
                                <span style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                    {payoutMode === 'actual'
                                        ? 'คำนวณตามอัตราจ่ายจริง (รวมเลขอั้นจ่าย 50% / อัตราพิเศษ)'
                                        : 'คำนวณแบบจ่ายเต็ม 100% ทุกเลข (เผื่อกรณีกันเหนียวสูงสุด)'}
                                </span>
                            </div>
                            <div style={{
                                display: 'inline-flex',
                                borderRadius: '8px',
                                border: '1px solid var(--color-border)',
                                overflow: 'hidden',
                                background: 'var(--color-surface, #0f172a)'
                            }}>
                                <button
                                    type="button"
                                    onClick={() => setPayoutMode('actual')}
                                    style={{
                                        padding: '0.32rem 0.7rem',
                                        fontSize: '0.78rem',
                                        fontWeight: payoutMode === 'actual' ? 600 : 400,
                                        border: 'none',
                                        cursor: 'pointer',
                                        background: payoutMode === 'actual' ? 'rgba(16, 185, 129, 0.22)' : 'transparent',
                                        color: payoutMode === 'actual' ? '#34d399' : 'var(--color-text-muted)'
                                    }}
                                >
                                    อัตราจ่ายจริง
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPayoutMode('full')}
                                    style={{
                                        padding: '0.32rem 0.7rem',
                                        fontSize: '0.78rem',
                                        fontWeight: payoutMode === 'full' ? 600 : 400,
                                        border: 'none',
                                        borderLeft: '1px solid var(--color-border)',
                                        cursor: 'pointer',
                                        background: payoutMode === 'full' ? 'rgba(245, 158, 11, 0.22)' : 'transparent',
                                        color: payoutMode === 'full' ? '#fbbf24' : 'var(--color-text-muted)'
                                    }}
                                >
                                    อัตราจ่ายเต็ม 100%
                                </button>
                            </div>
                        </div>

                        {/* Analysis action button */}
                        <div style={{ display: 'flex' }}>
                            <button
                                onClick={handleFormulaAnalyze}
                                disabled={!budget || isLoadingSubmissions || (submittedMembers.length > 0 && includedMembers.length === 0)}
                                style={{
                                    width: '100%', padding: '0.9rem', borderRadius: '10px', cursor: (budget && !isLoadingSubmissions && (submittedMembers.length === 0 || includedMembers.length > 0)) ? 'pointer' : 'default',
                                    background: 'linear-gradient(135deg, #06b6d4, #0891b2)', color: '#fff',
                                    border: 'none', fontWeight: 600, fontSize: '0.95rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                                    opacity: (budget && !isLoadingSubmissions && (submittedMembers.length === 0 || includedMembers.length > 0)) ? 1 : 0.5
                                }}
                            >
                                {isLoadingSubmissions ? (
                                    <span
                                        aria-hidden="true"
                                        style={{
                                            width: '16px',
                                            height: '16px',
                                            flexShrink: 0,
                                            borderRadius: '50%',
                                            border: '2px solid rgba(255, 255, 255, 0.35)',
                                            borderTopColor: '#ffffff',
                                            display: 'inline-block',
                                            animation: 'spin 0.8s linear infinite'
                                        }}
                                    />
                                ) : (
                                    <FiZap />
                                )}
                                <span>{isLoadingSubmissions ? 'กำลังโหลดข้อมูลโพย...' : 'คำนวณตีออก'}</span>
                            </button>
                        </div>

                        {error && (
                            <div style={{ marginTop: '1rem', padding: '0.75rem', background: 'rgba(239,68,68,0.1)', border: '1px solid var(--color-danger)', borderRadius: '8px', color: 'var(--color-danger)', fontSize: '0.875rem' }}>
                                <FiAlertTriangle style={{ marginRight: '0.5rem' }} />{error}
                            </div>
                        )}
                    </div>
                )}

                {/* Loading state */}
                {loading && (
                    <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
                        <div style={{ fontSize: '2rem', marginBottom: '1rem' }}>{mode === 'formula' ? '⚡' : '🤖'}</div>
                        <div style={{ 
                            width: '40px', height: '40px', margin: '0 auto 1rem', 
                            border: '3px solid rgba(99,102,241,0.2)', borderTop: '3px solid var(--color-primary)', 
                            borderRadius: '50%', animation: 'spin 1s linear infinite' 
                        }} />
                        <p style={{ color: 'var(--color-text-muted)' }}>{mode === 'formula' ? 'กำลังคำนวณสูตร...' : 'AI กำลังวิเคราะห์...'}</p>
                        {mode === 'ai' && <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>อาจใช้เวลา 5-15 วินาที</p>}
                    </div>
                )}

                {/* Results */}
                {result && !loading && (
                    <>
                        {/* Source & member filter badges */}
                        <div style={{ marginBottom: '0.75rem', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                            <span style={{
                                padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.75rem', fontWeight: 600,
                                background: result.source === 'formula' ? 'rgba(6,182,212,0.15)' : 'rgba(99,102,241,0.15)',
                                color: result.source === 'formula' ? '#06b6d4' : '#818cf8'
                            }}>
                                {result.source === 'formula' ? '⚡ สูตรคำนวณ' : '🤖 AI วิเคราะห์'}
                            </span>
                            {result.memberFilterNote && (
                                <span style={{
                                    padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.74rem', fontWeight: 500,
                                    background: 'rgba(245, 158, 11, 0.14)',
                                    border: '1px solid rgba(245, 158, 11, 0.35)',
                                    color: '#fbbf24'
                                }}>
                                    👥 {result.memberFilterNote}
                                </span>
                            )}
                            {result.deductedTransfers === false && (
                                <span style={{
                                    padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.74rem', fontWeight: 500,
                                    background: 'rgba(148, 163, 184, 0.14)',
                                    color: 'var(--color-text-muted)'
                                }}>
                                    ไม่หักยอดตีออกเดิม
                                </span>
                            )}
                            {result.payoutMode && (
                                <span style={{
                                    padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.74rem', fontWeight: 500,
                                    background: result.payoutMode === 'actual' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.14)',
                                    border: `1px solid ${result.payoutMode === 'actual' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.35)'}`,
                                    color: result.payoutMode === 'actual' ? '#34d399' : '#fbbf24'
                                }}>
                                    {result.payoutMode === 'actual' ? 'อัตราจ่ายจริง' : 'อัตราจ่ายเต็ม 100%'}
                                </span>
                            )}
                        </div>

                        {/* Analysis Summary */}
                        {analysis && (
                            <div style={{ 
                                marginBottom: '1rem', padding: '1rem', 
                                background: 'var(--color-surface)', borderRadius: '10px',
                                border: `1px solid ${RISK_COLORS[analysis.risk_level] || '#666'}`
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                    <span style={{ fontWeight: 700, fontSize: '1rem' }}>ก่อนตีออก</span>
                                    <span style={{ 
                                        padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.8rem', fontWeight: 600,
                                        background: `${RISK_COLORS[analysis.risk_level]}20`,
                                        color: RISK_COLORS[analysis.risk_level]
                                    }}>
                                        ความเสี่ยง: {RISK_LABELS[analysis.risk_level] || analysis.risk_level}
                                    </span>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.4rem', marginBottom: '0.6rem' }}>
                                    <div style={{ fontSize: '0.8rem' }}>
                                        <span style={{ color: 'var(--color-text-muted)' }}>วงเงินสู้: </span>
                                        <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>{currencySymbol}{analysis.budget?.toLocaleString()}</span>
                                    </div>
                                    <div style={{ fontSize: '0.8rem' }}>
                                        <span style={{ color: 'var(--color-text-muted)' }}>scenarios เกินงบ: </span>
                                        <span style={{ fontWeight: 600, color: (meta?.scenarios_over_budget || 0) > 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>
                                            {meta?.scenarios_over_budget || 0} / {meta?.scenario_count || 0}
                                        </span>
                                    </div>
                                </div>

                                {/* Worst case box */}
                                <div style={{ padding: '0.6rem', borderRadius: '8px', marginBottom: '0.4rem', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.15)' }}>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: '0.15rem' }}>
                                        Worst Case (เลข {analysis.worst_case_number || meta?.worst_case_number || '-'})
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>ต้องจ่าย:</span>
                                        <span style={{ fontWeight: 700, color: 'var(--color-danger)', fontSize: '1rem' }}>
                                            {currencySymbol}{Math.round(analysis.worst_case_payout || meta?.worst_case_payout || 0).toLocaleString()}
                                        </span>
                                    </div>
                                    {analysis.worst_case_net !== undefined && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>กำไร/ขาดทุน:</span>
                                            <span style={{ fontWeight: 700, color: analysis.worst_case_net >= 0 ? 'var(--color-success)' : 'var(--color-danger)', fontSize: '1rem' }}>
                                                {analysis.worst_case_net >= 0 ? '+' : ''}{currencySymbol}{Math.round(analysis.worst_case_net)?.toLocaleString()}
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {/* Best case box */}
                                {analysis.best_case_net !== undefined && (
                                    <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.15)' }}>
                                        <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: '0.15rem' }}>
                                            Best Case (เลข {analysis.best_case_number || '-'})
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                            <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>กำไรสูงสุด:</span>
                                            <span style={{ fontWeight: 700, color: 'var(--color-success)', fontSize: '1rem' }}>
                                                +{currencySymbol}{Math.round(analysis.best_case_net)?.toLocaleString()}
                                            </span>
                                        </div>
                                    </div>
                                )}

                                {analysis.summary && (
                                    <p style={{ fontSize: '0.85rem', color: 'var(--color-text)', margin: '0.5rem 0 0', lineHeight: 1.5 }}>
                                        {analysis.summary}
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Post-transfer summary (formula mode) */}
                        {recommendations.length > 0 && postTransfer && (
                            <div style={{ 
                                marginBottom: '1rem', padding: '0.75rem', 
                                background: 'var(--color-surface)', borderRadius: '10px',
                                border: '1px solid rgba(34,197,94,0.4)'
                            }}>
                                <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: '0.5rem', color: 'var(--color-success)' }}>
                                    หลังตีออก (ถ้าตีทั้งหมด)
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.3rem', fontSize: '0.8rem' }}>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted)' }}>Worst จ่าย: </span>
                                        <span style={{ fontWeight: 600, color: postTransfer.worst_case_payout > analysis?.budget ? 'var(--color-danger)' : 'var(--color-success)' }}>
                                            {currencySymbol}{Math.round(postTransfer.worst_case_payout)?.toLocaleString()}
                                        </span>
                                    </div>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted)' }}>Worst กำไร: </span>
                                        <span style={{ fontWeight: 600, color: postTransfer.worst_case_net >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                                            {postTransfer.worst_case_net >= 0 ? '+' : ''}{currencySymbol}{Math.round(postTransfer.worst_case_net)?.toLocaleString()}
                                        </span>
                                    </div>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted)' }}>Best กำไร: </span>
                                        <span style={{ fontWeight: 600, color: 'var(--color-success)' }}>
                                            +{currencySymbol}{Math.round(postTransfer.best_case_net)?.toLocaleString()}
                                        </span>
                                    </div>
                                    <div>
                                        <span style={{ color: 'var(--color-text-muted)' }}>เกินงบ: </span>
                                        <span style={{ fontWeight: 600, color: postTransfer.scenarios_over_budget > 0 ? 'var(--color-danger)' : 'var(--color-success)' }}>
                                            {postTransfer.scenarios_over_budget} / {postTransfer.total_scenarios}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Recommendations */}
                        {recommendations.length > 0 ? (
                            <>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                    <h4 style={{ margin: 0, fontSize: '0.95rem' }}>
                                        รายการแนะนำตีออก ({recommendations.length} รายการ)
                                    </h4>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.85rem' }}>
                                        <input 
                                            type="checkbox" 
                                            checked={recommendations.length > 0 && recommendations.every((_, i) => selectedRecs[i])}
                                            onChange={toggleSelectAll}
                                            style={{ width: '16px', height: '16px', accentColor: 'var(--color-primary)' }}
                                        />
                                        เลือกทั้งหมด
                                    </label>
                                </div>

                                <div className="ai-analysis-rec-list">
                                    {recommendations.map((rec, i) => (
                                        <label 
                                            key={i} 
                                            style={{ 
                                                display: 'flex', alignItems: 'flex-start', gap: '0.75rem', padding: '0.75rem',
                                                background: selectedRecs[i] ? 'rgba(99,102,241,0.08)' : 'var(--color-surface)',
                                                borderRadius: '8px', marginBottom: '0.5rem', cursor: 'pointer',
                                                border: selectedRecs[i] ? '1px solid var(--color-primary)' : '1px solid transparent',
                                                transition: 'all 0.15s'
                                            }}
                                        >
                                            <input 
                                                type="checkbox" 
                                                checked={!!selectedRecs[i]} 
                                                onChange={() => toggleRec(i)}
                                                style={{ marginTop: '0.2rem', width: '16px', height: '16px', accentColor: 'var(--color-primary)', flexShrink: 0 }}
                                            />
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                                                    <div>
                                                        <span style={{ 
                                                            fontFamily: 'monospace', fontWeight: 700, fontSize: '1.1rem',
                                                            color: 'var(--color-text)', letterSpacing: '0.05em'
                                                        }}>
                                                            {rec.numbers}
                                                        </span>
                                                        <span style={{ 
                                                            marginLeft: '0.5rem', fontSize: '0.75rem', padding: '0.1rem 0.4rem',
                                                            background: 'var(--color-surface-alt, rgba(255,255,255,0.05))', borderRadius: '4px',
                                                            color: 'var(--color-text-muted)'
                                                        }}>
                                                            {BET_TYPES[rec.bet_type] || rec.bet_type}
                                                        </span>
                                                    </div>
                                                    <span style={{ 
                                                        fontWeight: 700, color: 'var(--color-danger)', fontSize: '0.95rem'
                                                    }}>
                                                        ตีออก {currencySymbol}{rec.transfer_amount?.toLocaleString()}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', gap: '1rem', fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: '0.25rem' }}>
                                                    <span>ยอดปัจจุบัน: {currencySymbol}{rec.current_amount?.toLocaleString()}</span>
                                                    <span><FiArrowRight style={{ verticalAlign: 'middle' }} /></span>
                                                    <span>เก็บไว้: {currencySymbol}{rec.keep_amount?.toLocaleString()}</span>
                                                </div>
                                                {rec.reason && (
                                                    <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                                                        💡 {rec.reason}
                                                    </div>
                                                )}
                                            </div>
                                        </label>
                                    ))}
                                </div>
                            </>
                        ) : (
                            <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--color-success)' }}>
                                <FiCheckCircle style={{ fontSize: '2rem', marginBottom: '0.5rem' }} />
                                <p style={{ fontWeight: 600 }}>ไม่จำเป็นต้องตีออก</p>
                                <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                                    ความเสี่ยงอยู่ในระดับที่วงเงินสู้รับไหว
                                </p>
                                <button className="btn btn-outline" onClick={resetAnalysis} style={{ marginTop: '1rem' }}>
                                    วิเคราะห์ใหม่
                                </button>
                            </div>
                        )}

                        {/* Token usage info */}
                        {meta?.tokens_used > 0 && (
                            <div style={{ textAlign: 'right', fontSize: '0.7rem', color: 'var(--color-text-muted)', marginTop: '0.5rem' }}>
                                AI tokens used: {meta.tokens_used}
                            </div>
                        )}
                    </>
                )}
                </div>

                {/* Docked Footer Action Bar (pinned flush at bottom of modal, outside scrollable body) */}
                {result && !loading && recommendations.length > 0 && (
                    <div className="ai-analysis-action-bar">
                        <div className="ai-analysis-action-summary">
                            <span style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                เลือก <strong style={{ color: 'var(--color-text)' }}>{selectedCount}/{recommendations.length}</strong> รายการ
                            </span>
                            <span style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--color-danger)' }}>
                                รวมตีออก: {currencySymbol}{totalTransferAmount.toLocaleString()}
                            </span>
                        </div>
                        <div className="ai-analysis-action-buttons">
                            <button className="btn btn-outline" onClick={resetAnalysis} style={{ justifyContent: 'center' }}>
                                วิเคราะห์ใหม่
                            </button>
                            <button 
                                className="btn btn-primary" 
                                onClick={handleApply} 
                                disabled={selectedCount === 0}
                                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem' }}
                            >
                                <FiCheckCircle /> ยืนยันตีออก ({selectedCount})
                            </button>
                        </div>
                    </div>
                )}
            </div>

            <style>{`
                @keyframes spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
                .ai-analysis-modal-content {
                    max-width: 700px;
                    max-height: 85vh;
                    display: flex;
                    flex-direction: column;
                    overflow: hidden;
                }
                .ai-analysis-modal-header {
                    flex-shrink: 0;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-bottom: 0.9rem;
                    padding-bottom: 0.85rem;
                    border-bottom: 1px solid var(--color-border);
                }
                .ai-analysis-modal-body {
                    flex: 1;
                    min-height: 0;
                    overflow-y: auto;
                    -webkit-overflow-scrolling: touch;
                }
                .ai-analysis-member-chips {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 0.4rem;
                    max-height: 150px;
                    overflow-y: auto;
                    padding: 2px 0;
                }
                .ai-analysis-rec-list {
                    margin-bottom: 0.5rem;
                }
                .ai-analysis-action-bar {
                    flex-shrink: 0;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    gap: 0.75rem;
                    padding: 0.85rem 1rem;
                    background: var(--color-surface);
                    border-radius: 10px;
                    margin-top: 0.75rem;
                    border: 1px solid var(--color-border);
                }
                .ai-analysis-action-summary {
                    display: flex;
                    align-items: center;
                    gap: 0.75rem;
                    flex-wrap: wrap;
                }
                .ai-analysis-action-buttons {
                    display: flex;
                    align-items: center;
                    gap: 0.5rem;
                    flex-shrink: 0;
                }
                @media (max-width: 768px) {
                    .ai-analysis-modal-overlay {
                        padding: 0 !important;
                        align-items: stretch !important;
                        justify-content: stretch !important;
                    }
                    .ai-analysis-modal-content {
                        width: 100vw !important;
                        max-width: 100vw !important;
                        height: 100vh !important;
                        height: 100dvh !important;
                        max-height: 100dvh !important;
                        margin: 0 !important;
                        padding: 0 !important;
                        border-radius: 0 !important;
                        border: none !important;
                    }
                    .ai-analysis-modal-header {
                        margin-bottom: 0;
                        padding: 0.85rem 1rem;
                        background: var(--color-card);
                    }
                    [data-theme="light"] .ai-analysis-modal-header {
                        background: #ffffff;
                    }
                    .ai-analysis-modal-body {
                        padding: 0.85rem 1rem 1rem;
                    }
                    .ai-analysis-member-chips {
                        max-height: 220px;
                    }
                    .ai-analysis-rec-list {
                        margin-bottom: 0.25rem;
                    }
                    .ai-analysis-action-bar {
                        flex-direction: column;
                        align-items: stretch;
                        gap: 0.55rem;
                        margin: 0;
                        padding: 0.7rem 1rem calc(0.75rem + env(safe-area-inset-bottom, 0px));
                        border-radius: 0;
                        border: none;
                        border-top: 1px solid var(--color-border);
                        background: var(--color-card);
                        box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.28);
                    }
                    [data-theme="light"] .ai-analysis-action-bar {
                        background: #ffffff;
                        box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.08);
                    }
                    .ai-analysis-action-summary {
                        justify-content: space-between;
                        width: 100%;
                    }
                    .ai-analysis-action-buttons {
                        display: grid;
                        grid-template-columns: 1fr 1.5fr;
                        gap: 0.55rem;
                        width: 100%;
                    }
                    .ai-analysis-action-buttons .btn {
                        width: 100%;
                        padding: 0.62rem 0.75rem;
                        font-size: 0.88rem;
                    }
                }
            `}</style>
        </div>
    )
}
