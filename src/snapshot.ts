import type { Data } from "./driver.ts";

/** One element as the driver reads it from Windows. */
export interface Element {
  element_index: number;
  element_token: string;
  parent_index?: number | null;
  role?: string;
  label?: string;
  name?: string;
  automation_id?: string;
  help_text?: string;
  value?: string;
  actions?: string[];
  actionable?: boolean;
  enabled?: boolean;
  focused?: boolean;
  selected?: boolean;
  offscreen?: boolean;
  is_password?: boolean;
  checked?: string;
  expanded?: boolean | string;
  frame?: { x: number; y: number; w: number; h: number };
}

const ROLES: Record<string, string> = {
  edit: "textbox",
  hyperlink: "link",
  text: "text",
  radiobutton: "radio",
  checkbox: "checkbox",
  tabitem: "tab",
  treeitem: "treeitem",
  listitem: "listitem",
  dataitem: "row",
};

export const roleOf = (element: Element) => {
  const role = (element.role ?? "element").toLowerCase();
  return ROLES[role] ?? role;
};

export const nameOf = (element: Element) =>
  (element.name || element.label || element.help_text || "").replace(/\s+/g, " ").trim();

const clip = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text;

/** What stays the same when Windows builds the tree again. */
function keyOf(element: Element, byIndex: Map<number, Element>): string {
  const parts: string[] = [];
  for (let at: Element | undefined = element; at; at = byIndex.get(at.parent_index ?? -1))
    parts.push(`${at.role}|${at.automation_id ?? ""}|${nameOf(at)}`);
  return parts.join(">");
}

/** The keys of all elements. An element without its own key gets none, because its reference could move to another one. */
export function uniqueKeys(elements: Element[]): Map<number, string> {
  const byIndex = new Map(elements.map((element) => [element.element_index, element]));
  const keys = new Map(elements.map((element) => [element.element_index, keyOf(element, byIndex)]));
  const count = new Map<string, number>();
  for (const key of keys.values()) count.set(key, (count.get(key) ?? 0) + 1);
  return new Map([...keys].filter(([, key]) => count.get(key) === 1));
}

export interface RenderOptions {
  /** Also elements outside the visible part. */
  all?: boolean;
  /** Only elements that can be used. */
  interactive?: boolean;
  limit: number;
}

export interface Row {
  element: Element;
  depth: number;
}

const usable = (element: Element) =>
  (element.actions ?? []).some((action) => action !== "text") && element.enabled !== false;

/** The rows that tell something: nameless boxes and text that repeats its parent go away, their children stay. */
export function visibleRows(elements: Element[], options: RenderOptions) {
  const byIndex = new Map(elements.map((element) => [element.element_index, element]));
  const depths = new Map<number, number>();
  const rows: Row[] = [];
  let hidden = 0;
  for (const element of elements) {
    const parent = byIndex.get(element.parent_index ?? -1);
    const depth = parent ? (depths.get(parent.element_index) ?? 0) : 0;
    const name = nameOf(element);
    const repeats = roleOf(element) === "text" && !!parent && nameOf(parent) === name;
    const box = ["group", "pane", "custom", "window"].includes(roleOf(element)) && !element.value;
    const shown =
      !repeats &&
      (options.interactive
        ? usable(element) && !(box && !name)
        : !!(name || element.value || (usable(element) && !box)));
    const outside = element.offscreen === true && !options.all;
    if (shown && outside) hidden++;
    const kept = shown && !outside;
    if (kept) rows.push({ element, depth });
    depths.set(element.element_index, kept ? depth + 1 : depth);
  }
  return {
    rows: rows.slice(0, options.limit),
    cut: Math.max(0, rows.length - options.limit),
    hidden,
  };
}

/** One row, such as `- button "Save" [ref=e5] disabled`. */
export function renderRow({ element, depth }: Row, ref: string): string {
  const name = nameOf(element);
  const value = element.is_password ? undefined : element.value?.trim();
  const state = [
    element.enabled === false && "disabled",
    element.checked === "on" && "checked",
    element.checked === "mixed" && "mixed",
    (element.expanded === true || element.expanded === "expanded") && "expanded",
    element.selected && "selected",
    element.focused && "focused",
  ].filter(Boolean);
  return [
    `${"  ".repeat(depth)}- ${roleOf(element)}`,
    name && JSON.stringify(clip(name, 120)),
    `[ref=${ref}]`,
    ...state,
    value && value !== name && `= ${JSON.stringify(clip(value, 120))}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export const elementsOf = (data: Data) => (data.elements ?? []) as Element[];
