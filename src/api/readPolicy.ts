// Only first-page reads can switch sources. Later pages stay on their original API.
export const READ_TIMEOUT_MS = {
  v2: 2_000,
  v1Fallback: 2_000,
  webFallback: 4_000,
  v2Pagination: 5_000,
} as const;

// Rate limits apply to the current Token. Transport failures only suspend public reads.
export function rateLimitDeadline(headers: Headers, now: number): number {
  const reset = Number(headers.get('X-Rate-Limit-Reset')) * 1000;
  const retry = headers.get('Retry-After')?.trim();
  const retryAt = !retry ? 0 : /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry);
  return Math.max(reset > now ? reset : 0, retryAt > now ? retryAt : 0) || now + 60_000;
}

export class ReadGuard {
  private failures = 0;
  private suspendedUntil = 0;
  private limitedUntil = 0;

  limited(now = Date.now()) {
    return now < this.limitedUntil;
  }
  suspended(now = Date.now()) {
    return now < this.suspendedUntil;
  }
  limit(headers: Headers, now = Date.now()) {
    this.limitedUntil = Math.max(this.limitedUntil, rateLimitDeadline(headers, now));
  }
  success() {
    this.failures = 0;
  }
  failure(now = Date.now()) {
    if (this.suspended(now)) return;
    if (++this.failures >= 3) {
      this.suspendedUntil = now + 30_000;
      this.failures = 0;
    }
  }
}
