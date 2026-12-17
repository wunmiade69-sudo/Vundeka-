function assertFiniteNumber(value, name = "value") {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

export function toFiniteNumber(value, options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  if (options.min !== undefined) assertFiniteNumber(options.min, "options.min");
  if (options.max !== undefined) assertFiniteNumber(options.max, "options.max");
  if (options.min !== undefined && options.max !== undefined && options.min > options.max) {
    throw new RangeError("options.min must be less than or equal to options.max");
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string" || value.trim() === "") return null;

  const parsed = Number(value.trim());
  if (!Number.isFinite(parsed)) return null;

  if (options.min !== undefined && parsed < options.min) return null;
  if (options.max !== undefined && parsed > options.max) return null;
  return parsed;
}

export function clamp(value, min, max) {
  assertFiniteNumber(value);
  assertFiniteNumber(min, "min");
  assertFiniteNumber(max, "max");
  if (min > max) throw new RangeError("min must be less than or equal to max");
  return Math.min(max, Math.max(min, value));
}

export function inRange(value, min, max, options = {}) {
  assertFiniteNumber(value);
  assertFiniteNumber(min, "min");
  assertFiniteNumber(max, "max");
  if (min > max) throw new RangeError("min must be less than or equal to max");
  const includeMin = options.includeMin ?? true;
  const includeMax = options.includeMax ?? false;
  return (includeMin ? value >= min : value > min) &&
    (includeMax ? value <= max : value < max);
}

export function round(value, decimals = 0) {
  assertFiniteNumber(value);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 100) {
    throw new RangeError("decimals must be an integer from 0 to 100");
  }
  const factor = 10 ** decimals;
  const result = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
}

export function formatDecimal(value, options = {}) {
  assertFiniteNumber(value);
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const locale = options.locale ?? "en";
  const formatterOptions = { ...options };
  delete formatterOptions.locale;
  return new Intl.NumberFormat(locale, formatterOptions).format(value);
}

export function formatCurrency(value, currency, options = {}) {
  assertFiniteNumber(value);
  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency)) {
    throw new TypeError("currency must be a three-letter ISO 4217 code");
  }
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const locale = options.locale ?? "en";
  const formatterOptions = { ...options };
  delete formatterOptions.locale;
  delete formatterOptions.style;
  delete formatterOptions.currency;
  return new Intl.NumberFormat(locale, {
    ...formatterOptions,
    style: "currency",
    currency: currency.toUpperCase()
  }).format(value);
}

export function formatPercent(value, options = {}) {
  assertFiniteNumber(value);
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const locale = options.locale ?? "en";
  const formatterOptions = { ...options };
  delete formatterOptions.locale;
  delete formatterOptions.style;
  return new Intl.NumberFormat(locale, {
    ...formatterOptions,
    style: "percent"
  }).format(value);
}
