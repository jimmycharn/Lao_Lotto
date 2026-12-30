// ============================================================
// AI Vision OCR Slip Reader (OpenRouter Fallback & Dealer Payouts)
// ============================================================

import { isPartyMatchingAccounts, type SlipOkResponse } from './slipOkClient.ts'

export const DEFAULT_AI_SLIP_MODEL = 'google/gemini-2.5-flash-lite'
export const FALLBACK_AI_SLIP_MODEL = 'google/gemini-2.0-flash-001'

export interface ParsedAiSlipResult {
    isSlip: boolean
    transRef: string
    date: string // ISO datetime or YYYY-MM-DD
    time: string // HH:mm
    amount: number
    sender: {
        displayName: string
        name: string
        account: { bank: string; name: string; value: string }
    }
    receiver: {
        displayName: string
        name: string
        account: { bank: string; name: string; value: string }
    }
    rawText?: string
}

/**
 * Normalizes any lottery_type string into canonical bank/slip-setting key:
 * 'thai' | 'lao' | 'hanoi' | 'malay' | 'stock'
 */
export function normalizeSlipLotteryKey(lotteryType?: string | null): string {
    const raw = String(lotteryType || '').trim().toLowerCase()
    if (!raw) return ''
    if (raw === 'thai' || raw.startsWith('thai')) return 'thai'
    if (raw === 'lao' || raw.startsWith('lao')) return 'lao'
    if (raw === 'hanoi' || raw.startsWith('hanoi')) return 'hanoi'
    if (raw === 'malay' || raw.startsWith('malay') || raw.includes('magnum') || raw.includes('toto') || raw.includes('damacai')) return 'malay'
    if (raw === 'stock' || raw.startsWith('stock')) return 'stock'
    return raw
}

/**
 * Checks whether a member's membership permits AI OCR slip fallback for the given lottery type.
 */
export function isAiSlipFallbackEnabledForLottery(
    aiFallbackMap: Record<string, boolean> | null | undefined,
    lotteryType?: string | null
): boolean {
    if (!aiFallbackMap || typeof aiFallbackMap !== 'object') return false
    const key = normalizeSlipLotteryKey(lotteryType)
    if (!key) return false
    return aiFallbackMap[key] === true
}

/**
 * Detects whether a SlipOK API response indicates exhausted quota / expired package / rate limit.
 * Official SlipOK error codes:
 * - 1003: Package expired (Package ของคุณหมดอายุแล้ว)
 * - 1004: Quota exceeded (Package ของคุณใช้เกินโควต้า...)
 * Deliberately returns false for non-slip images (1006/1007/1008), bank delay (1009/1010),
 * duplicate slips (1012), amount mismatch (1013), or receiver mismatch (1014).
 */
export function isSlipOkQuotaExhausted(slipRes?: SlipOkResponse | null): boolean {
    if (!slipRes || slipRes.success) return false

    // HTTP payment required / too many requests
    if (slipRes.httpStatus === 402 || slipRes.httpStatus === 429) return true

    // Official SlipOK package expired / quota exceeded codes
    if (slipRes.code === 1003 || slipRes.code === 1004) return true

    // Never treat non-slip / invalid QR / bank delay / duplicate / receiver-mismatch as quota exhausted
    if (
        slipRes.code === 1006 ||
        slipRes.code === 1007 ||
        slipRes.code === 1008 ||
        slipRes.code === 1009 ||
        slipRes.code === 1010 ||
        slipRes.code === 1011 ||
        slipRes.code === 1012 ||
        slipRes.code === 1013 ||
        slipRes.code === 1014
    ) {
        return false
    }

    const msg = String(slipRes.message || '').toLowerCase()
    if (!msg) return false

    return (
        msg.includes('quota') ||
        msg.includes('โควต้า') ||
        msg.includes('โควตา') ||
        msg.includes('หมดอายุ') ||
        msg.includes('expired') ||
        msg.includes('limit exceeded') ||
        msg.includes('ต่อสมาชิก') ||
        msg.includes('เครดิตหมด') ||
        msg.includes('แพ็กเกจ') ||
        msg.includes('package')
    )
}

/**
 * Determines transfer direction from parsed slip sender/receiver against dealer & member accounts.
 * - 'member_to_dealer': receiver matches dealer's bank account
 * - 'dealer_to_member': sender matches dealer's bank account AND receiver matches member's bank/name
 * - 'unknown': neither matches clearly
 */
