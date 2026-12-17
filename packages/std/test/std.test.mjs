import test from "node:test";
import assert from "node:assert/strict";

import * as string from "../string.js";
import * as number from "../number.js";
import * as array from "../array.js";
import * as object from "../object.js";
import * as result from "../result.js";
import * as json from "../json.js";
import * as date from "../date.js";
import * as std from "../index.js";
import { slugify as packageSlugify } from "@vundeka/std/string";

test("standard library exports stable namespaces", () => {
  assert.deepEqual(Object.keys(std).sort(), [
    "array", "date", "json", "number", "object", "result", "string"
  ]);
  assert.equal(packageSlugify("Vundeka Core"), "vundeka-core");
});

test("string helpers handle Unicode and validation", () => {
  assert.equal(string.capitalize("vundeka"), "Vundeka");
  assert.equal(string.capitalize("😀hello"), "😀hello");
  assert.equal(string.truncate("Africa 🌍", 7), "Africa…");
  assert.equal(string.truncate("abcdef", 3, "..."), "...");
  assert.equal(string.slugify("Vundeka — Développeur"), "vundeka-développeur");
  assert.equal(string.slugify("Ẹ káàbọ̀ sí Vundeka"), "ẹ-káàbọ̀-sí-vundeka");
  assert.equal(string.kebabCase("standardLibraryTools"), "standard-library-tools");
  assert.equal(string.camelCase("standard-library_tools"), "standardLibraryTools");
  assert.equal(string.isBlank(" \t\n"), true);
  assert.throws(() => string.truncate("abc", -1), RangeError);
  assert.throws(() => string.capitalize(3), TypeError);
});

test("number helpers validate and format deterministically", () => {
  assert.equal(number.toFiniteNumber(" 42.5 "), 42.5);
  assert.equal(number.toFiniteNumber(""), null);
  assert.equal(number.toFiniteNumber("Infinity"), null);
  assert.equal(number.toFiniteNumber("12", { min: 13 }), null);
  assert.equal(number.clamp(12, 0, 10), 10);
  assert.equal(number.inRange(10, 0, 10), false);
  assert.equal(number.inRange(10, 0, 10, { includeMax: true }), true);
  assert.equal(number.round(1.005, 2), 1.01);
  assert.equal(number.formatCurrency(1234.5, "NGN", { locale: "en-NG" }).includes("1,234.50"), true);
  assert.equal(number.formatPercent(0.25, { maximumFractionDigits: 0 }), "25%");
  assert.throws(() => number.clamp(1, 5, 2), RangeError);
  assert.throws(() => number.formatCurrency(1, "naira"), TypeError);
});

test("array helpers preserve the input and cover edge cases", () => {
  const source = [1, 2, 2, 3, 4];
  assert.deepEqual(array.unique(source), [1, 2, 3, 4]);
  assert.deepEqual(array.chunk(source, 2), [[1, 2], [2, 3], [4]]);
  assert.deepEqual(array.range(1, 5), [1, 2, 3, 4]);
  assert.deepEqual(array.range(5, 0, -2), [5, 3, 1]);
  assert.equal(array.sum([1, 2, 3]), 6);
  assert.equal(array.average([]), null);
  assert.deepEqual([...array.groupBy(["one", "two", "six"], x => x.length).keys()], [3]);
  assert.deepEqual(array.partition([1, 2, 3], x => x > 1), {
    matched: [2, 3], unmatched: [1]
  });
  assert.deepEqual(array.flatten([1, [2, [3]]], 2), [1, 2, 3]);
  assert.deepEqual(source, [1, 2, 2, 3, 4]);
  assert.throws(() => array.range(1, 10, 0), RangeError);
  assert.throws(() => array.chunk(source, 0), RangeError);
});

test("object helpers use own enumerable data without prototype pollution", () => {
  const input = Object.create({ inherited: "hidden" });
  Object.defineProperty(input, "__proto__", { value: "safe", enumerable: true });
  input.name = "Vundeka";
  input.version = "0.6.5";
  const selected = object.pick(input, ["__proto__", "name", "missing"]);
  assert.equal(Object.getPrototypeOf(selected), null);
  assert.equal(selected.__proto__, "safe");
  assert.deepEqual(Object.keys(object.omit(input, ["version"])), ["__proto__", "name"]);
  assert.equal(object.hasOwn(input, "inherited"), false);
  assert.deepEqual(object.mapValues({ a: 2 }, value => value * 2).a, 4);
  assert.deepEqual(object.entries({ a: 1 }), [["a", 1]]);
  assert.throws(() => object.pick(null, []), TypeError);
});

test("Result helpers compose success and failure", () => {
  const success = result.ok(2);
  const failure = result.err(new Error("not found"));
  assert.equal(result.unwrap(result.map(success, x => x * 2)), 4);
  assert.equal(result.unwrapOr(failure, "fallback"), "fallback");
  assert.equal(result.map(failure, x => x * 2), failure);
  assert.equal(result.isErr(result.mapError(failure, () => "missing")), true);
  assert.equal(result.unwrap(result.andThen(success, x => result.ok(x + 1))), 3);
  assert.deepEqual(result.unwrap(result.all([result.ok(1), result.ok(2)])), [1, 2]);
  assert.equal(result.all([success, failure]), failure);
  assert.throws(() => result.unwrap(failure), /not found/);
  assert.throws(() => result.andThen(success, () => "not a result"), TypeError);
});

test("JSON helpers never throw for ordinary parse/stringify failures", () => {
  assert.deepEqual(json.parseJson('{"ok":true}'), result.ok({ ok: true }));
  assert.equal(json.parseJson("{").ok, false);
  assert.equal(json.parseJson(10).ok, false);
  assert.equal(json.stringifyJson({ ok: true, count: 2 }).value, '{"ok":true,"count":2}');
  assert.equal(json.stringifyJson(undefined).ok, false);
  const circular = {};
  circular.self = circular;
  assert.equal(json.stringifyJson(circular).ok, false);
});

test("date helpers reject invalid dates and compare by instant", () => {
  assert.equal(date.isValidDate(new Date("invalid")), false);
  assert.equal(date.toISOString("2026-01-01T00:00:00.000Z"), "2026-01-01T00:00:00.000Z");
  assert.equal(date.compareDates("2026-01-01", "2026-01-02"), -1);
  assert.equal(date.compareDates("2026-01-02", "2026-01-02"), 0);
  assert.equal(typeof date.formatDateTime("2026-01-01", { dateStyle: "long" }), "string");
  assert.throws(() => date.toISOString("not a date"), RangeError);
});
