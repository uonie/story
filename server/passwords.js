import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { dictionary } from '@zxcvbn-ts/language-common';

const derive = promisify(scrypt);
const params = {N:65536, r:8, p:2, maxmem:80*1024*1024};
const dummySalt = randomBytes(16), dummyKey = randomBytes(64);
const common = new Set([...dictionary['passwords-common'],
  'passwordpassword', 'password123456789', '123456789012345', '1234567890123456',
  'qwertyuiopasdfgh', 'correct horse battery staple', 'correcthorsebatterystaple',
  'thisismypassword', 'iloveyouiloveyou', 'letmeinletmeinletmein', 'changemechangeme'
]);

export function normalizeUsername(value) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._-]{3,64}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function normalizePassword(value) {
  if (typeof value !== 'string' || value.length > 256 || !value.isWellFormed()) return null;
  const normalized = value.normalize('NFC');
  const length = [...normalized].length;
  return length >= 8 && length <= 128 && /\p{L}/u.test(normalized) && /\p{Nd}/u.test(normalized) &&
    /[\p{P}\p{S}]/u.test(normalized) ? normalized : null;
}

export function commonPassword(password, username) {
  const candidate = password.trim().toLowerCase();
  return common.has(candidate) || candidate === username ||
    /^(?:udon|password|admin)[\s._-]*[0-9!@#$%^&*]+$/i.test(candidate) ||
    /^(.{1,4})\1+$/u.test(candidate);
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 64, params);
  return `scrypt-v1:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

export async function verifyPassword(password, hash) {
  const fields = hash?.split(':');
  const salt = fields ? Buffer.from(fields[1], 'base64url') : dummySalt;
  const expected = fields ? Buffer.from(fields[2], 'base64url') : dummyKey;
  if (fields && (fields[0] !== 'scrypt-v1' || salt.length !== 16 || expected.length !== 64))
    throw new Error('Unsupported credential hash.');
  const key = await derive(password, salt, 64, params);
  return timingSafeEqual(key, expected) && !!fields;
}
