// 브라우저 음성 인식을 지원하지 않는 기기(예: Firefox)용 대체 경로
import { NextRequest, NextResponse } from 'next/server'
import { MAX_AUDIO_BASE64, apiKey, requireUser, translateTexts } from '@/lib/server-translate'

export async function POST(req: NextRequest) {
  const denied = await requireUser(req)
  if (denied) return denied
  const key = apiKey()
  if (!key) return NextResponse.json({ error: 'Server not configured' }, { status: 503 })
  try {
    const { audio, lang, target } = await req.json()
    if (typeof audio !== 'string' || typeof lang !== 'string' || typeof target !== 'string' || !audio) {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
    }
    if (audio.length > MAX_AUDIO_BASE64) {
      return NextResponse.json({ error: 'Audio too large' }, { status: 413 })
    }
    const sres = await fetch(`https://speech.googleapis.com/v1/speech:recognize?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { encoding: 'WEBM_OPUS', sampleRateHertz: 48000, languageCode: lang },
        audio: { content: audio }
      })
    })
    if (!sres.ok) throw new Error(`speech failed: ${sres.status}`)
    const results = (await sres.json()).results ?? []
    const original = results.map((r: { alternatives: { transcript: string }[] }) => r.alternatives[0]?.transcript ?? '').join(' ').trim()
    if (!original) return NextResponse.json({ original: '', translated: '' })
    const [translated] = await translateTexts([original], target)
    return NextResponse.json({ original, translated })
  } catch (e) {
    console.error('transcribe error', e)
    return NextResponse.json({ error: 'Transcription failed' }, { status: 502 })
  }
}
