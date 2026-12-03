/**
 * Determines whether the full submission summary should take precedence over the
 * fast SQL RPC `headerSummary` when rendering round card header statistics.
 *
 * When a round card was expanded earlier (`summaryData.submissions` cached at T1)
 * and then collapsed, clicking Refresh only re-fetches `headerSummary` (at T2 > T1).
 * Comparing `fetchedAt` timestamps ensures the fresher `headerSummary` is shown
 * immediately without waiting for `fetchSummaryData()`.
 */
export function shouldUseFullSummary({ summaryData, headerSummary }) {
    if (!summaryData || summaryData.loading) {
        return false
    }
    if (!Array.isArray(summaryData.submissions) || summaryData.submissions.length === 0) {
        return false
    }
    if (headerSummary?.loaded && (headerSummary.fetchedAt || 0) > (summaryData.fetchedAt || 0)) {
        return false
    }
    return true
}
