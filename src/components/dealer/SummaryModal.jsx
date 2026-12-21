import { useState, useEffect } from 'react'
import { supabase, fetchAllRows } from '../../lib/supabase'
import { FiDollarSign, FiX } from 'react-icons/fi'
import { DEFAULT_COMMISSIONS, DEFAULT_PAYOUTS, DEFAULT_4_SET_SETTINGS, getLotteryTypeKey, normalizeBetType } from '../../constants/lotteryTypes'
import { deriveWinningNumbers } from '../../utils/scenarioCalculator'
import { resolveEffectivePayoutPercent } from '../../utils/numberLimits'
import { resolveSubmissionWinInfo } from '../../utils/submissionPayoutHelper'

export default function SummaryModal({ round, onClose }) {
    const [submissions, setSubmissions] = useState([])
    const [userSettings, setUserSettings] = useState({})
    const [numberLimits, setNumberLimits] = useState([])
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        fetchData()
    }, [round.id])

    async function fetchData() {
        setLoading(true)
        try {
            const [subsRes, settingsRes, limitsRes] = await Promise.all([
                fetchAllRows(
                    (from, to) => supabase
                        .from('submissions')
                        .select(`*, profiles (id, full_name, email)`)
                        .eq('round_id', round.id)
                        .eq('is_deleted', false)
                        .order('created_at', { ascending: false })
                        .range(from, to)
                ),
                supabase
                    .from('user_settings')
                    .select('*')
                    .eq('dealer_id', round.dealer_id),
                supabase
                    .from('number_limits')
                    .select('*')
                    .eq('round_id', round.id)
            ])

            if (subsRes.data) setSubmissions(subsRes.data)

            if (settingsRes.data) {
                const settingsMap = {}
                settingsRes.data.forEach(s => { settingsMap[s.user_id] = s })
                setUserSettings(settingsMap)
            }

            setNumberLimits(limitsRes.data || [])
        } catch (error) {
            console.error('Error fetching data:', error)
        } finally {
            setLoading(false)
        }
    }

    // Map bet_type to settings key for Lao/Hanoi lottery and position bet types
    const getSettingsKey = (betType, lotteryKey) => {
        const normalized = normalizeBetType(betType)
        const POSITION_MAP = {
            'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
            'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom'
        }
        const mapped = POSITION_MAP[normalized] || normalized
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_BET_TYPE_MAP = {
                '3_top': '3_straight',
                '3_tod': '3_tod_single'
            }
            return LAO_BET_TYPE_MAP[mapped] || mapped
        }
        return mapped
    }

    const getCommission = (sub) => {
        // Always recalculate commission from current user_settings so that
        // when the dealer changes commission rates, all entries (old and new)
        // reflect the updated rate — matching user dashboard behaviour.
        const lotteryKey = getLotteryTypeKey(round.lottery_type)
        const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
        const settings = userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]

        // 4_set/4_top: commission is fixed amount per set (บาท/ชุด), not percentage
        if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
            const setPrice = settings?.setPrice || round?.set_prices?.['4_top'] || 120
            const numSets = Math.floor((sub.amount || 0) / setPrice)
            const commRate = settings?.commission !== undefined ? settings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25)
            return numSets * commRate
        }

        if (settings?.commission !== undefined) {
            return settings.isFixed ? settings.commission : sub.amount * (settings.commission / 100)
        }

        let defaultComm = DEFAULT_COMMISSIONS[normalizeBetType(sub.bet_type)] || DEFAULT_COMMISSIONS[sub.bet_type] || 15
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            const LAO_DEFAULTS = {
                'run_top': 10, 'run_bottom': 10,
                'pak_top': 20, 'pak_bottom': 20,
                '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
                '3_top': 20, '3_tod': 20, '3_bottom': 20,
                '4_float': 20, '5_float': 20
            }
            defaultComm = LAO_DEFAULTS[normalizeBetType(sub.bet_type)] !== undefined ? LAO_DEFAULTS[normalizeBetType(sub.bet_type)] : (LAO_DEFAULTS[sub.bet_type] !== undefined ? LAO_DEFAULTS[sub.bet_type] : 20)
        }
        return sub.amount * (defaultComm / 100)
    }

    const getWinInfo = (sub) => {
        if (!round?.is_result_announced || !round?.winning_numbers) return null
        const wn = round.winning_numbers
        const lt = round.lottery_type
        let primaryNumber = ''
        let bottomNumber = ''
        if (lt === 'thai') {
            primaryNumber = wn['6_top'] || wn['3_top'] || ''
            bottomNumber = wn['2_bottom'] || ''
        } else if (lt === 'lao' || lt === 'hanoi') {
            primaryNumber = wn['4_set'] || ''
        } else if (lt === 'stock') {
            primaryNumber = wn['3_top'] || wn['2_top'] || ''
            bottomNumber = wn['2_bottom'] || ''
        }
        const winNums = primaryNumber ? deriveWinningNumbers(primaryNumber, lt, bottomNumber) : null
        const lotteryKey = getLotteryTypeKey(lt)
        const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
        const settings = userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
        let defaultPayout = DEFAULT_PAYOUTS[normalizeBetType(sub.bet_type)] || DEFAULT_PAYOUTS[sub.bet_type] || 1
        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
            if (['2_top', '2_front', '2_center', '2_spread', '2_bottom'].includes(normalizeBetType(sub.bet_type))) {
                defaultPayout = 70
            }
        }
        const payoutRate = settings?.payout !== undefined ? settings.payout : defaultPayout
        const setPrizes = settings?.prizes || DEFAULT_4_SET_SETTINGS.prizes
        return resolveSubmissionWinInfo({
            sub,
            round,
            winNums,
            payoutRate,
            setPrizes,
            numberLimits,
            malaySettings: userSettings?.[sub.user_id]?.lottery_settings?.malay
        })
    }

    const getExpectedPayout = (sub) => {
        if (sub.is_winner) {
            // For 4_set, DB stores single-set prize — multiply by numSets
            if (sub.bet_type === '4_set') {
                const setPrice = round?.set_prices?.['4_top'] || 120
                const numSets = Math.max(1, Math.floor((sub.amount || 0) / setPrice))
                return (sub.prize_amount || 0) * numSets
            }
            if (sub.prize_amount !== undefined && sub.prize_amount !== null && Number(sub.prize_amount) > 0) {
                return Number(sub.prize_amount)
            }

            const lotteryKey = getLotteryTypeKey(round.lottery_type)
            const settingsKey = getSettingsKey(sub.bet_type, lotteryKey)
            const settings = userSettings[sub.user_id]?.lottery_settings?.[lotteryKey]?.[settingsKey]
            const payoutPct = resolveEffectivePayoutPercent(sub, numberLimits) / 100

            if (settings?.payout !== undefined) return sub.amount * settings.payout * payoutPct

            let defaultPayout = DEFAULT_PAYOUTS[normalizeBetType(sub.bet_type)] || DEFAULT_PAYOUTS[sub.bet_type] || 1
            if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
                if (['2_top', '2_front', '2_center', '2_spread', '2_bottom'].includes(normalizeBetType(sub.bet_type))) {
                    defaultPayout = 70
                }
            }
            return sub.amount * defaultPayout * payoutPct
        }

        // Fallback: If round result is announced and winning numbers exist
        if (round?.is_result_announced && round?.winning_numbers) {
            const wi = getWinInfo(sub)
            if (wi && wi.payout > 0) return wi.payout
        }

        return 0
    }

    const userSummaries = submissions.reduce((acc, sub) => {
        const userId = sub.user_id
        if (!acc[userId]) {
            acc[userId] = {
                userId,
                userName: sub.profiles?.full_name || sub.profiles?.email || 'ไม่ระบุชื่อ',
                email: sub.profiles?.email || '',
                totalBet: 0, totalWin: 0, totalCommission: 0, winCount: 0, ticketCount: 0
            }
        }
        const expectedPayout = getExpectedPayout(sub)
        acc[userId].totalBet += sub.amount || 0
        acc[userId].totalWin += expectedPayout
        acc[userId].totalCommission += getCommission(sub)
        acc[userId].ticketCount++
        if (sub.is_winner || expectedPayout > 0) acc[userId].winCount++
        return acc
    }, {})

    const userList = Object.values(userSummaries).sort((a, b) => {
        const aNet = a.totalWin + a.totalCommission - a.totalBet
        const bNet = b.totalWin + b.totalCommission - b.totalBet
        return bNet - aNet
    })

    const grandTotalBet = userList.reduce((sum, u) => sum + u.totalBet, 0)
    const grandTotalWin = userList.reduce((sum, u) => sum + u.totalWin, 0)
    const grandTotalCommission = userList.reduce((sum, u) => sum + u.totalCommission, 0)
    const dealerProfit = grandTotalBet - grandTotalWin - grandTotalCommission

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal modal-xl" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3><FiDollarSign /> สรุปยอดได้-เสีย - {round.lottery_name}</h3>
                    <button className="modal-close" onClick={onClose}><FiX /></button>
                </div>

                <div className="modal-body">
                    <div className="user-summary-card total-card" style={{ marginBottom: '1.5rem' }}>
                        <div className="user-summary-header">
                            <div className="user-info">
                                <span className="user-name">สรุปยอดรวม</span>
                                <span className="user-email">{userList.length} คน, {submissions.length} รายการ</span>
                            </div>
                            <div className={`net-amount ${dealerProfit >= 0 ? 'positive' : 'negative'}`}>
                                {dealerProfit >= 0 ? '+' : ''}{round.currency_symbol}{dealerProfit.toLocaleString()}
                            </div>
                        </div>
                        <div className="user-summary-details">
                            <div className="detail-item">
                                <span className="detail-label">ยอดแทงรวม</span>
                                <span className="detail-value">{round.currency_symbol}{grandTotalBet.toLocaleString()}</span>
                            </div>
                            <div className="detail-item">
                                <span className="detail-label">ยอดจ่ายรางวัล</span>
                                <span className="detail-value text-danger">{round.currency_symbol}{grandTotalWin.toLocaleString()}</span>
                            </div>
                            <div className="detail-item">
                                <span className="detail-label">ถูกรางวัล</span>
                                <span className="detail-value">{submissions.filter(s => s.is_winner).length} รายการ</span>
                            </div>
                            <div className="detail-item">
                                <span className="detail-label">กำไร/ขาดทุน</span>
                                <span className={`detail-value ${dealerProfit >= 0 ? 'text-success' : 'text-danger'}`}>
                                    {dealerProfit >= 0 ? '+' : ''}{round.currency_symbol}{dealerProfit.toLocaleString()}
                                </span>
                            </div>
                        </div>
                    </div>

                    <h4 style={{ marginTop: '1.5rem', marginBottom: '1rem' }}>รายละเอียดแต่ละคน</h4>

                    {loading ? (
                        <div className="loading-state"><div className="spinner"></div></div>
                    ) : userList.length === 0 ? (
                        <p className="text-muted">ไม่มีรายการส่งเลขในงวดนี้</p>
                    ) : (
                        <div className="user-summary-list">
                            {userList.map(user => {
                                const net = user.totalWin + user.totalCommission - user.totalBet
                                return (
                                    <div key={user.userId} className={`user-summary-card ${net > 0 ? 'winner' : net < 0 ? 'loser' : ''}`}>
                                        <div className="user-summary-header">
                                            <div className="user-info">
                                                <span className="user-name">{user.userName}</span>
                                                <span className="user-email">{user.email}</span>
                                            </div>
                                            <div className={`net-amount ${net > 0 ? 'positive' : net < 0 ? 'negative' : ''}`}>
                                                {net > 0 ? '+' : ''}{round.currency_symbol}{net.toLocaleString()}
                                            </div>
                                        </div>
                                        <div className="user-summary-details">
                                            <div className="detail-item">
                                                <span className="detail-label">แทง</span>
                                                <span className="detail-value">{user.ticketCount} รายการ</span>
                                            </div>
                                            <div className="detail-item">
                                                <span className="detail-label">ยอดแทง</span>
                                                <span className="detail-value">{round.currency_symbol}{user.totalBet.toLocaleString()}</span>
                                            </div>
                                            <div className="detail-item">
                                                <span className="detail-label">ค่าคอม</span>
                                                <span className="detail-value" style={{ color: 'var(--color-warning)' }}>{round.currency_symbol}{user.totalCommission.toLocaleString()}</span>
                                            </div>
                                            <div className="detail-item">
                                                <span className="detail-label">ถูก/ยอดได้</span>
                                                <span className={`detail-value ${user.totalWin > 0 ? 'text-success' : ''}`}>
                                                    {user.winCount > 0 ? `${user.winCount}/${round.currency_symbol}${user.totalWin.toLocaleString()}` : '-'}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="user-summary-footer">
                                            {net > 0 ? (
                                                <span className="status-badge won">ต้องจ่าย {round.currency_symbol}{net.toLocaleString()}</span>
                                            ) : net < 0 ? (
                                                <span className="status-badge lost">ต้องเก็บ {round.currency_symbol}{Math.abs(net).toLocaleString()}</span>
                                            ) : (
                                                <span className="status-badge pending">เสมอ</span>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>

                <div className="modal-footer">
                    <button className="btn btn-secondary" onClick={onClose}>ปิด</button>
                </div>
            </div>
        </div>
    )
}
