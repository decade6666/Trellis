/**
 * Session orchestration: source fan-out, platform dispatch, session lookup,
 * phase slicing, and the public `listMemSessions`, `searchMemSessions`, and
 * `extractMemDialogue` entry points.
 */

import { MEM_PLATFORMS } from "./platforms.js";
import { buildBrainstormWindows } from "./phase.js";
import { relevanceScore } from "./search.js";
import {
  MEM_SOURCE_KINDS,
  type DialogueTurn,
  type ExtractMemDialogueOptions,
  type ListMemSessionsOptions,
  type MemDialogueGroup,
  type MemExtractResult,
  type MemFilter,
  type MemPhase,
  type MemSearchMatch,
  type MemSearchResult,
  type MemSessionInfo,
  type MemSourceKind,
  type MemWarning,
  type SearchHit,
  type SearchMemSessionsOptions,
  type TaskPyEvent,
} from "./types.js";

/** Internal wide limit — `limit` only caps display; search recall and session
 * lookup must scan everything. */
export const WIDE_LIMIT = 1_000_000;

/** Thrown by `readMemContext` / `extractMemDialogue` when the requested
 * session id cannot be resolved. */
export class MemSessionNotFoundError extends Error {
  readonly sessionId: string;
  readonly warnings: MemWarning[];
  constructor(sessionId: string, warnings: MemWarning[] = []) {
    super(`mem session not found: ${sessionId}`);
    this.name = "MemSessionNotFoundError";
    this.sessionId = sessionId;
    this.warnings = warnings;
  }
}

/** Fill platform / limit defaults so internal helpers see a complete filter. */
export function resolveFilter(filter?: MemFilter): MemFilter {
  return {
    platform: filter?.platform ?? "all",
    since: filter?.since,
    until: filter?.until,
    cwd: filter?.cwd,
    limit: filter?.limit ?? 50,
  };
}

function inPlatformScope(f: MemFilter, kind: MemSourceKind): boolean {
  return f.platform === "all" || f.platform === kind;
}

/** Fan out to every in-scope platform, merge by recency, cap at `f.limit`. */
export function listAll(f: MemFilter): MemSessionInfo[] {
  const all: MemSessionInfo[] = [];
  for (const kind of MEM_SOURCE_KINDS) {
    if (!inPlatformScope(f, kind)) continue;
    all.push(...MEM_PLATFORMS[kind].list(f));
  }
  all.sort((a, b) =>
    (b.updated ?? b.created ?? "").localeCompare(a.updated ?? a.created ?? ""),
  );
  return all.slice(0, f.limit);
}

function extractDialogue(s: MemSessionInfo): DialogueTurn[] {
  return MEM_PLATFORMS[s.platform].extract(s);
}

function searchSession(s: MemSessionInfo, kw: string): SearchHit {
  return MEM_PLATFORMS[s.platform].search(s, kw);
}

function collectTurnsAndEvents(s: MemSessionInfo): {
  turns: DialogueTurn[];
  events: TaskPyEvent[];
} {
  return MEM_PLATFORMS[s.platform].collect(s);
}

/** Resolve a session by exact id or id prefix, scanning every project. */
export function findSessionById(
  id: string,
  f: MemFilter,
): MemSessionInfo | undefined {
  const wide: MemFilter = { ...f, cwd: undefined, limit: WIDE_LIMIT };
  const all = listAll(wide);
  return all.find((s) => s.id === id) ?? all.find((s) => s.id.startsWith(id));
}

interface PhaseSlice {
  groups: MemDialogueGroup[];
  windows: MemExtractResult["windows"];
  totalTurns: number;
  warnings: MemWarning[];
}

