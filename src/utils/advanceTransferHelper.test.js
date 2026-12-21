import { describe, it, expect } from 'vitest'
import {
    computeAdvanceCoverage,
    parseAdvanceTransferText,
    mergeTransferItems,
    buildReceivedAmountMap,
    normalizeAdvanceNumber,
} from './advanceTransferHelper'

describe('advanceTransferHelper', () => {
    describe('computeAdvanceCoverage', () => {
        it('returns 0 remaining and 100 unusedCredit when pre-transferred 100 and received 0', () => {
            expect(computeAdvanceCoverage(0, 100)).toEqual({
                received: 0,
                transferred: 100,
                remainingAfterOffset: 0,
                unusedCredit: 100,
                isFullyCovered: true
            })
        })

        it('returns 0 remaining and 1 unusedCredit when pre-transferred 100 and received 99', () => {
            expect(computeAdvanceCoverage(99, 100)).toEqual({
                received: 99,
                transferred: 100,
                remainingAfterOffset: 0,
                unusedCredit: 1,
                isFullyCovered: true
            })
        })

        it('returns 10 remaining and 0 unusedCredit when pre-transferred 100 and received 110', () => {
            expect(computeAdvanceCoverage(110, 100)).toEqual({
                received: 110,
                transferred: 100,
                remainingAfterOffset: 10,
                unusedCredit: 0,
                isFullyCovered: false
            })
        })
    })

    describe('parseAdvanceTransferText', () => {
        it('parses simple 3-digit top bet', () => {
            const rows = parseAdvanceTransferText('123=100 บน', 'thai')
            expect(rows).toEqual([
                { bet_type: '3_top', numbers: '123', amount: 100 }
            ])
        })

        it('expands teng-tod (123=100*50) into 3_top and normalized 3_tod', () => {
            const rows = parseAdvanceTransferText('321=100*50', 'thai')
            expect(rows).toEqual([
                { bet_type: '3_top', numbers: '321', amount: 100 },
                { bet_type: '3_tod', numbers: '123', amount: 50 }
            ])
        })

        it('expands 2-digit reverse (45=20*20 ล่างกลับ) into both 45 and 54', () => {
            const rows = parseAdvanceTransferText('45=20*20 ล่างกลับ', 'thai')
            expect(rows).toEqual([
                { bet_type: '2_bottom', numbers: '45', amount: 20 },
                { bet_type: '2_bottom', numbers: '54', amount: 20 }
            ])
        })

        it('merges duplicate entries across lines', () => {
            const rows = parseAdvanceTransferText('123=60 บน\n123=40 บน', 'thai')
            expect(rows).toEqual([
                { bet_type: '3_top', numbers: '123', amount: 100 }
            ])
        })
    })

    describe('buildReceivedAmountMap & permutation normalization', () => {
        it('normalizes permutation bet types (3_tod) so 321 matches 123', () => {
            const map = buildReceivedAmountMap([
                { bet_type: '3_tod', numbers: '321', amount: 60 },
                { bet_type: '3_tod', numbers: '213', amount: 50 },
                { bet_type: '3_top', numbers: '321', amount: 40 },
                { bet_type: '3_top', numbers: '321', amount: 99, is_deleted: true },
            ])
            expect(map[`3_tod|${normalizeAdvanceNumber('3_tod', '123')}`]).toBe(110)
            expect(map['3_top|321']).toBe(40)
        })

        it('merges duplicate manual items cleanly', () => {
            expect(mergeTransferItems([
                { bet_type: '3_tod', numbers: '321', amount: 50 },
                { bet_type: '3_tod', numbers: '123', amount: 50 },
            ])).toEqual([
                { bet_type: '3_tod', numbers: '123', amount: 100 }
            ])
        })
    })
})
