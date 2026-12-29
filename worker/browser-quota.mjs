const freeDailySeconds = 600;
const stopSeconds = 540;
const minimumLaunchSpacingMs = 20_000;
const maxInFlightMs = 75_000;
const estimatedSeconds = maxInFlightMs / 1000;

export function nextUtcDay(now = Date.now()) {
  const date = new Date(now);
  date.setUTCHours(24, 0, 0, 0);
  return +date;
}

export function quotaError(reason, retryAt = 0) {
  const messages = {
    exhausted: 'Das kostenlose Cloudflare-Browser-Run-Tageslimit ist erreicht. Neue Browserabrufe sind bis zum nächsten UTC-Tag pausiert.',
    reserve: 'Für einen weiteren Browserabruf reicht das freie Browser-Run-Budget heute nicht mehr aus. Neue Abrufe sind bis zum nächsten UTC-Tag pausiert.',
    unavailable: 'Das Cloudflare-Browser-Run-Kontingent kann gerade nicht geprüft werden. Neue Browserabrufe sind vorsorglich pausiert.',
    accounting: 'Mit den reservierten Zeiten würde ein weiterer Abruf die Tagesgrenze überschreiten. RefPro prüft das Kontingent am nächsten UTC-Tag erneut.',
    reportReserve: 'Verbleibende Browser-Zeit ist für offizielle Einzelberichte reserviert.',
    rate: 'Cloudflare Browser Run begrenzt neue Sitzungen. Bitte warte kurz und versuche es erneut.',
    inFlight: 'Eine Browser-Run-Sitzung läuft gerade. RefPro wartet vor dem nächsten Abruf.'
  };
  return {reason, message: messages[reason], retryAt, ok: false};
}

// Cloudflare's Puppeteer SDK uses the binding's fetch interface for the read-only limits request.
export async function readBrowserQuota(binding, now = Date.now()) {
  const baseline = {limitSeconds: freeDailySeconds, stopSeconds, estimatedSeconds, resetAt: nextUtcDay(now)};
  const unavailable = detail => ({...baseline, usedSeconds: null, reason: 'unavailable', detail});
  if (!binding) return unavailable('binding-missing');
  try {
    let limit;
    if (typeof binding.fetch === 'function') {
      const response = await binding.fetch('https://fake.host/v1/limits', {signal:AbortSignal.timeout(8000)});
      if (!response.ok) return unavailable('http-' + response.status);
      limit = await response.json();
    } else if (typeof binding.limits === 'function') limit = await binding.limits();
    else return unavailable('binding-unsupported');
    const used = limit?.usedBrowserTimeSeconds;
    if (!Number.isFinite(used) || used < 0) return unavailable('usage-missing');
    if (!Array.isArray(limit.activeSessions) || !Number.isInteger(limit.allowedBrowserAcquisitions) ||
        !Number.isInteger(limit.maxConcurrentSessions)) return unavailable('limits-incomplete');
    return {
      ...baseline,
      checkedAt: now,
      usedSeconds: used,
      activeSessions: limit.activeSessions.length,
      maximumSessions: limit.maxConcurrentSessions,
      allowedAcquisitions: limit.allowedBrowserAcquisitions,
      waitMs: Math.max(0, Number(limit.timeUntilNextAllowedBrowserAcquisition) || 0)
    };
  } catch {
    return unavailable('binding-request-failed');
  }
}

