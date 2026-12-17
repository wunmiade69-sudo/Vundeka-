import { Fragment, isRawNode, isVNode, text } from './vdom.js';
import { createComponentRuntime, getContextProvider } from './hooks.js';
import { getAsyncComponentDefinition, isErrorBoundary, renderBoundaryFallback } from './async-components.js';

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

function isPromiseLike(value) {
  return value !== null && value !== undefined && typeof value.then === 'function';
}

function asyncComponentProps(vnode) {
  return {
    ...vnode.props,
    children: vnode.children.length === 0 ? undefined :
      vnode.children.length === 1 ? vnode.children[0] : vnode.children
  };
}

async function resolveServerAsyncComponent(definition, props, defaultTimeoutMs, resourceKey) {
  const options = definition.options || {};
  if (isPromiseLike(resourceKey)) {
    throw new TypeError('Async component loadKey must return a synchronous value');
  }
  const timeoutMs = options.timeoutMs > 0 ? options.timeoutMs : defaultTimeoutMs;
  const controller = new AbortController();
  let timer = null;
  try {
    const loading = Promise.resolve().then(() => definition.loader({
      signal: controller.signal,
      props,
      attempt: 0,
      resourceKey
    }));
    const loaded = timeoutMs > 0
      ? await Promise.race([
          loading,
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('Async component loading timed out after ' + timeoutMs + 'ms'));
            }, timeoutMs);
          })
        ])
      : await loading;
    const component = typeof loaded === 'function'
      ? loaded
      : loaded?.default ?? loaded?.component;
    if (typeof component !== 'function') {
      throw new TypeError('Async component loader must resolve to a function component or default export');
    }
    return component;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Shared VNode-to-HTML renderer. Async traversal is deliberately sequential:
 * component hook frames and error-boundary checkpoints must remain deterministic.
 */
