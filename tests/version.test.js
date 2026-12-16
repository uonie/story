import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatVersion, resolveCommitTime, buildVersion, VERSION_PLACEHOLDER } from '../scripts/version.js';

test('version is the commit time in UTC+8 as YYMMDDHHmmss', () => {
  assert.equal(formatVersion('2026-12-11T14:47:21+08:00'), '261211144721');
  assert.equal(formatVersion('2026-12-10T14:49:59Z'), '261210224959');
  assert.equal(formatVersion('2026-12-10T22:49+08:00'), '261210224900');
  assert.equal(formatVersion('2026-12-10T16:05:09Z'), '261211000509');
  assert.equal(formatVersion('2026-12-31T16:30:00Z'), '270101003000');
  assert.equal(formatVersion('2026-12-11T01:15:30+09:00'), '261211001530');
  assert.equal(formatVersion('2026-12-10T10:00:00-08:00'), '261211020000');
  for (const value of ['$Format:%cI$', '', '2026-12-10', '2026-12-10T22:49:00', '2026-12-10T22:4900+08:00', 'not a date', null, undefined, 202612102249]) assert.equal(formatVersion(value), null);
});

test('commit time source order and placeholder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'udon-version-'));
  try {
    await mkdir(join(root, 'scripts'));
    const git = async () => '2026-12-10T05:00:00Z';
    const none = async () => null;
    await writeFile(join(root, 'scripts/commit-time.txt'), '$Format:%cI$\n');
    assert.deepEqual(await resolveCommitTime({ env: {}, root, git }), { time: '2026-12-10T05:00:00Z', source: 'git' });
    assert.deepEqual(await buildVersion({ env: {}, root, git: none }), { version: VERSION_PLACEHOLDER, source: 'none' });
    await writeFile(join(root, 'scripts/commit-time.txt'), '2026-12-10T22:49:07+08:00\n');
    assert.deepEqual(await buildVersion({ env: {}, root, git: none }), { version: '261210224907', source: 'export-subst' });
    assert.deepEqual(await buildVersion({ env: { UDON_BUILD_COMMIT_TIME: '2026-12-10T16:01:00Z' }, root, git }), { version: '261211000100', source: 'UDON_BUILD_COMMIT_TIME' });
    await assert.rejects(resolveCommitTime({ env: { UDON_BUILD_COMMIT_TIME: 'yesterday' }, root, git }), /UDON_BUILD_COMMIT_TIME/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
