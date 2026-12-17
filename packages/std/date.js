function toValidDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("value must represent a valid date");
  }
  return date;
}

export function isValidDate(value) {
  if (!(value instanceof Date)) return false;
  return !Number.isNaN(value.getTime());
}

export function toISOString(value) {
  return toValidDate(value).toISOString();
}

export function formatDateTime(value, options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const date = toValidDate(value);
  const locale = options.locale ?? "en";
  const intlOptions = { ...options };
  delete intlOptions.locale;
  return new Intl.DateTimeFormat(locale, intlOptions).format(date);
}

export function compareDates(left, right) {
  const a = toValidDate(left).getTime();
  const b = toValidDate(right).getTime();
  return a < b ? -1 : a > b ? 1 : 0;
}
