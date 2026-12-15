// 서버 전용: 로그인 확인 + Google Cloud REST 호출 (키는 GOOGLE_CLOUD_API_KEY)
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const MAX_TEXT_LENGTH = 1000
export const MAX_IMAGE_BASE64 = 1_500_000
export const MAX_AUDIO_BASE64 = 1_500_000

export function apiKey(): string | null {
  return process.env.GOOGLE_CLOUD_API_KEY || null
}

/** 로그인한 사용자만 통과. 실패하면 응답(NextResponse)을 돌려준다. */
export async function requireUser(req: NextRequest): Promise<NextResponse | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anon) return NextResponse.json({ error: 'Server not configured' }, { status: 503 })
  const { data, error } = await createClient(url, anon).auth.getUser(token)
  if (error || !data.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}

export async function translateTexts(texts: string[], target: string): Promise<string[]> {
  const key = apiKey()
  if (!key) throw new Error('GOOGLE_CLOUD_API_KEY not configured')
  if (texts.length === 0) return []
  const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts, target, format: 'text' })
  })
  if (!res.ok) throw new Error(`translate failed: ${res.status}`)
  const json = await res.json()
  return json.data.translations.map((t: { translatedText: string }) => t.translatedText)
}
