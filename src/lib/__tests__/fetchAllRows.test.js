import { describe, it, expect, vi } from 'vitest'

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({}))
}))

import { fetchAllRows } from '../supabase'

describe('fetchAllRows', () => {
  it('fetches remaining pages in parallel batches when exact count is returned', async () => {
    const activeConcurrent = { count: 0, max: 0 }
    const queryBuilder = vi.fn(async (from) => {
      activeConcurrent.count++
      activeConcurrent.max = Math.max(activeConcurrent.max, activeConcurrent.count)
      await new Promise(resolve => setTimeout(resolve, 10))
      activeConcurrent.count--
      const rows = Array.from({ length: Math.min(10, 35 - from) }, (_, i) => ({ id: from + i }))
      return { data: rows, count: 35, error: null }
    })

    const { data, error } = await fetchAllRows(queryBuilder, 10, 3)

    expect(error).toBeNull()
    expect(data).toHaveLength(35)
    expect(data[0].id).toBe(0)
    expect(data[34].id).toBe(34)
    expect(queryBuilder).toHaveBeenCalledTimes(4)
    expect(activeConcurrent.max).toBe(3)
  })

  it('skips extra probe request when exact count equals pageSize', async () => {
    const queryBuilder = vi.fn(async (from) => ({
      data: Array.from({ length: 10 }, (_, i) => ({ id: from + i })),
      count: 10,
      error: null
    }))

    const { data, error } = await fetchAllRows(queryBuilder, 10)
    expect(error).toBeNull()
    expect(data).toHaveLength(10)
    expect(queryBuilder).toHaveBeenCalledTimes(1)
  })

  it('falls back to sequential pagination when count is not provided', async () => {
    const queryBuilder = vi.fn(async (from) => {
      if (from === 0) return { data: Array.from({ length: 5 }, (_, i) => ({ id: i })), error: null }
      if (from === 5) return { data: [{ id: 5 }, { id: 6 }], error: null }
      return { data: [], error: null }
    })

    const { data, error } = await fetchAllRows(queryBuilder, 5)
    expect(error).toBeNull()
    expect(data).toHaveLength(7)
    expect(queryBuilder).toHaveBeenCalledTimes(2)
  })
})