export function browserDecision(reading, state = {}, now = Date.now(), background = false) {
  if (state.pauseUntil > now) return quotaError(state.pauseReason || 'exhausted', state.pauseUntil);
  if (reading.usedSeconds === null) return quotaError('unavailable', now + 60_000);
  if (reading.usedSeconds >= reading.limitSeconds) return quotaError('exhausted', reading.resetAt);
  if (state.inFlightUntil > now) return quotaError('inFlight', state.inFlightUntil);
  if (reading.activeSessions > 0) return quotaError('inFlight', now + minimumLaunchSpacingMs);
  if (reading.checkedAt < now - minimumLaunchSpacingMs || reading.resetAt !== nextUtcDay(now)) return quotaError('unavailable', now + 60_000);
  const ceiling = Math.min(stopSeconds,reading.stopSeconds ?? stopSeconds);
  if (now + maxInFlightMs >= reading.resetAt || reading.usedSeconds + estimatedSeconds > ceiling) return quotaError('reserve', reading.resetAt);
  // A higher reading only moves seconds from pending to observed. Their sum cannot
  // decrease before reset, and both in-flight cases have already returned above.
  if (projectedBrowserSeconds(reading, state) > ceiling) return quotaError('accounting', reading.resetAt);
  if (background && projectedBrowserSeconds(reading, state) + estimatedSeconds > ceiling) {
    return quotaError('reportReserve', reading.resetAt);
  }
  if (state.nextStart > now) return quotaError('rate', state.nextStart);
  if (reading.allowedAcquisitions <= 0 || reading.activeSessions >= reading.maximumSessions) {
    return quotaError('rate', now + Math.max(minimumLaunchSpacingMs, reading.waitMs));
  }
  return {ok: true};
}

// A report can share a clock tick with the competition that just used the
// browser. Wait for one ordinary lease window, never past a provider pause.
export function reportLeaseRetryAt(decision, now = Date.now()) {
  const wait = decision?.retryAt - now;
  return !decision?.ok && ['rate', 'inFlight'].includes(decision?.reason) &&
    Number.isFinite(wait) && wait <= maxInFlightMs && wait >= -1000
    ? Math.max(now, decision.retryAt) + 1000 : 0;
}

export function currentBrowserPolicy(state = {}) {
  return state.quoteModel !== 2 && state.pauseReason === 'reserve' ? {...state,pauseUntil:0,pauseReason:''} : state;
}

// Reconcile the time pending in RefPro with the increase of Cloudflare's own counter.
// The old daily high-water mark accumulated the same sessions in both totals.
export function reconcileUsage(reading, state = {}) {
  const sameDay = state.usageDay === reading.resetAt;
  const sampleUsed = sameDay ? Math.max(state.sampleUsed ?? reading.usedSeconds, reading.usedSeconds) : reading.usedSeconds;
  const observed = sampleUsed - (sameDay ? state.sampleUsed ?? sampleUsed : sampleUsed);
  const pending = Math.max(0, (sameDay ? state.pendingSeconds ?? 0 : 0) - observed);
  return {sampleUsed,pendingSeconds:pending};
}

export function projectedBrowserSeconds(reading, state = {}) {
  if (reading.usedSeconds === null) return null;
  const {sampleUsed,pendingSeconds} = reconcileUsage(reading,state);
  return sampleUsed + pendingSeconds + (state.inFlightUntil > reading.checkedAt ? estimatedSeconds : 0) + estimatedSeconds;
}

export function browserLease(reading, state, now = Date.now()) {
  const {sampleUsed,pendingSeconds} = reconcileUsage(reading,state);
  return {leaseId: crypto.randomUUID(), inFlightUntil: now + maxInFlightMs, nextStart: now + minimumLaunchSpacingMs,
    startedAt:now, usageDay:reading.resetAt, sampleUsed, pendingSeconds, finishedAt:state.finishedAt ?? 0, quoteModel:2};
}

export function finishBrowserLease(state, now = Date.now(), uncertain = false, started = true) {
  const elapsed = Math.ceil(Math.max(0, now - state.startedAt) / 1000);
  return {...state, inFlightUntil:uncertain ? state.inFlightUntil : 0, leaseId:null, finishedAt:now,
    lastDurationSeconds:started ? elapsed : state.lastDurationSeconds,
    pendingSeconds:(state.pendingSeconds ?? 0) + (started ? Math.min(estimatedSeconds, elapsed + (uncertain ? 25 : 5)) : 0)};
}
