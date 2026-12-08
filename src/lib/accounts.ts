import axios from 'axios'

const ACCOUNTS_URL = process.env.ACCOUNTS_URL || 'https://accounts.serika.dev'
// Our own Serika Accounts service key (SERIKA_GIFS_SERVICE_KEY) when set, else the shared one.
const AUTH_INTERNAL_KEY = process.env.SERIKA_GIFS_SERVICE_KEY || process.env.AUTH_INTERNAL_KEY!
const PRODUCT_ID = 'serika-gifs'

const accountsApi = axios.create({
  baseURL: ACCOUNTS_URL,
  headers: {
    'x-service-key': AUTH_INTERNAL_KEY,
    'x-serika-product': PRODUCT_ID,
    'Content-Type': 'application/json',
  },
})

export interface AccountUser {
  id: string
  username: string
  email: string
  avatar?: string
  banner?: string
  createdAt: string
}

export interface LoginResponse {
  success: boolean
  user?: AccountUser
  token?: string
  refreshToken?: string
  error?: string
  /** Accounts' error code, e.g. TWO_FACTOR_REQUIRED, TWO_FACTOR_INVALID, EMAIL_NOT_VERIFIED. */
  code?: string
  /** HTTP status accounts answered with, when it refused the login. */
  status?: number
  /** Suspended on all of Serika, or on Serika GIFs (account standing). */
  banned?: boolean
  banInfo?: { reason?: string; expiresAt?: string | null }
  standing?: { standingUrl?: string }
}

export interface RegisterResponse {
  success: boolean
  user?: AccountUser
  token?: string
  refreshToken?: string
  error?: string
}

export interface ValidateTokenResponse {
  valid: boolean
  user?: AccountUser
  error?: string
  banned?: boolean
}

/**
 * Sign in with Serika Accounts. `twoFactorCode` is a 6-digit authenticator code or a
 * XXXX-XXXX backup code (accounts normalises spaces, dashes and case).
 */
export async function login(email: string, password: string, twoFactorCode?: string): Promise<LoginResponse> {
  try {
    const response = await accountsApi.post('/api/auth/login', {
      email,
      password,
      rememberMe: true, // Always remember for 30 days
      productId: PRODUCT_ID,
      ...(twoFactorCode ? { twoFactorCode } : {}),
    })
    return response.data
  } catch (error: any) {
    const data = error.response?.data
    // A 2FA prompt is part of a normal sign-in, not an error worth logging
    if (data?.code !== 'TWO_FACTOR_REQUIRED') {
      console.error('Login error:', error.response?.status, data?.code || data?.error || error.message)
    }
    return {
      success: false,
      error: data?.error || 'Login failed',
      code: typeof data?.code === 'string' ? data.code : undefined,
      status: error.response?.status,
    }
  }
}

export async function register(
  username: string,
  email: string,
  password: string
): Promise<RegisterResponse> {
  try {
    const response = await accountsApi.post('/api/auth/register', {
      username,
      email,
      password,
    })
    return response.data
  } catch (error: any) {
    return {
      success: false,
      error: error.response?.data?.error || 'Registration failed',
    }
  }
}

export async function validateToken(token: string): Promise<ValidateTokenResponse> {
  try {
    // /internal/verify checks the session AND the account standing: it refuses a
    // suspended account (globally, or on Serika GIFs). /api/user/me did neither.
    const response = await accountsApi.post('/internal/verify', { token, checkBan: true, productId: PRODUCT_ID })
    const data = response.data
    if (!data?.valid || !data.user) {
      return { valid: false, banned: !!data?.banned, error: data?.error || 'Token validation failed' }
    }
    return {
      valid: true,
      user: {
        id: data.user.id,
        username: data.user.username,
        email: data.user.email,
        avatar: data.user.avatar,
        banner: data.user.banner,
        createdAt: data.user.joinDate,
      },
    }
  } catch (error: any) {
    const status = error.response?.status
    if (status === 401 || status === 403) {
      // Accounts refused our service key (not the user's token): don't sign everyone out over
      // a key mismatch. Fall back to the old check, which only needs the user's token.
      console.error('Serika Accounts refused the service key on /internal/verify; falling back to /api/user/me. Check SERIKA_GIFS_SERVICE_KEY / AUTH_INTERNAL_KEY.')
      return validateTokenWithoutStanding(token)
    }
    console.error('Token validation error:', status, error.response?.data || error.message)
    return {
      valid: false,
      error: error.response?.data?.error || 'Token validation failed',
    }
  }
}

/** The pre-standing check: the session only, via the user's own token. */
async function validateTokenWithoutStanding(token: string): Promise<ValidateTokenResponse> {
  try {
    const response = await axios.get(`${ACCOUNTS_URL}/api/user/me`, { headers: { 'X-Auth-Token': token } })
    const u = response.data
    if (u?.isBanned) return { valid: false, banned: true, error: 'Account suspended' }
    return {
      valid: true,
      user: { id: u.id, username: u.username, email: u.email, avatar: u.avatar, banner: u.banner, createdAt: u.joinDate },
    }
  } catch (error: any) {
    return { valid: false, error: error.response?.data?.error || 'Token validation failed' }
  }
}

export async function getUser(userId: string): Promise<AccountUser | null> {
  try {
    const response = await accountsApi.post('/internal/get-user', 
      { id: userId },
      {
        headers: {
          'x-service-key': AUTH_INTERNAL_KEY,
        },
      }
    )
    return response.data.success ? response.data.user : null
  } catch {
    return null
  }
}

export async function logout(token: string): Promise<boolean> {
  try {
    await accountsApi.post('/api/auth/logout', {}, {
      headers: {
        'X-Auth-Token': token,
      },
    })
    return true
  } catch {
    return false
  }
}
