const json = value => JSON.stringify(value);

const emitTypePredicate = (expression, type) => {
  if (typeof type === 'string') {
    if (type === 'null') return `(${expression} === null)`;
    if (type === 'string' || type === 'number' || type === 'boolean') return `(typeof ${expression} === ${json(type)})`;
    return 'false';
  }
  if (!type || typeof type !== 'object') return 'false';
  const value = '__vdk_guard_value';
  if (type.kind === 'union') {
    const checks = type.types.map(item => emitTypePredicate(value, item)).join(' || ');
    return `((${value}) => { try { return (${checks}); } catch { return false; } })(${expression})`;
  }
  if (type.kind === 'array') {
    const check = `Array.isArray(${value}) && ${value}.every(__vdk_guard_item => ${emitTypePredicate('__vdk_guard_item', type.elementType)})`;
    return `((${value}) => { try { return (${check}); } catch { return false; } })(${expression})`;
  }
  if (type.kind === 'object') {
    const required = Object.entries(type.properties || {}).filter(([key]) => !(type.optionalProperties || []).includes(key));
    const optional = Object.entries(type.properties || {}).filter(([key]) => (type.optionalProperties || []).includes(key));
    const checks = [`(${value} !== null && typeof ${value} === 'object' && !Array.isArray(${value}))`];
    for (const [key, propertyType] of required) {
      const descriptor = `Object.getOwnPropertyDescriptor(${value}, ${json(key)})`;
      checks.push(`((__vdk_guard_descriptor = ${descriptor}) !== undefined && Object.prototype.hasOwnProperty.call(__vdk_guard_descriptor, 'value') && ${emitTypePredicate('__vdk_guard_descriptor.value', propertyType)})`);
    }
    for (const [key, propertyType] of optional) {
      const descriptor = `Object.getOwnPropertyDescriptor(${value}, ${json(key)})`;
      checks.push(`((__vdk_guard_descriptor = ${descriptor}) === undefined || (Object.prototype.hasOwnProperty.call(__vdk_guard_descriptor, 'value') && ${emitTypePredicate('__vdk_guard_descriptor.value', propertyType)}))`);
    }
    return `((${value}) => { try { let __vdk_guard_descriptor; return ${checks.join(' && ')}; } catch { return false; } })(${expression})`;
  }
  return 'false';
};

const emitValue = (value, states = new Map(), locals = new Set()) => {
  if (value && typeof value === 'object' && value.type === 'TypeGuardExpression') {
    const guarded = emitValue(value.value, states, locals);
    return emitTypePredicate(guarded, value.targetType);
  }
  if (value && typeof value === 'object' && value.type === 'BinaryExpression') {
    const operator = value.operator === '==' ? '===' : value.operator === '!=' ? '!==' : value.operator;
    return `(${emitValue(value.left, states, locals)} ${operator} ${emitValue(value.right, states, locals)})`;
  }
  if (value && typeof value === 'object' && value.type === 'AwaitExpression') {
    return `(await ${emitValue(value.argument, states, locals)})`;
  }
  if (value && typeof value === 'object' && value.type === 'UnaryExpression') {
    return `(${value.operator}${emitValue(value.argument, states, locals)})`;
  }
  if (value && typeof value === 'object' && value.type === 'IdentifierReference') {
    if (locals.has(value.name) || !states.has(value.name)) return value.name;
    return `__vdkState.getState()[${json(value.name)}]`;
  }
  if (value && typeof value === 'object' && value.type === 'MemberExpression') {
    return `${emitValue(value.object, states, locals)}?.${value.property}`;
  }
  if (value && typeof value === 'object' && value.type === 'CallExpression') {
    return `${emitValue(value.callee, states, locals)}(${value.args.map(item => emitValue(item, states, locals)).join(', ')})`;
  }
  if (value && typeof value === 'object' && value.type === 'ObjectLiteral') {
    return `{ ${Object.entries(value.value).map(([key, item]) => `${json(key)}: ${emitValue(item, states, locals)}`).join(', ')} }`;
  }
  if (Array.isArray(value)) return `[${value.map(item => emitValue(item, states, locals)).join(', ')}]`;
  return json(value);
};

