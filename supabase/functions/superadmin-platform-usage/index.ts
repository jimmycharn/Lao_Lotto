import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const SUPABASE_ACCESS_TOKEN = Deno.env.get('SUPABASE_ACCESS_TOKEN') || ''
const MGMT_API_BASE = 'https://api.supabase.com/v1'

function extractProjectRef(url: string): string {
  const envRef = Deno.env.get('SUPABASE_PROJECT_REF')
  if (envRef) return envRef.trim()
  const match = url.match(/^https?:\/\/([a-z0-9-]+)\.supabase\.co/i)
  return match ? match[1] : ''
}

async function fetchMgmtJson(path: string, token: string) {
  try {
    const res = await fetch(`${MGMT_API_BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    })
    if (!res.ok) {
      return { ok: false, status: res.status, data: null }
    }
    const data = await res.json()
    return { ok: true, status: res.status, data }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: String(err) }
  }
}

async function computeAuthMau(adminClient: ReturnType<typeof createClient>) {
  const now = new Date()
  const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  let totalUsers = 0
  let mauThisMonth = 0
  let activeLast30d = 0
  let page = 1
  const perPage = 1000

  while (page <= 20) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage })
    if (error || !data?.users) break
    const users = data.users
    totalUsers += users.length
    for (const u of users) {
      if (!u.last_sign_in_at) continue
      const dt = new Date(u.last_sign_in_at)
      if (dt >= startOfMonth) mauThisMonth++
      if (dt >= thirtyDaysAgo) activeLast30d++
    }
    if (users.length < perPage) break
    page++
  }

  return {
    total_users: totalUsers,
    mau_this_month: mauThisMonth,
    active_last_30d: activeLast30d,
  }
}

function summarizeApiCounts(raw: unknown) {
  const rows = Array.isArray((raw as { result?: unknown[] })?.result)
    ? (raw as { result: Record<string, unknown>[] }).result
    : Array.isArray(raw)
      ? (raw as Record<string, unknown>[])
      : []

  let rest = 0
  let auth = 0
  let realtime = 0
  let storage = 0
  let total = 0

  for (const row of rows) {
    const r = Number(row.total_rest_requests ?? row.rest_requests ?? 0)
    const a = Number(row.total_auth_requests ?? row.auth_requests ?? 0)
    const rt = Number(row.total_realtime_requests ?? row.realtime_requests ?? 0)
    const st = Number(row.total_storage_requests ?? row.storage_requests ?? 0)
    rest += r
    auth += a
    realtime += rt
    storage += st
    total += r + a + rt + st
  }

  return {
    available: rows.length > 0,
    total_requests: total,
    rest_requests: rest,
    auth_requests: auth,
    realtime_requests: realtime,
    storage_requests: storage,
    points: rows.length,
  }
}

function extractBillingMetrics(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null
  const list = Array.isArray((raw as { usages?: unknown[] }).usages)
    ? (raw as { usages: Record<string, unknown>[] }).usages
    : Array.isArray(raw)
      ? (raw as Record<string, unknown>[])
      : []

  if (list.length === 0) return null

  const metrics: Record<string, { usage: number; limit: number | null; unit?: string }> = {}
  for (const item of list) {
    const key = String(item.metric || item.key || '').toUpperCase()
    if (!key) continue
    const usage = Number(item.usage ?? item.value ?? 0)
    const limit = item.capped === false ? null : (item.limit !== undefined && item.limit !== null ? Number(item.limit) : null)
    metrics[key] = { usage, limit, unit: item.unit ? String(item.unit) : undefined }
  }

  const egressGb = metrics.EGRESS?.usage ?? metrics.EGRESS_TOTAL?.usage ?? null
  const funcInvocations = metrics.FUNC_INVOCATIONS?.usage ?? null
  const mau = metrics.MONTHLY_ACTIVE_USERS?.usage ?? null
  const realtimeMessages = metrics.REALTIME_MESSAGE_COUNT?.usage ?? null

  if (egressGb === null && funcInvocations === null && mau === null && realtimeMessages === null) {
    return null
  }

  return {
    egress_gb: egressGb,
    egress_limit_gb: metrics.EGRESS?.limit ?? metrics.EGRESS_TOTAL?.limit ?? null,
    func_invocations: funcInvocations,
    func_invocations_limit: metrics.FUNC_INVOCATIONS?.limit ?? null,
    mau_billing: mau,
    mau_limit: metrics.MONTHLY_ACTIVE_USERS?.limit ?? null,
    realtime_messages: realtimeMessages,
    realtime_messages_limit: metrics.REALTIME_MESSAGE_COUNT?.limit ?? null,
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return new Response(
        JSON.stringify({ error: 'Missing Supabase server environment variables' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const authHeader = req.headers.get('Authorization') || ''
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (!jwt) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: Missing authorization token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: userData, error: userErr } = await adminClient.auth.getUser(jwt)
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: Invalid user token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: profile } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', userData.user.id)
      .maybeSingle()

    if (!profile || !['superadmin', 'admin'].includes(profile.role)) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: SuperAdmin access required' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const projectRef = extractProjectRef(SUPABASE_URL)
    const authMau = await computeAuthMau(adminClient)

    if (!SUPABASE_ACCESS_TOKEN) {
      return new Response(
        JSON.stringify({
          checked_at: new Date().toISOString(),
          configured: false,
          project_ref: projectRef,
          mau: authMau,
          message: 'ยังไม่ได้ตั้งค่า SUPABASE_ACCESS_TOKEN ใน Edge Function Secrets',
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Fetch platform metrics from Supabase Management API in parallel
    const [projectRes, healthRes, functionsRes, apiCountsRes] = await Promise.all([
      fetchMgmtJson(`/projects/${projectRef}`, SUPABASE_ACCESS_TOKEN),
      fetchMgmtJson(`/projects/${projectRef}/health?services=auth,db,pooler,realtime,rest,storage`, SUPABASE_ACCESS_TOKEN),
      fetchMgmtJson(`/projects/${projectRef}/functions`, SUPABASE_ACCESS_TOKEN),
      fetchMgmtJson(`/projects/${projectRef}/analytics/endpoints/usage.api-counts?interval=7day`, SUPABASE_ACCESS_TOKEN),
    ])

    // Probe billing usage if organization_id is available
    let billingMetrics = null
    const orgId = (projectRes.data as { organization_id?: string } | null)?.organization_id
    if (orgId) {
      const orgUsageRes = await fetchMgmtJson(`/organizations/${orgId}/billing/usage`, SUPABASE_ACCESS_TOKEN)
      if (orgUsageRes.ok) {
        billingMetrics = extractBillingMetrics(orgUsageRes.data)
      }
    }
    if (!billingMetrics) {
      const projUsageRes = await fetchMgmtJson(`/projects/${projectRef}/billing/usage`, SUPABASE_ACCESS_TOKEN)
      if (projUsageRes.ok) {
        billingMetrics = extractBillingMetrics(projUsageRes.data)
      }
    }

    const tokenInvalid = projectRes.status === 401 || projectRes.status === 403

    const services = Array.isArray(healthRes.data)
      ? healthRes.data.map((s: Record<string, unknown>) => ({
          name: String(s.name || ''),
          status: String(s.status || 'UNKNOWN'),
          healthy: Boolean(s.healthy ?? String(s.status || '').includes('HEALTHY')),
        }))
      : []

    const edgeFunctions = Array.isArray(functionsRes.data)
      ? functionsRes.data.map((fn: Record<string, unknown>) => ({
          slug: String(fn.slug || fn.name || ''),
          status: String(fn.status || 'UNKNOWN'),
          version: Number(fn.version || 0),
          verify_jwt: Boolean(fn.verify_jwt),
          updated_at: fn.updated_at ? String(fn.updated_at) : null,
        }))
      : []

    const apiCounts = apiCountsRes.ok ? summarizeApiCounts(apiCountsRes.data) : {
      available: false,
      total_requests: 0,
      rest_requests: 0,
      auth_requests: 0,
      realtime_requests: 0,
      storage_requests: 0,
      points: 0,
    }

    const projectInfo = projectRes.ok && projectRes.data
      ? {
          name: String((projectRes.data as Record<string, unknown>).name || ''),
          region: String((projectRes.data as Record<string, unknown>).region || ''),
          status: String((projectRes.data as Record<string, unknown>).status || ''),
          organization_id: orgId || null,
        }
      : null

    return new Response(
      JSON.stringify({
        checked_at: new Date().toISOString(),
        configured: true,
        token_valid: !tokenInvalid,
        project_ref: projectRef,
        project: projectInfo,
        mau: authMau,
        services,
        edge_functions: edgeFunctions,
        api_counts_7d: apiCounts,
        billing: billingMetrics,
        dashboard_usage_url: projectRef
          ? `https://supabase.com/dashboard/project/${projectRef}/settings/billing/usage`
          : null,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    return new Response(
      JSON.stringify({ error: (err as Error)?.message || 'Internal Server Error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