export function determineSlipTransferDirection(
    slipData: { sender?: any; receiver?: any } | null | undefined,
    dealerAccounts: Array<{ bank_account?: string; account_name?: string }>,
    memberAccounts: Array<{ bank_account?: string; account_name?: string }>,
    memberExtraNames: string[] = []
): 'member_to_dealer' | 'dealer_to_member' | 'unknown' {
    if (!slipData) return 'unknown'

    const receiverIsDealer = dealerAccounts.length > 0 && isPartyMatchingAccounts(slipData.receiver, dealerAccounts)
    const senderIsDealer = dealerAccounts.length > 0 && isPartyMatchingAccounts(slipData.sender, dealerAccounts)
    const receiverIsMember = (memberAccounts.length > 0 || memberExtraNames.length > 0) &&
        isPartyMatchingAccounts(slipData.receiver, memberAccounts, memberExtraNames)

    // Prioritize dealer_to_member when sender is clearly dealer and receiver is clearly member (and not self-transfer to dealer)
    if (senderIsDealer && receiverIsMember && !receiverIsDealer) {
        return 'dealer_to_member'
    }
    if (receiverIsDealer) {
        return 'member_to_dealer'
    }
    if (senderIsDealer && receiverIsMember) {
        return 'dealer_to_member'
    }
    return 'unknown'
}

/**
 * Builds a deterministic fallback reference key when AI cannot read a transRef on the slip,
 * so the same slip image still cannot be re-submitted twice.
 */
export function buildFallbackAiTransRef(parsed: {
    amount: number
    date?: string
    time?: string
    sender?: { displayName?: string; account?: { value?: string } }
    receiver?: { displayName?: string; account?: { value?: string } }
}): string {
    const clean = (s?: string) => String(s || '').replace(/\s+/g, '').slice(0, 20)
    const datePart = String(parsed.date || '').slice(0, 10)
    const timePart = String(parsed.time || '').replace(':', '')
    const amtPart = Number(parsed.amount || 0).toFixed(2)
    const sPart = clean(parsed.sender?.account?.value || parsed.sender?.displayName)
    const rPart = clean(parsed.receiver?.account?.value || parsed.receiver?.displayName)
    return `AI_${datePart}_${timePart}_${amtPart}_${sPart}_${rPart}`.slice(0, 96)
}

/**
 * Converts raw Uint8Array image bytes into a base64 string without stack overflow on large images.
 */
function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = ''
    const chunkSize = 0x8000
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
        binary += String.fromCharCode(...slice)
    }
    return btoa(binary)
}

/**
 * Parses a JSON object safely from an LLM response (handling optional ```json fences).
 */
export function extractJsonFromAiText(text: string): any | null {
    if (!text) return null
    const trimmed = text.trim()
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed
    const startIdx = candidate.indexOf('{')
    const endIdx = candidate.lastIndexOf('}')
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null
    try {
        return JSON.parse(candidate.slice(startIdx, endIdx + 1))
    } catch {
        return null
    }
}

/**
 * Calls OpenRouter Vision API with a budget-friendly model to extract Thai bank slip fields.
 */
