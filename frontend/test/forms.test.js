import test from "node:test";
import assert from "node:assert/strict";
import { createForm } from "../src/forms.js";

test("supports nested values, immutable snapshots and dirty state", () => {
  const form = createForm({ initialValues: { account: { email: "a@b.dev" } } });
  const changes = [];
  form.subscribe((state, meta) => changes.push([state.values.account.email, meta.reason]));
  assert.equal(form.getValue("account.email"), "a@b.dev");
  form.setValue("account.email", "new@b.dev");
  const snapshot = form.getState();
  assert.equal(snapshot.values.account.email, "new@b.dev");
  assert.equal(snapshot.isDirty, true);
  assert.equal(Object.isFrozen(snapshot.values.account), true);
  assert.throws(() => { snapshot.values.account.email = "mutated"; }, TypeError);
  assert.deepEqual(changes, [["new@b.dev", "value"]]);
  form.reset();
  assert.equal(form.getValue("account.email"), "a@b.dev");
  assert.equal(form.getState().isDirty, false);
  form.dispose();
});

test("rejects unsafe paths, duplicate fields and invalid validators", () => {
  const form = createForm();
  assert.throws(() => form.setValue("__proto__.polluted", "yes"), /unsafe segment/);
  assert.throws(() => form.registerField("user.constructor.name"), /unsafe segment/);
  assert.throws(() => form.registerField("email", { validate: true }), /must be a function/);
  form.registerField("email");
  assert.throws(() => form.registerField("email"), /already registered/);
  form.dispose();
});

test("required field validation marks touched state and reports messages", async () => {
  const form = createForm({ initialValues: { email: "" } });
  const email = form.registerField("email", { label: "Email", required: true });
  assert.equal(await email.blur(), false);
  assert.equal(email.touched, true);
  assert.equal(email.error, "Email is required");
  await email.setValue("hello@example.dev");
  assert.equal(await email.validate(), true);
  assert.equal(email.error, null);
  email.dispose();
  form.dispose();
});

test("field validators support async validation and latest-value cancellation", async () => {
  const form = createForm({ initialValues: { username: "slow" } });
  const username = form.registerField("username", {
    validate(value, _values, { signal }) {
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(value === "taken" ? "Already used" : null), 30);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve(null);
        }, { once: true });
      });
    }
  });
  const pending = username.validate();
  await username.setValue("available");
  assert.equal(await username.validate(), true);
  assert.equal(await pending, false);
  assert.equal(username.error, null);
  username.dispose();
  form.dispose();
});

test("whole-form validation combines field and nested schema errors", async () => {
  const form = createForm({
    initialValues: { profile: { email: "bad" } },
    validate(values) {
      return values.profile.email.includes("@")
        ? {}
        : { profile: { email: "Enter a valid email" } };
    }
  });
  const email = form.registerField("profile.email", {
    validate(value) { return value.length < 3 ? "Too short" : null; }
  });
  assert.equal(await form.validate(), false);
  assert.equal(email.error, "Enter a valid email");
  await email.setValue("user@example.dev");
  assert.equal(await form.validate(), true);
  assert.equal(email.error, null);
  form.dispose();
});

test("changing a value cancels an in-flight whole-form validation", async () => {
  let observedSignal;
  const form = createForm({
    initialValues: { value: "old" },
    validate(_values, { signal }) {
      observedSignal = signal;
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve({ value: "stale error" }), 40);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve({});
        }, { once: true });
      });
    }
  });
  form.registerField("value");
  const pending = form.validate();
  await form.setValue("value", "new");
  assert.equal(observedSignal.aborted, true);
  assert.equal(await pending, false);
  assert.equal(form.getState().isValidating, false);
  assert.equal(form.getState().errors.value, undefined);
  form.dispose();
});

test("submit validates first, freezes the submitted values and tracks lifecycle", async () => {
  const seen = [];
  const form = createForm({
    initialValues: { email: "person@example.dev" },
    onSubmit(values, context) {
      seen.push([values.email, Object.isFrozen(values), context.signal.aborted]);
    }
  });
  form.registerField("email", { required: true });
  assert.equal(await form.submit(), true);
  assert.deepEqual(seen, [["person@example.dev", true, false]]);
  assert.equal(form.getState().submitCount, 1);
  assert.equal(form.getState().status, "success");
  assert.equal(form.getState().isSubmitting, false);
  form.dispose();
});

test("submit surfaces server field errors without losing current values", async () => {
  const form = createForm({ initialValues: { email: "person@example.dev" } });
  form.registerField("email");
  const result = await form.submit(async () => {
    const error = new Error("Validation rejected");
    error.fieldErrors = { email: "This email is already registered" };
    throw error;
  });
  assert.equal(result, false);
  assert.equal(form.getValue("email"), "person@example.dev");
  assert.equal(form.getState().errors.email, "This email is already registered");
  assert.equal(form.getState().status, "error");
  form.dispose();
});

test("reset aborts validators, clears errors and returns to initial values", async () => {
  const form = createForm({ initialValues: { count: 1 } });
  const count = form.registerField("count", {
    validate(_value, _values, { signal }) {
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
    }
  });
  form.setError("count", "Bad value");
  form.setValue("count", 10);
  const pending = count.validate();
  form.reset();
  assert.equal(await pending, false);
  assert.equal(count.value, 1);
  assert.equal(count.error, null);
  assert.equal(count.touched, false);
  assert.equal(form.getState().status, "idle");
  count.dispose();
  form.dispose();
});

test("subscriber failures are isolated and reported", () => {
  const failures = [];
  const form = createForm({ onError(error, context) { failures.push([error.message, context.phase]); } });
  form.subscribe(() => { throw new Error("subscriber issue"); });
  form.setValue("name", "Wunmi");
  assert.deepEqual(failures, [["subscriber issue", "subscriber"]]);
  form.dispose();
});

test("dispose aborts work and rejects later mutations", async () => {
  const form = createForm();
  const field = form.registerField("name", {
    validate(_value, _values, { signal }) {
      return new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
    }
  });
  const pending = field.validate();
  form.dispose();
  assert.equal(await pending, false);
  assert.equal(form.isDisposed, true);
  assert.throws(() => form.setValue("name", "after"), /disposed/);
});
