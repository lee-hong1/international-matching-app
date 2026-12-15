import { NextRequest, NextResponse } from 'next/server'
import { MAX_IMAGE_BASE64, apiKey, requireUser, translateTexts } from '@/lib/server-translate'

interface Vertex { x?: number; y?: number }
interface Symbol { text: string; property?: { detectedBreak?: { type: string } } }
interface Paragraph { words: { symbols: Symbol[] }[] }
interface Block { blockType?: string; boundingBox: { vertices: Vertex[] }; paragraphs: Paragraph[] }

function blockText(b: Block): string {
  let out = ''
  for (const p of b.paragraphs) {
    for (const w of p.words) {
      for (const s of w.symbols) {
        out += s.text
        const br = s.property?.detectedBreak?.type
        if (br === 'SPACE' || br === 'EOL_SURE_SPACE' || br === 'LINE_BREAK') out += ' '
      }
    }
  }
  return out.trim()
}

export async function POST(req: NextRequest) {
  const denied = await requireUser(req)
  if (denied) return denied
  const key = apiKey()
  if (!key) return NextResponse.json({ error: 'Server not configured' }, { status: 503 })
  try {
    const { image, target } = await req.json()
    if (typeof image !== 'string' || typeof target !== 'string' || !image) {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
    }
    if (image.length > MAX_IMAGE_BASE64) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }
    const vres = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [{ image: { content: image }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] }]
      })
    })
    if (!vres.ok) throw new Error(`vision failed: ${vres.status}`)
    const page = (await vres.json()).responses?.[0]?.fullTextAnnotation?.pages?.[0]
    if (!page) return NextResponse.json({ blocks: [] })

    const found = (page.blocks as Block[])
      .map(b => ({ b, text: blockText(b) }))
      .filter(x => x.text.length > 0)
    const translated = await translateTexts(found.map(x => x.text), target)
    const blocks = found.map((x, i) => {
      const xs = x.b.boundingBox.vertices.map(v => v.x ?? 0)
      const ys = x.b.boundingBox.vertices.map(v => v.y ?? 0)
      const minX = Math.min(...xs), maxX = Math.max(...xs)
      const minY = Math.min(...ys), maxY = Math.max(...ys)
      return {
        original: x.text,
        translated: translated[i],
        box: { x: minX / page.width, y: minY / page.height, w: (maxX - minX) / page.width, h: (maxY - minY) / page.height }
      }
    })
    return NextResponse.json({ blocks })
  } catch (e) {
    console.error('translate-frame error', e)
    return NextResponse.json({ error: 'Translation failed' }, { status: 502 })
  }
}