function eventCode(handler, states, eventKey) {
  if (!handler) return 'undefined';
  const arg = handler.args[0];
  const prefix = eventKey === 'onSubmit' ? 'event?.preventDefault?.(); ' : '';
  if (handler.action === 'log') return `() => console.log(${json(arg)})`;
  if (handler.action === 'alert') return `() => globalThis.alert?.(${json(arg)})`;
  if (handler.action === 'navigate') return `() => { if (globalThis.location) globalThis.location.hash = ${json(arg)}.startsWith('/') ? ${json(arg)} : '/' + ${json(arg)}; }`;
  if (handler.action === 'increment') return `() => { __vdkState.update(${json(arg.name)}, value => value + 1); __paxiRender(); }`;
  if (handler.action === 'decrement') return `() => { __vdkState.update(${json(arg.name)}, value => value - 1); __paxiRender(); }`;
  if (handler.action === 'set') return `() => { __vdkState.setState({ ${json(handler.args[0].name)}: ${emitValue(handler.args[1], states)} }); __paxiRender(); }`;
  if (handler.action === 'update') return `(event) => { __vdkState.setState({ ${json(arg.name)}: event?.currentTarget?.value ?? '' }); __paxiRender(); }`;
  if (handler.action === 'captureKey') return `(event) => { __vdkState.setState({ ${json(arg.name)}: String(event?.key ?? '') }); __paxiRender(); }`;
  if (handler.action === 'preventDefault') return `(event) => { event?.preventDefault?.(); }`;
  if (handler.action === 'stopPropagation') return `(event) => { event?.stopPropagation?.(); }`;
  if (handler.action === 'invoke') {
    const [resultState, expression, errorState] = handler.args;
    const onSuccess = `__vdkState.setState({ ${json(resultState.name)}: __result${errorState ? `, ${json(errorState.name)}: ''` : ''} });`;
    const onError = errorState
      ? `__vdkState.setState({ ${json(errorState.name)}: String(__error?.message || __error).slice(0, 500) });`
      : `console.error('Vundeka action failed', __error);`;
    return `async (event) => { ${prefix}try { const __result = await ${emitValue(expression, states, new Set(['event']))}; ${onSuccess} } catch (__error) { ${onError} } __paxiRender(); }`;
  }
  if (handler.action === 'request') {
    const [state, method, path, body, errorState] = handler.args;
    const initial = states.get(state.name).initial;
    const assignment = typeof initial === 'string' ? 'JSON.stringify(__data)' : '__data';
    const hasBody = handler.args.length >= 4 && body !== null;
    const call = `__paxiHttp.${method.toLowerCase()}(${json(path)}${hasBody ? `, ${emitValue(body, states)}` : ''})`;
    const onFailure = errorState
      ? `__vdkState.setState({ ${json(errorState.name)}: 'Request failed: ' + __error.message });`
      : typeof initial === 'string' ? `__vdkState.setState({ ${json(state.name)}: 'Request failed: ' + __error.message });` : '';
    return `async (event) => { ${prefix}try { const __data = await ${call}; __vdkState.setState({ ${json(state.name)}: ${assignment}${errorState ? `, ${json(errorState.name)}: ''` : ''} }); __paxiRender(); } catch (__error) { ${onFailure} __paxiRender(); } }`;
  }
  return 'undefined';
}

