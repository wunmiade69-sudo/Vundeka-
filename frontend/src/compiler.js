import { Fragment, h } from "./vdom.js";

const flatten = values => (Array.isArray(values) ? values.flat(Infinity) : [values])
  .filter(value => value !== null && value !== undefined && typeof value !== "boolean");
const classes = (...values) => values.filter(Boolean).join(" ");

function safeUrl(value, label, image = false) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " must be a non-empty string");
  const normalized = value.trim();
  const compact = normalized.replace(/[\u0000-\u0020\u007f]/g, "");
  if (image && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(compact)) return normalized;
  const scheme = compact.match(/^([a-z][a-z0-9+.-]*:)/i)?.[1]?.toLowerCase();
  const allowed = ["http:", "https:", "mailto:", "tel:", "sms:"];
  if (image) allowed.push("blob:");
  if (scheme && !allowed.includes(scheme)) throw new TypeError(label + " uses a blocked URL scheme");
  if (scheme) {
    try { new URL(compact); } catch { throw new TypeError(label + " is not a valid URL"); }
  }
  return normalized;
}

function keyOf(value) {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw new TypeError("A keyed each() item must have a non-empty string or finite number key");
}

function node(tag, props, children) {
  return h(tag, props ?? {}, ...flatten(children ?? []));
}

/**
 * Compatibility facade for the compiler's stable UI calls. All calls return
 * Vundeka virtual nodes, so the source-first renderer owns reconciliation,
 * event wiring, transactions and component lifecycle.
 */
export function createCompilerRuntime() {
  const UI = Object.freeze({
    h,
    fragment: (...children) => h(Fragment, {}, ...flatten(children)),
    each(items, renderItem, keySelector) {
      if (!Array.isArray(items)) return [];
      if (typeof renderItem !== "function") throw new TypeError("each() requires a render callback");
      if (keySelector === undefined) return items.map((item, index) => renderItem(item, index));
      if (typeof keySelector !== "function") throw new TypeError("each() key selector must be a function");
      const seen = new Set();
      return items.map((item, index) => {
        const key = keyOf(keySelector(item, index));
        if (seen.has(key)) throw new TypeError("Duplicate key in each(): " + key);
        seen.add(key);
        return h(Fragment, { key }, ...flatten(renderItem(item, index)));
      });
    },
    when(condition, yes, no = () => null) { return (condition ? yes : no)(); },
    text(value, props = {}) { return node("span", props, value == null ? "" : String(value)); },
    paragraph(value, props = {}) { return node("p", props, value == null ? "" : String(value)); },
    heading(value, level = 2, props = {}) {
      const depth = Math.min(6, Math.max(1, Number(level) || 2));
      return node("h" + depth, props, value);
    },
    button(label, onClick, props = {}) {
      return node("button", {
        type: props.type ?? "button",
        ...props,
        onClick,
        className: classes("paxi-button", props.className, props.variant ? "paxi-button--" + props.variant : "")
      }, label);
    },
    iconButton(label, onClick, props = {}) {
      return node("button", {
        type: "button",
        ...props,
        "aria-label": props["aria-label"] || label,
        onClick,
        className: classes("paxi-icon-button", props.className)
      }, label);
    },
    card(...children) { return node("section", { className: "paxi-card" }, children); },
    section(...children) { return node("section", { className: "paxi-section" }, children); },
    header(...children) { return node("header", { className: "paxi-header" }, children); },
    footer(...children) { return node("footer", { className: "paxi-footer" }, children); },
    main(...children) { return node("main", { className: "paxi-main" }, children); },
    nav(...children) { return node("nav", { className: "paxi-nav" }, children); },
    form(props = {}, ...children) { return node("form", { className: "paxi-form", ...props }, children); },
    badge(label, tone = "neutral") {
      return node("span", { className: "paxi-badge paxi-badge--" + tone }, label);
    },
    stat(label, value, detail = "", tone = "default") {
      return node("article", { className: "paxi-card paxi-stat paxi-stat--" + tone }, [
        h("span", { className: "paxi-muted" }, label),
        h("strong", {}, value),
        h("small", { className: "paxi-muted" }, detail)
      ]);
    },
    row(...children) { return node("div", { className: "paxi-row" }, children); },
    column(...children) { return node("div", { className: "paxi-column" }, children); },
    grid(children, props = {}) {
      const columns = Number.isInteger(props.columns) && props.columns > 0 ? props.columns : 2;
      return node("div", {
        className: "paxi-grid",
        style: { "--paxi-columns": String(columns), ...(props.style ?? {}) }
      }, children);
    },
    container(...children) { return node("div", { className: "paxi-container" }, children); },
    input(props = {}) { return node("input", { className: "paxi-input", ...props }); },
    textarea(props = {}) { return node("textarea", { className: "paxi-input", rows: 8, ...props }); },
    select(options = [], props = {}) {
      if (!Array.isArray(options)) throw new TypeError("select() options must be an array");
      return node("select", { className: "paxi-input", ...props }, options.map(option =>
        typeof option === "string"
          ? h("option", { value: option }, option)
          : h("option", { value: option.value, disabled: option.disabled === true }, option.label)
      ));
    },
    label(caption, control, props = {}) {
      return node("label", { className: "paxi-field", ...props }, [
        h("span", { className: "paxi-field-label" }, caption), control
      ]);
    },
    avatar(initials, props = {}) { return node("span", { className: "paxi-avatar", ...props }, initials); },
    divider() { return h("hr", { className: "paxi-divider" }); },
    image(src, alt = "", props = {}) {
      const source = props.src ?? src;
      const imageProps = { ...props };
      delete imageProps.src;
      return h("img", {
        src: source == null ? undefined : safeUrl(String(source), "Image source", true),
        alt: props.alt ?? alt,
        loading: props.loading ?? "lazy",
        ...imageProps
      });
    },
    link(label, href = "#", props = {}, onClick) {
      const target = typeof href === "string" && href.startsWith("/") && !href.startsWith("//")
        ? "#" + href
        : safeUrl(String(href), "Link href");
      const linkProps = { ...props };
      delete linkProps.href;
      const rel = props.target === "_blank"
        ? [...new Set((props.rel || "").split(/\s+/).filter(Boolean).concat(["noopener", "noreferrer"]))].join(" ")
        : props.rel;
      return node("a", {
        href: target,
        className: classes("paxi-link", props.className),
        ...linkProps,
        ...(rel ? { rel } : {}),
        onClick
      }, label);
    },
    spacer(size = 16) {
      const height = Math.max(0, Number(size) || 0);
      return h("div", { className: "paxi-spacer", style: { minHeight: height + "px" } });
    },
    empty(title, detail = "") {
      return node("div", { className: "paxi-empty" }, [
        h("strong", {}, title), h("span", {}, detail)
      ]);
    },
    table(columns, rows, props = {}) {
      if (!Array.isArray(columns) || !Array.isArray(rows)) {
        throw new TypeError("table() requires columns and rows arrays");
      }
      return h("div", { className: "paxi-table-wrap" },
        h("table", { className: "paxi-table", ...props },
          h("thead", {}, h("tr", {}, ...columns.map(column =>
            h("th", { scope: "col" }, column.label)
          ))),
          h("tbody", {}, ...rows.map(row => h("tr", {},
            ...columns.map(column => h("td", {},
              column.render ? column.render(row[column.key], row) : String(row[column.key] ?? "")
            ))
          )))
        )
      );
    }
  });
  return Object.freeze({ UI, h, Fragment });
}
