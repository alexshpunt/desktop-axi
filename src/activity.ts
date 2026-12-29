import type { Data, Driver } from "./driver.ts";

export interface Place {
  pid: number;
  window_id: number;
  title: string;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface Mark {
  label: string;
  place?: Place;
  /** In pixels of the screen. */
  rect?: { x: number; y: number; width: number; height: number };
  point?: { x: number; y: number };
}

const ID = "agent_desktop_activity";

/**
 * Shows people on the desktop which agent works there and where it acts. The driver draws it.
 * An error here never stops an action.
 */
export class Activity {
  private generation = 0;
  private sequence = 0;
  private next = 0;
  private active = false;

  private readonly driver: Driver;
  private readonly label: string;

  constructor(driver: Driver, label: string) {
    this.driver = driver;
    this.label = label;
  }

  private send(message: Data): Promise<boolean> {
    return this.driver.call(ID, message).then(
      (reply) => !reply.error,
      () => false,
    );
  }

  async begin(): Promise<void> {
    if (this.active) return;
    this.active = true;
    const generation = ++this.generation;
    const { label } = this;
    this.sequence = 0;
    await this.send({ operation: "configure", label, panel: true, outline: true, point: true });
    await this.send({ operation: "begin", intent: "Working on the desktop", generation });
    const sequence = ++this.sequence;
    const name = label;
    await this.send({
      operation: "status_update",
      generation,
      sequence,
      name,
      pi_pid: process.pid,
    });
  }

  /** The driver process is new, so nothing is on the desktop now. */
  reset(): void {
    this.active = false;
  }

  async end(): Promise<void> {
    if (!this.active) return;
    this.active = false;
    await this.send({ operation: "end", outcome: "completed" });
  }

  /** Shows one action. The input does not wait for the drawing. */
  async mark({ label, place, rect, point }: Mark): Promise<(result: string) => void> {
    await this.begin();
    const id = ++this.next;
    const { generation } = this;
    const mark = {
      kind: "act",
      label: label.slice(0, 200),
      ...(place
        ? {
            window: {
              pid: place.pid,
              window_id: place.window_id,
              identity: `${place.pid}:${place.window_id}`,
            },
            window_name: place.title.slice(0, 80) || "window",
            window_rect: place.bounds,
          }
        : {}),
      ...(rect ? { rect } : {}),
      ...(point ? { point, ripple: true } : {}),
    };
    void this.send({ operation: "mark_start", generation, id, mark });
    return (result) => void this.send({ operation: "mark_end", generation, id, result });
  }
}