function emitComponent(node, states, customComponents, locals = new Set()) {
  if (node.type === 'Each') {
    const itemLocals = new Set(locals);
    itemLocals.add(node.itemName);
    const body = node.children.map(child => emitComponent(child, states, customComponents, itemLocals)).join(', ');
    const selector = node.key ? `, (${node.itemName}) => ${emitValue(node.key, states, itemLocals)}` : '';
    return `UI.each(${emitValue(node.source, states, locals)}, (${node.itemName}, __vdkIndex) => [${body}]${selector})`;
  }
  if (node.type === 'If') {
    const whenTrue = node.consequent.map(child => emitComponent(child, states, customComponents, locals)).join(', ');
    const whenFalse = node.alternate.map(child => emitComponent(child, states, customComponents, locals)).join(', ');
    return `UI.when(${emitValue(node.condition, states, locals)}, () => UI.fragment(${whenTrue}), () => UI.fragment(${whenFalse}))`;
  }
  const children = node.children.map(child => emitComponent(child, states, customComponents, locals));
  const childArgs = children.length ? `, ${children.join(', ')}` : '';
  const a = node.args;
  if (customComponents.has(node.name)) {
    const definition = customComponents.get(node.name);
    const props = definition.params.map((name, index) => `${json(name)}: ${emitValue(a[index], states, locals)}`).join(', ');
    return `h(${node.name}, { ${props} }${childArgs})`;
  }
  switch (node.name) {
    case 'column': return `UI.column(${children.join(', ')})`;
    case 'row': return `UI.row(${children.join(', ')})`;
    case 'container': return `UI.container(${children.join(', ')})`;
    case 'card': return `UI.card(${children.join(', ')})`;
    case 'section': case 'header': case 'footer': case 'main': case 'nav': return `UI.${node.name}(${children.join(', ')})`;
    case 'form': return `UI.form(${eventProps(node, states)}${childArgs})`;
    case 'grid': return `UI.grid([${children.join(', ')}], ${json({ columns: node.named.columns ?? 2 })})`;
    case 'heading': return `UI.heading(${emitValue(a[0] ?? '', states, locals)}, ${json(node.named.level ?? a[1] ?? 2)})`;
    case 'text': case 'paragraph': return `UI.${node.name}(${emitValue(a[0] ?? '', states, locals)})`;
    case 'button': {
      const props = { ...node.named };
      if (props.ariaLabel) { props['aria-label'] = props.ariaLabel; delete props.ariaLabel; }
      const extra = Object.entries(props).map(([key, value]) => `${json(key)}: ${emitValue(value, states, locals)}`);
      for (const [eventKey, handler] of Object.entries(node.events || {})) {
        if (eventKey === 'onClick') continue;
        const name = eventKey.slice(2).toLowerCase();
        extra.push(`${json(`on${name[0].toUpperCase()}${name.slice(1)}`)}: ${eventCode(handler, states, eventKey)}`);
      }
      return `UI.button(${emitValue(a[0] ?? '', states, locals)}, ${eventCode(node.onClick, states, 'onClick')}, { ${extra.join(', ')} })`;
    }
    case 'badge': return `UI.badge(${emitValue(a[0] ?? '', states, locals)}, ${json(node.named.tone ?? a[1] ?? 'neutral')})`;
    case 'input': {
      const props = { ...node.named };
      if (props.ariaLabel) { props['aria-label'] = props.ariaLabel; delete props.ariaLabel; }
      const extra = Object.entries(props).map(([key, value]) => `${json(key)}: ${emitValue(value, states, locals)}`);
      for (const [eventKey, handler] of Object.entries(node.events || {})) {
        const name = eventKey.slice(2).toLowerCase();
        extra.push(`${json(`on${name[0].toUpperCase()}${name.slice(1)}`)}: ${eventCode(handler, states, eventKey)}`);
      }
      if (node.named.value?.type === 'IdentifierReference') extra.push(`${json('data-vdk-state')}: ${json(node.named.value.name)}`);
      return `UI.input({ ${extra.join(', ')} })`;
    }
    case 'textarea': {
      const props = { ...node.named };
      if (props.ariaLabel) { props['aria-label'] = props.ariaLabel; delete props.ariaLabel; }
      const extra = Object.entries(props).map(([key, value]) => `${json(key)}: ${emitValue(value, states, locals)}`);
      for (const [eventKey, handler] of Object.entries(node.events || {})) {
        const name = eventKey.slice(2).toLowerCase();
        extra.push(`${json(`on${name[0].toUpperCase()}${name.slice(1)}`)}: ${eventCode(handler, states, eventKey)}`);
      }
      if (node.named.value?.type === 'IdentifierReference') extra.push(`${json('data-vdk-state')}: ${json(node.named.value.name)}`);
      return `UI.textarea({ ${extra.join(', ')} })`;
    }
    case 'divider': return 'UI.divider()';
    case 'stat': return `UI.stat(${emitValue(a[0] ?? '', states, locals)}, ${emitValue(a[1] ?? '', states, locals)}, ${emitValue(a[2] ?? '', states, locals)})`;
    case 'avatar': return `UI.avatar(${emitValue(a[0] ?? '?', states, locals)})`;
    case 'empty': return `UI.empty(${emitValue(a[0] ?? '', states, locals)}, ${emitValue(a[1] ?? '', states, locals)})`;
    case 'link': return `UI.link(${emitValue(a[0] ?? 'Open', states, locals)}, ${emitValue(node.named.href ?? '#', states, locals)}, ${json({ target: node.named.target })}, ${eventCode(node.onClick, states, 'onClick')})`;
    case 'image': return `UI.image(${emitValue(node.named.src ?? '', states, locals)}, ${emitValue(node.named.alt ?? '', states, locals)}, ${json(Object.fromEntries(Object.entries(node.named).filter(([key]) => !['src', 'alt'].includes(key))))})`;
    case 'spacer': return `UI.spacer(${json(node.named.size ?? 16)})`;
    default: return `UI.empty('Unsupported component: ${node.name}')`;
  }
}

