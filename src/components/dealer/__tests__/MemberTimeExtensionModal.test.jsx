import React from 'react'
import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import MemberTimeExtensionModal from '../MemberTimeExtensionModal'
import fs from 'node:fs'
import path from 'node:path'

describe('MemberTimeExtensionModal', () => {
    const sampleRound = {
        id: 'round-1',
        lottery_type: 'thai',
        lottery_name: 'หวยไทย',
        close_time: '2026-12-03T08:15:00.000Z',
        temp_open_members: {}
    }

    const sampleMember = {
        id: 'member-1',
        name: 'พี่ไอซ์'
    }

    it('renders nothing when closed without hook errors', () => {
        const html = renderToString(
            <MemberTimeExtensionModal
                isOpen={false}
                onClose={() => {}}
                round={sampleRound}
                member={sampleMember}
                allMembers={[{ id: 'member-1', full_name: 'พี่ไอซ์' }]}
                onSave={() => {}}
                onRevoke={() => {}}
            />
        )
        expect(html).toBe('')
    })

    it('renders dialog managed by useModalBackButton hook when open', () => {
        const html = renderToString(
            <MemberTimeExtensionModal
                isOpen={true}
                onClose={() => {}}
                round={sampleRound}
                member={sampleMember}
                allMembers={[{ id: 'member-1', full_name: 'พี่ไอซ์' }]}
                onSave={() => {}}
                onRevoke={() => {}}
            />
        )
        expect(html).toContain('role="dialog"')
        expect(html).toContain('data-modal-managed="hook"')
        expect(html).toContain('member-extension-backdrop')
    })

    it('calls all React hooks and useModalBackButton BEFORE any early return null', () => {
        const srcPath = path.resolve(__dirname, '../MemberTimeExtensionModal.jsx')
        const source = fs.readFileSync(srcPath, 'utf8')
        const earlyReturnIdx = source.indexOf('if (!isOpen || !round) return null')
        expect(earlyReturnIdx).toBeGreaterThan(-1)

        // Ensure useModalBackButton is called before early return
        const backHookIdx = source.indexOf('useModalBackButton(')
        expect(backHookIdx).toBeGreaterThan(-1)
        expect(backHookIdx).toBeLessThan(earlyReturnIdx)

        // Ensure NO useState / useEffect calls appear after `if (!isOpen || !round) return null`
        const afterEarlyReturn = source.slice(earlyReturnIdx)
        expect(afterEarlyReturn).not.toMatch(/\buse(State|Effect|Ref|Memo|Callback|Context)\s*\(/)
    })
})
