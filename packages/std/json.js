import { err, ok } from "./result.js";

export function parseJson(text) {
  if (typeof text !== "string") {
    return err(new TypeError("JSON input must be a string"));
  }
  try {
    return ok(JSON.parse(text));
  } catch (error) {
    return err(error);
  }
}

export function stringifyJson(value, options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    return err(new TypeError("options must be an object"));
  }
  const space = options.space ?? 0;
  if (!(typeof space === "number" && Number.isInteger(space) && space >= 0 && space <= 10) &&
      !(typeof space === "string" && space.length <= 10)) {
    return err(new RangeError("space must be an integer from 0 to 10 or a string up to 10 characters"));
  }

  try {
    const replacer = options.replacer ?? null;
    if (replacer !== null && typeof replacer !== "function" && !Array.isArray(replacer)) {
      return err(new TypeError("replacer must be a function, an array, or null"));
    }
    const output = JSON.stringify(value, replacer, space);
    if (output === undefined) {
      return err(new TypeError("value cannot be represented as JSON"));
    }
    return ok(output);
  } catch (error) {
    return err(error);
  }
}
