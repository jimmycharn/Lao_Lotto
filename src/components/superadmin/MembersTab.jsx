import { useState } from 'react'
import {
    FiSearch,
    FiX,
    FiFilter,
    FiUsers,
    FiEdit2,
    FiSlash,
    FiUnlock,
    FiTrash2,
    FiLayers,
    FiSmartphone
} from 'react-icons/fi'
import MemberTreeView from '../admin/MemberTreeView'

export default function MembersTab({
    mode = 'table', // 'table' | 'tree'
    users = [],
    memberships = [],
    loadingUsers = false,
    currentUserId,
    onUpdateUserRole,
    onToggleBlockUser,
    onToggleMultiDeviceLogin,
    onDeleteUser,
    onEditUser
}) {
    const [searchTerm, setSearchTerm] = useState('')
    const [roleFilter, setRoleFilter] = useState('all')
    const [visibleLimit, setVisibleLimit] = useState(30)

    const filteredUsers = users.filter(user => {
        if (roleFilter === 'admin') {
            if (user.role !== 'superadmin' && user.role !== 'admin') return false
        } else if (roleFilter === 'dealer') {
            if (user.role !== 'dealer') return false
        } else if (roleFilter === 'user') {
            if (user.role && user.role !== 'user') return false
        }

        if (searchTerm.trim() !== '') {
            const term = searchTerm.toLowerCase().trim()
            const nameMatch = (user.full_name || '').toLowerCase().includes(term)
            const emailMatch = (user.email || '').toLowerCase().includes(term)
            const codeMatch = (user.member_code || '').toLowerCase().includes(term)
            if (!nameMatch && !emailMatch && !codeMatch) return false
        }
        return true
    })

    const getRoleBadgeClass = (role) => {
        switch (role) {
            case 'superadmin':
            case 'admin':
                return 'role-admin'
            case 'dealer':
                return 'role-dealer'
            default:
                return 'role-user'
        }
    }

    return (
        <div className="sa-section-stack">
            {/* Search & Role Filter */}
            <div className="toolbar">
                <div className="search-box sa-search-flex">
                    <FiSearch />
                    <input
                        type="text"
                        placeholder="ค้นหาชื่อ, อีเมล หรือรหัสสมาชิก..."
                        value={searchTerm}
                        onChange={(e) => {
                            setSearchTerm(e.target.value)
                            setVisibleLimit(30)
                        }}
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            className="sa-clear-btn"
                            onClick={() => setSearchTerm('')}
                            aria-label="ล้างคำค้นหา"
                        >
                            <FiX />
                        </button>
                    )}
                </div>

                {mode === 'table' && (
                    <div className="sa-toolbar-right">
                        <div className="sa-select-wrap">
                            <FiFilter />
                            <select
                                value={roleFilter}
                                onChange={(e) => {
                                    setRoleFilter(e.target.value)
                                    setVisibleLimit(30)
                                }}
                                aria-label="กรองตามสิทธิ์"
                            >
                                <option value="all">ทุกสิทธิ์ ({users.length})</option>
                                <option value="admin">Admin</option>
                                <option value="dealer">เจ้ามือ</option>
                                <option value="user">ผู้ใช้</option>
                            </select>
                        </div>
                    </div>
                )}
            </div>

            {loadingUsers ? (
                <div className="loading-state">
                    <div className="spinner"></div>
                    <p>กำลังโหลดรายชื่อสมาชิก...</p>
                </div>
            ) : mode === 'tree' ? (
                <MemberTreeView
                    users={users}
                    memberships={memberships}
                    searchTerm={searchTerm}
                    onToggleBlock={onToggleBlockUser}
                    onDeleteUser={onDeleteUser}
                    onEditUser={onEditUser}
                    currentUserId={currentUserId}
                />
            ) : filteredUsers.length === 0 ? (
                <div className="empty-state">
                    <FiUsers style={{ fontSize: '2rem', marginBottom: '0.5rem' }} />
                    <p>ไม่พบสมาชิกตรงตามเงื่อนไข</p>
                </div>
            ) : (
                <>
                    <div className="data-table-container sa-table-region" tabIndex={0} role="region" aria-label="รายชื่อสมาชิกทั้งหมด">
                        <table className="data-table sa-responsive-table">
                            <thead>
                                <tr>
                                    <th>ชื่อ</th>
                                    <th>อีเมล</th>
                                    <th>ยอดเงิน</th>
                                    <th>สิทธิ์</th>
                                    <th>ใช้งานล่าสุด</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredUsers.slice(0, visibleLimit).map(user => {
                                    const isSelf = user.id === currentUserId
                                    return (
                                        <tr key={user.id} className={user.is_active === false ? 'inactive-dealer' : ''}>
                                            <td data-label="ชื่อ" className="sa-primary-cell">
                                                <div className="sa-stack-cell">
                                                    <span className="dealer-name">{user.full_name || '-'}</span>
                                                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                                                        {isSelf && (
                                                            <span className="status-badge badge-info">(คุณ)</span>
                                                        )}
                                                        {user.allow_multi_device_login && (
                                                            <span className="status-badge badge-success">หลายเครื่อง</span>
                                                        )}
                                                        {user.is_active === false && (
                                                            <span className="status-badge badge-danger">โดนบล็อก</span>
                                                        )}
                                                    </div>
                                                    <div className="action-buttons sa-inline-actions">
                                                        <button
                                                            type="button"
                                                            className={`btn btn-icon btn-sm ${user.allow_multi_device_login ? 'btn-success' : ''}`}
                                                            title={user.allow_multi_device_login ? 'อนุญาต Login หลายเครื่อง (คลิกเพื่อจำกัดทีละเครื่อง)' : 'จำกัด Login ทีละเครื่อง (คลิกเพื่ออนุญาตหลายเครื่อง)'}
                                                            onClick={() => onToggleMultiDeviceLogin(user)}
                                                        >
                                                            {user.allow_multi_device_login ? <FiLayers /> : <FiSmartphone />}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn btn-icon btn-sm btn-primary"
                                                            title="แก้ไขข้อมูลสมาชิก"
                                                            onClick={() => onEditUser(user)}
                                                        >
                                                            <FiEdit2 />
                                                        </button>
                                                        {!isSelf && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    className={`btn btn-icon btn-sm ${user.is_active === false ? 'btn-success' : 'btn-danger'}`}
                                                                    title={user.is_active === false ? 'ปลดบล็อก' : 'ระงับการใช้งาน (บล็อก)'}
                                                                    onClick={() => onToggleBlockUser(user)}
                                                                >
                                                                    {user.is_active === false ? <FiUnlock /> : <FiSlash />}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-icon btn-sm btn-danger"
                                                                    title="ลบสมาชิก"
                                                                    onClick={() => onDeleteUser(user)}
                                                                >
                                                                    <FiTrash2 />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td data-label="อีเมล" style={{ wordBreak: 'break-word' }}>{user.email}</td>
                                            <td data-label="ยอดเงิน">฿{(user.balance || 0).toLocaleString()}</td>
                                            <td data-label="สิทธิ์">
                                                <select
                                                    className={`sa-inline-role-select ${getRoleBadgeClass(user.role)}`}
                                                    value={user.role || 'user'}
                                                    onChange={(e) => onUpdateUserRole(user.id, e.target.value)}
                                                    disabled={isSelf}
                                                >
                                                    <option value="user">ผู้ใช้</option>
                                                    <option value="dealer">เจ้ามือ</option>
                                                    <option value="superadmin">Admin</option>
                                                </select>
                                            </td>
                                            <td data-label="ใช้งานล่าสุด">
                                                <div className="sa-stack-cell">
                                                    <span>
                                                        {user.last_login_at
                                                            ? new Date(user.last_login_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })
                                                            : '-'}
                                                    </span>
                                                    <small className="text-muted">
                                                        สมัคร {new Date(user.created_at).toLocaleDateString('th-TH')}
                                                    </small>
                                                </div>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>

                    {filteredUsers.length > visibleLimit && (
                        <div className="sa-load-more">
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setVisibleLimit(prev => prev + 30)}
                            >
                                แสดงเพิ่ม ({filteredUsers.length - visibleLimit} คนที่เหลือ)
                            </button>
                        </div>
                    )}
                </>
            )}
        </div>
    )
}
