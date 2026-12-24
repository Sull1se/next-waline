export const UNTRUSTED_IP_BUCKET = '__untrusted__'

export interface RateReservation {
  readonly bucket: string
  readonly timestamp: number
}

export interface RateLimiter {
  reserve(
    ip: string | null
  ): { ok: true; reservation: RateReservation } | { ok: false; code: 'RATE_LIMITED' }
  commit(reservation: RateReservation): void
  rollback(reservation: RateReservation): void
}

export interface IpRateLimiterOptions {
  windowMs?: number
  maxPerWindow?: number
  maxBuckets?: number
  clock: () => number
}

export function createIpRateLimiter(options: IpRateLimiterOptions): RateLimiter {
  const windowMs = options.windowMs ?? 60_000
  const maxPerWindow = options.maxPerWindow ?? 1
  const maxBuckets = options.maxBuckets ?? 10_000
  if (![windowMs, maxPerWindow, maxBuckets].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new RangeError('Rate limits must be positive integers')
  const clock = options.clock
  const buckets = new Map<string, number[]>()

  function bucketKey(ip: string | null): string {
    return ip && ip.length > 0 ? ip : UNTRUSTED_IP_BUCKET
  }

  function prune(now: number) {
    if (buckets.size < maxBuckets) return
    for (const [key, stamps] of buckets) {
      const active = stamps.filter((ts) => now - ts < windowMs)
      if (active.length === 0) buckets.delete(key)
      else buckets.set(key, active)
      if (buckets.size < maxBuckets) return
    }
  }

  return {
    reserve(ip) {
      const now = clock()
      const bucket = bucketKey(ip)
      if (!buckets.has(bucket)) {
        prune(now)
        if (buckets.size >= maxBuckets) return { ok: false, code: 'RATE_LIMITED' }
      }
      const active = (buckets.get(bucket) ?? []).filter((ts) => now - ts < windowMs)
      if (active.length >= maxPerWindow) return { ok: false, code: 'RATE_LIMITED' }
      buckets.set(bucket, [...active, now])
      return { ok: true, reservation: { bucket, timestamp: now } }
    },

    commit() {
      // A reservation already counts. Only a confirmed rejection releases it.
    },

    rollback(reservation) {
      const stamps = buckets.get(reservation.bucket)
      if (!stamps) return
      for (let i = stamps.length - 1; i >= 0; i -= 1) {
        if (stamps[i] === reservation.timestamp) {
          stamps.splice(i, 1)
          break
        }
      }
      if (stamps.length === 0) buckets.delete(reservation.bucket)
    },
  }
}
