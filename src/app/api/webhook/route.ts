import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { supabaseService, isValidUuid } from '@src/lib/commerce'

const stripeKey = process.env.STRIPE_SECRET_KEY
const stripe = stripeKey
  ? new Stripe(stripeKey, { apiVersion: '2025-07-30.basil' })
  : null

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? ''

export async function POST(req: NextRequest) {
  if (!stripe || !webhookSecret) {
    return NextResponse.json({ error: 'Payment service not configured' }, { status: 503 })
  }

  try {
    const body = await req.text()
    const signature = req.headers.get('stripe-signature')!

    let event: Stripe.Event

    try {
      event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
    } catch (err: any) {
      console.error('Webhook signature verification failed:', err.message)
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
    }

    // 이벤트 처리
    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session)
        break

      case 'payment_intent.succeeded':
        await handlePaymentSucceeded(event.data.object as Stripe.PaymentIntent)
        break

      case 'payment_intent.payment_failed':
        await handlePaymentFailed(event.data.object as Stripe.PaymentIntent)
        break

      case 'customer.subscription.created':
        await handleSubscriptionCreated(event.data.object as Stripe.Subscription)
        break

      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription)
        break

      default:
        console.log(`Unhandled event type: ${event.type}`)
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('Webhook error:', (error as Error).message)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  try {
    const userId = session.metadata?.userId
    const planId = session.metadata?.planId

    if (!userId || !planId) {
      console.error('Missing metadata in checkout session')
      return
    }
    if (!isValidUuid(userId) || !isValidUuid(planId)) {
      console.error('[webhook] Invalid userId or planId format in session metadata')
      return
    }

    // 구독 플랜 정보 가져오기
    const { data: plan } = await supabaseService
      .from('subscription_plans')
      .select('id, name, price, duration_months')
      .eq('id', planId)
      .single()

    if (!plan) {
      console.error('Plan not found:', planId)
      return
    }

    // 구독 종료 날짜 계산
    const startDate = new Date()
    const endDate = new Date(startDate)
    endDate.setMonth(endDate.getMonth() + plan.duration_months)

    // 사용자 구독 정보 생성 (멱등성: provider_payment_id UNIQUE → 중복 웹훅 재시도 무시)
    // one-time payment 플로우(mode:'payment')에서 session.payment_intent는 PaymentIntent ID(pi_xxx)이며
    // Stripe Subscription ID(sub_xxx)가 아니므로 stripe_subscription_id에 저장하면 안 됨.
    // account/delete 시 stripe.subscriptions.cancel()이 pi_xxx를 넘겨 API 오류가 발생하므로 null로 저장.
    const providerPaymentId = session.payment_intent as string | null
    const { error: subscriptionError } = await supabaseService
      .from('user_subscriptions')
      .insert({
        user_id: userId,
        plan_id: planId,
        stripe_subscription_id: null,
        provider_payment_id: providerPaymentId,
        start_date: startDate.toISOString(),
        end_date: endDate.toISOString(),
        status: 'active',
      })

    if (subscriptionError) {
      if (subscriptionError.code === '23505') {
        // 중복 키 → 이미 처리된 웹훅, 정상 종료
        return
      }
      console.error('[webhook] handleCheckoutCompleted subscription insert error:', subscriptionError.code)
      return
    }

    // 결제 내역 저장 (멱등성: provider_payment_id UNIQUE → 중복 무시)
    // KRW/JPY 등 zero-decimal currency: Stripe amount = 실제 금액 (100으로 나누지 않음)
    const ZERO_DECIMAL_CURRENCIES = ['KRW', 'JPY', 'BIF', 'CLP', 'GNF', 'ISK', 'KMF', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']
    const sessionCurrency = (session.currency ?? 'krw').toUpperCase()
    const paidAmount = ZERO_DECIMAL_CURRENCIES.includes(sessionCurrency)
      ? (session.amount_total ?? 0)
      : Math.round((session.amount_total ?? 0) / 100)
    const { error: paymentError } = await supabaseService
      .from('payments')
      .insert({
        user_id: userId,
        amount: paidAmount,
        currency: sessionCurrency,
        payment_method: 'stripe',
        payment_status: 'completed',
        payment_provider: 'stripe',
        provider_payment_id: session.payment_intent as string,
        description: `${plan.name} Subscription Payment`
      })

    if (paymentError && paymentError.code !== '23505') {
      console.error('Error saving payment record:', paymentError.code)
    }

    // 프로필에 프리미엄 상태 업데이트
    const { error: profileError } = await supabaseService
      .from('profiles')
      .update({ is_premium: true })
      .eq('id', userId)

    if (profileError) {
      console.error('Error updating premium status:', profileError.code)
    }

    // 개인정보 로그 금지: userId 로그 출력 안 함
  } catch (error) {
    console.error('Error handling checkout completion:', (error as Error).message)
  }
}

