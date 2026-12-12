import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, supabaseService, isValidUuid } from '@src/lib/commerce'
import { checkRateLimit, rateLimitResponse } from '@src/lib/ratelimit'

const VALID_ACTIVITY_TYPES = new Set([
  'profile_view', 'chat_open', 'booking_view', 'event_view',
  'post_view', 'shop_link_click', 'follow', 'search',
])

// 사용자 활동 추적 API — userId는 JWT에서 추출 (IDOR 방지)
export async function POST(req: NextRequest) {
  // Rate limit — 분석 이벤트 스팸 방지
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const rl = await checkRateLimit(`analytics-track:${ip}`, 'general')
  if (!rl.allowed) {
    const r = rateLimitResponse(rl.resetAt)
    return NextResponse.json(r.body, { status: r.status, headers: r.headers })
  }

  // 인증 필수 — body의 userId는 무시 (IDOR 취약점 방지)
  const user = await getAuthUser(req)
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const rlUser = await checkRateLimit(`analytics-track:user:${user.id}`, 'general')
  if (!rlUser.allowed) {
    const r = rateLimitResponse(rlUser.resetAt)
    return NextResponse.json(r.body, { status: r.status, headers: r.headers })
  }

  try {
    const { activityType, targetUserId, metadata: rawMetadata } = await req.json()

    if (!activityType || !VALID_ACTIVITY_TYPES.has(activityType)) {
      return NextResponse.json(
        { error: `activityType must be one of: ${[...VALID_ACTIVITY_TYPES].join(', ')}` },
        { status: 400 }
      )
    }
    if (targetUserId && !isValidUuid(targetUserId)) {
      return NextResponse.json({ error: 'targetUserId must be a valid UUID' }, { status: 400 })
    }
    // GDPR 데이터 최소화: 허용된 키만 저장 (PII 필드 차단)
    const ALLOWED_METADATA_KEYS = new Set(['ref_id', 'source', 'label', 'page', 'action', 'value'])
    let metadata: Record<string, unknown> | null = null
    if (rawMetadata !== undefined && rawMetadata !== null) {
      if (typeof rawMetadata !== 'object' || Array.isArray(rawMetadata)) {
        return NextResponse.json({ error: 'metadata must be a plain object' }, { status: 400 })
      }
      const filtered: Record<string, unknown> = {}
      for (const key of ALLOWED_METADATA_KEYS) {
        if (key in (rawMetadata as Record<string, unknown>)) {
          filtered[key] = (rawMetadata as Record<string, unknown>)[key]
        }
      }
      if (JSON.stringify(filtered).length > 2000) {
        return NextResponse.json({ error: 'metadata too large (max 2000 chars)' }, { status: 400 })
      }
      metadata = Object.keys(filtered).length > 0 ? filtered : null
    }

    await supabaseService.from('user_activities').insert({
      user_id: user.id, // JWT에서만 추출
      activity_type: activityType,
      target_user_id: targetUserId ?? null,
      metadata,
    })

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    // 분석 오류는 사용자 경험에 영향 없음
    console.error('[analytics/track] error:', (error as Error).message)
    return NextResponse.json({ error: 'Failed to track activity' }, { status: 500 })
  }
}
