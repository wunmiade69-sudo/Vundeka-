function assertString(value, name = "value") {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a string`);
  }
}

function assertNonNegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
}

export function isBlank(value) {
  assertString(value);
  return value.trim().length === 0;
}

export function capitalize(value, locale) {
  assertString(value);
  if (value.length === 0) return value;
  const points = Array.from(value);
  const first = locale
    ? points[0].toLocaleUpperCase(locale)
    : points[0].toUpperCase();
  return first + points.slice(1).join("");
}

export function truncate(value, maxLength, suffix = "…") {
  assertString(value);
  assertString(suffix, "suffix");
  assertNonNegativeInteger(maxLength, "maxLength");

  const points = Array.from(value);
  if (points.length <= maxLength) return value;
  if (maxLength === 0) return "";
  const ending = Array.from(suffix);
  if (ending.length >= maxLength) return ending.slice(0, maxLength).join("");
  return points.slice(0, maxLength - ending.length).join("") + suffix;
}

export function slugify(value, options = {}) {
  assertString(value);
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }

  const separator = options.separator ?? "-";
  assertString(separator, "options.separator");
  if (separator.length === 0) {
    throw new RangeError("options.separator must not be empty");
  }

  // NFC preserves meaningful orthography (including Yoruba dot-below and
  // tone marks) while making canonically equivalent Unicode text consistent.
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\p{Mark}]+/gu, separator)
    .replace(new RegExp(`^(?:${escapeRegExp(separator)})+|(?:${escapeRegExp(separator)})+$`, "gu"), "");
}

export function kebabCase(value) {
  assertString(value);
  return slugify(value.replace(/([a-z0-9])([A-Z])/g, "$1 $2"));
}

export function camelCase(value) {
  assertString(value);
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .normalize("NFC")
    .match(/[\p{Letter}\p{Number}][\p{Letter}\p{Number}\p{Mark}]*/gu) ?? [];

  if (words.length === 0) return "";
  return words[0].toLowerCase() + words.slice(1)
    .map(word => capitalize(word.toLowerCase()))
    .join("");
}

export function padStart(value, targetLength, fill = " ") {
  assertString(value);
  assertString(fill, "fill");
  assertNonNegativeInteger(targetLength, "targetLength");
  return value.padStart(targetLength, fill);
}

export function padEnd(value, targetLength, fill = " ") {
  assertString(value);
  assertString(fill, "fill");
  assertNonNegativeInteger(targetLength, "targetLength");
  return value.padEnd(targetLength, fill);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
