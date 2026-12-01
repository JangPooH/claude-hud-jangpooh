import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readDerivedSessionName } from '../dist/session-registry.js';

const SESSION_ID = '82d1933c-c3e7-419e-bdd2-8ce6363516e2';

async function withConfigDir(fn) {
  const home = await mkdtemp(path.join(tmpdir(), 'claude-hud-registry-'));
  const originalConfigDir = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(home, '.claude');
  const sessionsDir = path.join(home, '.claude', 'sessions');
  await mkdir(sessionsDir, { recursive: true });
  try {
    await fn(home, sessionsDir);
  } finally {
    if (originalConfigDir === undefined) {
      delete process.env.CLAUDE_CONFIG_DIR;
    } else {
      process.env.CLAUDE_CONFIG_DIR = originalConfigDir;
    }
    await rm(home, { recursive: true, force: true });
  }
}

function entry(overrides = {}) {
  return JSON.stringify({
    pid: 1,
    sessionId: SESSION_ID,
    name: 'config-loadout-d8',
    nameSource: 'derived',
    updatedAt: 100,
    ...overrides,
  });
}

test('readDerivedSessionName returns derived name for matching sessionId', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    await writeFile(path.join(sessionsDir, '1.json'), entry(), 'utf8');
    await writeFile(path.join(sessionsDir, '2.json'), entry({ sessionId: 'other', name: 'other-1' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), 'config-loadout-d8');
  });
});

test('readDerivedSessionName ignores names that are not derived', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    await writeFile(path.join(sessionsDir, '1.json'), entry({ nameSource: 'user', name: 'My Rename' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), undefined);
  });
});

test('readDerivedSessionName returns undefined when sessions dir or sessionId is missing', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    await rm(sessionsDir, { recursive: true, force: true });
    assert.equal(readDerivedSessionName(SESSION_ID, home), undefined);
    assert.equal(readDerivedSessionName(undefined, home), undefined);
  });
});

test('readDerivedSessionName ignores corrupt JSON and sessionId mismatch silently', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    await writeFile(path.join(sessionsDir, '1.json'), '{not json', 'utf8');
    await writeFile(path.join(sessionsDir, '2.json'), entry({ sessionId: 'other' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), undefined);
  });
});

test('readDerivedSessionName prefers most recently updated duplicate', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    await writeFile(path.join(sessionsDir, '1.json'), entry({ name: 'old-1', updatedAt: 100 }), 'utf8');
    await writeFile(path.join(sessionsDir, '2.json'), entry({ name: 'new-2', updatedAt: 200 }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), 'new-2');
  });
});

test('readDerivedSessionName caches file path, rereads name, rescans when stale', async () => {
  await withConfigDir(async (home, sessionsDir) => {
    const first = path.join(sessionsDir, '1.json');
    await writeFile(first, entry({ name: 'first-1' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), 'first-1');

    const cacheDir = path.join(home, '.claude', 'plugins', 'claude-hud', 'session-registry-cache');
    assert.equal((await readdir(cacheDir)).length, 1);

    await writeFile(first, entry({ name: 'renamed-2' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), 'renamed-2');

    await rm(first);
    await writeFile(path.join(sessionsDir, '9.json'), entry({ name: 'moved-9' }), 'utf8');
    assert.equal(readDerivedSessionName(SESSION_ID, home), 'moved-9');
  });
});
