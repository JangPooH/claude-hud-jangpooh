import type { HudConfig } from './config.js';
import type { GitStatus } from './git.js';
import type { NonstopInfo } from './nonstop.js';
import type { ClaudeMdFile, PluginInfo, RulesFileInfo } from './config-reader.js';
import type { ExtraUsageData } from './extra-usage.js';

export interface StdinData {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  version?: string;
  model?: {
    id?: string;
    display_name?: string;
  };
  cost?: {
    total_cost_usd?: number;
    total_duration_ms?: number;
    total_api_duration_ms?: number;
    total_lines_added?: number;
    total_lines_removed?: number;
  };
  context_window?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    context_window_size?: number;
    current_usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    } | null;
    // Native percentage fields (Claude Code v2.1.6+)
    used_percentage?: number | null;
    remaining_percentage?: number | null;
  };
  rate_limits?: {
    five_hour?: {
      used_percentage?: number | null;
      resets_at?: number | null;
    } | null;
    seven_day?: {
      used_percentage?: number | null;
      resets_at?: number | null;
    } | null;
  } | null;
}

export interface ToolEntry {
  id: string;
  name: string;
  target?: string;
  status: 'running' | 'completed' | 'error';
  startTime: Date;
  endTime?: Date;
}

export interface AgentEntry {
  id: string;
  type: string;
  model?: string;
  description?: string;
  status: 'running' | 'completed';
  startTime: Date;
  endTime?: Date;
}

export interface TodoItem {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface UsageData {
  fiveHour: number | null;  // 0-100 percentage, null if unavailable
  sevenDay: number | null;  // 0-100 percentage, null if unavailable
  fiveHourResetAt: Date | null;
  sevenDayResetAt: Date | null;
  extraCredit?: ExtraUsageData | null;  // Extra credit info when limit reached
}

export interface MemoryInfo {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
}

/** Check if usage limit is reached (either window at 100%) */
export function isLimitReached(data: UsageData): boolean {
  return data.fiveHour === 100 || data.sevenDay === 100;
}

export interface TurnCost {
  model?: string;
  messageId?: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;      // total (5m + 1h)
  cacheCreation5mTokens?: number;   // 5-minute cache write breakdown
  cacheCreation1hTokens?: number;   // 1-hour cache write breakdown
  cacheReadTokens: number;
  cost: number;
  userTurn?: number;
  userMessage?: string;
  tools?: string[];
  timestamp?: Date;                 // When this turn was generated
}

export interface TranscriptData {
  tools: ToolEntry[];
  agents: AgentEntry[];
  todos: TodoItem[];
  sessionStart?: Date;
  sessionName?: string;
  turnCosts: TurnCost[];
  sessionCost: number;
  userTurnCount: number;
  unknownPricingModels: string[];
  thinkingBudgetExhaustedAtTurn: number | null;
  cacheCreation5mTokens: number;
  cacheCreation1hTokens: number;
  lastCacheType: '5m' | '1h' | null;  // Most recent cache type created
  lastCache5mTime: Date | null;       // Last time 5m cache was created
  lastCache1hTime: Date | null;       // Last time 1h cache was created
}

export interface RenderContext {
  stdin: StdinData;
  transcript: TranscriptData;
  claudeMdCount: number;
  claudeMdFiles: ClaudeMdFile[];
  rulesCount: number;
  globalRulesCount: number;
  parentRulesCount: number;
  localRulesCount: number;
  rulesFiles: RulesFileInfo[];
  matchedRulesFiles: { name: string; scope: 'global' | 'parent' | 'local' }[];
  mcpCount: number;
  hooksCount: number;
  plugins: PluginInfo[];
  thinkingBudget: number | null;
  effort: string | null;
  sessionDuration: string;
  lastUpdateTime: Date;
  gitStatus: GitStatus | null;
  usageData: UsageData | null;
  memoryUsage: MemoryInfo | null;
  config: HudConfig;
  extraLabel: string | null;
  claudeCodeVersion?: string;
  nonstopInfo: NonstopInfo | null;
  isCollapsed?: boolean;
}
