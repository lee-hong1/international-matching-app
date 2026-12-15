import { NextRequest, NextResponse } from 'next/server'
import { MAX_TEXT_LENGTH, requireUser, translateTexts } from '@/lib/server-translate'

export async function POST(req: NextRequest) {
  const denied = await requireUser(req)
  if (denied) return denied
  try {
    const { text, target } = await req.json()
    if (typeof text !== 'string' || typeof target !== 'string' || !text.trim()) {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
    }
    if (text.length > MAX_TEXT_LENGTH) {
      return NextResponse.json({ error: 'Text too long' }, { status: 413 })
    }
    const [translated] = await translateTexts([text], target)
    return NextResponse.json({ translated })
  } catch (e) {
    console.error('translate-text error', e)
    return NextResponse.json({ error: 'Translation failed' }, { status: 502 })
  }
}
