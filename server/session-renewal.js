export const SESSION_SECONDS = 12 * 60 * 60;
// Active use keeps a session alive for at most a week after sign-in, so a leaked cookie cannot be renewed forever.
export const SESSION_LIMIT_SECONDS = 7 * 24 * 60 * 60;

// Sliding renewal: once less than half the lifetime remains and the person is actively using the page,
// extend to a full lifetime again, never past the absolute limit. Returns the new expiry and matching cookie Max-Age.
export function sessionRenewal({active, now, expiresAt, createdAt, ttl = SESSION_SECONDS, limit = SESSION_LIMIT_SECONDS}) {
  if (!active) return null;
  const remaining = expiresAt.getTime() - now.getTime();
  if (!(remaining > 0) || remaining >= ttl * 500) return null;
  const maxAge = Math.floor((Math.min(now.getTime() + ttl * 1000, createdAt.getTime() + limit * 1000) - now.getTime()) / 1000);
  const next = new Date(now.getTime() + maxAge * 1000);
  return next > expiresAt ? {expiresAt:next, maxAge} : null;
}
