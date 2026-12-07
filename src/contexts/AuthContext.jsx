import { createContext, useContext, useState, useEffect, useRef } from 'react'
import { supabase, ROLES } from '../lib/supabase'
import { 
    subscribeToSessionChanges, 
    startSessionCheck, 
    invalidateSession, 
    isSessionValid,
    subscribeToLoginRequests,
    approveLoginRequest,
    rejectLoginRequest,
    getPendingLoginRequest
} from '../utils/deviceSession'

const AuthContext = createContext({})

export const useAuth = () => useContext(AuthContext)

// Cache keys for localStorage
const PROFILE_CACHE_KEY = 'lao_lotto_profile_cache'
const PROFILE_CACHE_EXPIRY = 5 * 60 * 1000 // 5 minutes

// Get cached profile from localStorage
function getCachedProfile(userId) {
    try {
        const cached = localStorage.getItem(PROFILE_CACHE_KEY)
        if (cached) {
            const { profile, timestamp, uid } = JSON.parse(cached)
            if (uid === userId && Date.now() - timestamp < PROFILE_CACHE_EXPIRY) {
                return profile
            }
        }
    } catch (e) {
        // Ignore cache errors
    }
    return null
}

// Save profile to localStorage cache
function setCachedProfile(userId, profile) {
    try {
        localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({
            profile,
            timestamp: Date.now(),
            uid: userId
        }))
    } catch (e) {
        // Ignore cache errors
    }
}

