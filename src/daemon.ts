import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { run, type Request } from "./commands.ts";
import { Desktop, type Memory, type Result } from "./desktop.ts";
import { CuaDriver, type DriverOptions } from "./driver.ts";
import { CommandError } from "./errors.ts";
import { addressOf, memoryFile, type Answer, type Call } from "./protocol.ts";

const IDLE_MS = 30 * 60_000;

interface Seat {
  desktop: Desktop;
  /** Actions of one agent on one desktop go one after the other. */
  queue: Promise<unknown>;
}

/** The background process of one agent. It keeps the driver, the names of windows and the references. */
export async function serve(owner: string, version: string): Promise<void> {
  const memories = new Map<string, Memory>();
  const seats = new Map<string, Seat>();
  const file = memoryFile(owner);
  const saved = JSON.parse(await readFile(file, "utf8").catch(() => "{}")) as Record<
    string,
    Memory
  >;
  let interop: string | undefined;
  let last = Date.now();
  let running = 0;

  const optionsFor = (machine: string | undefined): DriverOptions => ({
    ...(machine ? { machine } : {}),
    label: owner,
    interop: () => interop,
  });
  const seatOf = (machine: string | undefined): Seat => {
    const key = machine ?? "";
    let seat = seats.get(key);
    if (!seat) {
      const memory = saved[key] ?? { windows: 0, references: 0, names: {}, stopped: false };
      memories.set(key, memory);
      seat = {
        desktop: new Desktop(new CuaDriver(optionsFor(machine)), memory, owner),
        queue: Promise.resolve(),
      };
      seats.set(key, seat);
    }
    return seat;
  };
  const save = () => writeFile(file, JSON.stringify({ ...saved, ...Object.fromEntries(memories) }));

  /** Pictures of a window with their times. The caller makes the film. It has its own driver, so actions go on. */
  const record = async (request: Request): Promise<Result> => {
    const { machine } = request.options;
    const window = await inTurn(seatOf(machine), (desktop) =>
      desktop.window(request.args[0] ?? ""),
    );
    const seconds = Number(request.options.seconds ?? 5);
    const pause = 1000 / Number(request.options.fps ?? 8);
    const driver = new CuaDriver({ ...optionsFor(machine), silent: true });
    const folder = await mkdtemp(path.join(tmpdir(), "desktop-axi-record-"));
    const frames: { file: string; at: number }[] = [];
    try {
      let started = 0;
      for (;;) {
        const before = Date.now();
        const { pid, window_id } = window;
        const reply = await driver.call("get_window_state", {
          pid,
          window_id,
          include_accessibility_tree: false,
          display_only: true,
          max_image_dimension: 1280,
        });
        if (!reply.image) {
          if (frames.length) break;
          throw new CommandError(
            `Windows gave no picture of the window: ${reply.text.slice(0, 200)}`,
          );
        }
        started ||= before;
        const frame = path.join(folder, `${String(frames.length).padStart(5, "0")}.png`);
        await writeFile(frame, reply.image);
        frames.push({ file: frame, at: before - started });
        if (Date.now() - started >= seconds * 1000) break;
        await delay(Math.max(0, pause - (Date.now() - before)));
      }
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    } finally {
      await driver.close();
    }
    return { text: "", data: { folder, frames, window: window.name } };
  };

  const inTurn = <T>(seat: Seat, work: (desktop: Desktop) => Promise<T>): Promise<T> => {
    const result = seat.queue.then(() => work(seat.desktop));
    seat.queue = result.catch(() => undefined);
    return result;
  };

  const answer = async (call: Call): Promise<Answer> => {
    interop = call.interop ?? interop;
    const { request } = call;
    try {
      const { machine } = request.options;
      const result =
        request.command === "record"
          ? await record(request)
          : await inTurn(seatOf(machine), (desktop) => run(desktop, request));
      return {
        ok: true,
        text: result.text,
        data: result.data,
        ...(result.image ? { image: result.image.toString("base64") } : {}),
      };
    } catch (error) {
      const known = error instanceof CommandError;
      return {
        ok: false,
        text: error instanceof Error ? error.message : String(error),
        code: known ? error.code : "failed",
        ...(known && error.help ? { help: error.help } : {}),
      };
    } finally {
      await save().catch(() => undefined);
    }
  };

  const shutdown = async () => {
    server.close();
    await Promise.allSettled([...seats.values()].map((seat) => seat.desktop.end()));
    process.exit(0);
  };

  const serveSocket = (socket: Socket) => {
    socket.on("error", () => undefined);
    createInterface({ input: socket }).on("line", (line) => {
      const call = JSON.parse(line) as Call;
      if (call.version !== version) {
        socket.end(
          `${JSON.stringify({ ok: false, text: "", code: "outdated" } satisfies Answer)}\n`,
        );
        void shutdown();
        return;
      }
      running++;
      void answer(call).then((reply) => {
        running--;
        last = Date.now();
        socket.end(`${JSON.stringify(reply)}\n`);
      });
    });
  };

  const server = createServer(serveSocket);
  const address = addressOf(owner);
  if (process.platform !== "win32") {
    const taken = await new Promise<boolean>((resolve) => {
      const probe = connect(address, () => resolve(true)).on("error", () => resolve(false));
      probe.unref();
    });
    if (taken) process.exit(0);
    await rm(address, { force: true });
  }
  server.on("error", () => process.exit(0));
  server.listen(address);
  process.on("SIGTERM", () => void shutdown());
  setInterval(() => {
    if (running) return;
    if (Date.now() - last > IDLE_MS) void shutdown();
    else
      for (const seat of seats.values())
        void inTurn(seat, (desktop) => desktop.releaseIdle()).catch(() => undefined);
  }, 30_000);
}
