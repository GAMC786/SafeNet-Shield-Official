import assert from "node:assert/strict";
import test from "node:test";
import { createDdnsProtectionPlan, followInternetShare } from "./protection-follow";

test("DDNS follows protection while preserving each updater's original preference", () => {
  const initial = [
    { id: 1, isEnabled: true },
    { id: 2, isEnabled: false },
  ];
  const on = createDdnsProtectionPlan(initial, true, null);
  assert.deepEqual(on.originalStates, { "1": true, "2": false });
  assert.deepEqual(on.updates, []);

  const off = createDdnsProtectionPlan(initial, false, on.originalStates);
  assert.deepEqual(off.originalStates, on.originalStates);
  assert.deepEqual(off.updates, [{ id: 1, isEnabled: false }]);

  const resumed = createDdnsProtectionPlan(
    [{ id: 1, isEnabled: false }, { id: 2, isEnabled: false }],
    true,
    off.originalStates,
  );
  assert.deepEqual(resumed.updates, [{ id: 1, isEnabled: true }]);
});

test("repeated protection events do not schedule duplicate DDNS mutations", () => {
  const updaters = [{ id: 10, isEnabled: true }];
  const first = createDdnsProtectionPlan(updaters, true, null);
  const repeated = createDdnsProtectionPlan(updaters, true, first.originalStates);
  assert.deepEqual(first.updates, []);
  assert.deepEqual(repeated.updates, []);
});

test("new DDNS entries keep their own enabled setting when protection is already on", () => {
  const plan = createDdnsProtectionPlan(
    [{ id: 1, isEnabled: true }, { id: 2, isEnabled: false }],
    true,
    { "1": true },
  );
  assert.deepEqual(plan.originalStates, { "1": true, "2": false });
  assert.deepEqual(plan.updates, []);
});

test("new DDNS entries are paused and remembered while protection is off", () => {
  const plan = createDdnsProtectionPlan(
    [{ id: 4, isEnabled: true }],
    false,
    { "1": true },
  );
  assert.deepEqual(plan.originalStates, { "1": true, "4": true });
  assert.deepEqual(plan.updates, [{ id: 4, isEnabled: false }]);
});

test("Internet Share starts and stops only when protection state requires a transition", async () => {
  const start = async () => ({ running: false, starting: true });
  const stop = async () => ({ running: false, starting: false });
  assert.deepEqual(
    await followInternetShare(true, { running: false, starting: false }, start, stop),
    { action: "start" },
  );
  assert.deepEqual(
    await followInternetShare(false, { running: true, starting: false }, start, stop),
    { action: "stop" },
  );
  assert.deepEqual(
    await followInternetShare(true, { running: true, starting: false }, start, stop),
    { action: "none" },
  );
});

test("Internet Share start failures remain explicit instead of reporting success", async () => {
  const result = await followInternetShare(
    true,
    { running: false, starting: false },
    async () => { throw new Error("Nearby Wi-Fi permission denied."); },
    async () => ({ running: false, starting: false }),
  );
  assert.deepEqual(result, { action: "start", error: "Nearby Wi-Fi permission denied." });
});
