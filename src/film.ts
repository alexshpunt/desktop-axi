import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { CommandError } from "./errors.ts";

/** Makes a film from pictures with their times, so it runs as fast as the window did. */
export async function film(
  frames: { file: string; at: number }[],
  target: string,
): Promise<string> {
  const lines = ["ffconcat version 1.0"];
  for (const [index, frame] of frames.entries()) {
    const next = frames[index + 1]?.at ?? frame.at + 100;
    lines.push(`file '${frame.file}'`, `duration ${((next - frame.at) / 1000).toFixed(3)}`);
  }
  const list = path.join(path.dirname(frames[0]!.file), "frames.txt");
  await writeFile(list, lines.join("\n"));
  await mkdir(path.dirname(target), { recursive: true });
  // Most players need this color format, and it needs even sides.
  const video = target.toLowerCase().endsWith(".gif")
    ? []
    : ["-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-pix_fmt", "yuv420p"];
  const args = [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-fps_mode",
    "vfr",
    ...video,
    target,
  ];
  try {
    await promisify(execFile)("ffmpeg", args);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new CommandError("record needs ffmpeg, and it is not in PATH.");
    throw new CommandError(
      `ffmpeg failed: ${(error as { stderr?: string }).stderr?.slice(0, 300) ?? String(error)}`,
    );
  }
  const last = frames.at(-1)!;
  return `${target}: ${frames.length} pictures in ${(last.at / 1000).toFixed(1)} s`;
}
