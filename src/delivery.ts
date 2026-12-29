import type { Data, Driver, Reply } from "./driver.ts";
import { CommandError } from "./errors.ts";

/** One way to send an action. The ways are ordered: the first ones do not disturb a person at the computer. */
export interface Way {
  tool: string;
  args: Data;
  /** The person sees this way: the window comes to the front, and a click uses the real pointer. */
  real?: boolean;
}

export interface Delivery {
  way: Way;
  reply: Reply;
  /** False when Windows only took the message, and the program can ignore it. */
  confirmed: boolean;
  /** An error came after input could have been sent. */
  uncertain: boolean;
}

/** These codes mean that nothing was sent. */
const REFUSED = new Set([
  "invalid_action_target",
  "invalid_arguments",
  "stale_element_token",
  "conflicting_element_target",
  "background_unavailable",
  "background_occluded",
  "background_uipi_blocked",
  "semantic_pattern_unsupported",
  "input_busy",
  "window_claimed",
  "human_stop",
  "pointer_target_occluded",
]);

/** Only here another way can help. */
const NEXT_WAY = new Set([
  "background_unavailable",
  "background_occluded",
  "semantic_pattern_unsupported",
]);

export function codeOf(reply: Reply): string | undefined {
  const refusal = reply.data.refusal as Data | undefined;
  const code = reply.data.code ?? refusal?.code;
  if (typeof code === "string") return code;
  return /\b(human_stop|window_claimed|input_busy|stale_element_token|background_unavailable|pointer_target_occluded)\b/.exec(
    reply.text,
  )?.[1];
}

export function isRefusal(reply: Reply): boolean {
  const { status, effect } = reply.data;
  return status === "refused" || effect === "refused" || REFUSED.has(codeOf(reply) ?? "");
}

/** The reason of the driver, without its advice for callers of its own interface. */
export function reasonOf(reply: Reply): string {
  const { message } = reply.data;
  const text = typeof message === "string" ? message : reply.text;
  const line = text.replace(/^[✅❌⚠️\s]+/u, "").split("\n")[0] ?? "";
  return line.slice(0, 300) || codeOf(reply) || "The driver gave no reason.";
}

function refusalError(reply: Reply): CommandError {
  const code = codeOf(reply);
  if (code === "window_claimed")
    return new CommandError(
      `Another agent uses this window: ${reasonOf(reply)}`,
      "Use a different window, or wait until that agent is done.",
      code,
    );
  if (code === "input_busy")
    return new CommandError("Another agent sends input now. Nothing was sent.", "Try again.", code);
  if (code === "pointer_target_occluded")
    return new CommandError(
      `Another window covers this place. Nothing was sent. ${reasonOf(reply)}`,
      undefined,
      code,
    );
  return new CommandError(`Nothing was sent: ${reasonOf(reply)}`, undefined, code ?? "refused");
}

/**
 * Sends an action once. The next way comes only after a refusal that sent nothing, so a click never happens twice.
 */
export async function deliver(driver: Driver, ways: Way[]): Promise<Delivery> {
  for (const [index, way] of ways.entries()) {
    const reply = await driver.call(way.tool, way.args);
    if (isRefusal(reply)) {
      if (index < ways.length - 1 && NEXT_WAY.has(codeOf(reply) ?? "")) continue;
      throw refusalError(reply);
    }
    const { status, effect, route } = reply.data;
    const uncertain =
      reply.error || [status, effect].some((value) => value === "unknown" || value === "partial");
    const accessibility = way.tool === "semantic_action" || way.args.uia_only === true;
    const confirmed =
      !uncertain &&
      effect !== "suspected_noop" &&
      (way.real === true || accessibility || route === "accessibility" || effect === "confirmed");
    return { way, reply, confirmed, uncertain };
  }
  throw new CommandError("No way to send this action.");
}