/** Slice cleaned dialogue by phase. */
function sliceMemPhase(
  s: MemSessionInfo,
  phase: MemPhase,
  warnings: MemWarning[] = [],
): PhaseSlice {
  if (phase === "all") {
    const turns = extractDialogue(s);
    return {
      groups: [{ label: null, turns }],
      windows: [],
      totalTurns: turns.length,
      warnings,
    };
  }

  const { turns, events } = collectTurnsAndEvents(s);
  const windows = buildBrainstormWindows(events, turns.length);

  if (phase === "brainstorm") {
    if (windows.length === 0) {
      warnings.push({
        code: "no-brainstorm-boundary",
        message: `no task.py create/start boundary found in session — returning full dialogue.`,
      });
      return {
        groups: [{ label: null, turns }],
        windows: [],
        totalTurns: turns.length,
        warnings,
      };
    }
    const groups = windows.map((w) => ({
      label: w.label,
      turns: turns.slice(w.startTurn, w.endTurn),
    }));
    return { groups, windows, totalTurns: turns.length, warnings };
  }

  // phase === "implement": all turns NOT inside any brainstorm window.
  if (windows.length === 0) {
    warnings.push({
      code: "no-brainstorm-boundary",
      message: `no task.py create/start boundary found in session — implement phase is empty.`,
    });
    return {
      groups: [{ label: null, turns: [] }],
      windows: [],
      totalTurns: turns.length,
      warnings,
    };
  }
  const covered = new Set<number>();
  for (const w of windows) {
    for (let i = w.startTurn; i < w.endTurn; i++) covered.add(i);
  }
  const implementTurns: DialogueTurn[] = [];
  for (let i = 0; i < turns.length; i++) {
    if (!covered.has(i)) {
      const t = turns[i];
      if (t) implementTurns.push(t);
    }
  }
  return {
    groups: [{ label: null, turns: implementTurns }],
    windows,
    totalTurns: turns.length,
    warnings,
  };
}

// ---------- public API ----------

/** List session metadata across every mem platform, sorted by recency and
 * capped at the filter's `limit` (default 50). */
export function listMemSessions(
  options?: ListMemSessionsOptions,
): MemSessionInfo[] {
  const warnings: MemWarning[] = [];
  const sessions = listAll(resolveFilter(options?.filter));
  for (const warning of warnings) options?.onWarning?.(warning);
  return sessions;
}

/** Multi-token AND grep over cleaned dialogue across all matching sessions,
 * ranked by weighted-density relevance. `matches` is capped at the filter's
 * `limit`; `totalMatches` is the full match count. */
export function searchMemSessions(
  options: SearchMemSessionsOptions,
): MemSearchResult {
  const f = resolveFilter(options.filter);
  const kw = options.keyword;
  const warnings: MemWarning[] = [];

  const candidates = listAll({ ...f, limit: WIDE_LIMIT });

  const matches: MemSearchMatch[] = [];
  for (const s of candidates) {
    const hit = searchSession(s, kw);
    if (hit.count === 0) continue;
    matches.push({
      session: s,
      hit,
      score: relevanceScore(hit),
    });
  }
  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.hit.count !== a.hit.count) return b.hit.count - a.hit.count;
    return (b.session.updated ?? b.session.created ?? "").localeCompare(
      a.session.updated ?? a.session.created ?? "",
    );
  });

  return {
    matches: matches.slice(0, f.limit),
    totalMatches: matches.length,
    warnings,
  };
}

/** Dump cleaned dialogue for one session, optionally sliced by brainstorm
 * phase and filtered by a multi-token AND `grep`. */
export function extractMemDialogue(
  options: ExtractMemDialogueOptions,
): MemExtractResult {
  const f = resolveFilter(options.filter);
  const phase: MemPhase = options.phase ?? "all";
  const warnings: MemWarning[] = [];
  const s = findSessionById(options.sessionId, f);
  if (!s) throw new MemSessionNotFoundError(options.sessionId, warnings);

  const slice = sliceMemPhase(s, phase, warnings);
  const grepLc =
    typeof options.grep === "string" ? options.grep.toLowerCase() : undefined;
  const filterTurns = (turns: DialogueTurn[]): DialogueTurn[] =>
    grepLc ? turns.filter((t) => t.text.toLowerCase().includes(grepLc)) : turns;

  const groups = slice.groups.map((g) => ({
    label: g.label,
    turns: filterTurns(g.turns),
  }));
  const flat = groups.flatMap((g) => g.turns);

  return {
    session: s,
    phase,
    windows: slice.windows,
    totalTurns: slice.totalTurns,
    groups,
    turns: flat,
    warnings: slice.warnings,
  };
}

// Re-export needed by the context orchestrator.
export { extractDialogue };
