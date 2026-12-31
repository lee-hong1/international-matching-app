import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'crypto'

function verifyServiceKey(req: NextRequest): boolean {
  const provided = req.headers.get('x-service-key') ?? ''
  const expected = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!provided || !expected) return false
  try {
    return timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
  } catch {
    return false
  }
}

export async function POST(req: NextRequest) {
  if (!verifyServiceKey(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const { data, error } = await supabase.rpc('expire_boosts')

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const result = data?.[0] ?? { expired_shop_links: 0, expired_sales_events: 0 }
  return NextResponse.json({
    success: true,
    expired_shop_links: result.expired_shop_links,
    expired_sales_events: result.expired_sales_events,
    ran_at: new Date().toISOString(),
  })
}
