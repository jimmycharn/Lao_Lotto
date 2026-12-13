import { useState } from 'react'
import {
    FiCheck,
    FiAlertCircle,
    FiClock,
    FiSearch,
    FiEdit2,
    FiTrash2,
    FiX,
    FiSave,
    FiDatabase,
    FiList
} from 'react-icons/fi'
import { isMalayLottery, MALAY_PROVIDER_META, parseQuickPasteMalay23 } from '../../utils/malay4dHelper'

function formatLotteryTypeLabel(lotteryType) {
    if (MALAY_PROVIDER_META[lotteryType]) return MALAY_PROVIDER_META[lotteryType].label
    return lotteryType || '-'
}

function formatThaiDateSlash(dateStr) {
    if (!dateStr) return '-'
    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (!match) return dateStr
    const yearBE = Number(match[1]) + 543
    return `${match[3]}/${match[2]}/${yearBE}`
}

export default function AICrawlerTab({
    aiCrawlerResults,
    aiCrawlerJobs,
    testingCrawler,
    aiSearchModalOpen,
    setAiSearchModalOpen,
    aiSearchLotteryType,
    setAiSearchLotteryType,
    aiSearchRoundDate,
    setAiSearchRoundDate,
    onRunCrawler,
    onDeleteJob,
    onDeleteResult,
    onEditResult,
    manualResultOpen,
    openManualResultForm,
    closeManualResultForm,
    editingResult,
    manualLotteryType,
    setManualLotteryType,
    manualRoundDate,
    setManualRoundDate,
    manualInputs,
    setManualInputs,
    handleManualInputChange,
    submitManualResult,
    manualSaving
}) {
    const [subTab, setSubTab] = useState('results') // 'results' | 'jobs'
    const [malayPasteText, setMalayPasteText] = useState('')

    const handleMalayQuickPaste = () => {
        const parsed = parseQuickPasteMalay23(malayPasteText)
        setManualInputs(prev => ({
            ...prev,
            prize_1: parsed.prize_1,
            prize_2: parsed.prize_2,
            prize_3: parsed.prize_3,
            special: parsed.special,
            consolation: parsed.consolation
        }))
        setMalayPasteText('')
    }

    const handleMalayArrayChange = (field, idx, value) => {
        const cleaned = String(value || '').replace(/\D/g, '').slice(0, 4)
        setManualInputs(prev => {
            const arr = Array.isArray(prev[field]) ? [...prev[field]] : Array(10).fill('')
            while (arr.length < 10) arr.push('')
            arr[idx] = cleaned
            return { ...prev, [field]: arr }
        })
    }

    const successJobs = aiCrawlerJobs.filter(j => j.status === 'success')
    const failedJobs = aiCrawlerJobs.filter(j => j.status === 'failed')
    const pendingJobs = aiCrawlerJobs.filter(j => j.status === 'pending' || j.status === 'running')

    return (
        <div className="sa-section-stack">
            {/* Compact Top Action Bar */}
            <div className="card">
                <div className="card-body sa-crawler-header">
                    <div>
                        <h3 className="sa-card-title">AI ค้นหาผลรางวัลอัตโนมัติ</h3>
                        <p className="sa-card-sub">
                            ระบบดึงผลรางวัลกลางอัตโนมัติทุก 10 นาที หรือสั่งค้นหา/บันทึกผลด้วยตนเอง
                        </p>
                    </div>
                    <div className="sa-action-wrap">
                        <button
                            className="btn btn-primary btn-sm"
                            onClick={() => setAiSearchModalOpen(true)}
                            disabled={testingCrawler}
                        >
                            <FiSearch /> {testingCrawler ? 'กำลังค้นหา...' : 'ค้นหาทันที'}
                        </button>
                        <button
                            className="btn btn-success btn-sm"
                            onClick={openManualResultForm}
                        >
                            <FiEdit2 /> ป้อนผลรางวัลเอง
                        </button>
                    </div>
                </div>
            </div>

            {/* Compact KPI Strip */}
            <div className="stats-grid sa-stats-compact">
                <div className="stat-card">
                    <div className="stat-icon" style={{ background: 'rgba(16, 185, 129, 0.2)' }}>
                        <FiCheck style={{ color: 'var(--color-success, #38ef7d)' }} />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">งานสำเร็จ</span>
                        <span className="stat-value">{successJobs.length}</span>
                    </div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon" style={{ background: 'rgba(239, 68, 68, 0.2)' }}>
                        <FiAlertCircle style={{ color: 'var(--color-danger, #f5576c)' }} />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">งานล้มเหลว</span>
                        <span className="stat-value">{failedJobs.length}</span>
                    </div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon" style={{ background: 'rgba(245, 158, 11, 0.2)' }}>
                        <FiClock style={{ color: 'var(--color-warning, #ffc107)' }} />
                    </div>
                    <div className="stat-info">
                        <span className="stat-label">รอ / กำลังทำงาน</span>
                        <span className="stat-value">{pendingJobs.length}</span>
                    </div>
                </div>
            </div>

            {/* Sub-Tabs */}
            <div className="sa-subtabs" role="tablist" aria-label="ข้อมูลผลรางวัล AI">
                <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === 'results'}
                    className={`sa-subtab-btn ${subTab === 'results' ? 'active' : ''}`}
                    onClick={() => setSubTab('results')}
                >
                    <FiDatabase /> ผลรางวัลที่พบ ({aiCrawlerResults.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={subTab === 'jobs'}
                    className={`sa-subtab-btn ${subTab === 'jobs' ? 'active' : ''}`}
                    onClick={() => setSubTab('jobs')}
                >
                    <FiList /> สถานะงานค้นหา ({aiCrawlerJobs.length})
                </button>
            </div>

            {/* Tab 1: Results */}
            {subTab === 'results' && (
                <div className="data-table-container sa-table-region" tabIndex={0} role="region" aria-label="ผลรางวัลที่ค้นเจอ">
                    <table className="data-table sa-responsive-table">
                        <thead>
                            <tr>
                                <th>หวย</th>
                                <th>งวดวันที่</th>
                                <th>เลขหลัก / รอง</th>
                                <th>3 ตัว 4 ชุด</th>
                                <th>3 ตัวบน / 2 ตัวล่าง</th>
                                <th>ยืนยัน</th>
                                <th>จัดการ</th>
                            </tr>
                        </thead>
                        <tbody>
                            {aiCrawlerResults.map(r => (
                                <tr
                                    key={r.id}
                                    onContextMenu={(e) => { e.preventDefault(); onDeleteResult(r) }}
                                    title="คลิกขวาเพื่อลบรายการนี้"
                                >
                                    <td data-label="หวย"><strong>{formatLotteryTypeLabel(r.lottery_type)}</strong></td>
                                    <td data-label="งวดวันที่" style={{ whiteSpace: 'nowrap' }}>{formatThaiDateSlash(r.round_date)}</td>
                                    <td data-label="เลขหลัก / รอง">
                                        {isMalayLottery(r.lottery_type) ? (
                                            <span style={{ fontFamily: 'monospace' }}>
                                                A:{r.win_number_all?.prize_1 || r.primary_number || '-'}
                                                {' / '}B:{r.win_number_all?.prize_2 || r.secondary_number || '-'}
                                                {' / '}C:{r.win_number_all?.prize_3 || '-'}
                                            </span>
                                        ) : (
                                            <>
                                                {r.primary_number || '-'}
                                                {r.secondary_number ? ` / ${r.secondary_number}` : ''}
                                            </>
                                        )}
                                    </td>
                                    <td data-label="3 ตัว 4 ชุด">
                                        {isMalayLottery(r.lottery_type) ? (
                                            <span style={{ fontSize: '0.85em', color: 'var(--color-text-muted)' }}>
                                                พิเศษ {Array.isArray(r.win_number_all?.special) ? r.win_number_all.special.length : 0} / ปลอบใจ {Array.isArray(r.win_number_all?.consolation) ? r.win_number_all.consolation.length : 0}
                                            </span>
                                        ) : (
                                            Array.isArray(r.three_digit_sets) && r.three_digit_sets.length > 0
                                                ? r.three_digit_sets.join(', ')
                                                : '-'
                                        )}
                                    </td>
                                    <td data-label="3 ตัวบน / 2 ตัวล่าง">
                                        {r.win_number_3_top || '-'} / {r.win_number_2_bottom || '-'}
                                    </td>
                                    <td data-label="ยืนยัน">
                                        <span className={`status-badge ${r.is_verified ? 'badge-success' : 'badge-warning'}`}>
                                            {r.is_verified ? 'ยืนยันแล้ว' : 'รอตรวจ'}
                                        </span>
                                    </td>
                                    <td data-label="จัดการ">
                                        <div className="action-buttons">
                                            <button
                                                type="button"
                                                className="btn btn-icon btn-sm"
                                                onClick={() => onEditResult(r)}
                                                title="แก้ไขผลรางวัล"
                                            >
                                                <FiEdit2 />
                                            </button>
                                            <button
                                                type="button"
                                                className="btn btn-icon btn-sm btn-danger"
                                                onClick={() => onDeleteResult(r)}
                                                title="ลบผลรางวัล"
                                            >
                                                <FiTrash2 />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {aiCrawlerResults.length === 0 && (
                        <div className="empty-state">ยังไม่มีผลรางวัลที่ค้นเจอ</div>
                    )}
                </div>
            )}

            {/* Tab 2: Search Jobs */}
            {subTab === 'jobs' && (
                <div className="data-table-container sa-table-region" tabIndex={0} role="region" aria-label="สถานะงานค้นหา AI">
                    <table className="data-table sa-responsive-table">
                        <thead>
                            <tr>
                                <th>หวย</th>
                                <th>งวดวันที่</th>
                                <th>สถานะ</th>
                                <th>ครั้งที่ลอง</th>
                                <th>อัปเดตล่าสุด</th>
                                <th>จัดการ</th>
                            </tr>
                        </thead>
                        <tbody>
                            {aiCrawlerJobs.map(job => (
                                <tr
                                    key={job.id}
                                    onContextMenu={(e) => { e.preventDefault(); onDeleteJob(job) }}
                                    title="คลิกขวาเพื่อลบรายการนี้"
                                >
                                    <td data-label="หวย"><strong>{formatLotteryTypeLabel(job.lottery_type)}</strong></td>
                                    <td data-label="งวดวันที่" style={{ whiteSpace: 'nowrap' }}>{formatThaiDateSlash(job.round_date)}</td>
                                    <td data-label="สถานะ">
                                        <span className={`status-badge ${
                                            job.status === 'success'
                                                ? 'badge-success'
                                                : job.status === 'failed'
                                                    ? 'badge-danger'
                                                    : 'badge-warning'
                                        }`}>
                                            {job.status === 'pending' && 'รอดำเนินการ'}
                                            {job.status === 'running' && 'กำลังทำงาน'}
                                            {job.status === 'success' && 'สำเร็จ'}
                                            {job.status === 'failed' && 'ล้มเหลว'}
                                        </span>
                                    </td>
                                    <td data-label="ครั้งที่ลอง">{job.retry_count} / {job.max_retries}</td>
                                    <td data-label="อัปเดตล่าสุด">
                                        {job.updated_at ? new Date(job.updated_at).toLocaleString('th-TH') : '-'}
                                    </td>
                                    <td data-label="จัดการ">
                                        <button
                                            type="button"
                                            className="btn btn-icon btn-sm btn-danger"
                                            onClick={() => onDeleteJob(job)}
                                            title="ลบรายการนี้"
                                        >
                                            <FiTrash2 />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {aiCrawlerJobs.length === 0 && (
                        <div className="empty-state">ยังไม่มีงานค้นหา</div>
                    )}
                </div>
            )}

            {/* AI Search Modal */}
            {aiSearchModalOpen && (
                <div className="modal-overlay" onClick={() => setAiSearchModalOpen(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '420px' }}>
                        <div className="modal-header">
                            <h3>ค้นหาผลรางวัลทันที</h3>
                            <button type="button" className="btn btn-icon" onClick={() => setAiSearchModalOpen(false)}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label>ประเภทหวย</label>
                                <select
                                    value={aiSearchLotteryType}
                                    onChange={e => setAiSearchLotteryType(e.target.value)}
                                >
                                    <option value="lao">หวยลาว (Lao Lottery)</option>
                                    <option value="thai">หวยไทย (Thai Government Lottery)</option>
                                    <option value="hanoi">หวยฮานอย (Hanoi Lottery)</option>
                                    <option value="stock">หวยหุ้น (Stock Lottery)</option>
                                    <option value="malay_magnum">หวยมาเลย์ Magnum 4D</option>
                                    <option value="malay_toto">หวยมาเลย์ Sports Toto 4D</option>
                                    <option value="malay_damacai">หวยมาเลย์ Da Ma Cai 1+3D</option>
                                </select>
                            </div>
                            <div className="form-group">
                                <label>งวดวันที่</label>
                                <input
                                    type="date"
                                    value={aiSearchRoundDate}
                                    onChange={e => setAiSearchRoundDate(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={() => setAiSearchModalOpen(false)}>
                                ยกเลิก
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={onRunCrawler}
                                disabled={testingCrawler}
                            >
                                {testingCrawler ? 'กำลังค้นหา...' : 'ค้นหาทันที'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Manual Result Entry Modal */}
            {manualResultOpen && (
                <div className="modal-overlay" onClick={closeManualResultForm}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: isMalayLottery(manualLotteryType) ? '640px' : '500px' }}>
                        <div className="modal-header">
                            <h3>{editingResult ? 'แก้ไขผลรางวัล' : 'ป้อนผลรางวัลเอง'}</h3>
                            <button type="button" className="btn btn-icon" onClick={closeManualResultForm}>
                                <FiX />
                            </button>
                        </div>
                        <div className="modal-body" style={{ maxHeight: '75vh', overflowY: 'auto' }}>
                            <div className="form-group">
                                <label>ประเภทหวย</label>
                                <select
                                    value={manualLotteryType}
                                    onChange={e => { setManualLotteryType(e.target.value); setManualInputs({}) }}
                                >
                                    <option value="thai">หวยไทย (Thai Government Lottery)</option>
                                    <option value="lao">หวยลาว (Lao Lottery)</option>
                                    <option value="hanoi">หวยฮานอย (Hanoi Lottery)</option>
                                    <option value="stock">หวยหุ้น (Stock Lottery)</option>
                                    <option value="malay_magnum">หวยมาเลย์ Magnum 4D</option>
                                    <option value="malay_toto">หวยมาเลย์ Sports Toto 4D</option>
                                    <option value="malay_damacai">หวยมาเลย์ Da Ma Cai 1+3D</option>
                                </select>
                            </div>

                            <div className="form-group">
                                <label>งวดวันที่</label>
                                <input
                                    type="date"
                                    value={manualRoundDate}
                                    onChange={e => setManualRoundDate(e.target.value)}
                                />
                            </div>

                            {manualLotteryType === 'thai' && (
                                <div className="sa-section-stack">
                                    <div className="form-group">
                                        <label>เลข 6 ตัวบน (รางวัลที่ 1) *</label>
                                        <input
                                            type="text"
                                            maxLength={6}
                                            placeholder="เช่น 123456"
                                            value={manualInputs.official_6_digit || ''}
                                            onChange={e => handleManualInputChange('official_6_digit', e.target.value)}
                                            style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>เลข 2 ตัวล่าง</label>
                                        <input
                                            type="text"
                                            maxLength={2}
                                            placeholder="เช่น 78"
                                            value={manualInputs.bottom_2_digit || ''}
                                            onChange={e => handleManualInputChange('bottom_2_digit', e.target.value)}
                                            style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}
                                        />
                                    </div>
                                    <div className="form-row">
                                        <div className="form-group">
                                            <label>เลขหน้า 3 ตัว #1</label>
                                            <input
                                                type="text"
                                                maxLength={3}
                                                placeholder="123"
                                                value={manualInputs.three_digit_front_1 || ''}
                                                onChange={e => handleManualInputChange('three_digit_front_1', e.target.value)}
                                                style={{ fontFamily: 'monospace' }}
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label>เลขหน้า 3 ตัว #2</label>
                                            <input
                                                type="text"
                                                maxLength={3}
                                                placeholder="456"
                                                value={manualInputs.three_digit_front_2 || ''}
                                                onChange={e => handleManualInputChange('three_digit_front_2', e.target.value)}
                                                style={{ fontFamily: 'monospace' }}
                                            />
                                        </div>
                                    </div>
                                    <div className="form-row">
                                        <div className="form-group">
                                            <label>เลขท้าย 3 ตัว #1</label>
                                            <input
                                                type="text"
                                                maxLength={3}
                                                placeholder="789"
                                                value={manualInputs.three_digit_back_1 || ''}
                                                onChange={e => handleManualInputChange('three_digit_back_1', e.target.value)}
                                                style={{ fontFamily: 'monospace' }}
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label>เลขท้าย 3 ตัว #2</label>
                                            <input
                                                type="text"
                                                maxLength={3}
                                                placeholder="012"
                                                value={manualInputs.three_digit_back_2 || ''}
                                                onChange={e => handleManualInputChange('three_digit_back_2', e.target.value)}
                                                style={{ fontFamily: 'monospace' }}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {(manualLotteryType === 'lao' || manualLotteryType === 'hanoi') && (
                                <div className="form-group">
                                    <label>เลข 4 ตัวชุด *</label>
                                    <input
                                        type="text"
                                        maxLength={4}
                                        placeholder="เช่น 1234"
                                        value={manualInputs.primary_4_digit || ''}
                                        onChange={e => handleManualInputChange('primary_4_digit', e.target.value)}
                                        style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}
                                    />
                                    <small className="text-muted">2 ตัวบน = 2 ตัวท้าย, 2 ตัวล่าง = 2 ตัวแรก (คำนวณอัตโนมัติ)</small>
                                </div>
                            )}

                            {manualLotteryType === 'stock' && (
                                <div className="form-row">
                                    <div className="form-group">
                                        <label>เลข 2 ตัวบน (index) *</label>
                                        <input
                                            type="text"
                                            maxLength={2}
                                            placeholder="เช่น 56"
                                            value={manualInputs.index_2_digit || ''}
                                            onChange={e => handleManualInputChange('index_2_digit', e.target.value)}
                                            style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>เลข 2 ตัวล่าง (change)</label>
                                        <input
                                            type="text"
                                            maxLength={2}
                                            placeholder="เช่น 78"
                                            value={manualInputs.change_2_digit || ''}
                                            onChange={e => handleManualInputChange('change_2_digit', e.target.value)}
                                            style={{ fontFamily: 'monospace', fontSize: '1.1rem' }}
                                        />
                                    </div>
                                </div>
                            )}

                            {isMalayLottery(manualLotteryType) && (
                                <div className="sa-section-stack" style={{ gap: '0.85rem' }}>
                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label style={{ fontSize: '0.85rem' }}>วางผล 23 รางวัลด่วน (Quick Paste)</label>
                                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                                            <textarea
                                                rows={2}
                                                placeholder="วางข้อความที่มีเลข 4 หลักเรียงจาก รางวัลที่ 1, 2, 3, พิเศษ 10 ตัว, ปลอบใจ 10 ตัว..."
                                                value={malayPasteText}
                                                onChange={e => setMalayPasteText(e.target.value)}
                                                style={{ flex: 1, fontSize: '0.82rem', fontFamily: 'monospace' }}
                                            />
                                            <button
                                                type="button"
                                                className="btn btn-secondary btn-sm"
                                                onClick={handleMalayQuickPaste}
                                                disabled={!malayPasteText.trim()}
                                                style={{ alignSelf: 'stretch', whiteSpace: 'nowrap' }}
                                            >
                                                แยกเลขอัตโนมัติ
                                            </button>
                                        </div>
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                                        <div className="form-group" style={{ marginBottom: 0 }}>
                                            <label>รางวัลที่ 1 (A) *</label>
                                            <input
                                                type="text"
                                                maxLength={4}
                                                placeholder="1234"
                                                value={manualInputs.prize_1 || ''}
                                                onChange={e => handleManualInputChange('prize_1', e.target.value.replace(/\D/g, '').slice(0, 4))}
                                                style={{ fontFamily: 'monospace', fontSize: '1.1rem', textAlign: 'center', fontWeight: 700 }}
                                            />
                                        </div>
                                        <div className="form-group" style={{ marginBottom: 0 }}>
                                            <label>รางวัลที่ 2 (B) *</label>
                                            <input
                                                type="text"
                                                maxLength={4}
                                                placeholder="5678"
                                                value={manualInputs.prize_2 || ''}
                                                onChange={e => handleManualInputChange('prize_2', e.target.value.replace(/\D/g, '').slice(0, 4))}
                                                style={{ fontFamily: 'monospace', fontSize: '1.1rem', textAlign: 'center', fontWeight: 700 }}
                                            />
                                        </div>
                                        <div className="form-group" style={{ marginBottom: 0 }}>
                                            <label>รางวัลที่ 3 (C) *</label>
                                            <input
                                                type="text"
                                                maxLength={4}
                                                placeholder="9012"
                                                value={manualInputs.prize_3 || ''}
                                                onChange={e => handleManualInputChange('prize_3', e.target.value.replace(/\D/g, '').slice(0, 4))}
                                                style={{ fontFamily: 'monospace', fontSize: '1.1rem', textAlign: 'center', fontWeight: 700 }}
                                            />
                                        </div>
                                    </div>

                                    {(manualInputs.prize_1?.length === 4 || manualInputs.prize_2?.length === 4) && (
                                        <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', background: 'rgba(255,255,255,0.04)', padding: '0.4rem 0.65rem', borderRadius: '6px' }}>
                                            ผลแบบไทย (คำนวณอัตโนมัติ): 3 ตัวบน <strong>{manualInputs.prize_1?.length === 4 ? manualInputs.prize_1.slice(-3) : '-'}</strong>
                                            {' • '}2 ตัวบน <strong>{manualInputs.prize_1?.length === 4 ? manualInputs.prize_1.slice(-2) : '-'}</strong>
                                            {' • '}2 ตัวล่าง <strong>{manualInputs.prize_2?.length === 4 ? manualInputs.prize_2.slice(-2) : '-'}</strong>
                                        </div>
                                    )}

                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label>รางวัลพิเศษ (Special - 10 รางวัล)</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.4rem' }}>
                                            {Array.from({ length: 10 }, (_, i) => (
                                                <input
                                                    key={`sp-${i}`}
                                                    type="text"
                                                    maxLength={4}
                                                    placeholder={`S${i + 1}`}
                                                    value={(manualInputs.special || [])[i] || ''}
                                                    onChange={e => handleMalayArrayChange('special', i, e.target.value)}
                                                    style={{ fontFamily: 'monospace', textAlign: 'center', padding: '0.35rem' }}
                                                />
                                            ))}
                                        </div>
                                    </div>

                                    <div className="form-group" style={{ marginBottom: 0 }}>
                                        <label>รางวัลปลอบใจ (Consolation - 10 รางวัล)</label>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.4rem' }}>
                                            {Array.from({ length: 10 }, (_, i) => (
                                                <input
                                                    key={`con-${i}`}
                                                    type="text"
                                                    maxLength={4}
                                                    placeholder={`C${i + 1}`}
                                                    value={(manualInputs.consolation || [])[i] || ''}
                                                    onChange={e => handleMalayArrayChange('consolation', i, e.target.value)}
                                                    style={{ fontFamily: 'monospace', textAlign: 'center', padding: '0.35rem' }}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="btn" onClick={closeManualResultForm}>ยกเลิก</button>
                            <button
                                type="button"
                                className="btn btn-success"
                                onClick={submitManualResult}
                                disabled={manualSaving}
                            >
                                <FiSave /> {manualSaving ? 'กำลังบันทึก...' : (editingResult ? 'อัปเดตผลรางวัล' : 'บันทึกผลรางวัล')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
