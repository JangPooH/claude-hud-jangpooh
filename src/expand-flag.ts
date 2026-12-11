import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getHudPluginDir } from './claude-config-dir.js';

export function getExpandFlagPath(homeDir: string, sessionId: string): string {
  return join(getHudPluginDir(homeDir), 'expanded', sessionId);
}

export function isHudCollapsed(homeDir: string, sessionId: string | undefined): boolean {
  if (!sessionId) {
    return false;
  }
  try {
    return readFileSync(getExpandFlagPath(homeDir, sessionId), 'utf8').trim() !== '1';
  } catch {
    return true;
  }
}