function renderToStringInternal(tree, options = {}, asyncMode = false) {
  if (!isVNode(tree)) tree = text(tree);
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('SSR options must be an object');
  }
  const onError = typeof options.onError === 'function' ? options.onError : () => {};
  const asyncTimeoutMs = options.asyncTimeoutMs ?? 15000;
  if (!Number.isInteger(asyncTimeoutMs) || asyncTimeoutMs < 0 || asyncTimeoutMs > 600000) {
    throw new RangeError('SSR asyncTimeoutMs must be an integer between 0 and 600000');
  }
  const runtime = createComponentRuntime({ schedule() {}, onError });

  function renderChildren(children, contexts, path, depth) {
    if (!asyncMode) {
      return children.map((child, index) =>
        renderNode(child, contexts, childIdentity(path, child, index), depth + 1)
      ).join('');
    }
    return (async () => {
      let output = '';
      for (let index = 0; index < children.length; index += 1) {
        output += await renderNode(
          children[index],
          contexts,
          childIdentity(path, children[index], index),
          depth + 1
        );
      }
      return output;
    })();
  }

  function renderNode(vnode, contexts, path, depth = 0) {
    if (!isVNode(vnode)) throw new TypeError('SSR expected a Vundeka virtual node');
    if (depth > 256) throw new RangeError('SSR component tree exceeded the maximum depth of 256');
    if (isRawNode(vnode)) throw new TypeError('SSR cannot render caller-owned DOM nodes');

    if (vnode.type === Symbol.for('vundeka.text')) return escapeText(vnode.value);

    if (isErrorBoundary(vnode.type)) {
      const checkpoint = runtime.checkpoint();
      const renderFallback = error => {
        runtime.rollback(checkpoint);
        try { onError(error, { phase: 'ssr-boundary', path }); } catch {}
        const fallback = renderBoundaryFallback(vnode.props.fallback, {
          error,
          reset() { return false; },
          resetKey: vnode.props.resetKey
        }, null);
        return renderNode(fallback, contexts, path + '/fallback', depth + 1);
      };
      try {
        const output = renderChildren(vnode.children, contexts, path, depth);
        return isPromiseLike(output) ? output.catch(renderFallback) : output;
      } catch (error) {
        return renderFallback(error);
      }
    }

    if (vnode.type === Fragment) {
      const children = renderChildren(vnode.children, contexts, path, depth);
      const wrap = value => {
        const key = vnode.key === null ? '' : ' data-vdk-key="' + escapeAttribute(vnode.key) + '"';
        return '<vdk-fragment style="display:contents"' + key + '>' + value + '</vdk-fragment>';
      };
      return isPromiseLike(children) ? children.then(wrap) : wrap(children);
    }

    if (typeof vnode.type === 'function') {
      const componentProps = asyncComponentProps(vnode);
      const asyncDefinition = getAsyncComponentDefinition(vnode.type);
      if (asyncMode && asyncDefinition) {
        const componentOptions = asyncDefinition.options || {};
        const resourceKey = typeof componentOptions.loadKey === 'function'
          ? componentOptions.loadKey(componentProps)
          : undefined;
        return resolveServerAsyncComponent(
          asyncDefinition, componentProps, asyncTimeoutMs, resourceKey
        ).then(
          component => {
            const result = runtime.renderComponent(component, componentProps, path + '/async', contexts);
            if (!isVNode(result)) {
              throw new TypeError('SSR async components must resolve to Vundeka virtual nodes');
            }
            return renderNode(result, contexts, path + '/async-output', depth + 1);
          },
          error => {
            if (!asyncDefinition.hasErrorFallback) throw error;
            return renderNode(
              asyncDefinition.renderErrorFallback({
                error,
                retry() { return false; },
                props: componentProps,
                attempt: 0,
                resourceKey
              }),
              contexts,
              path + '/async-error',
              depth + 1
            );
          }
        );
      }

      const provider = getContextProvider(vnode.type);
      if (provider) {
        const nested = new Map(contexts);
        nested.set(provider.id, vnode.props.value);
        const children = renderChildren(vnode.children, nested, path, depth);
        const wrap = value => {
          const key = vnode.key === null ? '' : ' data-vdk-key="' + escapeAttribute(vnode.key) + '"';
          return '<vdk-fragment style="display:contents"' + key + '>' + value + '</vdk-fragment>';
        };
        return isPromiseLike(children) ? children.then(wrap) : wrap(children);
      }

      const result = runtime.renderComponent(vnode.type, componentProps, path, contexts);
      if (isPromiseLike(result)) {
        throw new TypeError('Async components must use createAsyncComponent() during server rendering');
      }
      if (!isVNode(result)) {
        throw new TypeError('SSR components must return Vundeka virtual nodes, not browser DOM nodes');
      }
      const html = renderNode(result, contexts, path + '/output', depth + 1);
      const wrap = value => vnode.key === null
        ? value
        : '<vdk-fragment data-vdk-key="' + escapeAttribute(vnode.key) + '">' + value + '</vdk-fragment>';
      return isPromiseLike(html) ? html.then(wrap) : wrap(html);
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
    const children = renderChildren(vnode.children, contexts, path, depth);
    const wrap = value => '<' + tag + attributes + '>' + value + '</' + tag + '>';
    return isPromiseLike(children) ? children.then(wrap) : wrap(children);
  }

  try {
    runtime.begin();
    const output = renderNode(tree, new Map(), '$root');
    if (!asyncMode) {
      if (isPromiseLike(output)) {
        throw new TypeError('renderToString() cannot resolve asynchronous components; use renderToStringAsync()');
      }
      runtime.commit({ runEffects: false });
      runtime.dispose();
      return output;
    }
    return Promise.resolve(output)
      .then(markup => {
        runtime.commit({ runEffects: false });
        return markup;
      })
      .catch(error => {
        runtime.abort();
        throw error;
      })
      .finally(() => runtime.dispose());
  } catch (error) {
    runtime.abort();
    runtime.dispose();
    throw error;
  }
}

/** Render a Vundeka VNode tree synchronously without running effects. */
export function renderToString(tree, options = {}) {
  return renderToStringInternal(tree, options, false);
}

/**
 * Render a Vundeka VNode tree asynchronously, awaiting createAsyncComponent()
 * loaders. Effects are never executed and async child traversal is deterministic.
 */
export function renderToStringAsync(tree, options = {}) {
  try {
    return Promise.resolve(renderToStringInternal(tree, options, true));
  } catch (error) {
    return Promise.reject(error);
  }
}

