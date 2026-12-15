// 카메라 번역용 순수 로직: 프레임 차이, 안정 판단, 번역 캐시

/** 두 프레임(같은 길이의 픽셀 배열)의 평균 차이, 0~1 */
export function frameDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const n = Math.min(a.length, b.length)
  if (n === 0) return 1
  let sum = 0
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i])
  return sum / (n * 255)
}

/** 변화(diff)가 threshold 미만인 상태가 holdMs 이상 이어지면 한 번만 true */
export class StabilityGate {
  private stableSince: number | null = null
  private fired = false

  private threshold: number
  private holdMs: number

  constructor(threshold: number, holdMs: number) {
    this.threshold = threshold
    this.holdMs = holdMs
  }

  push(diff: number, now: number): boolean {
    if (diff >= this.threshold) {
      this.stableSince = null
      this.fired = false
      return false
    }
    if (this.stableSince === null) this.stableSince = now
    if (!this.fired && now - this.stableSince >= this.holdMs) {
      this.fired = true
      return true
    }
    return false
  }
}

/** 최대 200개, 오래된 것부터 제거하는 번역 캐시 */
export class TranslationCache {
  private map = new Map<string, string>()

  get(key: string): string | undefined {
    return this.map.get(key)
  }

  set(key: string, value: string): void {
    this.map.delete(key)
    this.map.set(key, value)
    if (this.map.size > 200) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
  }
}
