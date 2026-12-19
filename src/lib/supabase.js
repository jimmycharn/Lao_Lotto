import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || ''
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

// Create client only if credentials are available
export const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null

// Check if Supabase is configured
export const isSupabaseConfigured = () => !!supabase

/**
 * Create an isolated Supabase client that does NOT persist session in localStorage.
 * Used for creating new users (signUp) without overwriting or logging out the
 * currently logged-in user's session.
 */
export function createIsolatedClient() {
  if (!supabaseUrl || !supabaseAnonKey) return null
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  })
}

// Role constants
export const ROLES = {
  SUPERADMIN: 'superadmin',
  DEALER: 'dealer', // เจ้ามือ
  USER: 'user' // ผู้ใช้/คนส่งโพย
}

// Helper function to get user role
export async function getUserRole(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .single()

  if (error) return null
  return data?.role
}

// Check if user has specific role
export function hasRole(userRole, requiredRole) {
  const roleHierarchy = {
    [ROLES.SUPERADMIN]: 3,
    [ROLES.DEALER]: 2,
    [ROLES.USER]: 1
  }
  return roleHierarchy[userRole] >= roleHierarchy[requiredRole]
}

/**
 * Fetch all rows from a Supabase query using pagination to overcome the 1000 row limit.
 * @param {Function} queryBuilder - A function that receives (from, to) range params and returns a Supabase query.
 *   Example: (from, to) => supabase.from('submissions').select('*').eq('round_id', id).range(from, to)
 * @param {number} pageSize - Number of rows per page (default 1000, max allowed by Supabase)
 * @returns {Promise<{data: Array, error: any}>}
 */
export async function fetchAllRows(queryBuilder, pageSize = 1000, concurrency = 4) {
  const executePage = (from, to) =>
    typeof queryBuilder === 'function'
      ? queryBuilder(from, to)
      : (typeof queryBuilder?.range === 'function' ? queryBuilder.range(from, to) : queryBuilder)

  const firstRes = await executePage(0, pageSize - 1)
  if (firstRes.error) {
    return { data: null, error: firstRes.error }
  }

  const firstData = firstRes.data || []
  let allData = [...firstData]

  if (firstData.length < pageSize) {
    return { data: allData, error: null }
  }

  const dedupeById = (rows) => {
    const seen = new Set()
    const out = []
    for (const r of rows) {
      if (r && r.id != null) {
        if (seen.has(r.id)) continue
        seen.add(r.id)
      }
      out.push(r)
    }
    return out
  }

  if (typeof firstRes.count === 'number') {
    if (firstRes.count <= pageSize) {
      return { data: allData, error: null }
    }
    const totalPages = Math.ceil(firstRes.count / pageSize)
    const remainingRanges = []
    for (let pageIdx = 1; pageIdx < totalPages; pageIdx++) {
      const from = pageIdx * pageSize
      const to = from + pageSize - 1
      remainingRanges.push([from, to])
    }

    for (let i = 0; i < remainingRanges.length; i += concurrency) {
      const batch = remainingRanges.slice(i, i + concurrency)
      const results = await Promise.all(batch.map(([from, to]) => executePage(from, to)))
      for (const res of results) {
        if (res.error) {
          return { data: allData.length > 0 ? dedupeById(allData) : null, error: res.error }
        }
        if (res.data && res.data.length > 0) {
          allData = allData.concat(res.data)
        }
      }
    }

    return { data: dedupeById(allData), error: null }
  }

  let from = pageSize
  let hasMore = true

  while (hasMore) {
    const to = from + pageSize - 1
    const { data, error } = await executePage(from, to)

    if (error) {
      return { data: allData.length > 0 ? dedupeById(allData) : null, error }
    }

    if (data && data.length > 0) {
      allData = allData.concat(data)
      if (data.length < pageSize) {
        hasMore = false
      } else {
        from += pageSize
      }
    } else {
      hasMore = false
    }
  }

  return { data: dedupeById(allData), error: null }
}
