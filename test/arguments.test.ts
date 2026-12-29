import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand, targetOf } from "../src/arguments.ts";
import { chordOf } from "../src/keys.ts";

test("keys have the names of the driver", () => {
  const read = (text: string) => {
    const { modifiers, key } = chordOf(text);
    return [...modifiers, key].join(" ");
  };
  assert.equal(read("Enter"), "return");
  assert.equal(read("Control+Shift+s"), "ctrl shift s");
  assert.equal(read("Control++"), "ctrl +");
  assert.equal(read("+"), "+");
  assert.equal(read("Alt+F4"), "alt f4");
  assert.equal(read("Alt"), "alt");
  assert.throws(() => chordOf("a+b"));
});

test("a target is an element, a window or a point of it", () => {
  assert.deepEqual(targetOf(["@e5", "x"]), { target: { reference: "@e5" }, rest: ["x"] });
  assert.deepEqual(targetOf(["w3", "120,80", "down"]), {
    target: { window: "w3", point: { x: 120, y: 80 } },
    rest: ["down"],
  });
  assert.deepEqual(targetOf(["w3", "text"]), { target: { window: "w3" }, rest: ["text"] });
  assert.throws(() => targetOf([]));
});

test("text after -- is no option, and a program gets its own arguments", () => {
  assert.deepEqual(parseCommand(["type", "w3", "--", "--real"]).args, ["w3", "--real"]);
  const { args, rest } = parseCommand(["open", "code", "--", "--wait"]);
  assert.deepEqual({ args, rest }, { args: ["code"], rest: ["--wait"] });
  assert.throws(() => parseCommand(["click", "@e5", "--dubble"]));
});
