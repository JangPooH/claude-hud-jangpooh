import type { HudElement } from '../config.js';
import { DEFAULT_ELEMENT_ORDER } from '../config.js';
import type { RenderContext } from '../types.js';
import { isLimitReached } from '../types.js';
import { renderSessionLine } from './session-line.js';
import { renderToolsLine } from './tools-line.js';
import { renderTurnCounterLine } from './turn-counter-line.js';
import { renderAgentsLine } from './agents-line.js';
import { renderTodosLine } from './todos-line.js';
import {
  renderIdentityLine,
  renderProjectLine,
  renderEnvironmentLine,
  renderUsageLine,
  renderMemoryLine,
  renderCostLine,
} from './lines/index.js';
import { dim, warning, RESET } from './colors.js';
import { getUpdateScriptPath } from '../pricing.js';

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_PATTERN = /^\x1b\[[0-9;]*m/;
const ANSI_ESCAPE_GLOBAL = /\x1b\[[0-9;]*m/g;
const GRAPHEME_SEGMENTER = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function stripAnsi(str: string): string {
  return str.replace(ANSI_ESCAPE_GLOBAL, '');
}

function getTerminalWidth(): number | null {
  const stdoutColumns = process.stdout?.columns;
  if (typeof stdoutColumns === 'number' && Number.isFinite(stdoutColumns) && stdoutColumns > 0) {
    return Math.floor(stdoutColumns);
  }

  // When running as a statusline subprocess, stdout is piped but stderr is
  // still connected to the real terminal — use it to get the actual width.
  const stderrColumns = process.stderr?.columns;
  if (typeof stderrColumns === 'number' && Number.isFinite(stderrColumns) && stderrColumns > 0) {
    return Math.floor(stderrColumns);
  }

  const envColumns = Number.parseInt(process.env.COLUMNS ?? '', 10);
  if (Number.isFinite(envColumns) && envColumns > 0) {
    return envColumns;
  }

  return null;
}

function splitAnsiTokens(str: string): Array<{ type: 'ansi' | 'text'; value: string }> {
  const tokens: Array<{ type: 'ansi' | 'text'; value: string }> = [];
  let i = 0;

  while (i < str.length) {
    const ansiMatch = ANSI_ESCAPE_PATTERN.exec(str.slice(i));
    if (ansiMatch) {
      tokens.push({ type: 'ansi', value: ansiMatch[0] });
      i += ansiMatch[0].length;
      continue;
    }

    let j = i;
    while (j < str.length) {
      const nextAnsi = ANSI_ESCAPE_PATTERN.exec(str.slice(j));
      if (nextAnsi) {
        break;
      }
      j += 1;
    }
    tokens.push({ type: 'text', value: str.slice(i, j) });
    i = j;
  }

  return tokens;
}

function segmentGraphemes(text: string): string[] {
  if (!text) {
    return [];
  }
  if (!GRAPHEME_SEGMENTER) {
    return Array.from(text);
  }
  return Array.from(GRAPHEME_SEGMENTER.segment(text), segment => segment.segment);
}

function isWideCodePoint(codePoint: number): boolean {
  return codePoint >= 0x1100 && (
    codePoint <= 0x115F || // Hangul Jamo
    codePoint === 0x2329 ||
    codePoint === 0x232A ||
    (codePoint >= 0x2E80 && codePoint <= 0xA4CF && codePoint !== 0x303F) ||
    (codePoint >= 0xAC00 && codePoint <= 0xD7A3) ||
    (codePoint >= 0xF900 && codePoint <= 0xFAFF) ||
    (codePoint >= 0xFE10 && codePoint <= 0xFE19) ||
    (codePoint >= 0xFE30 && codePoint <= 0xFE6F) ||
    (codePoint >= 0xFF00 && codePoint <= 0xFF60) ||
    (codePoint >= 0xFFE0 && codePoint <= 0xFFE6) ||
    (codePoint >= 0x1F300 && codePoint <= 0x1FAFF) ||
    (codePoint >= 0x20000 && codePoint <= 0x3FFFD)
  );
}

function graphemeWidth(grapheme: string): number {
  if (!grapheme || /^\p{Control}$/u.test(grapheme)) {
    return 0;
  }

  // Emoji glyphs and ZWJ sequences generally render as double-width.
  if (/\p{Extended_Pictographic}/u.test(grapheme)) {
    return 2;
  }

  let hasVisibleBase = false;
  let width = 0;
  for (const char of Array.from(grapheme)) {
    if (/^\p{Mark}$/u.test(char) || char === '\u200D' || char === '\uFE0F') {
      continue;
    }
    hasVisibleBase = true;
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined && isWideCodePoint(codePoint)) {
      width = Math.max(width, 2);
    } else {
      width = Math.max(width, 1);
    }
  }

  return hasVisibleBase ? width : 0;
}

function visualLength(str: string): number {
  let width = 0;
  for (const token of splitAnsiTokens(str)) {
    if (token.type === 'ansi') {
      continue;
    }
    for (const grapheme of segmentGraphemes(token.value)) {
      width += graphemeWidth(grapheme);
    }
  }
  return width;
}

function sliceVisible(str: string, maxVisible: number): string {
  if (maxVisible <= 0) {
    return '';
  }

  let result = '';
  let visibleWidth = 0;
  let done = false;
  let i = 0;

  while (i < str.length && !done) {
    const ansiMatch = ANSI_ESCAPE_PATTERN.exec(str.slice(i));
    if (ansiMatch) {
      result += ansiMatch[0];
      i += ansiMatch[0].length;
      continue;
    }

    let j = i;
    while (j < str.length) {
      const nextAnsi = ANSI_ESCAPE_PATTERN.exec(str.slice(j));
      if (nextAnsi) {
        break;
      }
      j += 1;
    }

    const plainChunk = str.slice(i, j);
    for (const grapheme of segmentGraphemes(plainChunk)) {
      const graphemeCellWidth = graphemeWidth(grapheme);
      if (visibleWidth + graphemeCellWidth > maxVisible) {
        done = true;
        break;
      }
      result += grapheme;
      visibleWidth += graphemeCellWidth;
    }

    i = j;
  }

  return result;
}

function truncateToWidth(str: string, maxWidth: number): string {
  if (maxWidth <= 0 || visualLength(str) <= maxWidth) {
    return str;
  }

  const suffix = maxWidth >= 3 ? '...' : '.'.repeat(maxWidth);
  const keep = Math.max(0, maxWidth - suffix.length);
  return `${sliceVisible(str, keep)}${suffix}${RESET}`;
}

function splitLineBySeparators(line: string): { segments: string[]; separators: string[] } {
  const segments: string[] = [];
  const separators: string[] = [];
  let currentStart = 0;
  let i = 0;

  while (i < line.length) {
    const ansiMatch = ANSI_ESCAPE_PATTERN.exec(line.slice(i));
    if (ansiMatch) {
      i += ansiMatch[0].length;
      continue;
    }

    const separator = line.startsWith(' | ', i)
      ? ' | '
      : (line.startsWith(' │ ', i) ? ' │ ' : null);

    if (separator) {
      segments.push(line.slice(currentStart, i));
      separators.push(separator);
      i += separator.length;
      currentStart = i;
      continue;
    }

    i += 1;
  }

  segments.push(line.slice(currentStart));
  return { segments, separators };
}

function splitWrapParts(line: string): Array<{ separator: string; segment: string }> {
  const { segments, separators } = splitLineBySeparators(line);
  if (segments.length === 0) {
    return [];
  }

  let parts: Array<{ separator: string; segment: string }> = [{
    separator: '',
    segment: segments[0],
  }];
  for (let segmentIndex = 1; segmentIndex < segments.length; segmentIndex += 1) {
    parts.push({
      separator: separators[segmentIndex - 1] ?? ' | ',
      segment: segments[segmentIndex],
    });
  }

  // Keep the leading [model | provider] block together.
  // This avoids splitting inside the model badge while still splitting
  // separators elsewhere in the line.
  const firstVisible = stripAnsi(parts[0].segment).trimStart();
  const firstHasOpeningBracket = firstVisible.startsWith('[');
  const firstHasClosingBracket = stripAnsi(parts[0].segment).includes(']');
  if (firstHasOpeningBracket && !firstHasClosingBracket && parts.length > 1) {
    let mergedSegment = parts[0].segment;
    let consumeIndex = 1;
    while (consumeIndex < parts.length) {
      const nextPart = parts[consumeIndex];
      mergedSegment += `${nextPart.separator}${nextPart.segment}`;
      consumeIndex += 1;
      if (stripAnsi(nextPart.segment).includes(']')) {
        break;
      }
    }
    parts = [
      { separator: '', segment: mergedSegment },
      ...parts.slice(consumeIndex),
    ];
  }

  return parts;
}

function wrapLineToWidth(line: string, maxWidth: number): string[] {
  if (maxWidth <= 0 || visualLength(line) <= maxWidth) {
    return [line];
  }

  const parts = splitWrapParts(line);
  if (parts.length <= 1) {
    return [line];
  }

  const wrapped: string[] = [];
  let current = parts[0].segment;

  for (const part of parts.slice(1)) {
    const candidate = `${current}${part.separator}${part.segment}`;
    if (visualLength(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }

    wrapped.push(current);
    current = part.segment;
  }

  if (current) {
    wrapped.push(current);
  }

  return wrapped;
}

function makeSeparator(length: number): string {
  return dim('─'.repeat(Math.max(length, 1)));
}

const COLLAPSED_LINE_COUNT = 2;

const ACTIVITY_ELEMENTS = new Set<HudElement>(['turnCounter', 'tools', 'agents', 'todos']);

function collectActivityLines(ctx: RenderContext): string[] {
  const activityLines: string[] = [];
  const display = ctx.config?.display;

  if (display?.showTools !== false) {
    const toolsLine = renderToolsLine(ctx);
    if (toolsLine) {
      activityLines.push(toolsLine);
    }
  }

  if (display?.showAgents !== false) {
    const agentsLine = renderAgentsLine(ctx);
    if (agentsLine) {
      activityLines.push(agentsLine);
    }
  }

  if (display?.showTodos !== false) {
    const todosLine = renderTodosLine(ctx);
    if (todosLine) {
      activityLines.push(todosLine);
    }
  }

  return activityLines;
}

function renderElementLine(ctx: RenderContext, element: HudElement): string | null {
  const display = ctx.config?.display;

  switch (element) {
    case 'project':
      return renderProjectLine(ctx);
    case 'context':
      return renderIdentityLine(ctx);
    case 'usage':
      return renderUsageLine(ctx);
    case 'memory':
      return renderMemoryLine(ctx);
    case 'cost':
      return renderCostLine(ctx);
    case 'environment':
      return renderEnvironmentLine(ctx);
    case 'turnCounter':
      return renderTurnCounterLine(ctx);
    case 'tools':
      return display?.showTools === false ? null : renderToolsLine(ctx);
    case 'agents':
      return display?.showAgents === false ? null : renderAgentsLine(ctx);
    case 'todos':
      return display?.showTodos === false ? null : renderTodosLine(ctx);
  }
}

function renderCompact(ctx: RenderContext): string[] {
  const lines: string[] = [];

  const sessionLine = renderSessionLine(ctx);
  if (sessionLine) {
    lines.push(sessionLine);
  }

  return lines;
}

function renderExpanded(ctx: RenderContext): Array<{ line: string; isActivity: boolean }> {
  const elementOrder = ctx.config?.elementOrder ?? DEFAULT_ELEMENT_ORDER;
  const seen = new Set<HudElement>();
  const lines: Array<{ line: string; isActivity: boolean }> = [];

  for (let index = 0; index < elementOrder.length; index += 1) {
    const element = elementOrder[index];
    if (seen.has(element)) {
      continue;
    }

    const nextElement = elementOrder[index + 1];
    if (
      (element === 'context' && nextElement === 'usage' && !seen.has('usage'))
      || (element === 'usage' && nextElement === 'context' && !seen.has('context'))
    ) {
      seen.add(element);
      seen.add(nextElement);

      const firstLine = renderElementLine(ctx, element);
      const secondLine = renderElementLine(ctx, nextElement);

      if (firstLine && secondLine) {
        lines.push({ line: `${firstLine} │ ${secondLine}`, isActivity: false });
      } else if (firstLine) {
        lines.push({ line: firstLine, isActivity: false });
      } else if (secondLine) {
        lines.push({ line: secondLine, isActivity: false });
      }

      continue;
    }

    if (
      (element === 'turnCounter' && nextElement === 'tools' && !seen.has('tools'))
      || (element === 'tools' && nextElement === 'turnCounter' && !seen.has('turnCounter'))
    ) {
      seen.add(element);
      seen.add(nextElement);

      const firstLine = renderElementLine(ctx, element);
      const secondLine = renderElementLine(ctx, nextElement);

      if (firstLine && secondLine) {
        lines.push({ line: `${firstLine} | ${secondLine}`, isActivity: true });
      } else if (firstLine) {
        lines.push({ line: firstLine, isActivity: true });
      } else if (secondLine) {
        lines.push({ line: secondLine, isActivity: true });
      }

      continue;
    }

    seen.add(element);

    const line = renderElementLine(ctx, element);
    if (!line) {
      continue;
    }

    lines.push({
      line,
      isActivity: ACTIVITY_ELEMENTS.has(element),
    });
  }

  return lines;
}

export function render(ctx: RenderContext): void {
  const lineLayout = ctx.config?.lineLayout ?? 'expanded';
  const showSeparators = ctx.config?.showSeparators ?? false;
  const terminalWidth = getTerminalWidth();

  let lines: string[];

  if (lineLayout === 'expanded') {
    const allLines = renderExpanded(ctx);
    const renderedLines = ctx.isCollapsed ? allLines.slice(0, COLLAPSED_LINE_COUNT) : allLines;
    lines = renderedLines.map(({ line }) => line);

    if (showSeparators) {
      const firstActivityIndex = renderedLines.findIndex(({ isActivity }) => isActivity);
      if (firstActivityIndex > 0) {
        const separatorBaseWidth = Math.max(
          ...renderedLines
            .slice(0, firstActivityIndex)
            .map(({ line }) => visualLength(line)),
          20
        );
        const separatorWidth = terminalWidth
          ? Math.min(separatorBaseWidth, terminalWidth)
          : separatorBaseWidth;
        lines.splice(firstActivityIndex, 0, makeSeparator(separatorWidth));
      }
    }
  } else {
    const headerLines = renderCompact(ctx);
    const activityLines = collectActivityLines(ctx);
    lines = [...headerLines];

    if (showSeparators && activityLines.length > 0) {
      const maxWidth = Math.max(...headerLines.map(visualLength), 20);
      const separatorWidth = terminalWidth ? Math.min(maxWidth, terminalWidth) : maxWidth;
      lines.push(makeSeparator(separatorWidth));
    }

    lines.push(...activityLines);
  }

  const unknownModels = ctx.transcript.unknownPricingModels;
  if (unknownModels?.length) {
    const modelList = unknownModels.join(', ');
    lines.unshift(warning(`⚠ Unknown pricing: ${modelList} — execute claude req: claude-hud 플러그인에서 pricing.json에 ${modelList}를 추가하고, pricing.json에 있는 모든 model의 pricing table을 최신 정보로 업데이트`));
  }

  if (ctx.transcript.thinkingBudgetExhaustedAtTurn !== null) {
    lines.unshift(warning(`⚠ Thinking budget exhausted — 마지막 응답이 thinking token budget을 모두 소진해 실제 응답을 생성하지 못했습니다. /settings에서 thinking budget을 늘리거나 thinking을 비활성화하세요.`));
  }

  if (ctx.usageData && isLimitReached(ctx.usageData)) {
    const reached5h = ctx.usageData.fiveHour === 100;
    const reached7d = ctx.usageData.sevenDay === 100;
    const limitType = reached5h && reached7d ? '5h+7d' : (reached5h ? '5h' : '7d');
    if (ctx.usageData.extraCredit) {
      lines.unshift(warning(`⚠ Limit reached (${limitType}) — extra credit 소모 중`));
    } else {
      lines.unshift(warning(`⚠ Limit reached (${limitType})`));
    }
  }

  // Calculate cache tokens from last 1 hour for each type
  const oneHourMs = 60 * 60 * 1000;
  let cache5m = 0;
  let cache1h = 0;

  if (ctx.transcript.lastCache5mTime) {
    const timeSince5m = Date.now() - ctx.transcript.lastCache5mTime.getTime();
    if (timeSince5m <= oneHourMs) {
      // Include all 5m cache created in the last hour from lastCache5mTime
      cache5m = ctx.transcript.turnCosts.reduce((sum, turn) => {
        if (!turn.cacheCreation5mTokens) return sum;
        if (!turn.timestamp || !(turn.timestamp instanceof Date)) return sum + turn.cacheCreation5mTokens;
        const timeSinceTurn = ctx.transcript.lastCache5mTime!.getTime() - turn.timestamp.getTime();
        return timeSinceTurn >= 0 && timeSinceTurn <= oneHourMs ? sum + turn.cacheCreation5mTokens : sum;
      }, 0);
    }
  }

  if (ctx.transcript.lastCache1hTime) {
    const timeSince1h = Date.now() - ctx.transcript.lastCache1hTime.getTime();
    if (timeSince1h <= oneHourMs) {
      // Include all 1h cache created in the last hour from lastCache1hTime
      cache1h = ctx.transcript.turnCosts.reduce((sum, turn) => {
        if (!turn.cacheCreation1hTokens) return sum;
        if (!turn.timestamp || !(turn.timestamp instanceof Date)) return sum + turn.cacheCreation1hTokens;
        const timeSinceTurn = ctx.transcript.lastCache1hTime!.getTime() - turn.timestamp.getTime();
        return timeSinceTurn >= 0 && timeSinceTurn <= oneHourMs ? sum + turn.cacheCreation1hTokens : sum;
      }, 0);
    }
  }

  if (cache5m > 0) {
    const fmt = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
    const mark5m = ctx.transcript.lastCacheType === '5m' ? '✓' : '';
    const mark1h = ctx.transcript.lastCacheType === '1h' ? '✓' : '';
    const detail = `5m: ${fmt(cache5m)} ${mark5m} / 1h: ${fmt(cache1h)} ${mark1h}`;
    lines.unshift(warning(`⚠ 5m cache 감지 (${detail})`));
  }

  const physicalLines = lines.flatMap(line => line.split('\n'));
  const visibleLines = terminalWidth
    ? physicalLines.flatMap(line => wrapLineToWidth(line, terminalWidth))
    : physicalLines;

  for (const line of visibleLines) {
    const outputLine = `${RESET}${line}`;
    console.log(outputLine);
  }
}
