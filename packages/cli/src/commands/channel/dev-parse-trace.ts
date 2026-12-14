import fs from "node:fs";

import { parseClaudeLine } from "./adapters/claude.js";
import type { ParseResult } from "./adapters/types.js";

/**
 * Dev-only command: feed a recorded Claude stream-json trace into the
 * parser and print the resulting channel events as JSON lines.
 *
 * Not user-facing; used during adapter development to verify against
 * real-CLI fixtures (see research/probes/).
 */
export function parseTrace(file: string): void {
  const raw = fs.readFileSync(file, "utf-8");
  const lines = raw.split("\n");
  let lineNo = 0;

  for (const line of lines) {
    lineNo++;
    if (!line.trim()) continue;
    const result: ParseResult = parseClaudeLine(line);
    printResult(lineNo, result);
  }
}

function printResult(lineNo: number, result: ParseResult): void {
  for (const ev of result.events) {
    console.log(JSON.stringify({ line: lineNo, ...ev }));
  }
  if (result.side) {
    const { reply, resolved, ...persist } = result.side;
    if (Object.keys(persist).length > 0) {
      console.log(
        JSON.stringify({ line: lineNo, kind: "<side-effect>", ...persist }),
      );
    }
    if (reply && reply.length > 0) {
      for (const r of reply) {
        console.log(
          JSON.stringify({
            line: lineNo,
            kind: "<outbound>",
            text: r.trim(),
          }),
        );
      }
    }
    if (resolved && resolved.length > 0) {
      for (const r of resolved) {
        console.log(
          JSON.stringify({ line: lineNo, kind: "<rpc-resolved>", ...r }),
        );
      }
    }
  }
}