function eventProps(node, states) {
  const props = [];
  for (const [eventKey, handler] of Object.entries(node.events || {})) {
    const eventName = eventKey.slice(2).toLowerCase();
    props.push(`${json(`on${eventName[0].toUpperCase()}${eventName.slice(1)}`)}: ${eventCode(handler, states, eventKey)}`);
  }
  return props.length ? `{ ${props.join(', ')} }` : '{}';
}

function emitFunctionBody(fn, states) {
  let hasLoop = false;
  const emitStatements = (statements, inheritedLocals) => {
    const locals = new Set(inheritedLocals);
    const output = [];
    for (const statement of statements || []) {
      if (statement.type === 'VariableDeclaration') {
        output.push(`${statement.kind} ${statement.name} = ${emitValue(statement.value, states, locals)};`);
        locals.add(statement.name);
      } else if (statement.type === 'AssignmentStatement') {
        output.push(`${statement.name} = ${emitValue(statement.value, states, locals)};`);
      } else if (statement.type === 'ReturnStatement') {
        output.push(`return ${emitValue(statement.value, states, locals)};`);
      } else if (statement.type === 'ExpressionStatement') {
        output.push(`${emitValue(statement.value, states, locals)};`);
      } else if (statement.type === 'ForEachStatement') {
        hasLoop = true;
        const loopLocals = new Set(locals);
        loopLocals.add(statement.name);
        const body = emitStatements(statement.body, loopLocals).join(' ');
        const source = emitValue(statement.source, states, locals);
        output.push(`for (const ${statement.name} of ${source}) { if (++__vdk_total_loop_iterations > 100000) throw new RangeError('Vundeka loop iteration limit exceeded'); ${body} }`);
      } else if (statement.type === 'WhileStatement') {
        hasLoop = true;
        const body = emitStatements(statement.body, locals).join(' ');
        const condition = emitValue(statement.condition, states, locals);
        output.push(`while (${condition}) { if (++__vdk_total_loop_iterations > 100000) throw new RangeError('Vundeka loop iteration limit exceeded'); ${body} }`);
      } else if (statement.type === 'BreakStatement') {
        output.push('break;');
      } else if (statement.type === 'ContinueStatement') {
        output.push('continue;');
      } else if (statement.type === 'IfStatement') {
        const consequent = emitStatements(statement.consequent, locals).join(' ');
        const alternate = emitStatements(statement.alternate, locals).join(' ');
        output.push(`if (${emitValue(statement.condition, states, locals)}) { ${consequent} }${alternate ? ` else { ${alternate} }` : ''}`);
      }
    }
    return output;
  };
  const statements = emitStatements(fn.body || [{ type: 'ReturnStatement', value: fn.value }], new Set(fn.params)).join(' ');
  return `${hasLoop ? 'let __vdk_total_loop_iterations = 0; ' : ''}${statements}`;
}

