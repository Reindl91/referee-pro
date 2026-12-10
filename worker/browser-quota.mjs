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
      const response = await binding.fetch('https://fake.host/v1/limits');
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

export function browserDecision(reading, state = {}, now = Date.now()) {
  if (state.pauseUntil > now) return quotaError(state.pauseReason || 'exhausted', state.pauseUntil);
  if (reading.usedSeconds === null) return quotaError('unavailable', now + 60_000);
  if (reading.usedSeconds >= reading.limitSeconds) return quotaError('exhausted', reading.resetAt);
  if (state.inFlightUntil > now) return quotaError('inFlight', state.inFlightUntil);
  if (reading.activeSessions > 0) return quotaError('inFlight', now + minimumLaunchSpacingMs);
  if (reading.checkedAt < now - minimumLaunchSpacingMs || reading.resetAt !== nextUtcDay(now)) return quotaError('unavailable', now + 60_000);
  if (now + maxInFlightMs >= reading.resetAt || projectedBrowserSeconds(reading, state) > stopSeconds) return quotaError('reserve', reading.resetAt);
  if (state.nextStart > now) return quotaError('rate', state.nextStart);
  if (reading.allowedAcquisitions <= 0 || reading.activeSessions >= reading.maximumSessions) {
    return quotaError('rate', now + Math.max(minimumLaunchSpacingMs, reading.waitMs));
  }
  return {ok: true};
}

const baselineUsage = (reading, state) => Math.max(reading.usedSeconds, state.usageDay === reading.resetAt ? state.usageFloor ?? 0 : 0);

export function projectedBrowserSeconds(reading, state = {}) {
  return reading.usedSeconds === null ? null : baselineUsage(reading, state) + estimatedSeconds;
}

export function browserLease(reading, state, now = Date.now()) {
  const startUsage = baselineUsage(reading, state);
  return {leaseId: crypto.randomUUID(), inFlightUntil: now + maxInFlightMs, nextStart: now + minimumLaunchSpacingMs,
    startedAt:now, usageDay:reading.resetAt, usageFloor:startUsage + estimatedSeconds, startUsage};
}

export function finishBrowserLease(state, now = Date.now()) {
  const elapsed = Math.ceil(Math.max(0, now - state.startedAt) / 1000);
  return {...state, inFlightUntil:0, leaseId:null,
    usageFloor:state.startUsage + Math.min(estimatedSeconds, elapsed + 5)};
}
