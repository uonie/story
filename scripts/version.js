import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const VERSION_PLACEHOLDER = 'UNKNOWN';
const OFFSET = 8 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/;

// Commit time as YYMMDDHHmmss in UTC+8, independent of the build machine's time zone.
export function formatVersion(iso) {
  if (typeof iso !== 'string' || !ISO.test(iso.trim())) return null;
  const time = Date.parse(iso.trim());
  if (!Number.isFinite(time)) return null;
  const date = new Date(time + OFFSET), pad = value => String(value).padStart(2, '0');
  return `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

// Order: explicit override, git archive export-subst stamp, git checkout, then no time at all.
export async function resolveCommitTime({ env = process.env, root = '.', git = gitCommitTime } = {}) {
  if (env.UDON_BUILD_COMMIT_TIME) {
    if (!formatVersion(env.UDON_BUILD_COMMIT_TIME)) throw new Error('UDON_BUILD_COMMIT_TIME must be an ISO 8601 time with an offset, e.g. 2026-12-10T22:49:00+08:00');
    return { time: env.UDON_BUILD_COMMIT_TIME.trim(), source: 'UDON_BUILD_COMMIT_TIME' };
  }
  const stamp = (await readFile(`${root}/scripts/commit-time.txt`, 'utf8').catch(() => '')).trim();
  if (formatVersion(stamp)) return { time: stamp, source: 'export-subst' };
  const time = await git(root);
  if (formatVersion(time)) return { time, source: 'git' };
  return { time: null, source: 'none' };
}

async function gitCommitTime(root) {
  try { return (await promisify(execFile)('git', ['log', '-1', '--format=%cI', 'HEAD'], { cwd: root })).stdout.trim(); }
  catch { return null; }
}

export async function buildVersion(options) {
  const { time, source } = await resolveCommitTime(options);
  return { version: formatVersion(time) || VERSION_PLACEHOLDER, source };
}
