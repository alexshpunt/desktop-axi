import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { Request } from "./commands.ts";

/** One line of JSON to the background process. */
export interface Call {
  version: string;
  request: Request;
  interop?: string;
}

/** One line of JSON back. */
export interface Answer {
  ok: boolean;
  text: string;
  data?: Record<string, unknown>;
  image?: string;
  code?: string;
  help?: string;
}

/** Agents are told apart by the session that their program puts into the environment. */
export function ownerOf(env: NodeJS.ProcessEnv): string {
  const id =
    env.DESKTOP_AXI_SESSION ??
    env.HC_TERMINAL_ID ??
    env.CLAUDE_CODE_SESSION_ID ??
    env.CODEX_THREAD_ID ??
    env.TMUX_PANE ??
    env.WT_SESSION;
  return id ? `Agent ${id.replace(/[^\w.-]/g, "").slice(0, 20)}` : "Agent";
}

function folder(): string {
  const base =
    process.env.XDG_RUNTIME_DIR ?? path.join(tmpdir(), `desktop-axi-${userInfo().username}`);
  const own = path.join(base, "desktop-axi");
  mkdirSync(own, { recursive: true, mode: 0o700 });
  return own;
}

const idOf = (owner: string) => createHash("sha256").update(owner).digest("hex").slice(0, 12);

export function addressOf(owner: string): string {
  return process.platform === "win32"
    ? `\\\\.\\pipe\\desktop-axi-${userInfo().username}-${idOf(owner)}`
    : path.join(folder(), `${idOf(owner)}.sock`);
}

export const memoryFile = (owner: string) => path.join(folder(), `${idOf(owner)}.json`);