/** Alias emphasizing that the result is HTML markup, not a DOM node. */
export const renderToStaticMarkup = renderToString;


const HYDRATION_DATA_MAX_BYTES = 1_048_576;
const HYDRATION_DATA_MAX_DEPTH = 64;
const HYDRATION_DATA_MAX_NODES = 50_000;
const FORBIDDEN_HYDRATION_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function validateHydrationData(value) {
  const seen = new WeakSet(); let nodes = 0;
  function visit(current, depth, path) {
    nodes++;
    if (nodes > HYDRATION_DATA_MAX_NODES) throw new RangeError('Hydration data exceeds the maximum of ' + HYDRATION_DATA_MAX_NODES + ' values.');
    if (depth > HYDRATION_DATA_MAX_DEPTH) throw new RangeError('Hydration data exceeds the maximum nesting depth of ' + HYDRATION_DATA_MAX_DEPTH + '.');
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return;
    if (typeof current === 'number') { if (!Number.isFinite(current)) throw new TypeError('Hydration data contains a non-finite number at ' + path + '.'); return; }
    if (typeof current !== 'object') throw new TypeError('Hydration data contains a non-JSON value at ' + path + '.');
    if (seen.has(current)) throw new TypeError('Hydration data cannot contain circular references at ' + path + '.');
    seen.add(current);
    if (Array.isArray(current)) {
      for (let i=0;i<current.length;i++) {
        if (!Object.hasOwn(current,i)) throw new TypeError('Hydration data cannot contain sparse arrays at ' + path + '[' + i + '].');
        visit(current[i],depth+1,path+'['+i+']');
      }
    } else {
      const prototype=Object.getPrototypeOf(current);
      if (prototype!==Object.prototype && prototype!==null) throw new TypeError('Hydration data must contain only plain objects at ' + path + '.');
      if (Object.getOwnPropertySymbols(current).length) throw new TypeError('Hydration data cannot contain symbol keys at ' + path + '.');
      for (const key of Object.getOwnPropertyNames(current)) {
        if (FORBIDDEN_HYDRATION_KEYS.has(key)) throw new TypeError('Hydration data contains a forbidden key at ' + path + '.');
        const descriptor=Object.getOwnPropertyDescriptor(current,key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor,'value')) throw new TypeError('Hydration data cannot contain accessors or non-enumerable properties at ' + path + '.' + key + '.');
        visit(descriptor.value,depth+1,path+'.'+key);
      }
    }
    seen.delete(current);
  }
  visit(value,0,'$');
}
function hydrationByteLength(value) { return new TextEncoder().encode(value).length; }

/** Serialize bounded JSON-compatible initial data for safe inline transfer. */
export function serializeHydrationData(value) {
  validateHydrationData(value);
  const json=JSON.stringify(value);
  if (hydrationByteLength(json)>HYDRATION_DATA_MAX_BYTES) throw new RangeError('Hydration data exceeds the 1 MiB serialized size limit.');
  return json.replace(/[<>&\u2028\u2029]/g,character=>{
    switch(character) {
      case '<': return '\\u003c';
      case '>': return '\\u003e';
      case '&': return '\\u0026';
      case '\u2028': return '\\u2028';
      case '\u2029': return '\\u2029';
      default: return character;
    }
  });
}

/** Parse and validate data produced by serializeHydrationData(). */
export function deserializeHydrationData(serialized) {
  if (typeof serialized!=='string') throw new TypeError('Serialized hydration data must be a string.');
  if (hydrationByteLength(serialized)>HYDRATION_DATA_MAX_BYTES) throw new RangeError('Hydration data exceeds the 1 MiB serialized size limit.');
  let value; try { value=JSON.parse(serialized); } catch { throw new TypeError('Serialized hydration data is not valid JSON.'); }
  validateHydrationData(value); return value;
}

/** Render an application/json data block for client bootstrap. */
export function renderHydrationScript(value,id='__vundeka_hydration') {
  if (typeof id!=='string' || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(id)) throw new TypeError('Hydration script id must be a valid HTML id.');
  return '<script type="application/json" id="'+id+'">'+serializeHydrationData(value)+'</script>';
}