export async function parseSlipWithOpenRouterAI(
    imageBytes: Uint8Array,
    apiKey: string,
    model: string = DEFAULT_AI_SLIP_MODEL
): Promise<ParsedAiSlipResult | null> {
    if (!apiKey || !imageBytes || imageBytes.length === 0) return null

    try {
        const base64Img = uint8ArrayToBase64(imageBytes)
        const dataUrl = `data:image/jpeg;base64,${base64Img}`

        const prompt = `คุณคือระบบอ่านสลิปโอนเงินธนาคารไทย (Thai Bank Transfer Slip OCR)
วิเคราะห์รูปภาพนี้แล้วตอบกลับเป็น JSON เท่านั้น (ห้ามใส่คำอธิบายอื่น):
{
  "is_slip": true หรือ false (true เฉพาะเมื่อเป็นสลิปยืนยันการโอนเงินสำเร็จจากธนาคาร/PromptPay เท่านั้น; รูปทั่วไป รูปโพยหวย รูปแชท หรือรูปที่ยังไม่ได้โอนให้ตอบ false),
  "transRef": "รหัสอ้างอิง / เลขที่รายการบนสลิป (ถ้าไม่มีให้ใส่ค่าว่าง)",
  "date": "YYYY-MM-DD (แปลงปี พ.ศ. เป็น ค.ศ. เสมอ เช่น 2569 -> 2026)",
  "time": "HH:mm (รูปแบบ 24 ชั่วโมง เช่น 14:35)",
  "amount": ตัวเลขจำนวนเงินทศนิยม เช่น 2400.00,
  "sender_bank": "ชื่อธนาคารผู้โอน เช่น กสิกรไทย, ไทยพาณิชย์, กรุงไทย, กรุงเทพ, ออมสิน, กรุงศรี, ttb, พร้อมเพย์",
  "sender_name": "ชื่อบัญชีผู้โอนตามที่เห็นบนสลิป",
  "sender_account": "เลขบัญชีผู้โอนตามที่เห็นบนสลิป (รวม x หรือ - ได้)",
  "receiver_bank": "ชื่อธนาคารผู้รับโอน",
  "receiver_name": "ชื่อบัญชีผู้รับโอนตามที่เห็นบนสลิป",
  "receiver_account": "เลขบัญชีผู้รับโอนหรือพร้อมเพย์ตามที่เห็นบนสลิป (รวม x หรือ - ได้)"
}`

        const modelsToTry = [model || DEFAULT_AI_SLIP_MODEL]
        if (!modelsToTry.includes(FALLBACK_AI_SLIP_MODEL)) {
            modelsToTry.push(FALLBACK_AI_SLIP_MODEL)
        }

        let json: any = null
        for (const candidateModel of modelsToTry) {
            const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                    'HTTP-Referer': 'https://biglotto.app',
                    'X-Title': 'BigLotto AI Slip Reader'
                },
                body: JSON.stringify({
                    model: candidateModel,
                    temperature: 0,
                    max_tokens: 450,
                    messages: [
                        {
                            role: 'user',
                            content: [
                                { type: 'text', text: prompt },
                                { type: 'image_url', image_url: { url: dataUrl } }
                            ]
                        }
                    ]
                })
            })

            if (!response.ok) {
                const errText = await response.text().catch(() => '')
                console.error(`[AI SLIP] OpenRouter HTTP ${response.status} (model=${candidateModel}): ${errText.slice(0, 200)}`)
                continue
            }

            json = await response.json()
            if (json?.choices?.[0]?.message?.content) break
        }

        if (!json) return null
        const aiText = json?.choices?.[0]?.message?.content || ''
        const parsed = extractJsonFromAiText(aiText)
        if (!parsed || parsed.is_slip !== true) {
            return null
        }

        const amount = Number(parsed.amount) || 0
        if (amount <= 0) return null

        let isoDate = String(parsed.date || '').trim()
        // Convert Buddhist year if AI accidentally returned 25xx
        const yMatch = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/)
        if (yMatch) {
            let year = parseInt(yMatch[1], 10)
            if (year > 2400) year -= 543
            isoDate = `${year}-${yMatch[2]}-${yMatch[3]}`
        } else {
            isoDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' })
        }

        const timeStr = /^\d{1,2}:\d{2}/.test(String(parsed.time || '').trim())
            ? String(parsed.time).trim().slice(0, 5).padStart(5, '0')
            : ''

        const fullDateIso = timeStr ? `${isoDate}T${timeStr}:00+07:00` : isoDate

        const senderName = String(parsed.sender_name || '').trim()
        const senderBank = String(parsed.sender_bank || '').trim()
        const senderAcc = String(parsed.sender_account || '').trim()

        const receiverName = String(parsed.receiver_name || '').trim()
        const receiverBank = String(parsed.receiver_bank || '').trim()
        const receiverAcc = String(parsed.receiver_account || '').trim()

        const rawRef = String(parsed.transRef || '').trim()
        const result: ParsedAiSlipResult = {
            isSlip: true,
            transRef: rawRef,
            date: fullDateIso,
            time: timeStr,
            amount,
            sender: {
                displayName: senderName,
                name: senderName,
                account: { bank: senderBank, name: senderName, value: senderAcc }
            },
            receiver: {
                displayName: receiverName,
                name: receiverName,
                account: { bank: receiverBank, name: receiverName, value: receiverAcc }
            }
        }

        if (!result.transRef) {
            result.transRef = buildFallbackAiTransRef(result)
        }

        return result
    } catch (err) {
        console.error('[AI SLIP] Error calling OpenRouter Vision:', err)
        return null
    }
}
