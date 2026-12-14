/**
 * One descriptor per mem platform. `sessions.ts` loops this table instead of
 * growing an if-chain / switch / special case per platform.
 */

import {
  claudeExtractDialogue,
  claudeListSessions,
  claudeSearch,
  collectClaudeTurnsAndEvents,
} from "./adapters/claude.js";
import type {
  DialogueTurn,
  MemFilter,
  MemSessionInfo,
  MemSourceKind,
  SearchHit,
  TaskPyEvent,
} from "./types.js";

export interface MemTurnsAndEvents {
  turns: DialogueTurn[];
  events: TaskPyEvent[];
}

export interface MemPlatformAdapter {
  list: (f: MemFilter) => MemSessionInfo[];
  extract: (s: MemSessionInfo) => DialogueTurn[];
  search: (s: MemSessionInfo, kw: string) => SearchHit;
  collect: (s: MemSessionInfo) => MemTurnsAndEvents;
}

export const MEM_PLATFORMS: Record<MemSourceKind, MemPlatformAdapter> = {
  claude: {
    list: (f) => claudeListSessions(f),
    extract: (s) => claudeExtractDialogue(s),
    search: (s, kw) => claudeSearch(s, kw),
    collect: (s) => collectClaudeTurnsAndEvents(s),
  },
};
