import { useState, useEffect } from 'react'
import { FiMessageSquare, FiX, FiCheck, FiRotateCcw } from 'react-icons/fi'
import { supabase } from '../../lib/supabase'
import { useToast } from '../../contexts/ToastContext'
import { LOTTERY_TYPES } from '../../constants/lotteryTypes'
import { DEFAULT_INACTIVE_ROUND_MESSAGE, resolveRoundInactiveMessage } from '../../utils/roundInactiveNotice'

export default function InactiveNoticeModal({ isOpen, round, onClose, onSaved }) {
    const { toast } = useToast()
    const [message, setMessage] = useState(DEFAULT_INACTIVE_ROUND_MESSAGE)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        if (isOpen && round) {
            setMessage(resolveRoundInactiveMessage(round))
        }
    }, [isOpen, round])

    if (!isOpen || !round) return null

    const handleSave = async (e) => {
        if (e) e.preventDefault()
        const finalMessage = (message || '').trim() || DEFAULT_INACTIVE_ROUND_MESSAGE
        setSaving(true)
        try {
            const { error } = await supabase
                .from('lottery_rounds')
                .update({ inactive_message: finalMessage })
                .eq('id', round.id)

            if (error) throw error

            toast.success('บันทึกข้อความแจ้งสมาชิกเรียบร้อยแล้ว')
            if (onSaved) {
                onSaved({ ...round, inactive_message: finalMessage })
            }
            onClose()
        } catch (err) {
            console.error('Error updating inactive message:', err)
            toast.error('ไม่สามารถบันทึกข้อความได้: ' + (err.message || 'เกิดข้อผิดพลาด'))
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal" style={{ maxWidth: '480px', width: '92%' }} onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
                        <FiMessageSquare /> ข้อความแจ้งเมื่อปิดรับแทง
                    </h3>
                    <button type="button" className="modal-close" onClick={onClose} aria-label="ปิด">
                        <FiX />
                    </button>
                </div>

                <form onSubmit={handleSave}>
                    <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <span className={`lottery-badge ${round.lottery_type}`}>
                                {LOTTERY_TYPES[round.lottery_type] || round.lottery_type}
                            </span>
                            <span style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                                {round.lottery_name || LOTTERY_TYPES[round.lottery_type]}
                            </span>
                            <span style={{
                                fontSize: '0.75rem',
                                padding: '0.15rem 0.45rem',
                                borderRadius: '6px',
                                background: round.is_active ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                color: round.is_active ? '#22c55e' : '#f87171',
                                fontWeight: 600
                            }}>
                                {round.is_active ? 'เปิดอยู่' : 'ปิดอยู่'}
                            </span>
                        </div>

                        <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <label className="form-label" style={{ margin: 0 }}>
                                    ข้อความที่จะแสดงให้สมาชิกเห็นขณะปุ่มเป็น &quot;ปิดอยู่&quot;
                                </label>
                                <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => setMessage(DEFAULT_INACTIVE_ROUND_MESSAGE)}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.2rem 0.55rem', fontSize: '0.75rem' }}
                                >
                                    <FiRotateCcw size={12} /> ใช้ค่าเริ่มต้น
                                </button>
                            </div>
                            <textarea
                                className="form-input"
                                rows={3}
                                maxLength={300}
                                value={message}
                                onChange={e => setMessage(e.target.value)}
                                placeholder="เช่น วันนี้เป็นวันชาติลาว ปิดรับ 1 วันครับ"
                                style={{ width: '100%', resize: 'vertical', fontSize: '0.9rem', lineHeight: 1.5 }}
                                autoFocus
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.25rem', fontSize: '0.74rem', color: 'var(--color-text-muted)' }}>
                                <span>แสดงทั้งในแชท LINE Bot และหน้าเว็บของสมาชิก</span>
                                <span>{(message || '').length}/300</span>
                            </div>
                        </div>
                    </div>

                    <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                            ยกเลิก
                        </button>
                        <button type="submit" className="btn btn-primary" disabled={saving} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                            <FiCheck /> {saving ? 'กำลังบันทึก...' : 'บันทึกข้อความ'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
