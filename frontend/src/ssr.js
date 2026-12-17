import { Fragment, isRawNode, isVNode, text } from './vdom.js';
import { createComponentRuntime, getContextProvider } from './hooks.js';
import { isAsyncComponent, isErrorBoundary, renderBoundaryFallback } from './async-components.js';

const BOOLEAN_ATTRIBUTES = new Set([
  'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls',
  'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert',
  'ismap', 'itemscope', 'loop', 'multiple', 'muted', 'nomodule', 'novalidate',
  'open', 'playsinline', 'readonly', 'required', 'reversed', 'selected'
]);
const URL_ATTRIBUTES = new Set([
  'href', 'src', 'action', 'formaction', 'poster', 'cite', 'data', 'xlink:href'
]);
const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr'
]);
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

function escapeText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttribute(value) {
  return escapeText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function normalizeUrl(value, name) {
  const input = String(value).trim();
  const compact = input.replace(/[\u0000-\u0020\u007f]/g, '');
  const scheme = compact.match(/^([a-z][a-z0-9+.-]*:)/i)?.[1]?.toLowerCase();
  const allowed = ['http:', 'https:', 'mailto:', 'tel:', 'sms:', 'blob:'];
  if (scheme && !allowed.includes(scheme)) {
    throw new TypeError('SSR blocked ' + name + ' URL scheme ' + scheme);
  }
  if (scheme) {
    try { new URL(compact); }
    catch { throw new TypeError('SSR received an invalid ' + name + ' URL'); }
  }
  return input;
}

function serializeStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('SSR style must be an object of CSS property values');
  }
  const declarations = [];
  for (const [property, rawValue] of Object.entries(value)) {
    if (!/^(?:--[a-z0-9-]+|[a-z][a-zA-Z0-9]*)$/.test(property)) {
      throw new TypeError('SSR rejected CSS property ' + property);
    }
    if (rawValue === null || rawValue === undefined || rawValue === false) continue;
    const cssName = property.startsWith('--')
      ? property
      : property.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    const cssValue = typeof rawValue === 'number' ? String(rawValue) : rawValue;
    if (typeof cssValue !== 'string' || cssValue.length > 512 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/.test(cssValue) ||
        /(?:expression\s*\(|javascript\s*:|@import|url\s*\(\s*['"]?\s*javascript:)/i.test(cssValue)) {
      throw new TypeError('SSR rejected unsafe CSS value for ' + property);
    }
    declarations.push(cssName + ':' + cssValue.trim());
  }
  return declarations.join(';');
}

function serializeProps(vnode) {
  const attributes = [];
  const props = vnode.props || {};
  for (const [originalName, value] of Object.entries(props)) {
    if (originalName === 'ref' || originalName === 'children' || originalName === 'key') continue;
    if (originalName === 'dangerouslySetInnerHTML' || originalName === 'innerHTML' || originalName === 'outerHTML') {
      throw new TypeError('SSR does not support raw HTML injection');
    }
    if (/^on[A-Z]/.test(originalName)) {
      if (value !== null && value !== undefined && typeof value !== 'function') {
        throw new TypeError('SSR event props must be functions');
      }
      continue;
    }
    if (/^on/i.test(originalName)) {
      throw new TypeError('SSR event handlers must use camelCase names such as onClick');
    }

    const name = originalName === 'className'
      ? 'class'
      : originalName === 'htmlFor'
        ? 'for'
        : originalName;
    if (!/^[a-zA-Z_:][a-zA-Z0-9:._-]*$/.test(name)) {
      throw new TypeError('SSR rejected invalid attribute name ' + originalName);
    }
    if (name.toLowerCase() === 'srcdoc') {
      throw new TypeError('SSR does not allow the srcdoc attribute');
    }

    if (originalName === 'style') {
      if (value === null || value === undefined) continue;
      const style = serializeStyle(value);
      if (style) attributes.push('style="' + escapeAttribute(style) + '"');
      continue;
    }

    const lowerName = name.toLowerCase();
    if (BOOLEAN_ATTRIBUTES.has(lowerName)) {
      if (value === true) attributes.push(lowerName + '=""');
      else if (value !== false && value !== null && value !== undefined) {
        throw new TypeError('SSR boolean attribute ' + name + ' must be true or false');
      }
      continue;
    }
    if (value === null || value === undefined || value === false) continue;

    const safeValue = URL_ATTRIBUTES.has(lowerName)
      ? normalizeUrl(value, lowerName)
      : value === true ? '' : String(value);
    attributes.push(name + '="' + escapeAttribute(safeValue) + '"');
  }

  if (vnode.key !== null && !Object.hasOwn(props, 'data-vdk-key')) {
    attributes.push('data-vdk-key="' + escapeAttribute(vnode.key) + '"');
  }
  return attributes.length ? ' ' + attributes.join(' ') : '';
}

function childIdentity(path, child, index) {
  const segment = child.key === null
    ? 'i:' + index
    : 'k:' + encodeURIComponent(child.key);
  return path + '/' + segment;
}

/** Render a Vundeka VNode tree to an escaped HTML string without running effects. */
export function renderToString(tree, options = {}) {
  if (!isVNode(tree)) tree = text(tree);
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('SSR options must be an object');
  }
  const onError = typeof options.onError === 'function' ? options.onError : () => {};
  const runtime = createComponentRuntime({ schedule() {}, onError });
  let output;

  function renderNode(vnode, contexts, path, depth = 0) {
    if (!isVNode(vnode)) throw new TypeError('SSR expected a Vundeka virtual node');
    if (depth > 256) throw new RangeError('SSR component tree exceeded the maximum depth of 256');
    if (isRawNode(vnode)) throw new TypeError('SSR cannot render caller-owned DOM nodes');

    if (vnode.type === Symbol.for('vundeka.text')) return escapeText(vnode.value);

    if (isErrorBoundary(vnode.type)) {
      const checkpoint = runtime.checkpoint();
      try {
        return vnode.children.map((child, index) =>
          renderNode(child, contexts, childIdentity(path, child, index), depth + 1)
        ).join('');
      } catch (error) {
        runtime.rollback(checkpoint);
        try { onError(error, { phase: 'ssr-boundary', path }); } catch {}
        const fallback = renderBoundaryFallback(vnode.props.fallback, {
          error,
          reset() { return false; },
          resetKey: vnode.props.resetKey
        }, null);
        return renderNode(fallback, contexts, path + '/fallback', depth + 1);
      }
    }

    if (vnode.type === Fragment) {
      const children = vnode.children.map((child, index) =>
        renderNode(child, contexts, childIdentity(path, child, index), depth + 1)
      ).join('');
      const key = vnode.key === null ? '' : ' data-vdk-key="' + escapeAttribute(vnode.key) + '"';
      return '<vdk-fragment style="display:contents"' + key + '>' + children + '</vdk-fragment>';
    }

    if (typeof vnode.type === 'function') {
      const provider = getContextProvider(vnode.type);
      if (provider) {
        const nested = new Map(contexts);
        nested.set(provider.id, vnode.props.value);
        const children = vnode.children.map((child, index) =>
          renderNode(child, nested, childIdentity(path, child, index), depth + 1)
        ).join('');
        const key = vnode.key === null ? '' : ' data-vdk-key="' + escapeAttribute(vnode.key) + '"';
        return '<vdk-fragment style="display:contents"' + key + '>' + children + '</vdk-fragment>';
      }

      const componentProps = {
        ...vnode.props,
        children: vnode.children.length === 0 ? undefined :
          vnode.children.length === 1 ? vnode.children[0] : vnode.children
      };
      const result = runtime.renderComponent(vnode.type, componentProps, path, contexts);
      if (!isVNode(result)) {
        throw new TypeError('SSR components must return Vundeka virtual nodes, not browser DOM nodes');
      }
      const html = renderNode(result, contexts, path + '/output', depth + 1);
      return vnode.key === null ? html : '<vdk-fragment data-vdk-key="' + escapeAttribute(vnode.key) + '">' + html + '</vdk-fragment>';
    }

    if (typeof vnode.type !== 'string' || !/^[a-z][a-z0-9:-]*$/i.test(vnode.type)) {
      throw new TypeError('SSR rejected invalid element tag ' + String(vnode.type));
    }
    const tag = vnode.type.toLowerCase();
    if (RAW_TEXT_ELEMENTS.has(tag)) {
      throw new TypeError('SSR does not allow raw-text element ' + tag + ' in VNode trees');
    }
    const attributes = serializeProps(vnode);
    if (VOID_ELEMENTS.has(tag)) {
      if (vnode.children.length) throw new TypeError('SSR void element ' + tag + ' cannot have children');
      return '<' + tag + attributes + '>';
    }
    const children = vnode.children.map((child, index) =>
      renderNode(child, contexts, childIdentity(path, child, index), depth + 1)
    ).join('');
    return '<' + tag + attributes + '>' + children + '</' + tag + '>';
  }

  try {
    runtime.begin();
    output = renderNode(tree, new Map(), '$root');
    runtime.commit({ runEffects: false });
    return output;
  } catch (error) {
    runtime.abort();
    throw error;
  } finally {
    runtime.dispose();
  }
}

/** Alias emphasizing that the result is HTML markup, not a DOM node. */
export const renderToStaticMarkup = renderToString;
