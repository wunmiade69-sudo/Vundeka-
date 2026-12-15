import test from "node:test";
import assert from "node:assert/strict";
import { createAsyncOperation } from "../src/operations.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("publishes pending and success states with the resolved result", async () => {
  const events = [];
  const operation = createAsyncOperation(async (input, context) => {
    assert.equal(context.attempt, 1);
    assert.equal(context.signal.aborted, false);
    return input * 2;
  });
  operation.subscribe(snapshot => events.push(snapshot.status), { immediate: true });
  assert.equal(await operation.run(21), 42);
  assert.deepEqual(events, ["idle", "pending", "success"]);
  assert.equal(operation.getSnapshot().data, 42);
  assert.equal(operation.getSnapshot().error, null);
  assert.equal(operation.isRunning, false);
  operation.dispose();
});

test("propagates failures and publishes an error state", async () => {
  const operation = createAsyncOperation(async () => { throw new Error("service unavailable"); });
  await assert.rejects(operation.run(), /service unavailable/);
  assert.equal(operation.getSnapshot().status, "error");
  assert.equal(operation.getSnapshot().error.message, "service unavailable");
  assert.equal(operation.getSnapshot().finishedAt !== null, true);
  operation.dispose();
});

test("new runs abort old work and stale results cannot overwrite current state", async () => {
  const requests = [];
  const operation = createAsyncOperation((input, { signal, attempt }) => {
    const task = deferred();
    requests.push({ input, signal, attempt, ...task });
    return task.promise;
  });
  const first = operation.run("old");
  await Promise.resolve();
  const second = operation.run("new");
  await Promise.resolve();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[1].attempt, 2);
  requests[1].resolve("new result");
  assert.equal(await second, "new result");
  requests[0].resolve("stale result");
  await assert.rejects(first, error => error.name === "AbortError");
  assert.equal(operation.getSnapshot().data, "new result");
  assert.equal(operation.getSnapshot().status, "success");
  operation.dispose();
});

test("manual cancellation settles the promise and publishes cancelled status", async () => {
  const task = deferred();
  let signal;
  const operation = createAsyncOperation((_, context) => {
    signal = context.signal;
    return task.promise;
  });
  const pending = operation.run();
  await Promise.resolve();
  assert.equal(operation.cancel("User cancelled"), true);
  await assert.rejects(pending, error => error.name === "AbortError" && /User cancelled/.test(error.message));
  assert.equal(signal.aborted, true);
  assert.equal(operation.getSnapshot().status, "cancelled");
  assert.equal(operation.cancel(), false);
  task.resolve("late");
  operation.dispose();
});

test("timeout aborts work and publishes an error state", async () => {
  const operation = createAsyncOperation(() => new Promise(() => {}), { timeoutMs: 5 });
  await assert.rejects(operation.run(), error => error.name === "TimeoutError");
  assert.equal(operation.getSnapshot().status, "error");
  assert.match(operation.getSnapshot().error.message, /timed out after 5ms/);
  operation.dispose();
});

test("reset aborts active work and restores configured initial data", async () => {
  const task = deferred();
  let signal;
  const operation = createAsyncOperation((_, context) => {
    signal = context.signal;
    return task.promise;
  }, { initialData: { cached: true } });
  const pending = operation.run();
  await Promise.resolve();
  operation.reset();
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(signal.aborted, true);
  assert.equal(operation.getSnapshot().status, "idle");
  assert.deepEqual(operation.getSnapshot().data, { cached: true });
  operation.dispose();
});

test("subscriber failures are isolated and reported", async () => {
  const failures = [];
  const operation = createAsyncOperation(async () => "ok", {
    onError(error, context) { failures.push([error.message, context.phase]); }
  });
  operation.subscribe(() => { throw new Error("listener failed"); });
  assert.equal(await operation.run(), "ok");
  assert.deepEqual(failures, [["listener failed", "subscriber"], ["listener failed", "subscriber"]]);
  operation.dispose();
});

test("disposed operations reject new work and release subscribers", async () => {
  const operation = createAsyncOperation(async () => "ok");
  let calls = 0;
  operation.subscribe(() => { calls += 1; });
  operation.dispose();
  assert.equal(operation.getSnapshot().status, "disposed");
  assert.throws(() => operation.run(), /disposed/);
  assert.throws(() => operation.subscribe(() => {}), /disposed/);
  assert.equal(calls, 1);
});

test("cancelling before the executor starts prevents the request from being invoked", async () => {
  let invoked = false;
  const operation = createAsyncOperation(async () => { invoked = true; });
  const pending = operation.run();
  operation.cancel("Cancelled before dispatch");
  await assert.rejects(pending, error => error.name === "AbortError");
  assert.equal(invoked, false);
  operation.dispose();
});

test("reset preserves the attempt sequence for later runs", async () => {
  const operation = createAsyncOperation(async value => value);
  await operation.run("first");
  operation.reset();
  await operation.run("second");
  assert.equal(operation.getSnapshot().attempt, 2);
  operation.dispose();
});
