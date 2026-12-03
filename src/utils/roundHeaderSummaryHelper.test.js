import { describe, it, expect } from 'vitest'
import { shouldUseFullSummary } from './roundHeaderSummaryHelper'

describe('roundHeaderSummaryHelper', () => {
    it('returns false when summaryData has no submissions or is still loading', () => {
        expect(
            shouldUseFullSummary({
                summaryData: { loading: false, submissions: [], fetchedAt: 0 },
                headerSummary: { loaded: true, fetchedAt: 100 }
            })
        ).toBe(false)

        expect(
            shouldUseFullSummary({
                summaryData: { loading: true, submissions: [{ id: 1 }], fetchedAt: 200 },
                headerSummary: { loaded: true, fetchedAt: 100 }
            })
        ).toBe(false)
    })

    it('returns true when full summaryData was loaded at or after headerSummary', () => {
        expect(
            shouldUseFullSummary({
                summaryData: { loading: false, submissions: [{ id: 1 }], fetchedAt: 200 },
                headerSummary: { loaded: true, fetchedAt: 100 }
            })
        ).toBe(true)

        expect(
            shouldUseFullSummary({
                summaryData: { loading: false, submissions: [{ id: 1 }], fetchedAt: 200 },
                headerSummary: { loaded: true, fetchedAt: 200 }
            })
        ).toBe(true)
    })

    it('prefers newer headerSummary when collapsed card refresh ran after summaryData was cached', () => {
        expect(
            shouldUseFullSummary({
                summaryData: { loading: false, submissions: [{ id: 1 }], fetchedAt: 100 },
                headerSummary: { loaded: true, fetchedAt: 250 }
            })
        ).toBe(false)
    })
})