async function handlePaymentSucceeded(paymentIntent: Stripe.PaymentIntent) {
  const { error } = await supabaseService
    .from('payments')
    .update({ payment_status: 'completed' })
    .eq('provider_payment_id', paymentIntent.id)
    .eq('payment_status', 'pending')

  if (error) {
    console.error('[webhook] Error updating payment status on success:', error.code)
  }
}

async function handlePaymentFailed(paymentIntent: Stripe.PaymentIntent) {
  console.error('[webhook] payment_intent.payment_failed:', paymentIntent.id.substring(0, 12))

  // pending 상태인 결제만 failed로 전환 (completed 덮어쓰기 방지)
  const { error } = await supabaseService
    .from('payments')
    .update({ payment_status: 'failed' })
    .eq('provider_payment_id', paymentIntent.id)
    .eq('payment_status', 'pending')

  if (error) {
    console.error('Error updating payment status:', error.code)
  }
}

async function handleSubscriptionCreated(subscription: Stripe.Subscription) {
  // customer.subscription.created fires when a Stripe subscription object is created.
  // For one-time checkout flows (mode: 'payment'), checkout.session.completed is the
  // authoritative event and already handles subscription + payment record creation.
  // This handler guards against recurring-plan Stripe subscriptions (mode: 'subscription')
  // that are not yet used but ensures the user gets premium status if somehow missed.
  if (!stripe) return

  const customerId = subscription.customer as string
  let customer: Stripe.Customer | Stripe.DeletedCustomer
  try {
    customer = await stripe.customers.retrieve(customerId)
  } catch (e) {
    console.error('[webhook] handleSubscriptionCreated: customer retrieve failed', (e as Error).message)
    return
  }

  if (customer.deleted || !customer.metadata?.userId) return

  const userId = customer.metadata.userId
  if (!isValidUuid(userId)) {
    console.error('[webhook] handleSubscriptionCreated: invalid userId in metadata')
    return
  }

  // Upsert subscription record — idempotent via stripe_subscription_id UNIQUE
  const startDate = new Date(subscription.start_date * 1000)
  // current_period_end was removed in Stripe API 2025-07-30.basil; use billing_cycle_anchor as next period boundary
  const periodEnd = (subscription as unknown as Record<string, unknown>).current_period_end as number | undefined
  const endDate = periodEnd
    ? new Date(periodEnd * 1000)
    : new Date(startDate.getTime() + 30 * 24 * 60 * 60 * 1000) // fallback: +30 days

  const { error } = await supabaseService
    .from('user_subscriptions')
    .insert({
      user_id: userId,
      stripe_subscription_id: subscription.id,
      start_date: startDate.toISOString(),
      end_date: endDate.toISOString(),
      status: subscription.status === 'active' ? 'active' : 'pending',
    })

  if (error && error.code !== '23505') {
    console.error('[webhook] handleSubscriptionCreated insert error:', error.code)
    return
  }

  if (!error) {
    // Only update premium if newly inserted (not a duplicate)
    await supabaseService
      .from('profiles')
      .update({ is_premium: true })
      .eq('id', userId)
  }
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  if (!stripe) return

  const customerId = subscription.customer as string

  // 고객 정보에서 사용자 ID 찾기
  let customer: Stripe.Customer | Stripe.DeletedCustomer
  try {
    customer = await stripe.customers.retrieve(customerId)
  } catch (e) {
    console.error('Error retrieving customer:', (e as Error).message)
    return
  }

  if (customer && !customer.deleted && customer.metadata?.userId) {
    const userId = customer.metadata.userId
    if (!isValidUuid(userId)) {
      console.error('[webhook] Invalid userId format in customer metadata:', customerId)
      return
    }

    // 구독 상태를 취소로 업데이트
    const { error: subscriptionError } = await supabaseService
      .from('user_subscriptions')
      .update({ status: 'cancelled' })
      .eq('user_id', userId)
      .eq('status', 'active')

    if (subscriptionError) {
      console.error('Error updating subscription status:', subscriptionError.code)
    }

    // 다른 활성 구독이 없을 때만 프리미엄 상태 제거
    const { count: activeCount } = await supabaseService
      .from('user_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'active')

    if ((activeCount ?? 0) === 0) {
      const { error: profileError } = await supabaseService
        .from('profiles')
        .update({ is_premium: false })
        .eq('id', userId)

      if (profileError) {
        console.error('Error removing premium status:', profileError.code)
      }
    }
  }
}
