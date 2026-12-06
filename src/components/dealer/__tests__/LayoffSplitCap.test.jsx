import { describe, it, expect } from 'vitest'
import {
    calculateRemainingItemTransfer,
    calculateExcessItemTransfer
} from '../../../utils/layoffTodConverter'

describe('Layoff Split Cap Logic (แบ่งตีออกไม่เกินตัวละ)', () => {
    describe('Remaining Tab (แท็บ ยอดเหลือ)', () => {
        it('Scenario 1: remaining 950, retain 100, cap 500 -> transfer 500 in round 1', () => {
            const item = { bet_type: '3_top', numbers: '123', remainingAmount: 950 }
            const result = calculateRemainingItemTransfer(item, 100, 500)

            expect(result.hasRetain).toBe(true)
            expect(result.retainAmount).toBe(100)
            expect(result.availableAfterRetain).toBe(850)
            expect(result.hasCap).toBe(true)
            expect(result.maxCap).toBe(500)
            expect(result.transferAmount).toBe(500)
        })

        it('Scenario 1 (Round 2): remaining 450 (after round 1 transfer of 500), retain 100, cap 500 -> transfer 350', () => {
            const item = { bet_type: '3_top', numbers: '123', remainingAmount: 450 }
            const result = calculateRemainingItemTransfer(item, 100, 500)

            expect(result.availableAfterRetain).toBe(350)
            expect(result.transferAmount).toBe(350) // since 350 < cap 500
        })

        it('Scenario 1 (Round 3): remaining 100 (exact retain amount), retain 100, cap 500 -> transfer 0', () => {
            const item = { bet_type: '3_top', numbers: '123', remainingAmount: 100 }
            const result = calculateRemainingItemTransfer(item, 100, 500)

            expect(result.availableAfterRetain).toBe(0)
            expect(result.transferAmount).toBe(0)
        })

        it('Case: No retain, cap 500 -> transfers Math.min(remaining, 500)', () => {
            const item = { bet_type: '3_top', numbers: '456', remainingAmount: 950 }
            const result = calculateRemainingItemTransfer(item, '', 500)

            expect(result.hasRetain).toBe(false)
            expect(result.availableAfterRetain).toBe(950)
            expect(result.transferAmount).toBe(500)
        })

        it('Case: Retain 100, cap empty/unset -> transfers 100% of remaining after retain', () => {
            const item = { bet_type: '3_top', numbers: '789', remainingAmount: 950 }
            const result = calculateRemainingItemTransfer(item, 100, '')

            expect(result.hasCap).toBe(false)
            expect(result.maxCap).toBe(null)
            expect(result.transferAmount).toBe(850)
        })

        it('Case: Remaining less than retain -> available is 0, transfer is 0', () => {
            const item = { bet_type: '2_top', numbers: '12', remainingAmount: 80 }
            const result = calculateRemainingItemTransfer(item, 100, 500)

            expect(result.availableAfterRetain).toBe(0)
            expect(result.transferAmount).toBe(0)
            expect(result.keptAmount).toBe(80)
        })

        it('Percent retain mode: remaining 1000, retain 30% -> keep 300, transfer 700', () => {
            const item = { bet_type: '3_top', numbers: '123', remainingAmount: 1000 }
            const result = calculateRemainingItemTransfer(item, 30, '', 'percent')

            expect(result.hasRetain).toBe(true)
            expect(result.retainMode).toBe('percent')
            expect(result.retainPercent).toBe(30)
            expect(result.retainAmount).toBe(300)
            expect(result.availableAfterRetain).toBe(700)
            expect(result.transferAmount).toBe(700)
            expect(result.keptAmount).toBe(300)
        })

        it('Percent retain mode with split cap: remaining 1000, retain 30%, cap 500 -> transfer 500, kept 500', () => {
            const item = { bet_type: '3_top', numbers: '123', remainingAmount: 1000 }
            const result = calculateRemainingItemTransfer(item, 30, 500, 'percent')

            expect(result.retainAmount).toBe(300)
            expect(result.availableAfterRetain).toBe(700)
            expect(result.transferAmount).toBe(500)
            expect(result.keptAmount).toBe(500)
        })

        it('Percent retain mode clamps > 100% to 100% (keep all, transfer 0)', () => {
            const item = { bet_type: '2_top', numbers: '45', remainingAmount: 250 }
            const result = calculateRemainingItemTransfer(item, 120, '', 'percent')

            expect(result.retainPercent).toBe(100)
            expect(result.retainAmount).toBe(250)
            expect(result.transferAmount).toBe(0)
            expect(result.keptAmount).toBe(250)
        })

        it('Percent retain mode rounds fractional retain cleanly so kept + transfer === remaining', () => {
            const item = { bet_type: '2_top', numbers: '99', remainingAmount: 15 }
            const floorRes = calculateRemainingItemTransfer(item, 30, '', 'percent', 'floor')
            const ceilRes = calculateRemainingItemTransfer(item, 30, '', 'percent', 'ceil')

            expect(floorRes.retainAmount).toBe(5)
            expect(floorRes.transferAmount).toBe(10)
            expect(floorRes.keptAmount + floorRes.transferAmount).toBe(15)

            expect(ceilRes.retainAmount).toBe(4)
            expect(ceilRes.transferAmount).toBe(11)
            expect(ceilRes.keptAmount + ceilRes.transferAmount).toBe(15)
        })

        it('Percent retain mode on 1 baht at 50%: floor -> transfer 0 / keep 1, ceil -> transfer 1 / keep 0', () => {
            const item = { bet_type: '3_tod', numbers: '012', remainingAmount: 1 }
            const floorRes = calculateRemainingItemTransfer(item, 50, '', 'percent', 'floor')
            const ceilRes = calculateRemainingItemTransfer(item, 50, '', 'percent', 'ceil')

            expect(floorRes.transferAmount).toBe(0)
            expect(floorRes.keptAmount).toBe(1)

            expect(ceilRes.transferAmount).toBe(1)
            expect(ceilRes.keptAmount).toBe(0)
        })

        it('Percent retain mode calculates target retain from totalAmount across multiple split rounds', () => {
            // Total 1000, retain 30% (= 300 of total), cap 500/round
            // Round 1: remaining 1000 -> available 700 -> transfer 500
            const r1 = calculateRemainingItemTransfer(
                { bet_type: '3_top', numbers: '123', totalAmount: 1000, remainingAmount: 1000 },
                30, 500, 'percent', 'floor'
            )
            expect(r1.retainAmount).toBe(300)
            expect(r1.transferAmount).toBe(500)
            expect(r1.keptAmount).toBe(500)

            // Round 2: remaining 500 (after 500 transferred) -> retain still 300 of 1000 -> transfer 200
            const r2 = calculateRemainingItemTransfer(
                { bet_type: '3_top', numbers: '123', totalAmount: 1000, remainingAmount: 500 },
                30, 500, 'percent', 'floor'
            )
            expect(r2.retainAmount).toBe(300)
            expect(r2.transferAmount).toBe(200)
            expect(r2.keptAmount).toBe(300)

            // Round 3: remaining 300 -> exact 30% of total kept -> transfer 0
            const r3 = calculateRemainingItemTransfer(
                { bet_type: '3_top', numbers: '123', totalAmount: 1000, remainingAmount: 300 },
                30, 500, 'percent', 'floor'
            )
            expect(r3.transferAmount).toBe(0)
            expect(r3.keptAmount).toBe(300)
        })

        it('Set-based (4_set): 120 baht (1 set), no retain, no cap -> transfer 1 set (120 baht), NOT 14400', () => {
            const item = { bet_type: '4_set', numbers: '1234', remainingAmount: 120, isSetBased: true, setPrice: 120 }
            const result = calculateRemainingItemTransfer(item, '', '', 'percent')

            expect(result.isSetBased).toBe(true)
            expect(result.remainingSets).toBe(1)
            expect(result.transferSets).toBe(1)
            expect(result.transferUnits).toBe(1)
            expect(result.transferAmount).toBe(120)
            expect(result.keptSets).toBe(0)
            expect(result.keptAmount).toBe(0)
        })

        it('Set-based (4_set): 600 baht (5 sets), retain 1 set, cap 2 sets -> transfer 2 sets (240 baht), kept 3 sets (360 baht)', () => {
            const item = { bet_type: '4_set', numbers: '1234', remainingAmount: 600, isSetBased: true, setPrice: 120 }
            const result = calculateRemainingItemTransfer(item, 1, 2, 'amount')

            expect(result.remainingSets).toBe(5)
            expect(result.transferSets).toBe(2)
            expect(result.transferAmount).toBe(240)
            expect(result.keptSets).toBe(3)
            expect(result.keptAmount).toBe(360)
        })
    })

    describe('Excess Tab (แท็บ ยอดเกิน)', () => {
        it('Scenario 2: excess 850, cap 500 -> transfer 500 in round 1', () => {
            const item = { bet_type: '3_top', numbers: '123', excess: 850 }
            const result = calculateExcessItemTransfer(item, 500)

            expect(result.hasCap).toBe(true)
            expect(result.maxCap).toBe(500)
            expect(result.transferAmount).toBe(500)
        })

        it('Scenario 2 (Round 2): excess 350 (after round 1 transfer of 500), cap 500 -> transfer 350', () => {
            const item = { bet_type: '3_top', numbers: '123', excess: 350 }
            const result = calculateExcessItemTransfer(item, 500)

            expect(result.transferAmount).toBe(350)
        })

        it('Case: excess 200, cap 500 -> transfer 200 (less than cap)', () => {
            const item = { bet_type: '3_top', numbers: '456', excess: 200 }
            const result = calculateExcessItemTransfer(item, 500)

            expect(result.transferAmount).toBe(200)
        })

        it('Case: cap empty/unset -> transfers 100% of excess', () => {
            const item = { bet_type: '3_top', numbers: '789', excess: 850 }
            const result = calculateExcessItemTransfer(item, '')

            expect(result.hasCap).toBe(false)
            expect(result.transferAmount).toBe(850)
        })

        it('Case: Set-based (4_set): excess 5 sets, cap 2 sets -> transfer 2 sets', () => {
            const item = { bet_type: '4_set', numbers: '1234', excess: 5, isSetBased: true }
            const result = calculateExcessItemTransfer(item, 2)

            expect(result.hasCap).toBe(true)
            expect(result.maxCap).toBe(2)
            expect(result.transferAmount).toBe(2)
        })
    })

    describe('Filter Isolation (การแยกขอบเขตการเลือกตามตัวกรอง)', () => {
        it('calculatedRemainingTransferItems must only calculate from filteredRemainingItems, never exceeding filtered count', () => {
            // Simulate 1,457 total items, where 823 items were previously in selectedRemainingItems
            const allItems = Array.from({ length: 1457 }, (_, i) => ({
                bet_type: i < 991 ? '3_top' : '2_top',
                numbers: String(i).padStart(3, '0'),
                remainingAmount: 200
            }))

            // Stale selected state containing 823 items across the round
            const selectedRemainingItems = {}
            allItems.slice(0, 823).forEach(item => {
                selectedRemainingItems[`${item.bet_type}|${item.numbers}`] = true
            })

            // Now dealer applies a filter that narrows the view to 334 items
            const filteredRemainingItems = allItems.slice(0, 334)

            // Calculate transfer items strictly bounded by filteredRemainingItems
            const rawSelected = filteredRemainingItems.filter(item => selectedRemainingItems[`${item.bet_type}|${item.numbers}`])
            const retainVal = 100
            const capVal = 20

            const calculatedItems = rawSelected.map(item => {
                const { transferAmount, retainAmount, maxCap } = calculateRemainingItemTransfer(item, retainVal, capVal)
                return { ...item, excess: transferAmount, retainAmount, maxCap }
            }).filter(item => item.excess > 0)

            // Must NOT be 823! It must be bounded by the 334 filtered items!
            expect(rawSelected.length).toBe(334)
            expect(calculatedItems.length).toBe(334)
            expect(calculatedItems.length).toBeLessThanOrEqual(filteredRemainingItems.length)
            // Each item transfers capped 20 baht
            expect(calculatedItems[0].excess).toBe(20)
        })
    })
})

