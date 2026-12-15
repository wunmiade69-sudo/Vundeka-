const TOKEN_PROPERTIES = Object.freeze({
  canvas: "--vdk-color-canvas",
  surface: "--vdk-color-surface",
  surfaceMuted: "--vdk-color-surface-muted",
  text: "--vdk-color-text",
  muted: "--vdk-color-muted",
  border: "--vdk-color-border",
  primary: "--vdk-color-primary",
  primaryStrong: "--vdk-color-primary-strong",
  primaryText: "--vdk-color-primary-text",
  success: "--vdk-color-success",
  warning: "--vdk-color-warning",
  danger: "--vdk-color-danger",
  radiusSm: "--vdk-radius-sm",
  radiusMd: "--vdk-radius-md",
  radiusLg: "--vdk-radius-lg",
  shadowCard: "--vdk-shadow-card",
  font: "--vdk-font"
});

const BASE_TOKENS = Object.freeze({
  canvas: "#f6f7fb",
  surface: "#ffffff",
  surfaceMuted: "#f0f2f7",
  text: "#182033",
  muted: "#68738a",
  border: "#dce1eb",
  primary: "#3b5ccc",
  primaryStrong: "#2948b2",
  primaryText: "#ffffff",
  success: "#16794c",
  warning: "#93600b",
  danger: "#b42336",
  radiusSm: "0.375rem",
  radiusMd: "0.75rem",
  radiusLg: "1rem",
  shadowCard: "0 8px 28px rgb(24 32 51 / 7%)",
  font: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
});

const DARK_TOKENS = Object.freeze({
  canvas: "#101521",
  surface: "#182131",
  surfaceMuted: "#202c40",
  text: "#edf2fc",
  muted: "#a4b0c4",
  border: "#34435a",
  primary: "#91aaff",
  primaryStrong: "#b0c2ff",
  primaryText: "#11182a",
  success: "#63d39c",
  warning: "#f4c36b",
  danger: "#ff8794",
  radiusSm: BASE_TOKENS.radiusSm,
  radiusMd: BASE_TOKENS.radiusMd,
  radiusLg: BASE_TOKENS.radiusLg,
  shadowCard: "0 10px 32px rgb(0 0 0 / 24%)",
  font: BASE_TOKENS.font
});

function assertRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(label + " must be an object");
  }
}

function validateToken(name, value) {
  if (!Object.hasOwn(TOKEN_PROPERTIES, name)) throw new TypeError("Unknown Vundeka theme token: " + name);
  if (typeof value !== "string" || !value.trim() || value.length > 160 ||
      /[;{}<>]|url\s*\(|expression\s*\(|javascript:/i.test(value)) {
    throw new TypeError("Invalid value for Vundeka theme token: " + name);
  }
  return value.trim();
}

const THEME = Symbol.for("vundeka.theme");

export function createTheme(options = {}) {
  assertRecord(options, "Theme options");
  const name = options.name ?? "custom";
  const mode = options.mode ?? "light";
  if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name)) {
    throw new TypeError("Theme name must be a short identifier");
  }
  if (mode !== "light" && mode !== "dark") throw new TypeError("Theme mode must be light or dark");
  const defaults = mode === "dark" ? DARK_TOKENS : BASE_TOKENS;
  const supplied = options.tokens ?? {};
  assertRecord(supplied, "Theme tokens");
  const tokens = {};
  for (const [key, value] of Object.entries(defaults)) tokens[key] = value;
  for (const [key, value] of Object.entries(supplied)) tokens[key] = validateToken(key, value);

  return Object.freeze({
    [THEME]: true,
    name,
    mode,
    tokens: Object.freeze(tokens)
  });
}

export const lightTheme = createTheme({ name: "light", mode: "light" });
export const darkTheme = createTheme({ name: "dark", mode: "dark" });
export const themes = Object.freeze({ light: lightTheme, dark: darkTheme });

export function isTheme(value) {
  return Boolean(value && value[THEME] === true);
}

/**
 * Applies a validated theme to a DOM element. The returned cleanup restores
 * the element's previous token values and data-vdk-theme attribute.
 */
export function applyTheme(element, theme) {
  if (!element || !element.style || typeof element.style.setProperty !== "function") {
    throw new TypeError("Theme target must support inline CSS custom properties");
  }
  if (!isTheme(theme)) throw new TypeError("applyTheme requires a Vundeka theme created by createTheme");

  const previousTheme = element.getAttribute?.("data-vdk-theme") ?? null;
  const previousColorScheme = element.style.colorScheme ?? "";
  const previous = new Map();
  for (const [key, property] of Object.entries(TOKEN_PROPERTIES)) {
    previous.set(property, element.style.getPropertyValue(property));
  }

  for (const [key, value] of Object.entries(theme.tokens)) {
    element.style.setProperty(TOKEN_PROPERTIES[key], value);
  }
  element.setAttribute?.("data-vdk-theme", theme.name);
  element.style.colorScheme = theme.mode;

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    for (const [property, value] of previous) {
      if (value) element.style.setProperty(property, value);
      else element.style.removeProperty(property);
    }
    if (previousTheme === null) element.removeAttribute?.("data-vdk-theme");
    else element.setAttribute?.("data-vdk-theme", previousTheme);
    element.style.colorScheme = previousColorScheme;
  };
}
