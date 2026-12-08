import { NextRequest, NextResponse } from 'next/server'
import { login } from '@/lib/accounts'
import { cookies } from 'next/headers'
import prisma from '@/lib/prisma'
import { resolveAdmin } from '@/lib/staff'

export async function POST(request: NextRequest) {
  try {
    const { email, password, twoFactorCode } = await request.json()
    const code = typeof twoFactorCode === 'string' && twoFactorCode.trim() ? twoFactorCode.trim() : undefined

    if (!email || !password) {
      return NextResponse.json(
        { success: false, error: 'Email and password are required' },
        { status: 400 }
      )
    }

    const result = await login(email, password, code)

    if (!result.success || !result.user || !result.token) {
      // Hand accounts' code to the browser so it can ask for the 2FA code (TWO_FACTOR_REQUIRED),
      // say the code was wrong (TWO_FACTOR_INVALID), or show EMAIL_NOT_VERIFIED etc.
      const status = result.status && result.status >= 400 && result.status < 600 ? result.status : 401
      return NextResponse.json(
        { success: false, error: result.error || 'Login failed', ...(result.code ? { code: result.code } : {}) },
        { status }
      )
    }

    // Serika Accounts signs suspended accounts in but flags them; don't let them in here.
    if (result.banned) {
      return NextResponse.json(
        {
          success: false,
          error: `Your Serika account is suspended${result.banInfo?.reason ? `: ${result.banInfo.reason}` : ''}`,
          code: 'ACCOUNT_SUSPENDED',
          standingUrl: result.standing?.standingUrl || 'https://accounts.serika.dev/standing',
        },
        { status: 403 }
      )
    }

    // Find or create local user
    let user = await prisma.user.findUnique({
      where: { accountId: result.user.id },
    })

    if (!user) {
      user = await prisma.user.create({
        data: {
          accountId: result.user.id,
          username: result.user.username,
          email: result.user.email,
          avatar: result.user.avatar,
        },
      })
    } else {
      // Update user info if changed
      await prisma.user.update({
        where: { id: user.id },
        data: {
          username: result.user.username,
          email: result.user.email,
          avatar: result.user.avatar,
        },
      })
    }

    // Set auth cookie
    const cookieStore = await cookies()
    cookieStore.set('auth_token', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30, // 30 days
      path: '/',
    })

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        avatar: user.avatar,
        isAdmin: await resolveAdmin(user),
      },
    })
  } catch (error) {
    console.error('Login error:', error)
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    )
  }
}