// Clear profile cache
function clearProfileCache() {
    try {
        localStorage.removeItem(PROFILE_CACHE_KEY)
    } catch (e) {
        // Ignore
    }
}

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null)
    const [profile, setProfile] = useState(null)
    const [loading, setLoading] = useState(true)
    const [forceLogoutReason, setForceLogoutReason] = useState(null)
    const [pendingOtp, setPendingOtp] = useState(false)
    const [pendingLoginApproval, setPendingLoginApproval] = useState(null)
    const fetchingRef = useRef(false)
    const currentUserIdRef = useRef(null)
    const hasProfileRef = useRef(false)
    const loadingTimerRef = useRef(null)
    const sessionCleanupRef = useRef(null)
    const skipAuthEventRef = useRef(false)

    // Safety: ensure loading NEVER stays true longer than 10 seconds
    useEffect(() => {
        if (loading) {
            loadingTimerRef.current = setTimeout(() => {
                console.warn('Safety timeout: forcing loading=false after 10s')
                setLoading(false)
                fetchingRef.current = false
            }, 10000)
        } else {
            if (loadingTimerRef.current) {
                clearTimeout(loadingTimerRef.current)
                loadingTimerRef.current = null
            }
        }
        return () => {
            if (loadingTimerRef.current) {
                clearTimeout(loadingTimerRef.current)
            }
        }
    }, [loading])

    // Helper to clear all Supabase auth tokens from localStorage
    const clearAuthTokens = () => {
        try {
            Object.keys(localStorage).forEach(key => {
                if (
                    (key.startsWith('sb-') && key.endsWith('-auth-token')) ||
                    key.startsWith('supabase.auth.')
                ) {
                    localStorage.removeItem(key)
                }
            })
        } catch (e) {
            // Ignore
        }
    }

    // Helper to fully reset auth state
    const clearAllAuthState = () => {
        console.warn('Clearing all auth state')
        currentUserIdRef.current = null
        hasProfileRef.current = false
        setUser(null)
        setProfile(null)
        setPendingLoginApproval(null)
        clearProfileCache()
        clearAuthTokens()
        fetchingRef.current = false
    }

    useEffect(() => {
        if (!supabase) {
            setLoading(false)
            return
        }

        let isMounted = true

        // Helper function to handle session on mount
        const handleSession = async () => {
            try {
                const result = await Promise.race([
                    supabase.auth.getSession(),
                    new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('Session timeout')), 5000)
                    )
                ])
                
                if (!isMounted) return
                
                const { data: { session }, error } = result
                
                if (error || !session?.user) {
                    if (error) console.error('getSession error:', error)
                    clearAllAuthState()
                    setLoading(false)
                    return
                }

                // ── Device session validity check ──
                // Even though the Supabase JWT is valid, verify that this device's
                // session hasn't been invalidated (e.g. another device logged in).
                // This prevents refresh from bypassing force-logout.
                try {
                    const sessionCheck = await isSessionValid(session.user.id)
                    if (!isMounted) return
                    if (!sessionCheck.valid) {
                        console.warn('Device session invalid on refresh:', sessionCheck.reason)
                        // Surface the real reason so the overlay does not fall back to
                        // a generic/misleading message on the next check.
                        setForceLogoutReason(sessionCheck.reason || 'session_invalidated')
                        clearAllAuthState()
                        try { await supabase.auth.signOut({ scope: 'local' }) } catch (_) {}
                        setLoading(false)
                        return
                    }
                } catch (e) {
                    // If check fails, allow access (graceful degradation)
                    console.log('Device session check failed on refresh (allowing):', e.message)
                }

                // Check if the token is expired or about to expire
                const expiresAt = session.expires_at
                const now = Math.floor(Date.now() / 1000)
                const isExpired = expiresAt && now >= expiresAt - 30
                
                if (isExpired) {
                    console.log('Session token expired, attempting refresh...')
                    try {
                        const { data: refreshData, error: refreshError } = await Promise.race([
                            supabase.auth.refreshSession(),
                            new Promise((_, reject) => 
                                setTimeout(() => reject(new Error('Refresh timeout')), 5000)
                            )
                        ])
                        
                        if (!isMounted) return
                        
                        if (refreshError || !refreshData?.session) {
                            console.warn('Token refresh failed, clearing session')
                            clearAllAuthState()
                            setLoading(false)
                            return
                        }
                        
                        console.log('Token refreshed successfully')
                        currentUserIdRef.current = refreshData.session.user.id
                        setUser(refreshData.session.user)
                        
                        const cachedProfile = getCachedProfile(refreshData.session.user.id)
                        if (cachedProfile) {
                            hasProfileRef.current = true
                            setProfile(cachedProfile)
                            setLoading(false)
                        }
                        fetchProfile(refreshData.session.user, !!cachedProfile)
                    } catch (refreshErr) {
                        console.warn('Token refresh timed out')
                        if (isMounted) clearAllAuthState()
                        setLoading(false)
                        return
                    }
                } else {
                    // Token is still valid
                    currentUserIdRef.current = session.user.id
                    setUser(session.user)
                    
                    const cachedProfile = getCachedProfile(session.user.id)
                    if (cachedProfile) {
                        hasProfileRef.current = true
                        setProfile(cachedProfile)
                        setLoading(false)
                    }
                    fetchProfile(session.user, !!cachedProfile)
                }
            } catch (err) {
                console.warn('Auth session check failed:', err.message)
                if (isMounted) {
                    clearAllAuthState()
                    setLoading(false)
                }
            }
        }
        
        handleSession()

        // Listen for auth changes
        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            async (event, session) => {
                if (!isMounted) return
                console.log('Auth event:', event)
                
                if (event === 'INITIAL_SESSION') return
                
                if (event === 'SIGNED_IN') {
                    // Skip auth events during member creation (signUp triggers SIGNED_IN for new user)
                    if (skipAuthEventRef.current) {
                        console.log('Auth event SIGNED_IN skipped (member creation in progress)')
                        return
                    }
                    // Supabase GoTrue v2 re-emits SIGNED_IN on tab focus/visibility resume for the same user.
                    // Avoid replacing `user` object reference when identity hasn't changed so pages don't remount/refetch.
                    const incomingUserId = session?.user?.id || null
                    if (incomingUserId && incomingUserId === currentUserIdRef.current && hasProfileRef.current) {
                        console.log('Auth event SIGNED_IN ignored (same user already loaded)')
                        return
                    }
                    // Reset fetchingRef to ensure profile fetch is NOT blocked
                    fetchingRef.current = false
                    currentUserIdRef.current = incomingUserId
                    setUser(session?.user ?? null)
                    if (session?.user) {
                        fetchProfile(session.user, false)
                    } else {
                        setLoading(false)
                    }
                } else if (event === 'SIGNED_OUT') {
                    if (skipAuthEventRef.current) {
                        console.log('Auth event SIGNED_OUT skipped (member creation in progress)')
                        return
                    }
                    clearAllAuthState()
                    setLoading(false)
                } else if (event === 'TOKEN_REFRESHED') {
                    // Don't setUser here — user identity hasn't changed, only the token.
                    // Calling setUser creates a new reference, triggering useEffect re-runs
                    // across all pages, which causes draft data loss on mobile app switching.
                }
            }
        )

        return () => {
            isMounted = false
            subscription.unsubscribe()
        }
    }, [])

    async function fetchProfile(userOrId, hasCachedProfile = false) {
        if (!supabase || !userOrId) {
            setLoading(false)
            return
        }
        
        // Prevent duplicate fetches
        if (fetchingRef.current) {
            console.log('Profile fetch already in progress, skipping')
            return
        }
        fetchingRef.current = true

        const userId = userOrId?.id || userOrId
        const userEmail = userOrId?.email

        console.log('Fetching profile for:', userId, hasCachedProfile ? '(background)' : '')

        // Safety timeout for this specific fetch - 8 seconds max
        const fetchTimeout = setTimeout(() => {
            console.warn('fetchProfile safety timeout - forcing loading=false')
            fetchingRef.current = false
            setLoading(false)
        }, 8000)

        try {
            const { data, error } = await Promise.race([
                supabase.from('profiles').select('*').eq('id', userId).single(),
                new Promise((_, reject) => 
                    setTimeout(() => reject(new Error('Profile fetch timeout')), 6000)
                )
            ])

            if (error) {
                console.error('Error fetching profile:', error)

                const isAuthError = error.message?.includes('JWT') ||
                    error.message?.includes('token') ||
                    error.code === 'PGRST301' ||
                    error.code === '401' ||
                    error.code === '403'
                if (isAuthError) {
                    console.warn('Auth error fetching profile, clearing session')
                    clearAllAuthState()
                    return
                }

                // If profile doesn't exist (PGRST116) and we have email, try to create it
                if (error.code === 'PGRST116' && userEmail) {
                    console.log('Profile not found, attempting to auto-create...')
                    const newProfile = {
                        id: userId,
                        email: userEmail,
                        full_name: userOrId.user_metadata?.full_name || userEmail.split('@')[0],
                        role: userOrId.user_metadata?.role || 'user',
                        balance: 0,
                        dealer_id: userOrId.user_metadata?.dealer_id || null
                    }

                    const { error: insertError } = await supabase
                        .from('profiles')
                        .insert([newProfile])

                    if (insertError) {
                        console.error('Failed to auto-create profile:', insertError)
                    } else {
                        console.log('Profile auto-created successfully')
                        setProfile(newProfile)
                        setCachedProfile(userId, newProfile)
                    }
                }
                return
            }
            
            if (data) {
                if (data.is_active === false) {
                    console.warn('Account is blocked:', data.email)
                    setForceLogoutReason('ACCOUNT_BLOCKED')
                    clearAllAuthState()
                    try { await supabase.auth.signOut({ scope: 'local' }) } catch (_) {}
                    setLoading(false)
                    return
                }
                console.log('Profile loaded:', data.role)
                
                // Touch last_login_at if null or older than 1 hour (throttled to avoid redundant writes)
                const now = Date.now()
                const lastLoginTime = data.last_login_at ? new Date(data.last_login_at).getTime() : 0
                if (!lastLoginTime || (now - lastLoginTime > 60 * 60 * 1000)) {
                    const nowIso = new Date().toISOString()
                    data.last_login_at = nowIso
                    supabase
                        .from('profiles')
                        .update({ last_login_at: nowIso })
                        .eq('id', userId)
                        .then(() => {})
                        .catch(err => console.warn('Silent update last_login_at failed:', err))
                }

                hasProfileRef.current = true
                setProfile(data)
                setCachedProfile(userId, data)
            }
        } catch (error) {
            console.error('Error in fetchProfile:', error)
        } finally {
            clearTimeout(fetchTimeout)
            fetchingRef.current = false
            setLoading(false)
        }
    }

    const signUp = async (email, password, fullName, dealerId = null, role = 'user') => {
        if (!supabase) return { data: null, error: { message: 'Supabase not configured' } }

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: fullName,
                    dealer_id: dealerId || null,
                    role: role // Pass role to be used in profile creation
                }
            }
        })
        return { data, error }
    }

    const signIn = async (email, password) => {
        if (!supabase) return { data: null, error: { message: 'Supabase not configured' } }

        // Reset stale state before fresh login attempt
        fetchingRef.current = false
        setProfile(null)
        clearProfileCache()

        try {
            const { data, error } = await Promise.race([
                supabase.auth.signInWithPassword({ email, password }),
                new Promise((_, reject) => 
                    setTimeout(() => reject(new Error('Login timeout')), 10000)
                )
            ])

            if (!error && data?.user) {
                await supabase
                    .from('profiles')
                    .update({ last_login_at: new Date().toISOString() })
                    .eq('id', data.user.id)
            }

            return { data, error }
        } catch (err) {
            return { data: null, error: { message: err.message === 'Login timeout' ? 'การเข้าสู่ระบบใช้เวลานานเกินไป กรุณาลองใหม่' : err.message } }
        }
    }

    const signOut = async ({ skipDeviceInvalidation = false } = {}) => {
        const currentUserId = user?.id

        // Cleanup session monitoring FIRST. invalidateSession() deactivates our own
        // device_sessions row, which emits a realtime UPDATE event. If the listener
        // were still attached it would fire the force-logout overlay on our own
        // logout ("มีการเข้าสู่ระบบจากอุปกรณ์อื่น").
        if (sessionCleanupRef.current) {
            sessionCleanupRef.current()
            sessionCleanupRef.current = null
        }

        // Invalidate device session (unless skipped, e.g. during OTP flow)
        if (currentUserId && !skipDeviceInvalidation) {
            try {
                await invalidateSession(currentUserId)
            } catch (e) {
                console.log('invalidateSession error (ignoring):', e)
            }
        }

        // Clear ALL local state immediately
        clearAllAuthState()
        setForceLogoutReason(null)
        setLoading(false)

        if (!supabase) return { error: null }

        try {
            const signOutPromise = supabase.auth.signOut({ scope: 'local' })
            const timeoutPromise = new Promise((resolve) => 
                setTimeout(() => resolve({ error: { message: 'SignOut timeout' } }), 3000)
            )
            await Promise.race([signOutPromise, timeoutPromise])
        } catch (error) {
            console.log('SignOut error (ignoring):', error?.message || error)
        }
        // Always succeed - local state is already cleared
        return { error: null }
    }

    // Start session monitoring when user is authenticated
    useEffect(() => {
        if (!user?.id || !profile) return

        // Don't monitor superadmin sessions
        if (profile.role === ROLES.SUPERADMIN) return

        // Don't monitor while OTP verification is in progress
        // (new device doesn't have an active session yet until OTP is verified)
        if (pendingOtp) return

        // Cleanup previous monitoring
        if (sessionCleanupRef.current) {
            sessionCleanupRef.current()
        }

        const cleanups = []

        // 1. Subscribe to realtime session changes
        const unsubRealtime = subscribeToSessionChanges(user.id, (reason) => {
            console.warn('Session invalidated via realtime:', reason)
            setForceLogoutReason(reason || 'new_device_login')
        })
        cleanups.push(unsubRealtime)

        // 2. Periodic session validity check (fallback if realtime misses)
        const stopCheck = startSessionCheck(user.id, (reason) => {
            console.warn('Session invalid via periodic check:', reason)
            setForceLogoutReason(reason || 'session_invalidated')
        })
        cleanups.push(stopCheck)

        // 3. Check for any existing pending login request on mount / reconnect (Device A prompt)
        // 4. Subscribe to login verification requests from other devices (Device A prompt)
        // Only needed when multi-device login is NOT enabled (multi-device accounts never prompt for device approval)
        if (!profile.allow_multi_device_login) {
            getPendingLoginRequest(user.id).then(res => {
                if (res?.has_pending) {
                    console.log('Pending login request detected:', res)
                    setPendingLoginApproval(res)
                }
            }).catch(() => {})

            const unsubLoginRequests = subscribeToLoginRequests(user.id, {
                onPendingRequest: (req) => {
                    console.log('Incoming login request from other device:', req)
                    setPendingLoginApproval(req)
                },
                onStatusChange: (decision) => {
                    if (decision?.status === 'rejected' || decision?.status === 'expired') {
                        setPendingLoginApproval(null)
                    }
                }
            })
            cleanups.push(unsubLoginRequests)
        }

        sessionCleanupRef.current = () => {
            cleanups.forEach(fn => fn())
        }

        return () => {
            if (sessionCleanupRef.current) {
                sessionCleanupRef.current()
                sessionCleanupRef.current = null
            }
        }
    }, [user?.id, profile?.role, profile?.allow_multi_device_login, pendingOtp])

    // Approve a pending login request from another device (called by Device A)
    const approvePendingLogin = async (requestId) => {
        if (!user?.id || !requestId) return { success: false, error: 'ข้อมูลไม่ครบถ้วน' }
        const result = await approveLoginRequest(requestId, user.id)
        if (result?.success) {
            setPendingLoginApproval(null)
        }
        return result
    }

    // Reject a pending login request from another device (called by Device A)
    const rejectPendingLogin = async (requestId) => {
        if (!user?.id || !requestId) return { success: false, error: 'ข้อมูลไม่ครบถ้วน' }
        const result = await rejectLoginRequest(requestId, user.id)
        if (result?.success) {
            setPendingLoginApproval(null)
        }
        return result
    }

    // When force-logout is triggered, immediately destroy the Supabase auth session
    // so that refreshing the page cannot bypass the logout overlay.
    useEffect(() => {
        if (!forceLogoutReason) return

        const destroySession = async () => {
            console.warn('Force logout: destroying local Supabase session')
            // Cleanup session monitoring first
            if (sessionCleanupRef.current) {
                sessionCleanupRef.current()
                sessionCleanupRef.current = null
            }
            // Clear all auth state and tokens
            clearAllAuthState()
            // Sign out from Supabase locally (don't call invalidateSession — session is already invalid)
            try {
                await supabase?.auth.signOut({ scope: 'local' })
            } catch (e) {
                // Ignore — tokens are already cleared above
            }
        }
        destroySession()
    }, [forceLogoutReason])

    const dismissForceLogout = () => {
        setForceLogoutReason(null)
    }

    const value = {
        user,
        profile,
        loading,
        signUp,
        signIn,
        signOut,
        isAuthenticated: !!user,
        isSuperAdmin: profile?.role === ROLES.SUPERADMIN,
        isDealer: profile?.role === ROLES.DEALER,
        isUser: profile?.role === ROLES.USER,
        isConfigured: !!supabase,
        isDealerActive: profile?.role === ROLES.DEALER ? profile?.is_active !== false : true,
        isAccountSuspended: profile?.is_active === false,
        forceLogoutReason,
        dismissForceLogout,
        pendingOtp,
        setPendingOtp,
        skipAuthEventRef,
        pendingLoginApproval,
        setPendingLoginApproval,
        approvePendingLogin,
        rejectPendingLogin
    }

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    )
}
