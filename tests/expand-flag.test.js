import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { getExpandFlagPath, isHudCollapsed } from '../dist/expand-flag.js';

async function withHome(fn) {
  const home = await mkdtemp(path.join(tmpdir(), 'claude-hud-flag-'));
  const originalConfigDir = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  try {
    await fn(home);
  } finally {
    if (originalConfigDir === undefined) {
      delete process.env.CLAUDE_CONFIG_DIR;
    } else {
      process.env.CLAUDE_CONFIG_DIR = originalConfigDir;
    }
    await rm(home, { recursive: true, force: true });
  }
}

test('isHudCollapsed is true without a flag file', async () => {
  await withHome(home => {
    assert.equal(isHudCollapsed(home, 'session-1'), true);
  });
});

test('isHudCollapsed is false only when the flag file holds 1', async () => {
  await withHome(async home => {
    const flagPath = getExpandFlagPath(home, 'session-1');
    await mkdir(path.dirname(flagPath), { recursive: true });

    await writeFile(flagPath, '1\n');
    assert.equal(isHudCollapsed(home, 'session-1'), false);

    await writeFile(flagPath, '0');
    assert.equal(isHudCollapsed(home, 'session-1'), true);
  });
});

test('isHudCollapsed is false when the session id is missing', async () => {
  await withHome(home => {
    assert.equal(isHudCollapsed(home, undefined), false);
  });
});
