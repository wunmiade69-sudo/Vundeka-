import test from "node:test";
import assert from "node:assert/strict";
import { applyTheme, createTheme, darkTheme, isTheme, lightTheme } from "../src/themes.js";

function fakeElement() {
  const values = new Map();
  const attributes = new Map();
  return {
    style: {
      colorScheme: "",
      setProperty(name, value) { values.set(name, String(value)); },
      getPropertyValue(name) { return values.get(name) ?? ""; },
      removeProperty(name) { values.delete(name); }
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    removeAttribute(name) { attributes.delete(name); },
    token(name) { return values.get(name); }
  };
}

test("provides immutable light and dark themes", () => {
  assert.equal(isTheme(lightTheme), true);
  assert.equal(isTheme(darkTheme), true);
  assert.equal(lightTheme.mode, "light");
  assert.equal(darkTheme.mode, "dark");
  assert.equal(Object.isFrozen(lightTheme.tokens), true);
});

test("creates custom themes with validated tokens", () => {
  const theme = createTheme({
    name: "brand",
    mode: "dark",
    tokens: { primary: "#123456", radiusLg: "1.25rem" }
  });
  assert.equal(theme.tokens.primary, "#123456");
  assert.equal(theme.tokens.radiusLg, "1.25rem");
  assert.equal(theme.tokens.text, darkTheme.tokens.text);
  assert.throws(() => createTheme({ tokens: { unknown: "value" } }), /Unknown/);
  assert.throws(() => createTheme({ tokens: { primary: "url(javascript:alert(1))" } }), /Invalid/);
  assert.throws(() => createTheme({ name: "bad name" }), /identifier/);
});

test("applies and restores custom properties and data theme attributes", () => {
  const element = fakeElement();
  element.style.setProperty("--vdk-color-primary", "purple");
  element.setAttribute("data-vdk-theme", "previous");
  const restore = applyTheme(element, lightTheme);
  assert.equal(element.token("--vdk-color-primary"), lightTheme.tokens.primary);
  assert.equal(element.getAttribute("data-vdk-theme"), "light");
  assert.equal(element.style.colorScheme, "light");
  restore();
  restore();
  assert.equal(element.token("--vdk-color-primary"), "purple");
  assert.equal(element.getAttribute("data-vdk-theme"), "previous");
  assert.equal(element.style.colorScheme, "");
});

test("rejects non-theme and incompatible targets", () => {
  assert.throws(() => applyTheme({}, lightTheme), /support inline/);
  assert.throws(() => applyTheme(fakeElement(), {}), /Vundeka theme/);
});
