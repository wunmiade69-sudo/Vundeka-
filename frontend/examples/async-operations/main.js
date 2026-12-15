import { createAsyncOperation } from "../../src/index.js";

const status = document.querySelector("#status");
const result = document.querySelector("#result");
const form = document.querySelector("#lookup-form");
const query = document.querySelector("#query");
const submit = document.querySelector("#submit");
const cancel = document.querySelector("#cancel");

const lookup = createAsyncOperation(async (term, { signal }) => {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 900);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
  return { term, message: "The asynchronous request completed successfully." };
}, { timeoutMs: 10000 });

lookup.subscribe(state => {
  status.textContent = state.status === "pending"
    ? "Request " + state.attempt + " is running…"
    : state.status === "success"
      ? "Completed"
      : state.status === "error" || state.status === "cancelled"
        ? state.error?.message ?? state.status
        : state.status;
  submit.disabled = state.status === "pending";
  cancel.disabled = state.status !== "pending";
  if (state.status === "success") result.textContent = JSON.stringify(state.data, null, 2);
}, { immediate: true });

form.addEventListener("submit", async event => {
  event.preventDefault();
  try { await lookup.run(query.value.trim()); }
  catch (error) {
    if (error.name !== "AbortError") result.textContent = error.message;
  }
});
cancel.addEventListener("click", () => lookup.cancel("Cancelled by user"));
window.addEventListener("pagehide", () => lookup.dispose(), { once: true });