export function generateModuleDeclarations(program, moduleId) {
  const states = new Map((program.app?.states || []).map(state => [state.name, state]));
  const customComponents = new Map((program.components || []).map(component => [component.name, component]));
  const constants = (program.constants || []).filter(item => item.moduleId === moduleId).map(item => `const ${item.name} = ${emitValue(item.value, states)};`).join('\n');
  const functions = (program.functions || []).filter(item => item.moduleId === moduleId).map(item => `${item.async ? 'async ' : ''}function ${item.name}(${item.params.join(', ')}) { ${emitFunctionBody(item, states)} }`).join('\n');
  const components = (program.components || []).filter(item => item.moduleId === moduleId).map(component => {
    const body = component.children.map(node => emitComponent(node, states, customComponents, new Set(component.params))).join(', ');
    const parameters = [...component.params, 'children = []'].join(', ');
    return `function ${component.name}({ ${parameters} } = {}) { return UI.fragment(${body}${body ? ', ' : ''}...children); }`;
  }).join('\n');
  return { constants, functions, components };
}
export function generate(program, options = {}) {
  const runtimeTarget = options.runtimeTarget ?? 'legacy';
  if (!['legacy', 'frontend'].includes(runtimeTarget)) {
    throw new TypeError('runtimeTarget must be "legacy" or "frontend"');
  }
  const mountSelector = options.mountSelector ?? '#app';
  if (typeof mountSelector !== 'string' || !/^#[A-Za-z][A-Za-z0-9_-]*$/.test(mountSelector)) {
    throw new TypeError('mountSelector must be a simple, valid element id selector');
  }
  const runtime = options.runtimeImport || (runtimeTarget === 'frontend'
    ? (options.development === true ? '/frontend/src/index.js' : '@vundeka/frontend')
    : '/packages/ui/index.js');
  const httpRuntime = options.httpRuntimeImport || '/packages/http/index.js';
  const stateRuntime = options.stateRuntimeImport || '/packages/state/index.js';
  const stdRuntime = options.stdRuntimeImport || '/packages/std';
  for (const [name, value] of [['runtimeImport', runtime], ['httpRuntimeImport', httpRuntime], ['stateRuntimeImport', stateRuntime], ['stdRuntimeImport', stdRuntime]]) {
    if (typeof value !== 'string' || !value || value.includes('\n') || value.includes('"')) throw new TypeError(`${name} must be a valid module specifier`);
  }
  const stateMap = new Map(program.app.states.map(state => [state.name, state]));
  const stateImport = stateMap.size ? `import { createStore } from ${json(stateRuntime)};\n` : '';
  const initialState = program.app.states.map(state => `${json(state.name)}: ${emitValue(state.initial)}`).join(', ');
  const stateDeclaration = stateMap.size
    ? runtimeTarget === 'frontend'
      ? `const __vdkInitialState = { ${initialState} };
const __vdkStates = globalThis.__VUNDEKA_HMR_STATES__ || (globalThis.__VUNDEKA_HMR_STATES__ = Object.create(null));
const __vdkStateKey = ${json(program.app.name)};
const __vdkState = __vdkStates[__vdkStateKey] || (__vdkStates[__vdkStateKey] = createStore(__vdkInitialState));
const __vdkCurrentState = __vdkState.getState();
const __vdkMissingState = Object.fromEntries(Object.entries(__vdkInitialState).filter(([key]) => !Object.hasOwn(__vdkCurrentState, key)));
if (Object.keys(__vdkMissingState).length) __vdkState.setState(__vdkMissingState);
`
      : `const __vdkState = createStore({ ${initialState} });\n`
    : '';
  const externalImports = [...new Map((program.externalImports || []).map(item => [`${item.source}\0${item.imported}\0${item.local}`, item])).values()]
    .map(item => item.imported === 'default'
      ? `import ${item.local} from ${json(item.runtimeSource)};`
      : `import { ${item.imported} as ${item.local} } from ${json(item.runtimeSource)};`).join('\n');
  const moduleCodegen = options.moduleCodegen || {};
  const moduleOrder = options.moduleCodegenOrder || [];
  const moduleFragments = moduleOrder.map(id => moduleCodegen[id] || generateModuleDeclarations(program, id));
  const rootConstants = (program.constants || []).filter(item => !item.moduleId).map(item => `const ${item.name} = ${emitValue(item.value, stateMap)};`);
  const rootFunctions = (program.functions || []).filter(item => !item.moduleId).map(item => `${item.async ? 'async ' : ''}function ${item.name}(${item.params.join(', ')}) { ${emitFunctionBody(item, stateMap)} }`);
  const valueDeclarations = [...moduleFragments.map(item => item.constants).filter(Boolean), ...rootConstants, ...moduleFragments.map(item => item.functions).filter(Boolean), ...rootFunctions].join('\n');
  const customComponents = new Map((program.components || []).map(component => [component.name, component]));
  const rootComponents = (program.components || []).filter(item => !item.moduleId).map(component => {
    const locals = new Set(component.params);
    const body = component.children.map(node => emitComponent(node, stateMap, customComponents, locals)).join(', ');
    const parameters = [...component.params, 'children = []'].join(', ');
    return `function ${component.name}({ ${parameters} } = {}) { return UI.fragment(${body}${body ? ', ' : ''}...children); }`;
  });
  const componentDeclarations = [...moduleFragments.map(item => item.components).filter(Boolean), ...rootComponents].join('\n');
  const pageEntries = program.app.pages.map((page, index) => {
    const route = page.route ?? (index === 0 ? '/' : `/${page.name.toLowerCase()}`);
    const nodes = page.children.map(node => emitComponent(node, stateMap, customComponents)).join(',\n      ');
    return `${json(route)}: () => [${nodes}]`;
  }).join(',\n  ');
  const hasHttp = program.imports.some(item => ['paxi/http', 'vundeka/http'].includes(item.source));
  const httpImport = hasHttp ? `import { createHttpClient } from ${json(httpRuntime)};\n` : '';
  const apiOverride = options.allowApiQueryOverride === true ? `const __vdkQuery = new URLSearchParams(globalThis.location?.search || '');\nconst __vdkApiOverride = __vdkQuery.get('api') || '';\n` : `const __vdkApiOverride = '';\n`;
  const httpClient = hasHttp ? `const __vdkConfig = globalThis.VUNDEKA_CONFIG || {};\n${apiOverride}const __vdkUsingApiOverride = Boolean(__vdkApiOverride);\nconst __paxiHttp = createHttpClient(__vdkApiOverride || __vdkConfig.apiBaseUrl || '', {\n  headers: __vdkUsingApiOverride ? {} : (__vdkConfig.headers || {}),\n  credentials: __vdkUsingApiOverride ? 'omit' : (__vdkConfig.credentials || 'same-origin'),\n  timeout: __vdkConfig.timeout ?? 15000,\n  allowedOrigins: __vdkConfig.allowedOrigins || [],\n  getToken: __vdkUsingApiOverride ? undefined : (typeof __vdkConfig.getToken === 'function' ? __vdkConfig.getToken : undefined)\n});\n` : '';

  const runtimeImports = runtimeTarget === 'frontend'
    ? `import { createCompilerRuntime, createDOMRenderer, h } from ${json(runtime)};\nconst { UI } = createCompilerRuntime();\nconst __paxiRenderer = createDOMRenderer();\n`
    : `import { UI, h, render } from ${json(runtime)};\n`;

  const routeAndMount = runtimeTarget === 'frontend'
    ? `const __paxiTarget = globalThis.document.querySelector(${json(mountSelector)}) || globalThis.document.body;\nfunction __paxiRoot() {\n  const __paxiRoute = __paxiCurrentRoute();\n  const __paxiPage = __paxiPages[__paxiRoute];\n  return UI.container(...(__paxiPage ? __paxiPage() : [UI.empty('Page not found', 'The requested page does not exist.') ]));\n}\nlet __paxiView = null;\nfunction __paxiRender() {\n  if (!__paxiView) {\n    __paxiView = __paxiRenderer.mount({ component: __paxiRoot, root: __paxiTarget });\n    return;\n  }\n  __paxiView.update({});\n}\nfunction __paxiDispose() {\n  globalThis.removeEventListener?.('hashchange', __paxiRender);\n  __paxiView?.dispose();\n  __paxiView = null;\n}\nglobalThis.addEventListener?.('hashchange', __paxiRender);\n__paxiRender();\n\nexport { __paxiRender, __paxiDispose };\n`
    : `const __paxiTarget = globalThis.document.querySelector(${json(mountSelector)}) || globalThis.document.body;\nfunction __paxiRender() {\n  const __paxiRoute = __paxiCurrentRoute();\n  const __paxiPage = __paxiPages[__paxiRoute];\n  const __paxiApp = UI.container(...(__paxiPage ? __paxiPage() : [UI.empty('Page not found', 'The requested page does not exist.') ]));\n  render(__paxiApp, __paxiTarget);\n}\nglobalThis.addEventListener?.('hashchange', __paxiRender);\n__paxiRender();\n\nexport { __paxiRender };\n`;

  return `// Generated by the Vundeka compiler alpha. Do not edit this file directly.\n${runtimeImports}${stateImport}${httpImport}${externalImports}${externalImports ? '\n' : ''}${stateDeclaration}${stateDeclaration ? '\n' : ''}${valueDeclarations}${valueDeclarations ? '\n\n' : ''}${componentDeclarations}${componentDeclarations ? '\n\n' : ''}${httpClient}const __paxiPages = {\n  ${pageEntries}\n};\nfunction __paxiCurrentRoute() {\n  const raw = globalThis.location?.hash?.slice(1) || '/';\n  const path = raw.split('?')[0] || '/';\n  return path.startsWith('/') ? path : '/' + path;\n}\n${routeAndMount}`;
}
