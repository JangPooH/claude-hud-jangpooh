import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { getClaudeConfigDir, getHudPluginDir } from './claude-config-dir.js';

interface RegistryEntry {
  sessionId?: string;
  name?: string;
  nameSource?: string;
  updatedAt?: number;
}

interface RegistryCacheFile {
  sessionId: string;
  registryFile: string;
}

function getRegistryCachePath(sessionId: string, homeDir: string): string {
  const hash = createHash('sha256').update(sessionId).digest('hex');
  return path.join(getHudPluginDir(homeDir), 'session-registry-cache', `${hash}.json`);
}

function readEntry(filePath: string, sessionId: string): RegistryEntry | null {
  try {
    const entry = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RegistryEntry;
    return entry.sessionId === sessionId ? entry : null;
  } catch {
    return null;
  }
}

function readCachedEntry(sessionId: string, homeDir: string): RegistryEntry | null {
  try {
    const raw = fs.readFileSync(getRegistryCachePath(sessionId, homeDir), 'utf8');
    const cache = JSON.parse(raw) as RegistryCacheFile;
    return cache.sessionId === sessionId ? readEntry(cache.registryFile, sessionId) : null;
  } catch {
    return null;
  }
}

function scanEntry(sessionId: string, sessionsDir: string, homeDir: string): RegistryEntry | null {
  let best: { entry: RegistryEntry; filePath: string } | null = null;
  try {
    for (const file of fs.readdirSync(sessionsDir)) {
      if (!file.endsWith('.json')) continue;
      const filePath = path.join(sessionsDir, file);
      const entry = readEntry(filePath, sessionId);
      if (entry && (!best || (entry.updatedAt ?? 0) > (best.entry.updatedAt ?? 0))) {
        best = { entry, filePath };
      }
    }
  } catch {
    return null;
  }
  if (!best) return null;

  try {
    const cachePath = getRegistryCachePath(sessionId, homeDir);
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    const payload: RegistryCacheFile = { sessionId, registryFile: best.filePath };
    fs.writeFileSync(cachePath, JSON.stringify(payload), 'utf8');
  } catch {
    // Cache failures are non-fatal; next render rescans.
  }
  return best.entry;
}

export function readDerivedSessionName(sessionId: string | undefined, homeDir: string): string | undefined {
  if (!sessionId) return undefined;

  const sessionsDir = path.join(getClaudeConfigDir(homeDir), 'sessions');
  const entry = readCachedEntry(sessionId, homeDir) ?? scanEntry(sessionId, sessionsDir, homeDir);
  if (!entry || entry.nameSource !== 'derived') return undefined;
  return typeof entry.name === 'string' && entry.name ? entry.name : undefined;
}
