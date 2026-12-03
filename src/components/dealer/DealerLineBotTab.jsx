import { useState, useEffect, Fragment } from 'react'
import { useToast } from '../../contexts/ToastContext'
import { fetchAllRows, supabase } from '../../lib/supabase'
import { confirmDialog } from '../../utils/confirmDialog'
import {
    FiPlus,
    FiTrash2,
    FiCheck,
    FiMessageSquare,
    FiAlertCircle,
    FiSettings,
    FiRefreshCw,
    FiTerminal,
    FiX,
    FiCreditCard,
    FiEye,
    FiEyeOff,
    FiSave,
    FiShield,
    FiBookOpen,
    FiUsers,
    FiChevronDown
} from 'react-icons/fi'
import CopyButton from '../CopyButton'
import { LOTTERY_TYPES } from '../../constants/lotteryTypes'
import { LINE_BOT_COMMANDS } from './lineBotCommandsData'
import './DealerLineBotTab.css'

export default function DealerLineBotTab({ user, profile }) {
    const { toast } = useToast()
    const [loading, setLoading] = useState(true)
    const [activeSection, setActiveSection] = useState('groups') // 'groups' | 'managers' | 'slip' | 'guide'
    const [showAddManagerForm, setShowAddManagerForm] = useState(false)
    const [commandCategory, setCommandCategory] = useState('all') // 'all' | 'member' | 'admin' | 'binding'
    const [lineGroups, setLineGroups] = useState([])
    const [slipSettings, setSlipSettings] = useState({
        auto_slip_verification_enabled: false,
        slip_provider: 'slipok',
        slipok_api_key: '',
        slipok_branch_id: '',
        slip_tolerance_amount: 0,
        slip_tolerance_mode: 'forgive_difference'
    })
    const [savingSlipSettings, setSavingSlipSettings] = useState(false)
    const [showApiKey, setShowApiKey] = useState(false)
    const [generatingCode, setGeneratingCode] = useState(false)
    const [activeCode, setActiveCode] = useState(null)
    const [openRounds, setOpenRounds] = useState([])
    const [managers, setManagers] = useState([])
    const [managerLineId, setManagerLineId] = useState('')
    const [managerNickname, setManagerNickname] = useState('')
    const [managerRole, setManagerRole] = useState('manager')
    const [managerPermissions, setManagerPermissions] = useState({
        can_view_stats: false,
        can_view_total: false,
        can_view_excess: false,
        can_transfer: false
    })
    const [groupMembers, setGroupMembers] = useState({})
    const [groupAssistants, setGroupAssistants] = useState({})
    const [dealerAssistants, setDealerAssistants] = useState({})
    const [loadingGroupMembers, setLoadingGroupMembers] = useState({})
    const [selectedGroupId, setSelectedGroupId] = useState(null)
    const [selectedConfigGroupId, setSelectedConfigGroupId] = useState(null)
    const [activeMembers, setActiveMembers] = useState([])
    const [searchGroupQuery, setSearchGroupQuery] = useState('')
    const [selectedTypeFilter, setSelectedTypeFilter] = useState('all')
    const [selectedRoleFilter, setSelectedRoleFilter] = useState('all') // 'all' | 'admin' | 'member'
    const [allowedLotteryTypes, setAllowedLotteryTypes] = useState([])
    const isOwnerOrSuper = profile?.role === 'dealer' || profile?.role === 'superadmin'

    const refreshGroupNames = async () => {
        try {
            const { error } = await supabase.functions.invoke('line-bot', {
                body: { action: 'refresh_group_names' }
            })
            if (error) {
                console.error('Error triggering group name refresh:', error)
            }
        } catch (error) {
            console.error('Error invoking group name refresh:', error)
        }
    }

    const fetchManagers = async () => {
        if (!user?.id) return
        try {
            const { data, error } = await supabase
                .from('line_managers')
                .select('*')
                .eq('dealer_id', user.id)
                .order('created_at', { ascending: false })
            if (error) throw error
            setManagers(data || [])
        } catch (error) {
            console.error('Error fetching managers:', error)
            toast.error('ไม่สามารถดึงข้อมูลผู้จัดการกลุ่มได้')
        }
    }

    const fetchDealerAssistants = async () => {
        if (!user?.id) return
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('member_line_assistants')
                    .select('id, profile_id, line_user_id, assistant_name, can_view_summary, profiles:profile_id(full_name, member_code)')
                    .eq('dealer_id', user.id)
                    .eq('is_active', true)
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )
            if (error) throw error
            const map = {}
                ; (data || []).forEach(a => {
                    if (a.line_user_id) {
                        map[a.line_user_id] = a
                    }
                })
            setDealerAssistants(map)
        } catch (error) {
            console.warn('Error fetching dealer assistants:', error)
        }
    }

    const fetchActiveMembers = async () => {
        if (!user?.id) return
        try {
            const { data, error } = await fetchAllRows((from, to) =>
                supabase
                    .from('user_dealer_memberships')
                    .select(`
                        user_id,
                        profiles:user_id (
                            id,
                            full_name,
                            member_code
                        )
                    `)
                    .eq('dealer_id', user.id)
                    .eq('status', 'active')
                    .order('created_at', { ascending: false })
                    .range(from, to)
            )

            if (error) throw error

            const formatted = (data || [])
                .map(m => m.profiles)
                .filter(Boolean)

            setActiveMembers(formatted)
        } catch (error) {
            console.error('Error fetching active members:', error)
            toast.error('ไม่สามารถดึงข้อมูลสมาชิกได้')
        }
    }

    const fetchAllowedLotteryTypes = async () => {
        if (!user?.id) return
        try {
            const { data, error } = await supabase
                .from('profiles')
                .select('allowed_lottery_types')
                .eq('id', user.id)
                .maybeSingle()
            if (error) throw error
            setAllowedLotteryTypes(data?.allowed_lottery_types || Object.keys(LOTTERY_TYPES))
        } catch (error) {
            console.error('Error fetching allowed lottery types:', error)
        }
    }

    const fetchGroupMembers = async (lineGroupId) => {
        if (!lineGroupId) return
        setLoadingGroupMembers(prev => ({ ...prev, [lineGroupId]: true }))
        try {
            const [membersRes, assistantsRes] = await Promise.all([
                fetchAllRows((from, to) =>
                    supabase
                        .from('line_group_members')
                        .select(`
                            id,
                            line_user_id,
                            display_name,
                            user_id,
                            profiles:user_id (
                                full_name,
                                member_code
                            )
                        `)
                        .eq('line_group_id', lineGroupId)
                        .order('created_at', { ascending: true })
                        .range(from, to)
                ),
                fetchAllRows((from, to) =>
                    supabase
                        .from('line_group_assistants')
                        .select('id, line_group_id, line_user_id, assistant_name, source_profile_id, can_view_summary, is_active')
                        .eq('line_group_id', lineGroupId)
                        .order('created_at', { ascending: true })
                        .range(from, to)
                )
            ])

            if (membersRes.error) throw membersRes.error
            setGroupMembers(prev => ({ ...prev, [lineGroupId]: membersRes.data || [] }))

            if (!assistantsRes.error) {
                const asstMap = {}
                    ; (assistantsRes.data || []).forEach(a => {
                        if (a.line_user_id) {
                            asstMap[a.line_user_id] = a
                        }
                    })
                setGroupAssistants(prev => ({ ...prev, [lineGroupId]: asstMap }))
            }
        } catch (error) {
            console.error('Error fetching group members:', error)
            toast.error('ไม่สามารถดึงข้อมูลสมาชิกกลุ่มได้')
        } finally {
            setLoadingGroupMembers(prev => ({ ...prev, [lineGroupId]: false }))
        }
    }

    const handleAddManager = async (e) => {
        e.preventDefault()
        if (!managerLineId.trim() || !managerNickname.trim()) {
            toast.error('กรุณากรอกข้อมูลให้ครบถ้วน')
            return
        }
        try {
            const finalPermissions = managerRole === 'admin'
                ? { can_view_stats: true, can_view_total: true, can_view_excess: true, can_transfer: true }
                : managerPermissions

            const { error } = await supabase
                .from('line_managers')
                .insert({
                    dealer_id: user.id,
                    line_user_id: managerLineId.trim(),
                    nickname: managerNickname.trim(),
                    role: managerRole,
                    permissions: finalPermissions,
                    is_active: true
                })
            if (error) throw error
            toast.success('เพิ่มผู้จัดการเรียบร้อยแล้ว')
            setManagerLineId('')
            setManagerNickname('')
            setManagerRole('manager')
            setManagerPermissions({
                can_view_stats: false,
                can_view_total: false,
                can_view_excess: false,
                can_transfer: false
            })
            setShowAddManagerForm(false)
            fetchManagers()
        } catch (error) {
            console.error('Error adding manager:', error)
            toast.error('ไม่สามารถเพิ่มผู้จัดการได้ (อาจมีรหัส LINE นี้อยู่แล้ว)')
        }
    }

    const handleToggleManagerStatus = async (managerId, currentStatus) => {
        try {
            const { error } = await supabase
                .from('line_managers')
                .update({ is_active: !currentStatus })
                .eq('id', managerId)
            if (error) throw error
            toast.success('อัปเดตสถานะผู้จัดการสำเร็จ')
            fetchManagers()
        } catch (error) {
            console.error('Error toggling manager status:', error)
            toast.error('ไม่สามารถเปลี่ยนสถานะผู้จัดการได้')
        }
    }

    const handleDeleteManager = async (managerId) => {
        if (!(await confirmDialog({
            title: 'ลบผู้จัดการ',
            message: 'คุณแน่ใจว่าต้องการลบผู้จัดการรายนี้หรือไม่?',
            confirmText: 'ยืนยัน',
            cancelText: 'ยกเลิก'
        }))) return
        try {
            const { error } = await supabase
                .from('line_managers')
                .delete()
                .eq('id', managerId)
            if (error) throw error
            toast.success('ลบผู้จัดการสำเร็จ')
            fetchManagers()
        } catch (error) {
            console.error('Error deleting manager:', error)
            toast.error('ไม่สามารถลบผู้จัดการได้')
        }
    }

    const fetchSlipSettings = async () => {
        if (!user?.id) return
        try {
            const { data, error } = await supabase
                .from('profiles')
                .select('auto_slip_verification_enabled, slip_provider, slipok_api_key, slipok_branch_id, slip_tolerance_amount, slip_tolerance_mode')
                .eq('id', user.id)
                .maybeSingle()
            if (error) throw error
            if (data) {
                setSlipSettings({
                    auto_slip_verification_enabled: !!data.auto_slip_verification_enabled,
                    slip_provider: data.slip_provider || 'slipok',
                    slipok_api_key: data.slipok_api_key || '',
                    slipok_branch_id: (data.slipok_branch_id && !data.slipok_branch_id.includes('@')) ? data.slipok_branch_id : '',
                    slip_tolerance_amount: Number(data.slip_tolerance_amount) || 0,
                    slip_tolerance_mode: data.slip_tolerance_mode || 'forgive_difference'
                })
            }
        } catch (err) {
            console.error('Error fetching slip settings:', err)
        }
    }

    const handleSaveSlipSettings = async (e) => {
        if (e) e.preventDefault()
        const rawBranch = (slipSettings.slipok_branch_id || '').trim()
        const cleanBranchId = rawBranch && !rawBranch.includes('@') ? rawBranch : null
        setSavingSlipSettings(true)
        try {
            const { error } = await supabase
                .from('profiles')
                .update({
                    auto_slip_verification_enabled: slipSettings.auto_slip_verification_enabled,
                    slip_provider: slipSettings.slip_provider,
                    slipok_api_key: (slipSettings.slipok_api_key || '').trim(),
                    slipok_branch_id: cleanBranchId,
                    slip_tolerance_amount: Math.max(0, Number(slipSettings.slip_tolerance_amount) || 0),
                    slip_tolerance_mode: slipSettings.slip_tolerance_mode
                })
                .eq('id', user.id)

            if (error) throw error
            setSlipSettings(prev => ({ ...prev, slipok_branch_id: cleanBranchId || '' }))
            toast.success('บันทึกการตั้งค่าระบบตรวจสลิปเรียบร้อยแล้ว')
        } catch (err) {
            console.error('Error saving slip settings:', err)
            toast.error('ไม่สามารถบันทึกการตั้งค่าระบบตรวจสลิปได้')
        } finally {
            setSavingSlipSettings(false)
        }
    }

    const handleUpdateGroupSettlementMode = async (groupId, newMode) => {
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, settlement_mode: newMode } : g))
        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    settlement_mode: newMode,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error
            toast.success('อัปเดตรูปแบบการเคลียร์เงินของกลุ่มสำเร็จ')
        } catch (err) {
            console.error('Error updating group settlement mode:', err)
            toast.error('ไม่สามารถอัปเดตรูปแบบการเคลียร์เงินได้')
            fetchLineGroups()
        }
    }

    useEffect(() => {
        const load = async () => {
            setLoading(true)
            try {
                await Promise.all([
                    fetchLineGroups(),
                    fetchActiveMembers(),
                    fetchManagers(),
                    fetchDealerAssistants(),
                    fetchAllowedLotteryTypes(),
                    fetchSlipSettings()
                ])
            } catch (err) {
                console.error("Error in initial load:", err)
            } finally {
                setLoading(false)
            }
        }
        load()
    }, [user?.id])

    const fetchLineGroups = async () => {
        if (!user?.id) return
        setLoading(true)
        try {
            const { data: groups, error: groupsError } = await supabase
                .from('line_groups')
                .select('*')
                .eq('dealer_id', user.id)
                .order('created_at', { ascending: false })

            if (groupsError) throw groupsError
            setLineGroups(groups || [])

            const active = (groups || []).filter(g => g.line_group_id !== 'pending' && !g.line_group_id?.startsWith('pending-') && g.line_group_id)
            if (active.length > 0) {
                setSelectedConfigGroupId(prev => prev || active[0].id)
                // Preload group members for single_primary groups so primary account dropdown is populated immediately
                const singlePrimaryGroups = active.filter(g => g.group_binding_mode === 'single_primary')
                if (singlePrimaryGroups.length > 0) {
                    Promise.all(singlePrimaryGroups.map(g => fetchGroupMembers(g.line_group_id))).catch(() => { })
                }
            }

            const pending = groups?.find(g => (g.line_group_id && g.line_group_id.startsWith('pending')) || !g.line_group_id)
            if (pending) {
                setActiveCode(pending.binding_code)
            } else {
                setActiveCode(null)
            }

            const { data: rounds, error: roundsError } = await supabase
                .from('lottery_rounds')
                .select('id, lottery_type, status')
                .eq('dealer_id', user.id)
                .eq('status', 'open')

            if (roundsError) throw roundsError
            setOpenRounds(rounds || [])
        } catch (error) {
            console.error('Error fetching line groups or open rounds:', error)
            toast.error('ไม่สามารถดึงข้อมูลกลุ่ม LINE ได้')
        } finally {
            setLoading(false)
        }
    }

    const handleRefresh = async () => {
        setLoading(true)
        await refreshGroupNames()
        await Promise.all([
            fetchLineGroups(),
            fetchActiveMembers(),
            fetchManagers(),
            fetchAllowedLotteryTypes(),
            fetchSlipSettings()
        ])
    }

    const handleGenerateCode = async () => {
        if (activeCode) {
            toast.warning('คุณมีรหัสผูกกลุ่มที่ยังไม่ได้ใช้งานอยู่แล้ว')
            return
        }

        setGeneratingCode(true)
        try {
            const code = 'BG-' + Math.random().toString(36).substring(2, 8).toUpperCase()

            const { error } = await supabase
                .from('line_groups')
                .insert({
                    line_group_id: 'pending-' + code,
                    dealer_id: user.id,
                    lottery_type: 'thai',
                    settlement_mode: 'auto',
                    group_binding_mode: 'single_primary',
                    poy_format: 'full',
                    binding_code: code,
                    is_active: false
                })

            if (error) throw error

            setActiveCode(code)
            toast.success('สร้างรหัสผูกกลุ่มสำเร็จ!')
            fetchLineGroups()
        } catch (error) {
            console.error('Error generating binding code:', error)
            toast.error('เกิดข้อผิดพลาดในการสร้างรหัสผูกกลุ่ม')
        } finally {
            setGeneratingCode(false)
        }
    }

    const handleDeleteGroup = async (groupId, bindingCode) => {
        const title = bindingCode ? 'ยกเลิกรหัสผูกกลุ่ม' : 'ยกเลิกผูกกลุ่ม LINE'
        const message = bindingCode
            ? 'คุณต้องการลบรหัสผูกกลุ่มนี้หรือไม่?'
            : 'คุณต้องการยกเลิกการเชื่อมโยงกลุ่ม LINE นี้หรือไม่?'

        if (!(await confirmDialog({ title, message, confirmText: 'ยืนยัน', cancelText: 'ยกเลิก' }))) {
            return
        }

        try {
            const { error } = await supabase
                .from('line_groups')
                .delete()
                .eq('id', groupId)

            if (error) throw error

            toast.success('ลบข้อมูลเรียบร้อยแล้ว')
            if (bindingCode && activeCode === bindingCode) {
                setActiveCode(null)
            }
            fetchLineGroups()
        } catch (error) {
            console.error('Error deleting line group:', error)
            toast.error('เกิดข้อผิดพลาดในการลบข้อมูล')
        }
    }

    const handleUpdateLotteryType = async (groupId, type) => {
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, lottery_type: type } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    lottery_type: type,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error

            toast.success('อัปเดตประเภทหวยหลักสำเร็จ!')
        } catch (error) {
            console.error('Error updating lottery type:', error)
            toast.error('ไม่สามารถแก้ไขประเภทหวยหลักได้')
            fetchLineGroups()
        }
    }

    const handleToggleAllowStaffBet = async (group, allowed) => {
        const isSinglePrimary = group.group_binding_mode === 'single_primary'
        const forcedStaffMemberId = isSinglePrimary ? (allowed ? (group.primary_profile_id || null) : null) : group.staff_member_id
        setLineGroups(prev => prev.map(g => g.id === group.id ? {
            ...g,
            allow_staff_bet: allowed,
            ...(isSinglePrimary ? { staff_member_id: forcedStaffMemberId } : {})
        } : g))

        try {
            const updatePayload = {
                allow_staff_bet: allowed,
                updated_at: new Date().toISOString()
            }
            if (isSinglePrimary) {
                updatePayload.staff_member_id = forcedStaffMemberId
            }

            const { error } = await supabase
                .from('line_groups')
                .update(updatePayload)
                .eq('id', group.id)

            if (error) throw error

            toast.success('อัปเดตสิทธิ์การส่งเลขสำเร็จ!')
        } catch (error) {
            console.error('Error toggling staff bet permission:', error)
            toast.error('ไม่สามารถอัปเดตสิทธิ์ได้')
            fetchLineGroups()
        }
    }

    const handleToggleDisableReplies = async (groupId, disabled) => {
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, disable_replies: disabled } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    disable_replies: disabled,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error

            toast.success(disabled ? 'ตั้งค่าบอทไม่ตอบกลับแล้ว!' : 'เปิดบอทตอบกลับตามปกติแล้ว!')
        } catch (error) {
            console.error('Error toggling disable replies:', error)
            toast.error('ไม่สามารถอัปเดตสิทธิ์การตอบกลับได้')
            fetchLineGroups()
        }
    }

    const handleToggleDisableAutoRegister = async (groupId, disabled) => {
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, disable_auto_register: disabled } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    disable_auto_register: disabled,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error

            toast.success(disabled ? 'ปิดการสมัครสมาชิกอัตโนมัติแล้ว!' : 'เปิดการสมัครสมาชิกอัตโนมัติแล้ว!')
        } catch (error) {
            console.error('Error toggling disable auto register:', error)
            toast.error('ไม่สามารถอัปเดตการตั้งค่าได้')
            fetchLineGroups()
        }
    }

    const handleToggleAdminGroup = async (groupId, isAdmin) => {
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, is_admin_group: isAdmin } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    is_admin_group: isAdmin,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error

            toast.success(isAdmin ? 'ตั้งเป็น "กลุ่มแอดมิน" แล้ว!' : 'เปลี่ยนเป็น "กลุ่มสมาชิก" แล้ว!')
        } catch (error) {
            console.error('Error toggling admin group:', error)
            toast.error('ไม่สามารถอัปเดตสถานะกลุ่มแอดมินได้')
            fetchLineGroups()
        }
    }

    const handleUpdateStaffMember = async (groupId, staffMemberId) => {
        const value = staffMemberId === '' ? null : staffMemberId
        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, staff_member_id: value } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    staff_member_id: value,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error

            toast.success('ตั้งค่าบัญชีตัวแทนสำเร็จ!')
        } catch (error) {
            console.error('Error updating staff member representative:', error)
            toast.error('ไม่สามารถบันทึกบัญชีตัวแทนได้')
            fetchLineGroups()
        }
    }

    const handleUpdateGroupBindingMode = async (group, newMode) => {
        const nextStaffMemberId = newMode === 'single_primary' && group.allow_staff_bet
            ? (group.primary_profile_id || null)
            : group.staff_member_id

        setLineGroups(prev => prev.map(g => g.id === group.id ? {
            ...g,
            group_binding_mode: newMode,
            staff_member_id: nextStaffMemberId
        } : g))
        try {
            const updatePayload = {
                group_binding_mode: newMode,
                updated_at: new Date().toISOString()
            }
            if (newMode === 'single_primary' && group.allow_staff_bet) {
                updatePayload.staff_member_id = group.primary_profile_id || null
            }

            const { error } = await supabase
                .from('line_groups')
                .update(updatePayload)
                .eq('id', group.id)

            if (error) throw error

            if (newMode === 'single_primary' && group.line_group_id) {
                fetchGroupMembers(group.line_group_id)
            }
            toast.success(
                newMode === 'single_primary'
                    ? 'เปลี่ยนเป็นโหมด "บัญชีหลักเดียว" แล้ว!'
                    : 'เปลี่ยนเป็นโหมด "กลุ่มรวม (แยกบัญชี)" แล้ว!'
            )
        } catch (error) {
            console.error('Error updating group binding mode:', error)
            toast.error('ไม่สามารถเปลี่ยนรูปแบบกลุ่มได้')
            fetchLineGroups()
        }
    }

    const handleUpdateGroupPrimaryProfile = async (group, primaryProfileId) => {
        const value = primaryProfileId === '' ? null : primaryProfileId
        const syncStaff = group.group_binding_mode === 'single_primary' && group.allow_staff_bet
        setLineGroups(prev => prev.map(g => g.id === group.id ? {
            ...g,
            primary_profile_id: value,
            ...(syncStaff ? { staff_member_id: value } : {})
        } : g))

        try {
            const updatePayload = {
                primary_profile_id: value,
                updated_at: new Date().toISOString()
            }
            if (syncStaff) {
                updatePayload.staff_member_id = value
            }

            const { error } = await supabase
                .from('line_groups')
                .update(updatePayload)
                .eq('id', group.id)

            if (error) throw error

            toast.success(value ? 'ตั้งค่าบัญชีหลักของกลุ่มเรียบร้อยแล้ว!' : 'ยกเลิกการกำหนดบัญชีหลักของกลุ่มแล้ว')
        } catch (error) {
            console.error('Error updating group primary profile:', error)
            toast.error('ไม่สามารถบันทึกบัญชีหลักของกลุ่มได้')
            fetchLineGroups()
        }
    }

    const handleTogglePerGroupAssistantPermission = async (group, member, field, value) => {
        const lineGroupId = group.line_group_id
        const lineUid = member.line_user_id
        if (!lineGroupId || !lineUid) return

        const existingMap = groupAssistants[lineGroupId] || {}
        const currentRow = existingMap[lineUid] || {
            line_group_id: lineGroupId,
            dealer_id: user.id,
            line_user_id: lineUid,
            assistant_name: member.profiles?.full_name || member.display_name || 'ผู้ช่วยคีย์',
            source_profile_id: member.user_id || null,
            can_view_summary: false,
            is_active: true
        }

        const updatedRow = {
            ...currentRow,
            [field]: !!value,
            updated_at: new Date().toISOString()
        }

        setGroupAssistants(prev => ({
            ...prev,
            [lineGroupId]: {
                ...(prev[lineGroupId] || {}),
                [lineUid]: updatedRow
            }
        }))

        try {
            const { data, error } = await supabase
                .from('line_group_assistants')
                .upsert({
                    line_group_id: lineGroupId,
                    dealer_id: user.id,
                    line_user_id: lineUid,
                    assistant_name: updatedRow.assistant_name,
                    source_profile_id: updatedRow.source_profile_id,
                    can_view_summary: !!updatedRow.can_view_summary,
                    is_active: updatedRow.is_active !== false,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'line_group_id,line_user_id' })
                .select()
                .single()

            if (error) throw error

            setGroupAssistants(prev => ({
                ...prev,
                [lineGroupId]: {
                    ...(prev[lineGroupId] || {}),
                    [lineUid]: data
                }
            }))
            toast.success(
                field === 'can_view_summary'
                    ? (value ? 'อนุญาตให้ผู้ช่วยดู /สรุป /ยอด ของตนเองแล้ว' : 'ปิดสิทธิ์ผู้ช่วยดู /สรุป /ยอด แล้ว')
                    : (value ? 'เปิดสิทธิ์คีย์ในกลุ่มแล้ว' : 'ปิดสิทธิ์คีย์ในกลุ่มแล้ว')
            )
        } catch (error) {
            console.error('Error toggling per-group assistant permission:', error)
            toast.error('ไม่สามารถอัปเดตสิทธิ์ผู้ช่วยได้')
            fetchGroupMembers(lineGroupId)
        }
    }

    const handleUpdateMemberPermissions = async (groupId, permissionKey, allowed) => {
        const group = lineGroups.find(g => g.id === groupId)
        if (!group) return

        const currentPerms = group.member_permissions || {
            bet: true,
            summary: true,
            total: true,
            cancel: true,
            bill: true,
            link: true,
            help: true
        }

        const newPerms = {
            ...currentPerms,
            [permissionKey]: allowed
        }

        setLineGroups(prev => prev.map(g => g.id === groupId ? { ...g, member_permissions: newPerms } : g))

        try {
            const { error } = await supabase
                .from('line_groups')
                .update({
                    member_permissions: newPerms,
                    updated_at: new Date().toISOString()
                })
                .eq('id', groupId)

            if (error) throw error
            toast.success('อัปเดตสิทธิ์สมาชิกสำเร็จ!')
        } catch (error) {
            console.error('Error updating member permissions:', error)
            toast.error('ไม่สามารถอัปเดตสิทธิ์การใช้งานได้')
            fetchLineGroups()
        }
    }

    const configGroup = lineGroups.find(g => g.id === selectedConfigGroupId)
    const memberPerms = configGroup?.member_permissions || {
        bet: true,
        summary: true,
        total: true,
        cancel: true,
        bill: true,
        link: true,
        help: true
    }

    const renderMemberPermission = (key, badgeLabel) => {
        if (!configGroup) {
            return <span style={{ color: '#22c55e', fontWeight: 600 }}>✓ ได้</span>
        }
        const isAllowed = memberPerms[key] !== false
        return (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: isOwnerOrSuper ? 'pointer' : 'not-allowed', margin: 0 }}>
                    <input
                        type="checkbox"
                        checked={isAllowed}
                        disabled={!isOwnerOrSuper}
                        onChange={e => handleUpdateMemberPermissions(configGroup.id, key, e.target.checked)}
                        style={{ cursor: isOwnerOrSuper ? 'pointer' : 'not-allowed' }}
                    />
                    <span style={{ fontSize: '0.8rem', color: isAllowed ? '#22c55e' : '#ef4444', fontWeight: 600 }}>
                        {isAllowed ? 'ได้' : 'ไม่ได้'}
                    </span>
                </label>
                {isAllowed && badgeLabel && (
                    <span style={{ color: '#38bdf8', fontSize: '0.7rem', background: 'rgba(56,189,248,0.1)', padding: '0.1rem 0.35rem', borderRadius: '4px' }}>
                        {badgeLabel}
                    </span>
                )}
            </div>
        )
    }

    const activeGroups = lineGroups.filter(g => g.line_group_id !== 'pending' && g.line_group_id)
    const filteredActiveGroups = activeGroups.filter(g => {
        if (selectedTypeFilter !== 'all' && g.lottery_type !== selectedTypeFilter) return false
        if (selectedRoleFilter === 'admin' && !g.is_admin_group) return false
        if (selectedRoleFilter === 'member' && g.is_admin_group) return false

        const query = searchGroupQuery.toLowerCase().trim()
        if (!query) return true
        const name = (g.group_name || '').toLowerCase()
        const id = (g.line_group_id || '').toLowerCase()
        return name.includes(query) || id.includes(query)
    })
    const pendingCodeObj = lineGroups.find(g => g.line_group_id === 'pending' || !g.line_group_id)

    const toggleExpandGroup = (group) => {
        if (selectedGroupId === group.id) {
            setSelectedGroupId(null)
        } else {
            setSelectedGroupId(group.id)
            fetchGroupMembers(group.line_group_id)
        }
    }

    const getGroupLinkedMemberOptions = (group) => {
        const rawMembers = groupMembers[group.line_group_id] || []
        const seen = new Set()
        const options = []
        rawMembers.forEach(m => {
            if (m.user_id && m.profiles && !seen.has(m.user_id)) {
                seen.add(m.user_id)
                options.push({
                    id: m.user_id,
                    full_name: m.profiles.full_name,
                    member_code: m.profiles.member_code,
                    display_name: m.display_name
                })
            }
        })
        if (group.primary_profile_id && !seen.has(group.primary_profile_id)) {
            const fallbackProf = activeMembers.find(m => m.id === group.primary_profile_id)
            if (fallbackProf) {
                options.unshift({
                    id: fallbackProf.id,
                    full_name: fallbackProf.full_name,
                    member_code: fallbackProf.member_code,
                    isFallback: true
                })
            }
        }
        return options
    }

    const renderGroupToggles = (group, isMobile = false) => {
        const bindingMode = group.group_binding_mode || 'multi_member'
        const isSinglePrimary = bindingMode === 'single_primary'
        const groupPrimaryOptions = isSinglePrimary ? getGroupLinkedMemberOptions(group) : []
        const selectedPrimaryOpt = isSinglePrimary && group.primary_profile_id
            ? groupPrimaryOptions.find(opt => opt.id === group.primary_profile_id)
            : null
        const primaryDisplayName = selectedPrimaryOpt
            ? `${selectedPrimaryOpt.full_name}${selectedPrimaryOpt.member_code ? ` (${selectedPrimaryOpt.member_code})` : ''}`
            : ''

        return (
            <div className="lb-group-settings-stack">
                <div className="lb-group-primary-box">
                    <div className="lb-group-primary-row">
                        <label>รูปแบบ:</label>
                        <select
                            className="form-input"
                            value={bindingMode}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleUpdateGroupBindingMode(group, e.target.value)}
                        >
                            <option value="single_primary">👤 บัญชีหลักเดียว</option>
                            <option value="multi_member">👥 กลุ่มรวม</option>
                        </select>
                    </div>

                    {isSinglePrimary && (
                        <div>
                            <div className="lb-group-primary-row">
                                <label>บัญชีหลัก:</label>
                                <select
                                    className="form-input"
                                    value={group.primary_profile_id || ''}
                                    disabled={!isOwnerOrSuper}
                                    onFocus={() => {
                                        if (!groupMembers[group.line_group_id]) {
                                            fetchGroupMembers(group.line_group_id)
                                        }
                                    }}
                                    onChange={e => handleUpdateGroupPrimaryProfile(group, e.target.value)}
                                >
                                    <option value="">-- ยังไม่ตั้งบัญชีหลัก --</option>
                                    {groupPrimaryOptions.map(m => (
                                        <option key={m.id} value={m.id}>
                                            {m.full_name}{m.member_code ? ` (${m.member_code})` : ''}{m.isFallback ? ' [กำลังโหลด]' : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            {!loadingGroupMembers[group.line_group_id] && groupPrimaryOptions.length === 0 && (
                                <span className="lb-field-hint lb-group-primary-hint">
                                    เลือกได้เฉพาะสมาชิกที่อยู่ในกลุ่มและผูกบัญชีแล้ว
                                </span>
                            )}
                        </div>
                    )}
                </div>

                <div className={`lb-toggle-grid ${isMobile ? 'mobile' : ''}`}>
                    <label
                        className={`lb-toggle-pill ${group.is_admin_group ? 'active-info' : ''}`}
                        title="อนุญาตคำสั่งผู้ดูแล/ภาพรวมในกลุ่มนี้ (กลุ่มสมาชิกจะใช้ได้เฉพาะ [id])"
                    >
                        <input
                            type="checkbox"
                            checked={group.is_admin_group || false}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleToggleAdminGroup(group.id, e.target.checked)}
                        />
                        <span>🛡️ กลุ่มแอดมิน</span>
                    </label>

                    <label
                        className={`lb-toggle-pill ${group.disable_replies ? 'active-danger' : ''}`}
                        title="ปิดการตอบกลับข้อความจากบอทในกลุ่มนี้"
                    >
                        <input
                            type="checkbox"
                            checked={group.disable_replies || false}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleToggleDisableReplies(group.id, e.target.checked)}
                        />
                        <span>ไม่ตอบกลับ</span>
                    </label>

                    <label
                        className={`lb-toggle-pill ${group.disable_auto_register ? 'active-warning' : ''}`}
                        title="ไม่สร้างบัญชีใหม่อัตโนมัติเมื่อมีคนเข้ากลุ่ม"
                    >
                        <input
                            type="checkbox"
                            checked={group.disable_auto_register || false}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleToggleDisableAutoRegister(group.id, e.target.checked)}
                        />
                        <span>ปิดรับสมาชิกใหม่</span>
                    </label>

                    <label
                        className={`lb-toggle-pill ${group.allow_staff_bet ? 'active-success' : ''}`}
                        title={isSinglePrimary ? 'อนุญาตให้แอดมินส่งเลขเข้าบัญชีหลักของกลุ่มนี้' : 'อนุญาตให้แอดมินส่งเลขในนามสมาชิกตัวแทน'}
                    >
                        <input
                            type="checkbox"
                            checked={group.allow_staff_bet || false}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleToggleAllowStaffBet(group, e.target.checked)}
                        />
                        <span>ส่งเลขแทน</span>
                    </label>
                </div>

                {group.allow_staff_bet && (
                    isSinglePrimary ? (
                        <div className={`lb-staff-primary-hint ${group.primary_profile_id ? '' : 'warn'}`}>
                            {group.primary_profile_id
                                ? <>↪ ส่งเลขแทนเข้าบัญชีหลัก: <strong>{primaryDisplayName || 'บัญชีหลักของกลุ่ม'}</strong></>
                                : <>⚠️ กรุณาเลือก &quot;บัญชีหลัก&quot; ด้านบนก่อนส่งเลขแทน</>}
                        </div>
                    ) : (
                        <select
                            className="form-input lb-staff-select"
                            value={group.staff_member_id || ''}
                            disabled={!isOwnerOrSuper}
                            onChange={e => handleUpdateStaffMember(group.id, e.target.value)}
                        >
                            <option value="">-- เลือกบัญชีตัวแทน --</option>
                            {activeMembers.map(m => (
                                <option key={m.id} value={m.id}>{m.full_name} {m.member_code ? `(${m.member_code})` : ''}</option>
                            ))}
                        </select>
                    )
                )}
            </div>
        )
    }

    const renderExpandedGroupContent = (group) => {
        const membersList = groupMembers[group.line_group_id] || []
        const isSinglePrimary = group.group_binding_mode === 'single_primary'
        const perGroupAsstMap = groupAssistants[group.line_group_id] || {}
        const primaryMemberObj = isSinglePrimary && group.primary_profile_id
            ? (membersList.find(m => m.user_id === group.primary_profile_id)?.profiles || activeMembers.find(m => m.id === group.primary_profile_id))
            : null
        const primaryDisplayLabel = primaryMemberObj?.full_name || 'บัญชีหลักของกลุ่ม'

        return (
            <div>
                <div style={{ fontWeight: 600, fontSize: '0.82rem', marginBottom: '0.5rem', color: 'var(--color-primary)' }}>
                    👥 สมาชิกในกลุ่ม ({membersList.length} คน)
                </div>
                {loadingGroupMembers[group.line_group_id] ? (
                    <div className="lb-label-muted" style={{ textAlign: 'center', padding: '0.75rem' }}>
                        กำลังโหลด...
                    </div>
                ) : membersList.length === 0 ? (
                    <div className="lb-label-muted" style={{ textAlign: 'center', padding: '0.65rem' }}>
                        ยังไม่มีรายชื่อ (จะบันทึกเมื่อสมาชิกส่งข้อความในกลุ่ม)
                    </div>
                ) : (
                    <div className="lb-member-list">
                        {membersList.map(member => {
                            const asstInfo = dealerAssistants[member.line_user_id]
                            const perGroupAsst = perGroupAsstMap[member.line_user_id]
                            const isPrimaryOwner = Boolean(isSinglePrimary && group.primary_profile_id && member.user_id === group.primary_profile_id)
                            const isPerGroupActive = perGroupAsst ? perGroupAsst.is_active !== false : true
                            const canViewOwnSummary = perGroupAsst ? perGroupAsst.can_view_summary === true : false

                            return (
                                <div key={member.id} className="lb-member-row">
                                    <div style={{ minWidth: 0, flex: '1 1 140px' }}>
                                        <div style={{ fontWeight: 600 }}>{member.display_name}</div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: '0.1rem' }}>
                                            <code style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
                                                {member.line_user_id.slice(0, 12)}...
                                            </code>
                                            <CopyButton text={member.line_user_id} />
                                        </div>
                                    </div>
                                    <div className="lb-member-controls">
                                        {isSinglePrimary ? (
                                            isPrimaryOwner ? (
                                                <span className="lb-badge lb-badge-open">
                                                    👑 บัญชีหลัก: {member.profiles?.full_name || member.display_name}{member.profiles?.member_code ? ` (${member.profiles.member_code})` : ''}
                                                </span>
                                            ) : group.primary_profile_id ? (
                                                <>
                                                    <span className="lb-badge lb-badge-admin">
                                                        ✍️ ผู้ช่วย → {primaryDisplayLabel}
                                                        {member.profiles?.full_name ? ` (บัญชี: ${member.profiles.full_name})` : ''}
                                                    </span>
                                                    <label
                                                        className={`lb-mini-toggle ${canViewOwnSummary ? 'active' : ''}`}
                                                        title="อนุญาตให้ดู /สรุป /ยอด /โพย ของเฉพาะส่วนที่ตนเองคีย์ (ไม่แสดงค่าคอม)"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={canViewOwnSummary}
                                                            disabled={!isOwnerOrSuper}
                                                            onChange={e => handleTogglePerGroupAssistantPermission(group, member, 'can_view_summary', e.target.checked)}
                                                        />
                                                        <span>ดูสรุป/ยอด</span>
                                                    </label>
                                                    <label
                                                        className={`lb-mini-toggle ${isPerGroupActive ? 'active' : 'blocked'}`}
                                                        title="เปิด/ปิดสิทธิ์คีย์โพยในกลุ่มนี้"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={isPerGroupActive}
                                                            disabled={!isOwnerOrSuper}
                                                            onChange={e => handleTogglePerGroupAssistantPermission(group, member, 'is_active', e.target.checked)}
                                                        />
                                                        <span>{isPerGroupActive ? 'คีย์ได้' : 'ปิดคีย์'}</span>
                                                    </label>
                                                </>
                                            ) : member.user_id ? (
                                                <span className="lb-badge lb-badge-open">
                                                    {member.profiles?.full_name || 'ผูกแล้ว'}{member.profiles?.member_code ? ` (${member.profiles.member_code})` : ''}
                                                </span>
                                            ) : (
                                                <span className="lb-badge lb-badge-closed">รอตั้งบัญชีหลัก</span>
                                            )
                                        ) : asstInfo ? (
                                            <span className="lb-badge lb-badge-admin">
                                                ผู้ช่วย → {asstInfo.profiles?.full_name || 'หลัก'} ({asstInfo.can_view_summary ? 'คีย์+สรุป' : 'คีย์'})
                                            </span>
                                        ) : member.user_id ? (
                                            <span className="lb-badge lb-badge-open">
                                                {member.profiles?.full_name || 'ผูกแล้ว'}{member.profiles?.member_code ? ` (${member.profiles.member_code})` : ''}
                                            </span>
                                        ) : (
                                            <span className="lb-badge lb-badge-closed">ยังไม่ผูก</span>
                                        )}
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>
        )
    }

    const filteredCommands = LINE_BOT_COMMANDS.filter(cmd =>
        commandCategory === 'all' ? true : cmd.category === commandCategory
    )

    return (
        <div className="line-bot-section lb-root">
            {/* Compact Top Status Bar: Dealer Code + Quick Bind */}
            <div className="lb-panel">
                <div className="lb-top-bar">
                    <div className="lb-dealer-code-group">
                        <span className="lb-label-muted">รหัสเจ้ามือ:</span>
                        <div className="lb-code-chip">
                            <code>{profile?.member_code || '-'}</code>
                            <CopyButton text={profile?.member_code || ''} />
                        </div>
                    </div>

                    <div className="lb-top-actions">
                        {!pendingCodeObj && (
                            <button
                                className="btn btn-primary btn-sm"
                                onClick={handleGenerateCode}
                                disabled={generatingCode}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.85rem', fontSize: '0.82rem' }}
                            >
                                <FiPlus size={15} />
                                {generatingCode ? 'กำลังสร้าง...' : 'สร้างรหัสผูกกลุ่ม'}
                            </button>
                        )}
                        <button
                            className="btn btn-outline btn-sm"
                            onClick={handleRefresh}
                            title="รีเฟรชข้อมูล"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.7rem', fontSize: '0.82rem' }}
                        >
                            <FiRefreshCw size={14} /> รีเฟรช
                        </button>
                    </div>
                </div>

                {pendingCodeObj && (
                    <div className="lb-pending-banner">
                        <div className="lb-pending-banner-left">
                            <span className="lb-label-muted">นำไปพิมพ์ในกลุ่ม LINE:</span>
                            <code className="lb-pending-code">/bind {pendingCodeObj.binding_code}</code>
                            <CopyButton text={`/bind ${pendingCodeObj.binding_code}`} keepSpace={true} />
                        </div>
                        <button
                            className="btn btn-outline btn-sm"
                            onClick={() => handleDeleteGroup(pendingCodeObj.id, pendingCodeObj.binding_code)}
                            style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)', padding: '0.25rem 0.65rem', fontSize: '0.78rem' }}
                        >
                            ยกเลิกรหัส
                        </button>
                    </div>
                )}
            </div>

            {/* Clean Segmented Tabs */}
            <div className="lb-subtabs" role="tablist" aria-label="หมวดหมู่ตั้งค่า LINE Bot">
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeSection === 'groups'}
                    className={`lb-subtab-btn ${activeSection === 'groups' ? 'active' : ''}`}
                    onClick={() => setActiveSection('groups')}
                >
                    <FiMessageSquare size={15} />
                    <span>กลุ่ม LINE</span>
                    <span className="lb-subtab-count">{activeGroups.length}</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeSection === 'managers'}
                    className={`lb-subtab-btn ${activeSection === 'managers' ? 'active' : ''}`}
                    onClick={() => setActiveSection('managers')}
                >
                    <FiShield size={15} />
                    <span>ผู้จัดการ</span>
                    <span className="lb-subtab-count">{managers.length}</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeSection === 'slip'}
                    className={`lb-subtab-btn ${activeSection === 'slip' ? 'active' : ''}`}
                    onClick={() => setActiveSection('slip')}
                >
                    <FiCreditCard size={15} />
                    <span>ตรวจสลิป</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeSection === 'guide'}
                    className={`lb-subtab-btn ${activeSection === 'guide' ? 'active' : ''}`}
                    onClick={() => setActiveSection('guide')}
                >
                    <FiBookOpen size={15} />
                    <span>คำสั่ง &amp; คู่มือ</span>
                </button>
            </div>

            {/* SECTION 1: Bound LINE Groups */}
            {activeSection === 'groups' && (
                <div className="lb-panel">
                    <div className="lb-section-header">
                        <div>
                            <h3 className="lb-section-title">
                                กลุ่ม LINE ที่เชื่อมต่อ ({filteredActiveGroups.length}{filteredActiveGroups.length !== activeGroups.length ? `/${activeGroups.length}` : ''})
                            </h3>
                            <p className="lb-section-sub">ตั้งค่าประเภทหวย เคลียร์เงิน และสิทธิ์กลุ่มแอดมิน</p>
                        </div>
                    </div>

                    {/* Search & Filters */}
                    <div className="line-groups-filter-bar">
                        <div className="line-groups-search-wrapper">
                            <input
                                type="text"
                                className="line-groups-search-input"
                                placeholder="ค้นหาชื่อกลุ่ม หรือ ID..."
                                value={searchGroupQuery}
                                onChange={e => setSearchGroupQuery(e.target.value)}
                            />
                            {searchGroupQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchGroupQuery('')}
                                    style={{
                                        position: 'absolute',
                                        right: '6px',
                                        background: 'none',
                                        border: 'none',
                                        color: 'var(--color-text-muted)',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        padding: '4px'
                                    }}
                                    title="ล้างคำค้นหา"
                                >
                                    <FiX size={14} />
                                </button>
                            )}
                        </div>
                        <div className="line-groups-type-filter">
                            <select
                                className="form-input"
                                value={selectedTypeFilter}
                                onChange={e => setSelectedTypeFilter(e.target.value)}
                                style={{ padding: '0.45rem 0.6rem', fontSize: '0.82rem', width: '100%' }}
                            >
                                <option value="all">ทุกประเภทหวย</option>
                                {allowedLotteryTypes.map(typeKey => (
                                    <option key={typeKey} value={typeKey}>
                                        {LOTTERY_TYPES[typeKey] || typeKey.toUpperCase()}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="line-groups-type-filter">
                            <select
                                className="form-input"
                                value={selectedRoleFilter}
                                onChange={e => setSelectedRoleFilter(e.target.value)}
                                style={{ padding: '0.45rem 0.6rem', fontSize: '0.82rem', width: '100%' }}
                            >
                                <option value="all">ทุกบทบาทกลุ่ม</option>
                                <option value="admin">🛡️ เฉพาะกลุ่มแอดมิน</option>
                                <option value="member">👥 เฉพาะกลุ่มสมาชิก</option>
                            </select>
                        </div>
                    </div>

                    {loading ? (
                        <div className="loading-state" style={{ padding: '2rem 0' }}>
                            <div className="spinner"></div>
                        </div>
                    ) : activeGroups.length === 0 ? (
                        <div className="lb-label-muted" style={{ textAlign: 'center', padding: '2.5rem 1rem' }}>
                            ยังไม่มีกลุ่ม LINE ที่เชื่อมต่อ กด &quot;สร้างรหัสผูกกลุ่ม&quot; ด้านบนเพื่อเริ่มต้น
                        </div>
                    ) : filteredActiveGroups.length === 0 ? (
                        <div className="lb-label-muted" style={{ textAlign: 'center', padding: '2rem 1rem' }}>
                            ไม่พบกลุ่มที่ตรงกับตัวกรอง
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table View */}
                            <div className="lb-table-wrap line-groups-table-desktop">
                                <table className="lb-table" style={{ minWidth: '890px' }}>
                                    <thead>
                                        <tr>
                                            <th style={{ minWidth: '185px' }}>ชื่อกลุ่ม / ID</th>
                                            <th style={{ width: '112px', minWidth: '112px' }}>หวยหลัก</th>
                                            <th style={{ width: '142px', minWidth: '142px' }}>เคลียร์เงิน</th>
                                            <th style={{ minWidth: '295px' }}>การตั้งค่ากลุ่ม</th>
                                            <th style={{ width: '82px', textAlign: 'center' }}>สถานะ</th>
                                            <th style={{ width: '48px', textAlign: 'center' }}>ลบ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredActiveGroups.map(group => {
                                            const isOpen = openRounds.some(r => r.lottery_type === group.lottery_type)
                                            const isExpanded = selectedGroupId === group.id
                                            return (
                                                <Fragment key={group.id}>
                                                    <tr style={{ background: isExpanded ? 'rgba(255,255,255,0.02)' : 'transparent' }}>
                                                        <td
                                                            style={{ cursor: 'pointer' }}
                                                            onClick={() => toggleExpandGroup(group)}
                                                            title="คลิกเพื่อดูสมาชิก"
                                                        >
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                                                <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                                                                    {group.group_name || 'กลุ่มไลน์รับยอด'}
                                                                </span>
                                                                {group.is_admin_group && (
                                                                    <span className="lb-badge lb-badge-admin">🛡️ แอดมิน</span>
                                                                )}
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.2rem' }}>
                                                                <code style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
                                                                    {group.line_group_id}
                                                                </code>
                                                                <span className="line-group-mobile-member-pill" style={{ padding: '0.08rem 0.35rem', fontSize: '0.68rem' }}>
                                                                    {isExpanded ? '▲ ซ่อน' : '▼ สมาชิก'}
                                                                </span>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <select
                                                                className="form-input"
                                                                value={group.lottery_type}
                                                                disabled={!isOwnerOrSuper}
                                                                onChange={e => handleUpdateLotteryType(group.id, e.target.value)}
                                                                style={{ padding: '0.32rem 0.45rem', width: '100%', fontSize: '0.8rem' }}
                                                            >
                                                                {Object.entries(LOTTERY_TYPES).map(([typeKey, label]) => (
                                                                    <option key={typeKey} value={typeKey}>{label}</option>
                                                                ))}
                                                            </select>
                                                        </td>
                                                        <td>
                                                            <select
                                                                className="form-input"
                                                                value={group.settlement_mode || 'auto'}
                                                                disabled={!isOwnerOrSuper}
                                                                onChange={e => handleUpdateGroupSettlementMode(group.id, e.target.value)}
                                                                style={{ padding: '0.32rem 0.45rem', width: '100%', fontSize: '0.8rem' }}
                                                            >
                                                                <option value="auto">อัตโนมัติ (แนะนำ)</option>
                                                                <option value="immediate">งวดต่องวด</option>
                                                                <option value="cross_round">งวดชนงวด</option>
                                                            </select>
                                                        </td>
                                                        <td>{renderGroupToggles(group, false)}</td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            {isOpen ? (
                                                                <span className="lb-badge lb-badge-open">
                                                                    <FiCheck size={11} /> รับยอด
                                                                </span>
                                                            ) : (
                                                                <span className="lb-badge lb-badge-closed">
                                                                    <FiAlertCircle size={11} /> ปิดรับ
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td style={{ textAlign: 'center' }}>
                                                            <button
                                                                className="btn btn-outline btn-sm danger"
                                                                onClick={() => handleDeleteGroup(group.id, null)}
                                                                title="ยกเลิกผูกกลุ่ม"
                                                                style={{ padding: '0.25rem 0.4rem' }}
                                                                disabled={!isOwnerOrSuper}
                                                            >
                                                                <FiTrash2 size={14} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                    {isExpanded && (
                                                        <tr>
                                                            <td colSpan={6} style={{ padding: '0.75rem 1rem', background: 'rgba(0,0,0,0.12)' }}>
                                                                {renderExpandedGroupContent(group)}
                                                            </td>
                                                        </tr>
                                                    )}
                                                </Fragment>
                                            )
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Card View */}
                            <div className="line-groups-cards-mobile">
                                {filteredActiveGroups.map(group => {
                                    const isOpen = openRounds.some(r => r.lottery_type === group.lottery_type)
                                    const isExpanded = selectedGroupId === group.id
                                    return (
                                        <div key={group.id} className={`line-group-mobile-card ${isExpanded ? 'expanded' : ''}`}>
                                            <div className="line-group-mobile-header">
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                    <div className="line-group-mobile-title">
                                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {group.group_name || 'กลุ่มไลน์รับยอด'}
                                                        </span>
                                                        {group.is_admin_group && (
                                                            <span className="lb-badge lb-badge-admin">🛡️ แอดมิน</span>
                                                        )}
                                                    </div>
                                                    <div className="line-group-mobile-id">
                                                        <code>{group.line_group_id}</code>
                                                    </div>
                                                </div>
                                                <div className="line-group-mobile-actions">
                                                    {isOpen ? (
                                                        <span className="lb-badge lb-badge-open">รับยอด</span>
                                                    ) : (
                                                        <span className="lb-badge lb-badge-closed">ปิดรับ</span>
                                                    )}
                                                    <button
                                                        className="btn btn-outline btn-sm danger"
                                                        onClick={() => handleDeleteGroup(group.id, null)}
                                                        title="ยกเลิกผูกกลุ่ม"
                                                        style={{ padding: '0.25rem 0.45rem' }}
                                                        disabled={!isOwnerOrSuper}
                                                    >
                                                        <FiTrash2 size={13} />
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="lb-mobile-selects">
                                                <div className="lb-mobile-field">
                                                    <label>หวยหลัก</label>
                                                    <select
                                                        className="form-input"
                                                        value={group.lottery_type}
                                                        disabled={!isOwnerOrSuper}
                                                        onChange={e => handleUpdateLotteryType(group.id, e.target.value)}
                                                    >
                                                        {Object.entries(LOTTERY_TYPES).map(([typeKey, label]) => (
                                                            <option key={typeKey} value={typeKey}>{label}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div className="lb-mobile-field">
                                                    <label>เคลียร์เงิน</label>
                                                    <select
                                                        className="form-input"
                                                        value={group.settlement_mode || 'auto'}
                                                        disabled={!isOwnerOrSuper}
                                                        onChange={e => handleUpdateGroupSettlementMode(group.id, e.target.value)}
                                                    >
                                                        <option value="auto">อัตโนมัติ</option>
                                                        <option value="immediate">งวดต่องวด</option>
                                                        <option value="cross_round">งวดชนงวด</option>
                                                    </select>
                                                </div>
                                            </div>

                                            {renderGroupToggles(group, true)}

                                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                                <button
                                                    type="button"
                                                    className="line-group-mobile-member-pill"
                                                    onClick={() => toggleExpandGroup(group)}
                                                >
                                                    <FiUsers size={12} />
                                                    {isExpanded ? 'ซ่อนรายชื่อสมาชิก' : 'ดูรายชื่อสมาชิก'}
                                                </button>
                                            </div>

                                            {isExpanded && (
                                                <div className="line-group-mobile-expanded">
                                                    {renderExpandedGroupContent(group)}
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* SECTION 2: Managers */}
            {activeSection === 'managers' && (
                <div className="lb-panel">
                    <div className="lb-section-header">
                        <div>
                            <h3 className="lb-section-title">ผู้จัดการ &amp; แอดมิน LINE ({managers.length})</h3>
                            <p className="lb-section-sub">กำหนดสิทธิ์ผู้ช่วยที่สั่งงานบอทผ่านแชท LINE ได้</p>
                        </div>
                        <button
                            type="button"
                            className={`btn btn-sm ${showAddManagerForm ? 'btn-outline' : 'btn-primary'}`}
                            onClick={() => setShowAddManagerForm(v => !v)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.4rem 0.85rem', fontSize: '0.82rem' }}
                        >
                            {showAddManagerForm ? <><FiX size={14} /> ปิดฟอร์ม</> : <><FiPlus size={14} /> เพิ่มผู้จัดการ</>}
                        </button>
                    </div>

                    {showAddManagerForm && (
                        <form
                            onSubmit={handleAddManager}
                            style={{
                                background: 'rgba(255,255,255,0.03)',
                                padding: '0.9rem',
                                borderRadius: '10px',
                                marginBottom: '1rem',
                                border: '1px solid var(--color-border)'
                            }}
                        >
                            <div className="lb-form-grid" style={{ marginBottom: '0.85rem' }}>
                                <div>
                                    <label className="lb-field-label">LINE User ID</label>
                                    <input
                                        type="text"
                                        className="form-input"
                                        placeholder="Ua1b2c3d4... (พิมพ์ /link ใน LINE)"
                                        value={managerLineId}
                                        onChange={e => setManagerLineId(e.target.value)}
                                        style={{ width: '100%', fontSize: '0.84rem' }}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="lb-field-label">ชื่อเรียก / นามแฝง</label>
                                    <input
                                        type="text"
                                        className="form-input"
                                        placeholder="เช่น แอดมินแอน"
                                        value={managerNickname}
                                        onChange={e => setManagerNickname(e.target.value)}
                                        style={{ width: '100%', fontSize: '0.84rem' }}
                                        required
                                    />
                                </div>
                            </div>

                            <div style={{ marginBottom: '0.85rem' }}>
                                <span className="lb-field-label">บทบาท</span>
                                <div className="lb-toggle-row">
                                    <label className={`lb-toggle-pill ${managerRole === 'manager' ? 'active-info' : ''}`}>
                                        <input
                                            type="radio"
                                            name="managerRole"
                                            value="manager"
                                            checked={managerRole === 'manager'}
                                            onChange={() => setManagerRole('manager')}
                                        />
                                        <span>ผู้จัดการ</span>
                                    </label>
                                    <label className={`lb-toggle-pill ${managerRole === 'admin' ? 'active-danger' : ''}`}>
                                        <input
                                            type="radio"
                                            name="managerRole"
                                            value="admin"
                                            checked={managerRole === 'admin'}
                                            onChange={() => setManagerRole('admin')}
                                        />
                                        <span>แอดมิน (ทุกคำสั่ง)</span>
                                    </label>
                                </div>
                            </div>

                            {managerRole !== 'admin' && (
                                <div style={{ marginBottom: '0.85rem' }}>
                                    <span className="lb-field-label">สิทธิ์คำสั่ง</span>
                                    <div className="lb-toggle-row">
                                        <label className={`lb-toggle-pill ${managerPermissions.can_view_stats ? 'active-success' : ''}`}>
                                            <input
                                                type="checkbox"
                                                checked={managerPermissions.can_view_stats}
                                                onChange={e => setManagerPermissions(prev => ({ ...prev, can_view_stats: e.target.checked }))}
                                            />
                                            <span>ดูสมาชิก (/สมาชิก)</span>
                                        </label>
                                        <label className={`lb-toggle-pill ${managerPermissions.can_view_total ? 'active-success' : ''}`}>
                                            <input
                                                type="checkbox"
                                                checked={managerPermissions.can_view_total}
                                                onChange={e => setManagerPermissions(prev => ({ ...prev, can_view_total: e.target.checked }))}
                                            />
                                            <span>ดูยอดรวม (/ยอดรวม)</span>
                                        </label>
                                        <label className={`lb-toggle-pill ${managerPermissions.can_view_excess ? 'active-success' : ''}`}>
                                            <input
                                                type="checkbox"
                                                checked={managerPermissions.can_view_excess}
                                                onChange={e => setManagerPermissions(prev => ({ ...prev, can_view_excess: e.target.checked }))}
                                            />
                                            <span>ดูยอดเกิน (/ยอดเกิน)</span>
                                        </label>
                                        <label className={`lb-toggle-pill ${managerPermissions.can_transfer ? 'active-success' : ''}`}>
                                            <input
                                                type="checkbox"
                                                checked={managerPermissions.can_transfer}
                                                onChange={e => setManagerPermissions(prev => ({ ...prev, can_transfer: e.target.checked }))}
                                            />
                                            <span>สั่งตีออก (/ตีออก)</span>
                                        </label>
                                    </div>
                                </div>
                            )}

                            <button type="submit" className="btn btn-primary btn-sm" style={{ padding: '0.42rem 1.2rem' }}>
                                <FiPlus /> บันทึกผู้จัดการ
                            </button>
                        </form>
                    )}

                    {managers.length === 0 ? (
                        <div className="lb-label-muted" style={{ textAlign: 'center', padding: '1.5rem', border: '1px dashed var(--color-border)', borderRadius: '8px' }}>
                            ยังไม่มีผู้จัดการกลุ่ม LINE
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table */}
                            <div className="lb-table-wrap line-groups-table-desktop">
                                <table className="lb-table">
                                    <thead>
                                        <tr>
                                            <th>ชื่อเรียก</th>
                                            <th>LINE User ID</th>
                                            <th>บทบาท</th>
                                            <th>สิทธิ์</th>
                                            <th style={{ textAlign: 'center' }}>สถานะ</th>
                                            <th style={{ textAlign: 'center' }}>ลบ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {managers.map(mgr => (
                                            <tr key={mgr.id}>
                                                <td style={{ fontWeight: 600 }}>{mgr.nickname}</td>
                                                <td><code style={{ fontSize: '0.75rem' }}>{mgr.line_user_id}</code></td>
                                                <td>
                                                    <span className={`lb-badge ${mgr.role === 'admin' ? 'lb-badge-closed' : 'lb-badge-admin'}`}>
                                                        {mgr.role === 'admin' ? 'แอดมิน' : 'ผู้จัดการ'}
                                                    </span>
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                                                        {mgr.role === 'admin' ? (
                                                            <span className="lb-label-muted">ทุกคำสั่ง</span>
                                                        ) : (
                                                            <>
                                                                {mgr.permissions?.can_view_stats && <span className="lb-badge lb-badge-open">ดูสมาชิก</span>}
                                                                {mgr.permissions?.can_view_total && <span className="lb-badge lb-badge-admin">ดูยอดรวม</span>}
                                                                {mgr.permissions?.can_view_excess && <span className="lb-badge" style={{ color: '#fbbf24', background: 'rgba(245,158,11,0.12)' }}>ยอดเกิน</span>}
                                                                {mgr.permissions?.can_transfer && <span className="lb-badge" style={{ color: '#c084fc', background: 'rgba(192,132,252,0.12)' }}>ตีออก</span>}
                                                                {!mgr.permissions?.can_view_stats && !mgr.permissions?.can_view_total && !mgr.permissions?.can_view_excess && !mgr.permissions?.can_transfer && <span className="lb-label-muted">ไม่มี</span>}
                                                            </>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ textAlign: 'center' }}>
                                                    <button
                                                        className={`btn btn-sm ${mgr.is_active ? 'btn-success' : 'btn-outline'}`}
                                                        onClick={() => handleToggleManagerStatus(mgr.id, mgr.is_active)}
                                                        style={{ padding: '0.15rem 0.5rem', fontSize: '0.72rem' }}
                                                    >
                                                        {mgr.is_active ? 'ใช้งาน' : 'ระงับ'}
                                                    </button>
                                                </td>
                                                <td style={{ textAlign: 'center' }}>
                                                    <button
                                                        className="btn btn-outline btn-sm danger"
                                                        onClick={() => handleDeleteManager(mgr.id)}
                                                        style={{ padding: '0.2rem 0.35rem' }}
                                                    >
                                                        <FiTrash2 size={13} />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Cards */}
                            <div className="line-groups-cards-mobile">
                                {managers.map(mgr => (
                                    <div key={mgr.id} className="line-group-mobile-card">
                                        <div className="line-group-mobile-header">
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div className="line-group-mobile-title">
                                                    <span>{mgr.nickname}</span>
                                                    <span className={`lb-badge ${mgr.role === 'admin' ? 'lb-badge-closed' : 'lb-badge-admin'}`}>
                                                        {mgr.role === 'admin' ? 'แอดมิน' : 'ผู้จัดการ'}
                                                    </span>
                                                </div>
                                                <div className="line-group-mobile-id">
                                                    <code>{mgr.line_user_id}</code>
                                                </div>
                                            </div>
                                            <div className="line-group-mobile-actions">
                                                <button
                                                    className={`btn btn-sm ${mgr.is_active ? 'btn-success' : 'btn-outline'}`}
                                                    onClick={() => handleToggleManagerStatus(mgr.id, mgr.is_active)}
                                                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.72rem' }}
                                                >
                                                    {mgr.is_active ? 'ใช้งาน' : 'ระงับ'}
                                                </button>
                                                <button
                                                    className="btn btn-outline btn-sm danger"
                                                    onClick={() => handleDeleteManager(mgr.id)}
                                                    style={{ padding: '0.25rem 0.4rem' }}
                                                >
                                                    <FiTrash2 size={13} />
                                                </button>
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                                            {mgr.role === 'admin' ? (
                                                <span className="lb-label-muted">สิทธิ์: ทุกคำสั่ง</span>
                                            ) : (
                                                <>
                                                    {mgr.permissions?.can_view_stats && <span className="lb-badge lb-badge-open">ดูสมาชิก</span>}
                                                    {mgr.permissions?.can_view_total && <span className="lb-badge lb-badge-admin">ดูยอดรวม</span>}
                                                    {mgr.permissions?.can_view_excess && <span className="lb-badge" style={{ color: '#fbbf24', background: 'rgba(245,158,11,0.12)' }}>ยอดเกิน</span>}
                                                    {mgr.permissions?.can_transfer && <span className="lb-badge" style={{ color: '#c084fc', background: 'rgba(192,132,252,0.12)' }}>ตีออก</span>}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* SECTION 3: SlipOK Settings */}
            {activeSection === 'slip' && (
                <div className="lb-panel">
                    <div className="lb-section-header">
                        <div>
                            <h3 className="lb-section-title">ตรวจสลิปอัตโนมัติ (SlipOK)</h3>
                            <p className="lb-section-sub">ตรวจสลิปโอนเงินในกลุ่ม LINE และตัดยอดบัญชีอัตโนมัติ</p>
                        </div>
                        <label
                            className={`lb-toggle-pill ${slipSettings.auto_slip_verification_enabled ? 'active-success' : ''}`}
                            style={{ padding: '0.4rem 0.75rem', fontSize: '0.82rem' }}
                        >
                            <input
                                type="checkbox"
                                checked={slipSettings.auto_slip_verification_enabled}
                                disabled={!isOwnerOrSuper}
                                onChange={e => setSlipSettings(prev => ({ ...prev, auto_slip_verification_enabled: e.target.checked }))}
                            />
                            <span>{slipSettings.auto_slip_verification_enabled ? 'เปิดใช้งานอยู่' : 'ปิดใช้งาน'}</span>
                        </label>
                    </div>

                    <form onSubmit={handleSaveSlipSettings} autoComplete="off">
                        <div className="lb-form-grid">
                            <div>
                                <label className="lb-field-label">
                                    SlipOK API Key <span style={{ color: 'var(--color-danger)' }}>*</span>
                                </label>
                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                    <input
                                        type={showApiKey ? 'text' : 'password'}
                                        name="slipok_api_key_field"
                                        autoComplete="new-password"
                                        className="form-input"
                                        placeholder="API Key จาก slipok.com"
                                        value={slipSettings.slipok_api_key}
                                        disabled={!isOwnerOrSuper}
                                        onChange={e => setSlipSettings(prev => ({ ...prev, slipok_api_key: e.target.value }))}
                                        style={{ width: '100%', paddingRight: '2.4rem', fontSize: '0.84rem' }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowApiKey(v => !v)}
                                        style={{
                                            position: 'absolute',
                                            right: '8px',
                                            background: 'none',
                                            border: 'none',
                                            color: 'var(--color-text-muted)',
                                            cursor: 'pointer',
                                            padding: '4px',
                                            display: 'flex'
                                        }}
                                    >
                                        {showApiKey ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                                    </button>
                                </div>
                            </div>

                            <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <label className="lb-field-label">Branch ID (ถ้ามี)</label>
                                    {slipSettings.slipok_branch_id && (
                                        <button
                                            type="button"
                                            onClick={() => setSlipSettings(prev => ({ ...prev, slipok_branch_id: '' }))}
                                            style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', fontSize: '0.72rem', cursor: 'pointer', textDecoration: 'underline' }}
                                        >
                                            ล้าง
                                        </button>
                                    )}
                                </div>
                                <input
                                    type="text"
                                    name="slipok_branch_id_field"
                                    autoComplete="off"
                                    className="form-input"
                                    placeholder="ตัวเลข เช่น 59644"
                                    value={slipSettings.slipok_branch_id}
                                    disabled={!isOwnerOrSuper}
                                    onChange={e => setSlipSettings(prev => ({ ...prev, slipok_branch_id: e.target.value }))}
                                    style={{
                                        width: '100%',
                                        fontSize: '0.84rem',
                                        borderColor: slipSettings.slipok_branch_id?.includes('@') ? 'var(--color-danger)' : undefined
                                    }}
                                />
                                {slipSettings.slipok_branch_id?.includes('@') && (
                                    <span className="lb-field-hint" style={{ color: 'var(--color-danger)' }}>
                                        ⚠️ ใส่เฉพาะตัวเลขรหัสสาขา (ห้ามใส่อีเมล)
                                    </span>
                                )}
                            </div>

                            <div>
                                <label className="lb-field-label">ส่วนต่างยอดเงินที่ยอมรับได้ (บาท)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    className="form-input"
                                    placeholder="0"
                                    value={slipSettings.slip_tolerance_amount}
                                    disabled={!isOwnerOrSuper}
                                    onChange={e => setSlipSettings(prev => ({ ...prev, slip_tolerance_amount: e.target.value }))}
                                    style={{ width: '100%', fontSize: '0.84rem' }}
                                />
                            </div>

                            <div>
                                <label className="lb-field-label">การจัดการเมื่อยอดมีส่วนต่าง</label>
                                <select
                                    className="form-input"
                                    value={slipSettings.slip_tolerance_mode}
                                    disabled={!isOwnerOrSuper}
                                    onChange={e => setSlipSettings(prev => ({ ...prev, slip_tolerance_mode: e.target.value }))}
                                    style={{ width: '100%', fontSize: '0.84rem' }}
                                >
                                    <option value="forgive_difference">ตัดยอดเต็ม (ยกประโยชน์ให้สมาชิก)</option>
                                    <option value="carry_remainder">ตัดตามยอดโอนจริง (เศษค้างต่อ)</option>
                                </select>
                            </div>
                        </div>

                        {isOwnerOrSuper && (
                            <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                    type="submit"
                                    className="btn btn-primary btn-sm"
                                    disabled={savingSlipSettings}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.5rem 1.15rem' }}
                                >
                                    <FiSave size={15} />
                                    {savingSlipSettings ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
                                </button>
                            </div>
                        )}
                    </form>
                </div>
            )}

            {/* SECTION 4: Commands, Group Permissions & Quick Guide */}
            {activeSection === 'guide' && (
                <>
                    {/* Quick Setup & 1-on-1 Shortcuts */}
                    <div className="lb-panel">
                        <details className="lb-details">
                            <summary>
                                <span><FiMessageSquare style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />ขั้นตอนผูกกลุ่ม &amp; คำสั่งส่งโพย 1-on-1</span>
                                <FiChevronDown size={16} />
                            </summary>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                <ol style={{ margin: 0, paddingLeft: '1.15rem', lineHeight: 1.6 }}>
                                    <li>เชิญ LINE Bot เข้ากลุ่มที่ต้องการใช้งาน</li>
                                    <li>กด <strong>สร้างรหัสผูกกลุ่ม</strong> ด้านบน แล้วนำคำสั่ง <code>/bind [รหัส]</code> ไปวางในกลุ่ม</li>
                                    <li>เปิด <strong>🛡️ กลุ่มแอดมิน</strong> ในแท็บ กลุ่ม LINE เฉพาะห้องของทีมแอดมิน</li>
                                </ol>

                                <div className="lb-form-grid" style={{ gap: '0.5rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.45rem 0.65rem', borderRadius: '8px', border: '1px solid var(--color-border)', gap: '0.5rem' }}>
                                        <div>
                                            <div style={{ fontSize: '0.72rem' }}>สมัครส่งส่วนตัว 1-on-1 (คนใหม่)</div>
                                            <code style={{ color: 'var(--color-success)', fontSize: '0.8rem' }}>/ส่งเภา {profile?.member_code || '[รหัส]'}/new</code>
                                        </div>
                                        <CopyButton text={`/ส่งเภา ${profile?.member_code || ''}/new`} />
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.45rem 0.65rem', borderRadius: '8px', border: '1px solid var(--color-border)', gap: '0.5rem' }}>
                                        <div>
                                            <div style={{ fontSize: '0.72rem' }}>ผูก 1-on-1 (บัญชีเดิม)</div>
                                            <code style={{ color: '#ffb300', fontSize: '0.8rem' }}>/ส่งเภา {profile?.member_code || '[รหัส]'}/[รหัสสมาชิก]</code>
                                        </div>
                                        <CopyButton text={`/ส่งเภา ${profile?.member_code || ''}/`} />
                                    </div>
                                </div>
                            </div>
                        </details>
                    </div>

                    {/* Commands & Per-group Member Permissions */}
                    <div className="lb-panel">
                        <div className="lb-section-header">
                            <div>
                                <h3 className="lb-section-title">
                                    <FiTerminal size={16} /> คำสั่งและสิทธิ์สมาชิก
                                </h3>
                                <p className="lb-section-sub">เลือกกลุ่มเพื่อเปิด/ปิดสิทธิ์ของสมาชิกในกลุ่มนั้น</p>
                            </div>
                            {activeGroups.length > 0 && (
                                <select
                                    className="form-input"
                                    value={selectedConfigGroupId || ''}
                                    onChange={e => setSelectedConfigGroupId(e.target.value)}
                                    style={{ padding: '0.38rem 0.65rem', width: 'auto', minWidth: '185px', maxWidth: '100%', fontSize: '0.82rem' }}
                                >
                                    {activeGroups.map(g => (
                                        <option key={g.id} value={g.id}>
                                            {g.group_name || 'กลุ่มไลน์รับยอด'} ({g.lottery_type?.toUpperCase()})
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>

                        <div className="lb-cat-pills">
                            {[
                                { key: 'all', label: 'ทั้งหมด' },
                                { key: 'member', label: 'สมาชิก & ทั่วไป' },
                                { key: 'admin', label: 'แอดมิน / เจ้ามือ' },
                                { key: 'binding', label: 'ผูกกลุ่ม' },
                            ].map(cat => (
                                <button
                                    key={cat.key}
                                    type="button"
                                    className={`lb-cat-pill ${commandCategory === cat.key ? 'active' : ''}`}
                                    onClick={() => setCommandCategory(cat.key)}
                                >
                                    {cat.label}
                                </button>
                            ))}
                        </div>

                        {/* Desktop Table */}
                        <div className="lb-table-wrap line-groups-table-desktop">
                            <table className="lb-table">
                                <thead>
                                    <tr>
                                        <th style={{ width: '240px' }}>คำสั่ง</th>
                                        <th>คำอธิบาย</th>
                                        <th style={{ width: '95px', textAlign: 'center' }}>แอดมิน</th>
                                        <th style={{ width: '115px', textAlign: 'center' }}>ผู้จัดการ</th>
                                        <th style={{ width: '160px', textAlign: 'center' }}>สมาชิก</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredCommands.map(cmd => (
                                        <tr key={cmd.id}>
                                            <td>
                                                <code style={{ color: 'var(--color-primary)', fontSize: '0.8rem', fontFamily: 'monospace' }}>
                                                    {cmd.command}
                                                </code>
                                            </td>
                                            <td style={{ fontSize: '0.82rem' }}>{cmd.desc}</td>
                                            <td style={{ textAlign: 'center', fontWeight: 600, color: cmd.admin.startsWith('✓') ? '#22c55e' : 'var(--color-text-muted)' }}>
                                                {cmd.admin}
                                            </td>
                                            <td style={{ textAlign: 'center', fontSize: '0.78rem', color: cmd.manager.startsWith('✓') ? '#22c55e' : '#38bdf8' }}>
                                                {cmd.manager}
                                            </td>
                                            <td style={{ textAlign: 'center' }}>
                                                {cmd.permKey ? (
                                                    renderMemberPermission(cmd.permKey, cmd.memberBadge)
                                                ) : (
                                                    <span style={{ fontWeight: 600, color: cmd.memberText?.startsWith('✓') ? '#22c55e' : '#ef4444' }}>
                                                        {cmd.memberText}
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Cards */}
                        <div className="lb-cmd-cards">
                            {filteredCommands.map(cmd => (
                                <div key={cmd.id} className="lb-cmd-card">
                                    <code>{cmd.command}</code>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text)' }}>{cmd.desc}</div>
                                    <div className="lb-cmd-perms">
                                        <span>แอดมิน: <strong>{cmd.admin}</strong> | ผจก.: <strong>{cmd.manager}</strong></span>
                                        <span>
                                            สมาชิก:{' '}
                                            {cmd.permKey ? (
                                                renderMemberPermission(cmd.permKey, cmd.memberBadge)
                                            ) : (
                                                <strong style={{ color: cmd.memberText?.startsWith('✓') ? '#22c55e' : '#ef4444' }}>
                                                    {cmd.memberText}
                                                </strong>
                                            )}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    )
}
