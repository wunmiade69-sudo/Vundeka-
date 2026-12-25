import { createCompilerDiagnostic } from './diagnostics.js';
const COMPONENTS = new Set([
  'column', 'row', 'grid', 'container', 'card', 'section', 'header', 'footer', 'main', 'nav', 'form',
  'heading', 'text', 'paragraph', 'button', 'badge', 'input', 'textarea', 'divider', 'stat', 'avatar', 'empty', 'link', 'image', 'spacer'
]);
const ACTIONS = new Set(['log', 'alert', 'navigate', 'increment', 'decrement', 'set', 'update', 'request', 'invoke', 'captureKey', 'preventDefault', 'stopPropagation']);
const OPTIONS = {
  grid: new Set(['columns']), heading: new Set(['level']), badge: new Set(['tone']),
  button: new Set(['variant', 'disabled', 'title', 'ariaLabel', 'type']),
  input: new Set(['type', 'placeholder', 'name', 'value', 'disabled', 'required', 'ariaLabel', 'autocomplete', 'min', 'max']),
  textarea: new Set(['id', 'placeholder', 'name', 'value', 'disabled', 'required', 'ariaLabel', 'rows', 'cols', 'wrap', 'spellcheck', 'maxLength', 'autocomplete', 'autoCapitalize', 'readOnly']),
  link: new Set(['href', 'target']), spacer: new Set(['size']), image: new Set(['src', 'alt', 'width', 'height', 'loading'])
};
const isReference = value => value && typeof value === 'object' && value.type === 'IdentifierReference';
const isMember = value => value && typeof value === 'object' && value.type === 'MemberExpression';
const isObjectLiteral = value => value && typeof value === 'object' && value.type === 'ObjectLiteral';
const isCall = value => value && typeof value === 'object' && value.type === 'CallExpression';
const isBinary = value => value && typeof value === 'object' && value.type === 'BinaryExpression';
const isUnary = value => value && typeof value === 'object' && value.type === 'UnaryExpression';
const isAwait = value => value && typeof value === 'object' && value.type === 'AwaitExpression';
const isPromiseType = value => value !== null && typeof value === 'object' && value.kind === 'promise';
const isLiteral = value => value === null || ['string', 'number', 'boolean'].includes(typeof value) || (Array.isArray(value) && value.every(isLiteral)) || (isObjectLiteral(value) && Object.values(value.value).every(isLiteral));

// Evaluate only side-effect-free primitive expressions. Unknown identifiers,
// calls, member reads and unsupported operators remain unknown, never guessed.
const evaluateStaticValue = (expression, depth = 0) => {
  if (depth > 32) return { known: false, value: undefined };
  if (expression === null || ['string', 'number', 'boolean'].includes(typeof expression)) {
    return { known: true, value: expression };
  }
  if (isUnary(expression)) {
    const operand = evaluateStaticValue(expression.argument, depth + 1);
    if (!operand.known) return { known: false, value: undefined };
    if (expression.operator === '!' && typeof operand.value === 'boolean') {
      return { known: true, value: !operand.value };
    }
    if (expression.operator === '-' && typeof operand.value === 'number') {
      const value = -operand.value;
      return Number.isFinite(value) ? { known: true, value } : { known: false, value: undefined };
    }
    return { known: false, value: undefined };
  }
  if (!isBinary(expression)) return { known: false, value: undefined };

  const left = evaluateStaticValue(expression.left, depth + 1);
  if (expression.operator === '&&' && left.known && typeof left.value === 'boolean' && !left.value) {
    return { known: true, value: false };
  }
  if (expression.operator === '||' && left.known && typeof left.value === 'boolean' && left.value) {
    return { known: true, value: true };
  }
  const right = evaluateStaticValue(expression.right, depth + 1);
  if (!left.known || !right.known) return { known: false, value: undefined };

  const a = left.value;
  const b = right.value;
  switch (expression.operator) {
    case '&&':
      return typeof a === 'boolean' && typeof b === 'boolean'
        ? { known: true, value: a && b }
        : { known: false, value: undefined };
    case '||':
      return typeof a === 'boolean' && typeof b === 'boolean'
        ? { known: true, value: a || b }
        : { known: false, value: undefined };
    case '==':
      return { known: true, value: a === b };
    case '!=':
      return { known: true, value: a !== b };
    case '<':
    case '<=':
    case '>':
    case '>=': {
      if (typeof a !== typeof b || !['number', 'string'].includes(typeof a)) {
        return { known: false, value: undefined };
      }
      if (expression.operator === '<') return { known: true, value: a < b };
      if (expression.operator === '<=') return { known: true, value: a <= b };
      if (expression.operator === '>') return { known: true, value: a > b };
      return { known: true, value: a >= b };
    }
    case '+':
    case '-':
    case '*':
    case '/':
    case '%': {
      if (typeof a !== 'number' || typeof b !== 'number') return { known: false, value: undefined };
      let value;
      if (expression.operator === '+') value = a + b;
      else if (expression.operator === '-') value = a - b;
      else if (expression.operator === '*') value = a * b;
      else if (expression.operator === '/') value = a / b;
      else value = a % b;
      return Number.isFinite(value)
        ? { known: true, value }
        : { known: false, value: undefined };
    }
    default:
      return { known: false, value: undefined };
  }
};
const evaluateStaticBoolean = expression => {
  const result = evaluateStaticValue(expression);
  return result.known && typeof result.value === 'boolean' ? result.value : null;
};
const MAX_TYPE_ANNOTATION_DEPTH = 32;
const MAX_UNION_MEMBERS = 32;
const PRIMITIVE_TYPES = new Set(['string', 'number', 'boolean', 'null']);
const isObjectType = value => value !== null && typeof value === 'object' && value.kind === 'object';
const isArrayType = value => value !== null && typeof value === 'object' && value.kind === 'array';
const isUnionType = value => value !== null && typeof value === 'object' && value.kind === 'union';
const isValidDeclaredType = (type, depth = 0) => {
  if (typeof type === 'string') return PRIMITIVE_TYPES.has(type);
  if (depth >= MAX_TYPE_ANNOTATION_DEPTH) return false;
  if (isArrayType(type)) return Object.hasOwn(type, 'elementType') && isValidDeclaredType(type.elementType, depth + 1);
  if (isUnionType(type)) return Array.isArray(type.types) && type.types.length >= 2 && type.types.length <= MAX_UNION_MEMBERS && type.types.every(item => isValidDeclaredType(item, depth + 1));
  if (!isObjectType(type) || !type.properties || typeof type.properties !== 'object' || Array.isArray(type.properties)) return false;
  const optional = type.optionalProperties || [];
  return Array.isArray(optional) &&
    optional.every(key => typeof key === 'string' && Object.hasOwn(type.properties, key)) &&
    new Set(optional).size === optional.length &&
    Object.values(type.properties).every(property => isValidDeclaredType(property, depth + 1));
};
const describeDeclaredType = (type, depth = 0) => {
  if (depth > MAX_TYPE_ANNOTATION_DEPTH) return '…';
  if (typeof type === 'string') return type;
  if (isArrayType(type)) return `${describeDeclaredType(type.elementType, depth + 1)}[]`;
  if (isPromiseType(type)) return `Promise<${describeDeclaredType(type.valueType, depth + 1)}>`;
  if (isUnionType(type)) return type.types.map(item => describeDeclaredType(item, depth + 1)).join(' | ');
  if (!isObjectType(type)) return 'unknown';
  const optional = new Set(type.optionalProperties || []);
  return `{ ${Object.entries(type.properties || {}).map(([key, value]) => `${key}${optional.has(key) ? '?' : ''}: ${describeDeclaredType(value, depth + 1)}`).join(', ')} }`;
};
const isTypeAssignable = (expected, actual, depth = 0) => {
  if (actual === 'never') return true;
  if (expected === 'never') return false;
  if (typeof expected === 'string') return typeof actual === 'string' && expected === actual;
  if (depth >= MAX_TYPE_ANNOTATION_DEPTH) return false;
  if (isPromiseType(expected) || isPromiseType(actual)) return isPromiseType(expected) && isPromiseType(actual) && isTypeAssignable(expected.valueType, actual.valueType, depth + 1);
  if (isUnionType(actual)) return actual.types.every(option => isTypeAssignable(expected, option, depth + 1));
  if (isUnionType(expected)) return expected.types.some(option => isTypeAssignable(option, actual, depth + 1));
  if (isArrayType(expected)) return isArrayType(actual) && isTypeAssignable(expected.elementType, actual.elementType, depth + 1);
  if (isObjectType(expected) && isObjectType(actual)) {
    const expectedOptional = new Set(expected.optionalProperties || []);
    const actualOptional = new Set(actual.optionalProperties || []);
    return Object.entries(expected.properties || {}).every(([key, type]) => {
      if (!Object.hasOwn(actual.properties || {}, key)) return expectedOptional.has(key);
      if (actualOptional.has(key) && !expectedOptional.has(key)) return false;
      return isTypeAssignable(type, actual.properties[key], depth + 1);
    });
  }
  return false;
};
const unionType = types => {
  const flattened = [];
  for (const type of types) {
    if (isUnionType(type)) flattened.push(...type.types);
    else flattened.push(type);
  }
  const unique = [];
  for (const type of flattened) {
    if (!unique.some(existing => JSON.stringify(existing) === JSON.stringify(type))) unique.push(type);
  }
  if (unique.length > MAX_UNION_MEMBERS) return null;
  return unique.length === 1 ? unique[0] : { kind: 'union', types: unique };
};
const narrowType = (sourceType, guardType, keepMatching) => {
  if (!sourceType || !guardType) return null;
  const members = isUnionType(sourceType) ? sourceType.types : [sourceType];
  const narrowed = members.filter(member => isTypeAssignable(guardType, member) === keepMatching);
  if (narrowed.length === 0) return 'never';
  return unionType(narrowed);
};

const inferBinaryOperatorType = (operator, left, right) => {
  if (!left || !right) return null;
  if (operator === '&&' || operator === '||') {
    return left === 'boolean' && right === 'boolean' ? 'boolean' : null;
  }
  if (operator === '==' || operator === '!=') {
    return isTypeAssignable(left, right) || isTypeAssignable(right, left) ? 'boolean' : null;
  }
  if (['<', '<=', '>', '>='].includes(operator)) {
    return left === right && (left === 'number' || left === 'string') ? 'boolean' : null;
  }
  if (operator === '+' && left === 'string' && right === 'string') return 'string';
  if (['+', '-', '*', '/', '%'].includes(operator) && left === 'number' && right === 'number') return 'number';
  return null;
};
const inferLiteralType = (value, depth = 0) => {
  if (depth > MAX_TYPE_ANNOTATION_DEPTH) return null;
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: 'array', elementType: 'never' };
    return { kind: 'array', elementType: unionType(value.map(item => inferLiteralType(item, depth + 1)).filter(Boolean)) };
  }
  if (isObjectLiteral(value)) {
    const properties = Object.create(null);
    for (const [key, item] of Object.entries(value.value || {})) properties[key] = inferLiteralType(item, depth + 1);
    return { kind: 'object', properties, optionalProperties: [] };
  }
  return typeof value;
};
const getArrayElementType = type => {
  if (!isArrayType(type)) return null;
  const elementType = type.elementType;
  if (!elementType || elementType === 'never') return 'unknown';
  const candidates = isUnionType(elementType) ? elementType.types : [elementType];
  if (candidates.every(isObjectType)) {
    const properties = Object.create(null);
    for (const [key, propertyType] of Object.entries(candidates[0].properties || {})) {
      if (candidates.every(item =>
        Object.hasOwn(item.properties || {}, key) &&
        isTypeAssignable(propertyType, item.properties[key]) &&
        isTypeAssignable(item.properties[key], propertyType)
      )) properties[key] = propertyType;
    }
    return { kind: 'object', properties, optionalProperties: [] };
  }
  return elementType;
};
const JS_RESERVED = new Set(['await','break','case','catch','class','const','continue','debugger','default','delete','do','else','enum','export','extends','false','finally','for','function','if','import','in','instanceof','let','new','null','return','super','switch','this','throw','true','try','typeof','var','void','while','with','yield','UI','h','render','createHttpClient','URLSearchParams']);
const validPath = path => typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') && !/[?#]/.test(path);
const OBJECT_METHODS = {
  sessionStore: { get: [0, 0], set: [1, 1], clear: [0, 0] },
  authClient: { initialize: [0, 0], getSession: [0, 0], getUser: [0, 1], getAccessToken: [0, 1], signIn: [1, 2], signUp: [1, 2], signOut: [0, 1], refreshSession: [0, 1], dispose: [0, 0] },
  dataClient: { table: [1, 1, 'dataTable'], from: [1, 1, 'dataTable'] },
  dataTable: { select: [0, 1], findOne: [1, 2], insert: [1, 2], update: [1, 2], remove: [0, 1], delete: [0, 1], upsert: [1, 2] }
};

export function analyze(program) {
  const diagnostics = [];
  const add = (message, node, code = 'PAXI2xxx') => diagnostics.push(createCompilerDiagnostic({
    severity: 'error',
    code,
    message,
    line: node?.line ?? 1,
    column: node?.column ?? 1,
    file: node?.sourceFile,
    sourceText: node?.sourceText,
    startOffset: node?.startOffset,
    endOffset: node?.endOffset
  }));
  const addWarning = (message, node, code) => diagnostics.push(createCompilerDiagnostic({
    severity: 'warning',
    code,
    message,
    line: node?.line ?? 1,
    column: node?.column ?? 1,
    file: node?.sourceFile,
    sourceText: node?.sourceText,
    startOffset: node?.startOffset,
    endOffset: node?.endOffset
  }));
  const uiImports = program.imports.filter(item => ['paxi/ui', 'vundeka/ui'].includes(item.source) && item.local === 'UI');
  const httpImports = program.imports.filter(item => ['paxi/http', 'vundeka/http'].includes(item.source) && item.local === 'HTTP');
  const invalidImports = program.imports.filter(item => !((['paxi/ui', 'vundeka/ui'].includes(item.source) && item.local === 'UI') || (['paxi/http', 'vundeka/http'].includes(item.source) && item.local === 'HTTP')));
  if (uiImports.length !== 1 || invalidImports.length > 0 || program.imports.length !== uiImports.length + httpImports.length || httpImports.length > 1) {
    add('Import UI from "vundeka/ui" is required. Optional HTTP support uses import HTTP from "vundeka/http".', program.imports[0], 'PAXI2005');
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(program.app.name)) add('Application names must start with a letter and contain only letters, numbers or underscores', program.app, 'PAXI2006');


  const routes = new Set();
  program.app.pages.forEach((page, index) => {
    const route = page.route ?? (index === 0 ? '/' : `/${page.name.toLowerCase()}`);
    if (!validPath(route)) add('Page routes must be local paths beginning with / and cannot contain query strings, fragments or backslashes', page, 'PAXI2044');
    if (routes.has(route)) add(`Duplicate page route "${route}"`, page, 'PAXI2045');
    routes.add(route);
    page.route = route;
  });

  const states = new Map();
  for (const state of program.app.states) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(state.name) || JS_RESERVED.has(state.name) || state.name.startsWith('__vdk') || state.name.startsWith('__paxi')) add('State names must be valid non-reserved identifiers and cannot use reserved compiler prefixes', state, 'PAXI2025');
    if (states.has(state.name)) add(`Duplicate state variable "${state.name}"`, state, 'PAXI2026');
    if (!isLiteral(state.initial)) add('State initial values must be literals, arrays or object records containing literal values', state, 'PAXI2027');
    const inferredType = inferLiteralType(state.initial);
    if (state.annotation) {
      if (!isValidDeclaredType(state.annotation)) {
        add(`Unsupported state type "${describeDeclaredType(state.annotation)}". Object types may contain string, number, boolean and nested object properties.`, state, 'VDKC0008');
      } else if (!isTypeAssignable(state.annotation, inferredType)) {
        if (typeof state.annotation === 'string') {
          add(`State "${state.name}" is annotated as ${state.annotation}, but its initial value has type ${describeDeclaredType(inferredType)}.`, state, 'VDKC0008');
        } else {
          add(`State "${state.name}" has an initial value that does not match declared type ${describeDeclaredType(state.annotation)}.`, state, 'VDKC0008');
        }
      }
    }
    state.inferredType = state.annotation || inferredType;
    states.set(state.name, state);
  }
  const componentDefinitions = new Map();
  const functionDefinitions = new Map();
  const constantDefinitions = new Map();
  const constantOrder = new Map((program.constants || []).map((constant, index) => [constant.name, index]));
  const valueBindings = program.valueBindings instanceof Map ? program.valueBindings : new Map();
  const declaredNames = new Set();
  for (const component of program.components || []) {
    if (declaredNames.has(component.name)) add(`Duplicate declaration ${JSON.stringify(component.name)}`, component, 'PAXI2080');
    declaredNames.add(component.name);
    if (!/^[A-Z][A-Za-z0-9_]*$/.test(component.name) || JS_RESERVED.has(component.name) || component.name.startsWith('__')) {
      add('Custom component names must start with an uppercase letter and use valid non-reserved identifiers', component, 'PAXI2060');
    }
    if (COMPONENTS.has(component.name.toLowerCase()) || componentDefinitions.has(component.name) || states.has(component.name)) add(`Duplicate or reserved custom component "${component.name}"`, component, 'PAXI2061');
    const seenParams = new Set();
    const paramTypes = component.paramTypes || {};
    for (const param of component.params) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || JS_RESERVED.has(param) || param.startsWith('__') || param === 'children' || seenParams.has(param)) {
        add(`Invalid, duplicate or conflicting component parameter "${param}"`, component, 'PAXI2062');
      }
      if (Object.hasOwn(paramTypes, param) && !isValidDeclaredType(paramTypes[param])) {
        add(`Unsupported type "${describeDeclaredType(paramTypes[param])}" for component prop "${param}". Supported types are string, number, boolean and nested object records.`, component, 'VDKC0008');
      }
      seenParams.add(param);
    }
    componentDefinitions.set(component.name, component);
  }
  for (const fn of program.functions || []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(fn.name) || JS_RESERVED.has(fn.name) || fn.name.startsWith('__')) add('Function names must be valid non-reserved identifiers', fn, 'PAXI2081');
    if (declaredNames.has(fn.name) || states.has(fn.name)) add(`Duplicate or conflicting function ${JSON.stringify(fn.name)}`, fn, 'PAXI2082');
    declaredNames.add(fn.name);
    const params = new Set();
    const paramTypes = fn.paramTypes || {};
    for (const param of fn.params) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || JS_RESERVED.has(param) || param.startsWith('__') || params.has(param) || states.has(param)) add(`Invalid or duplicate function parameter ${JSON.stringify(param)}`, fn, 'PAXI2083');
      params.add(param);
      if (Object.hasOwn(paramTypes, param) && !isValidDeclaredType(paramTypes[param])) {
        add(`Unsupported type "${describeDeclaredType(paramTypes[param])}" for parameter "${param}". Supported types are string, number, boolean and nested object records.`, fn, 'VDKC0008');
      }
    }
    if (fn.returnType && !isValidDeclaredType(fn.returnType)) {
      add(`Unsupported return type "${describeDeclaredType(fn.returnType)}" for function "${fn.name}". Supported types are string, number, boolean and nested object records.`, fn, 'VDKC0008');
    }
    if (fn.returnType) {
      for (const parameter of fn.params) {
        if (!isValidDeclaredType(fn.paramTypes?.[parameter])) {
          add(`Parameter "${parameter}" in typed function "${fn.name}" requires an explicit supported type annotation.`, fn, 'VDKC0008');
        }
      }
    }
    functionDefinitions.set(fn.name, fn);
  }
  for (const constant of program.constants || []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(constant.name) || JS_RESERVED.has(constant.name) || constant.name.startsWith('__')) add('Constant names must be valid non-reserved identifiers', constant, 'PAXI2084');
    if (declaredNames.has(constant.name) || states.has(constant.name)) add(`Duplicate or conflicting constant ${JSON.stringify(constant.name)}`, constant, 'PAXI2085');
    declaredNames.add(constant.name);
    constantDefinitions.set(constant.name, constant);
  }

  const toolDefinitions = new Map();
  const capabilityPattern = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/;
  for (const tool of program.tools || []) {
    if (!/^[a-z][A-Za-z0-9_]*$/.test(tool.name) || JS_RESERVED.has(tool.name) || tool.name.startsWith('__')) {
      add('Tool names must start with a lowercase letter and use valid non-reserved identifiers', tool, 'VDKC0008');
    }
    if (declaredNames.has(tool.name) || states.has(tool.name)) add(`Duplicate or conflicting tool declaration "${tool.name}"`, tool, 'PAXI2080');
    declaredNames.add(tool.name);
    const params = new Set();
    for (const param of tool.params || []) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || JS_RESERVED.has(param) || param.startsWith('__') || params.has(param)) {
        add(`Invalid or duplicate tool parameter "${param}"`, tool, 'VDKC0008');
      }
      params.add(param);
      if (!isValidDeclaredType(tool.paramTypes?.[param])) add(`Tool parameter "${param}" requires a supported type`, tool, 'VDKC0008');
    }
    if (!isValidDeclaredType(tool.returnType)) add('Tool declarations require a supported output type', tool, 'VDKC0008');
    if (typeof tool.capability !== 'string' || tool.capability.length > 128 || !capabilityPattern.test(tool.capability)) {
      add('Tool capability must be a scoped identifier such as "catalog.read"', tool, 'VDKC0008');
    }
    if (!['read', 'write'].includes(tool.effect)) add('Tool effect must be read or write', tool, 'VDKC0008');
    if (!['required', 'none'].includes(tool.approval)) add('Tool approval must be required or none', tool, 'VDKC0008');
    if (tool.effect === 'write' && tool.approval !== 'required') add('Write tools must require explicit approval in the initial agent-contract milestone', tool, 'VDKC0008');
    if (typeof tool.host !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(tool.host)) {
      add('Tool host binding must be a valid logical identifier; credentials must not appear in source', tool, 'VDKC0008');
    }
    toolDefinitions.set(tool.name, tool);
  }
  for (const agent of program.agents || []) {
    if (!/^[A-Z][A-Za-z0-9_]*$/.test(agent.name) || JS_RESERVED.has(agent.name) || agent.name.startsWith('__')) {
      add('Agent names must start with an uppercase letter and use valid non-reserved identifiers', agent, 'VDKC0008');
    }
    if (declaredNames.has(agent.name) || states.has(agent.name)) add(`Duplicate or conflicting agent declaration "${agent.name}"`, agent, 'PAXI2080');
    declaredNames.add(agent.name);
    if (!isValidDeclaredType(agent.inputType)) add('Agent input requires a supported declared type', agent, 'VDKC0008');
    if (!isValidDeclaredType(agent.outputType)) add('Agent output requires a supported declared type', agent, 'VDKC0008');
    if (typeof agent.model !== 'string' || !/^[A-Za-z][A-Za-z0-9_.]{0,127}$/.test(agent.model) || /^(sk-|AIza|gh[pousr]_|xox[baprs]-)/i.test(agent.model)) {
      add('Agent model must reference a logical host-configured model profile, not a provider credential', agent, 'VDKC0008');
    }
    if (!['turn', 'session', 'user'].includes(agent.memory)) add('Agent memory scope must be turn, session or user', agent, 'VDKC0008');
    if (!Array.isArray(agent.tools)) add('Agent declarations must define a tools list', agent, 'VDKC0008');
    if (!Array.isArray(agent.capabilities)) add('Agent declarations must define a capabilities list', agent, 'VDKC0008');
    const capabilities = Array.isArray(agent.capabilities) ? agent.capabilities : [];
    const capabilitySet = new Set();
    for (const capability of capabilities) {
      if (typeof capability !== 'string' || capability.length > 128 || !capabilityPattern.test(capability)) add('Agent capabilities must be scoped identifiers such as "catalog.read"', agent, 'VDKC0008');
      if (capabilitySet.has(capability)) add(`Duplicate agent capability "${capability}"`, agent, 'VDKC0008');
      capabilitySet.add(capability);
    }
    const selectedTools = new Set();
    for (const name of Array.isArray(agent.tools) ? agent.tools : []) {
      if (selectedTools.has(name)) add(`Duplicate tool "${name}" in agent "${agent.name}"`, agent, 'VDKC0008');
      selectedTools.add(name);
      const tool = toolDefinitions.get(name);
      if (!tool) add(`Agent "${agent.name}" references unknown tool "${name}"`, agent, 'VDKC0008');
      else if (!capabilitySet.has(tool.capability)) add(`Agent "${agent.name}" must declare capability "${tool.capability}" required by tool "${name}"`, agent, 'VDKC0008');
    }
    const limits = agent.limits || {};
    const allowedLimits = { maxSteps: [1, 100], timeoutMs: [1, 300000], maxOutputBytes: [1, 1048576] };
    for (const [key, value] of Object.entries(limits)) {
      const bounds = allowedLimits[key];
      if (!bounds) add(`Unknown agent execution limit "${key}"`, agent, 'VDKC0008');
      else if (!Number.isSafeInteger(value) || value < bounds[0] || value > bounds[1]) add(`Agent limit "${key}" must be an integer between ${bounds[0]} and ${bounds[1]}`, agent, 'VDKC0008');
    }
    for (const [key, bounds] of Object.entries(allowedLimits)) {
      if (!Object.hasOwn(limits, key)) add(`Agent declarations must define "${key}" in limits`, agent, 'VDKC0008');
    }
  }

  const valueType = value => {
    if (isReference(value)) {
      const binding = valueBindings.get(value.name);
      if (binding?.returns) return binding.returns;
      const constant = constantDefinitions.get(value.name);
      return constant ? valueType(constant.value) : null;
    }
    if (isCall(value)) return callSignature(value)?.returns || null;
    if (isBinary(value) || isUnary(value)) return inferTypeDescriptor(value);
    return null;
  };
  const memberRootBinding = value => {
    if (isReference(value)) return valueBindings.get(value.name) || null;
    if (isMember(value)) return memberRootBinding(value.object);
    return null;
  };
  const memberSignature = member => {
    if (!isMember(member)) return null;
    const binding = memberRootBinding(member.object);
    if (binding?.kind === 'npm') return { minArgs: 0, maxArgs: 64 };
    if (isReference(member.object) && binding?.kind === 'namespace') {
      const exported = binding.members.get(member.property);
      return exported?.type === 'function' ? exported : null;
    }
    const type = valueType(member.object);
    const signature = OBJECT_METHODS[type]?.[member.property];
    return signature ? { minArgs: signature[0], maxArgs: signature[1], ...(signature[2] ? { returns: signature[2] } : {}) } : null;
  };
  const callSignature = expression => {
    if (!isCall(expression)) return null;
    if (isReference(expression.callee)) {
      const binding = valueBindings.get(expression.callee.name);
      if (binding?.kind === 'function' || binding?.kind === 'npm') return binding;
      const local = functionDefinitions.get(expression.callee.name);
      if (local) return {
        minArgs: local.params.length,
        maxArgs: local.params.length,
        paramTypes: local.paramTypes || {},
        paramNames: local.params,
        returns: local.async ? { kind: 'promise', valueType: local.inferredReturnType || local.returnType || 'unknown' } : (local.inferredReturnType || local.returnType || null)
      };
      return null;
    }
    if (isMember(expression.callee)) return memberSignature(expression.callee);
    return null;
  };
  const inferTypeDescriptor = (value, localTypes = new Map(), depth = 0) => {
    if (depth > MAX_TYPE_ANNOTATION_DEPTH) return null;
    if (value === null) return 'null';
    if (Array.isArray(value)) {
      if (value.length === 0) return { kind: 'array', elementType: 'never' };
      const elements = value.map(item => inferTypeDescriptor(item, localTypes, depth + 1));
      if (elements.some(item => !item)) return null;
      const elementType = unionType(elements);
      if (!elementType) return null;
      return { kind: 'array', elementType };
    }
    if (isObjectLiteral(value)) {
      const properties = Object.create(null);
      for (const [key, item] of Object.entries(value.value || {})) {
        const inferred = inferTypeDescriptor(item, localTypes, depth + 1);
        if (!inferred) return null;
        properties[key] = inferred;
      }
      return { kind: 'object', properties, optionalProperties: [] };
    }
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return typeof value;
    if (isBinary(value)) {
      const left = inferTypeDescriptor(value.left, localTypes, depth + 1);
      const right = inferTypeDescriptor(value.right, localTypes, depth + 1);
      return inferBinaryOperatorType(value.operator, left, right);
    }
    if (isUnary(value)) {
      const argument = inferTypeDescriptor(value.argument, localTypes, depth + 1);
      if (value.operator === '!' && argument === 'boolean') return 'boolean';
      if (value.operator === '-' && argument === 'number') return 'number';
      return null;
    }
    if (isReference(value)) {
      if (localTypes.has(value.name)) return localTypes.get(value.name);
      const state = states.get(value.name);
      if (state) return state.annotation || inferLiteralType(state.initial);
      const constant = constantDefinitions.get(value.name);
      if (constant) return inferTypeDescriptor(constant.value, localTypes, depth + 1);
      const fn = functionDefinitions.get(value.name);
      const result = fn?.inferredReturnType || fn?.returnType || null;
      return fn?.async && result ? { kind: 'promise', valueType: result } : result;
    }
    if (isMember(value)) {
      const objectType = inferTypeDescriptor(value.object, localTypes, depth + 1);
      return isObjectType(objectType) && Object.hasOwn(objectType.properties || {}, value.property)
        ? objectType.properties[value.property]
        : null;
    }
    if (isCall(value)) return callSignature(value)?.returns || null;
    if (isAwait(value)) {
      const awaited = inferTypeDescriptor(value.argument, localTypes, depth + 1);
      return isPromiseType(awaited) ? awaited.valueType : null;
    }
    return null;
  };

  const identityNarrowing = scope => ({
    consequent: new Map(scope),
    alternate: new Map(scope)
  });
  const impossibleNarrowing = scope => new Map(
    [...scope.keys()].map(name => [name, 'never'])
  );
  const joinNarrowedScopes = (left, right, base) => {
    const joined = new Map(base);
    const names = new Set([...base.keys(), ...left.keys(), ...right.keys()]);
    for (const name of names) {
      const hasLeft = left.has(name);
      const hasRight = right.has(name);
      const hasBase = base.has(name);
      // If a fact is present on only one path and the base scope did not carry
      // an explicit type, retain the original resolver fallback rather than
      // treating the missing path as though it had the narrowed type.
      if ((!hasLeft || !hasRight) && !hasBase) {
        joined.delete(name);
        continue;
      }
      const original = base.get(name) ?? null;
      const a = hasLeft ? left.get(name) : original;
      const b = hasRight ? right.get(name) : original;
      if (a === 'never' && b === 'never') joined.set(name, 'never');
      else if (a === 'never') joined.set(name, b ?? original);
      else if (b === 'never') joined.set(name, a ?? original);
      else if (a && b) {
        const union = unionType([a, b]);
        if (union) joined.set(name, union);
        else if (hasBase) joined.set(name, original);
        else joined.delete(name);
      } else if (hasBase) {
        joined.set(name, original);
      } else {
        joined.delete(name);
      }
    }
    return joined;
  };

  const narrowBranchesForCondition = (condition, localTypes = new Map()) => {
    const knownCondition = evaluateStaticBoolean(condition);
    if (knownCondition === true) {
      return { consequent: new Map(localTypes), alternate: impossibleNarrowing(localTypes) };
    }
    if (knownCondition === false) {
      return { consequent: impossibleNarrowing(localTypes), alternate: new Map(localTypes) };
    }

    if (isUnary(condition) && condition.operator === '!') {
      const inner = narrowBranchesForCondition(condition.argument, localTypes);
      return inner
        ? { consequent: inner.alternate, alternate: inner.consequent }
        : null;
    }

    if (isBinary(condition) && ['&&', '||'].includes(condition.operator)) {
      const left = narrowBranchesForCondition(condition.left, localTypes) || identityNarrowing(localTypes);
      const leftStatic = evaluateStaticBoolean(condition.left);
      const rightOnLeftTrue = narrowBranchesForCondition(condition.right, left.consequent) ||
        identityNarrowing(left.consequent);
      const rightOnLeftFalse = narrowBranchesForCondition(condition.right, left.alternate) ||
        identityNarrowing(left.alternate);
      const rightStatic = evaluateStaticBoolean(condition.right);

      if (condition.operator === '&&') {
        let consequent = rightOnLeftTrue.consequent;
        let alternate = joinNarrowedScopes(
          left.alternate,
          rightOnLeftTrue.alternate,
          localTypes
        );
        if (leftStatic === false || rightStatic === false) {
          consequent = impossibleNarrowing(localTypes);
        }
        if (leftStatic === true) alternate = rightOnLeftTrue.alternate;
        if (leftStatic === false) alternate = left.alternate;
        return { consequent, alternate };
      }

      let consequent = joinNarrowedScopes(
        left.consequent,
        rightOnLeftFalse.consequent,
        localTypes
      );
      let alternate = rightOnLeftFalse.alternate;
      if (leftStatic === true) {
        consequent = left.consequent;
        alternate = impossibleNarrowing(localTypes);
      } else if (leftStatic === false) {
        consequent = rightOnLeftFalse.consequent;
        alternate = rightOnLeftFalse.alternate;
      } else if (rightStatic === true) {
        // If the right operand is true, the expression is true whether the
        // left path was already true or reached the right operand.
        alternate = impossibleNarrowing(localTypes);
      }
      return { consequent, alternate };
    }

    const consequent = new Map(localTypes);
    const alternate = new Map(localTypes);
    if (condition?.type === 'TypeGuardExpression') {
      if (!isReference(condition.value) || !isValidDeclaredType(condition.targetType)) return null;
      const sourceType = inferTypeDescriptor(condition.value, localTypes);
      if (!sourceType) return null;
      consequent.set(condition.value.name, narrowType(sourceType, condition.targetType, true));
      alternate.set(condition.value.name, narrowType(sourceType, condition.targetType, false));
      return { consequent, alternate };
    }
    if (!isBinary(condition) || !['==', '!='].includes(condition.operator)) return null;
    const reference = isReference(condition.left) && condition.right === null
      ? condition.left
      : isReference(condition.right) && condition.left === null
        ? condition.right
        : null;
    if (!reference) return null;
    const sourceType = inferTypeDescriptor(reference, localTypes);
    if (!sourceType) return null;
    const nullType = narrowType(sourceType, 'null', true);
    const nonNullType = narrowType(sourceType, 'null', false);
    if (condition.operator === '==') {
      consequent.set(reference.name, nullType);
      alternate.set(reference.name, nonNullType);
    } else {
      consequent.set(reference.name, nonNullType);
      alternate.set(reference.name, nullType);
    }
    return { consequent, alternate };
  };

  const functions = program.functions || [];
  const inferFunctionReturnType = fn => {
    const returns = [];
    const walk = (statements, scope, inLoop = false) => {
      let canFallThrough = true;
      let breaksLoop = false;
      for (const statement of statements || []) {
        if (!canFallThrough) break;
        if (statement.type === 'VariableDeclaration') {
          const inferred = inferTypeDescriptor(statement.value, scope);
          scope.set(statement.name, statement.annotation || inferred || null);
        } else if (statement.type === 'ReturnStatement') {
          const inferred = inferTypeDescriptor(statement.value, scope);
          if (inferred) returns.push(inferred);
          canFallThrough = false;
        } else if (statement.type === 'BreakStatement' && inLoop) {
          canFallThrough = false;
          breaksLoop = true;
        } else if (statement.type === 'ContinueStatement' && inLoop) {
          canFallThrough = false;
        } else if (statement.type === 'IfStatement') {
          const narrowed = narrowBranchesForCondition(statement.condition, scope);
          const staticCondition = evaluateStaticBoolean(statement.condition);
          if (staticCondition === true) {
            const branch = walk(statement.consequent, narrowed?.consequent || new Map(scope), inLoop);
            canFallThrough = branch.canFallThrough;
            breaksLoop = branch.breaksLoop;
          } else if (staticCondition === false) {
            const branch = walk(statement.alternate, narrowed?.alternate || new Map(scope), inLoop);
            canFallThrough = branch.canFallThrough;
            breaksLoop = branch.breaksLoop;
          } else {
            const consequent = walk(statement.consequent, narrowed?.consequent || new Map(scope), inLoop);
            const alternate = walk(statement.alternate || [], narrowed?.alternate || new Map(scope), inLoop);
            canFallThrough = consequent.canFallThrough || alternate.canFallThrough;
            breaksLoop = consequent.breaksLoop || alternate.breaksLoop;
          }
        } else if (statement.type === 'ForEachStatement') {
          const sourceType = inferTypeDescriptor(statement.source, scope);
          if (isArrayType(sourceType)) {
            const loopScope = new Map(scope);
            loopScope.set(statement.name, getArrayElementType(sourceType));
            // A collection may be empty, so loop returns are possible but do
            // not make code after the loop unreachable.
            walk(statement.body, loopScope, true);
          }
        } else if (statement.type === 'WhileStatement') {
          const condition = evaluateStaticBoolean(statement.condition);
          if (condition !== false) {
            const body = walk(statement.body, new Map(scope), true);
            if (condition === true) {
              // Only a reachable break can leave a literal-true loop.
              canFallThrough = body.breaksLoop;
            }
          }
        }
      }
      return { canFallThrough, breaksLoop };
    };
    walk(fn.body || [{ type: 'ReturnStatement', value: fn.value }], new Map(fn.params.map(name => [name, fn.paramTypes?.[name] || null])));
    return returns.length ? unionType(returns.filter(Boolean)) : null;
  };
  for (const fn of functions) fn.inferredReturnType = fn.returnType || null;
  // Resolve inferred return descriptors through local function calls, including forward references.
  for (let pass = 0; pass < functions.length; pass += 1) {
    let changed = false;
    for (const fn of functions) {
      if (fn.inferredReturnType) continue;
      const inferred = inferFunctionReturnType(fn);
      if (inferred) {
        fn.inferredReturnType = inferred;
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const fn of functions) {
    const inferred = inferFunctionReturnType(fn);
    if (fn.returnType && inferred && isValidDeclaredType(fn.returnType) && !isTypeAssignable(fn.returnType, inferred)) {
      add(fn.value !== null
        ? `Function "${fn.name}" declares return type ${describeDeclaredType(fn.returnType)}, but its return expression has type ${describeDeclaredType(inferred)}.`
        : `Function "${fn.name}" declares return type ${describeDeclaredType(fn.returnType)}, but its return expressions infer ${describeDeclaredType(inferred)}.`, fn, 'VDKC0008');
    }
    if (!fn.inferredReturnType) fn.inferredReturnType = inferred || null;
  }
  const componentEdges = new Map([...componentDefinitions.keys()].map(name => [name, new Set()]));
  const collectComponentCalls = (nodes, owner) => {
    for (const node of nodes) {
      if (node.type === 'If') {
        collectComponentCalls(node.consequent, owner);
        collectComponentCalls(node.alternate, owner);
      } else if (node.type === 'Each') collectComponentCalls(node.children, owner);
      else {
        if (componentDefinitions.has(node.name)) componentEdges.get(owner)?.add(node.name);
        collectComponentCalls(node.children || [], owner);
      }
    }
  };
  for (const component of program.components || []) collectComponentCalls(component.children, component.name);
  const checkedComponents = new Set();
  const activeComponents = new Set();
  const detectComponentCycle = name => {
    if (activeComponents.has(name)) {
      add(`Recursive custom component cycle detected at "${name}"`, componentDefinitions.get(name), 'PAXI2068');
      return;
    }
    if (checkedComponents.has(name)) return;
    activeComponents.add(name);
    for (const next of componentEdges.get(name) || []) detectComponentCycle(next);
    activeComponents.delete(name);
    checkedComponents.add(name);
  };
  for (const name of componentDefinitions.keys()) detectComponentCycle(name);

  const checkReferences = (value, node, allowed, context, locals = new Set(), localTypes = new Map()) => {
    if (isReference(value)) {
      if (context === 'constant initializer' && constantOrder.has(value.name) && constantOrder.has(node.name) && constantOrder.get(value.name) >= constantOrder.get(node.name)) {
        add(`Constant ${JSON.stringify(node.name)} can only reference constants declared earlier; ${JSON.stringify(value.name)} is not initialized yet`, node, 'PAXI2090');
      }
      if (!states.has(value.name) && !locals.has(value.name) && !valueBindings.has(value.name) && !functionDefinitions.has(value.name) && !constantDefinitions.has(value.name)) {
        add(`Unknown variable, function, state variable or collection item ${JSON.stringify(value.name)}`, value, 'PAXI2028');
      }
      if (!allowed && !locals.has(value.name) && states.has(value.name)) add(`State references are not supported in ${context}`, node, 'PAXI2029');
    } else if (isMember(value)) {
      checkReferences(value.object, node, allowed, context, locals, localTypes);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.property) || ['__proto__', 'prototype', 'constructor'].includes(value.property)) add('Unsafe or invalid property access', value, 'PAXI2043');
      if (isReference(value.object)) {
        const binding = valueBindings.get(value.object.name);
        if (binding?.kind === 'namespace' && !binding.members.has(value.property)) add(`Standard-library namespace ${JSON.stringify(value.object.name)} does not export ${JSON.stringify(value.property)}`, value, 'PAXI2088');
      }
    } else if (isCall(value)) {
      const signature = callSignature(value);
      if (!signature) {
        if (isMember(value.callee)) add(`The imported Vundeka object does not expose method ${JSON.stringify(value.callee.property)}`, value, 'PAXI2088');
        else add('Function calls must target a declared or imported function', value, 'PAXI2086');
      }
      if (signature && (value.args.length < signature.minArgs || value.args.length > signature.maxArgs)) {
        add(`Function expects ${signature.minArgs === signature.maxArgs ? signature.minArgs : `${signature.minArgs} to ${signature.maxArgs}`} argument(s), received ${value.args.length}`, value, 'PAXI2089');
      }
      if (signature?.paramTypes) {
        value.args.forEach((argument, index) => {
          const expected = signature.paramTypes[signature.paramNames?.[index]] || null;
          const actual = inferTypeDescriptor(argument, localTypes);
          if (expected && actual && isValidDeclaredType(expected) && !isTypeAssignable(expected, actual)) {
            add(`Argument ${index + 1} expects ${describeDeclaredType(expected)}, received ${describeDeclaredType(actual)}.`, value, 'VDKC0008');
          }
        });
      }
      checkReferences(value.callee, node, true, context, locals, localTypes);
      value.args.forEach(item => checkReferences(item, node, allowed, context, locals, localTypes));
    } else if (isBinary(value)) {
      checkReferences(value.left, node, allowed, context, locals, localTypes);
      checkReferences(value.right, node, allowed, context, locals, localTypes);
      const left = inferTypeDescriptor(value.left, localTypes);
      const right = inferTypeDescriptor(value.right, localTypes);
      let valid = true;
      if (['&&', '||'].includes(value.operator)) valid = left === 'boolean' && right === 'boolean';
      else if (['-', '*', '/', '%'].includes(value.operator)) valid = left === 'number' && right === 'number';
      else if (value.operator === '+') valid = (left === 'number' && right === 'number') || (left === 'string' && right === 'string');
      else if (['<', '<=', '>', '>='].includes(value.operator)) valid = left === right && ['number', 'string'].includes(left);
      else if (['==', '!='].includes(value.operator)) valid = Boolean(left && right && (isTypeAssignable(left, right) || isTypeAssignable(right, left)));
      if (left && right && !valid) add(`Operator "${value.operator}" cannot be applied to ${describeDeclaredType(left)} and ${describeDeclaredType(right)}.`, value, 'VDKC0008');
    } else if (isAwait(value)) {
      if (!context.startsWith('async function')) add('await is only valid inside an async function.', value, 'VDKC0008');
      checkReferences(value.argument, node, allowed, context, locals, localTypes);
      const awaited = inferTypeDescriptor(value.argument, localTypes);
      if (awaited && !isPromiseType(awaited)) add(`await requires a promise-returning expression; received ${describeDeclaredType(awaited)}.`, value, 'VDKC0008');
    } else if (isUnary(value)) {
      checkReferences(value.argument, node, allowed, context, locals, localTypes);
      const argument = inferTypeDescriptor(value.argument, localTypes);
      const valid = value.operator === '!' ? argument === 'boolean' : value.operator === '-' ? argument === 'number' : false;
      if (argument && !valid) add(`Unary operator "${value.operator}" cannot be applied to ${describeDeclaredType(argument)}.`, value, 'VDKC0008');
    } else if (isObjectLiteral(value)) Object.values(value.value).forEach(item => checkReferences(item, node, allowed, context, locals, localTypes));
    else if (Array.isArray(value)) value.forEach(item => checkReferences(item, node, allowed, context, locals, localTypes));
  };

  for (const constant of program.constants || []) checkReferences(constant.value, constant, false, 'constant initializer');
  const checkFunctionStatements = (fn, statements, scope, mutableLocals = new Set(), loopDepth = 0) => {
    const functionContext = fn.async ? 'async function' : 'function';
    for (const statement of statements || []) {
      const locals = new Set(scope.keys());
      if (statement.type === 'VariableDeclaration') {
        if (scope.has(statement.name) || fn.params.includes(statement.name)) {
          add(`Duplicate local variable "${statement.name}" in function "${fn.name}".`, statement, 'PAXI2083');
        }
        checkReferences(statement.value, statement, false, `${functionContext} local initializer`, locals, scope);
        const actual = inferTypeDescriptor(statement.value, scope);
        if (statement.annotation && !isValidDeclaredType(statement.annotation)) {
          add(`Unsupported type "${describeDeclaredType(statement.annotation)}" for local variable "${statement.name}".`, statement, 'VDKC0008');
        } else if (statement.annotation && actual && !isTypeAssignable(statement.annotation, actual)) {
          add(`Local variable "${statement.name}" expects ${describeDeclaredType(statement.annotation)}, received ${describeDeclaredType(actual)}.`, statement, 'VDKC0008');
        }
        scope.set(statement.name, statement.annotation || actual || null);
        if (statement.kind === 'let') mutableLocals.add(statement.name);
      } else if (statement.type === 'AssignmentStatement') {
        if (!scope.has(statement.name)) {
          add(`Unknown local variable "${statement.name}" in assignment.`, statement, 'PAXI2028');
        } else if (!mutableLocals.has(statement.name)) {
          add(`Only function-local let variables can be reassigned; "${statement.name}" is immutable.`, statement, 'PAXI2091');
        }
        checkReferences(statement.value, statement, false, `${functionContext} assignment`, locals, scope);
        const actual = inferTypeDescriptor(statement.value, scope);
        const expected = scope.get(statement.name);
        if (expected && actual && !isTypeAssignable(expected, actual)) {
          add(`Assignment to "${statement.name}" expects ${describeDeclaredType(expected)}, received ${describeDeclaredType(actual)}.`, statement, 'VDKC0008');
        }
      } else if (statement.type === 'ForEachStatement') {
        checkReferences(statement.source, statement, false, `${functionContext} loop source`, locals, scope);
        const sourceType = inferTypeDescriptor(statement.source, scope);
        if (!isArrayType(sourceType)) {
          add('A function for-each loop requires a value with a known array type.', statement, 'VDKC0008');
        } else {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(statement.name) || JS_RESERVED.has(statement.name) || statement.name.startsWith('__')) {
            add('Loop variable names must be valid non-reserved identifiers and cannot use reserved compiler prefixes.', statement, 'PAXI2083');
          }
          if (scope.has(statement.name)) add(`Loop variable "${statement.name}" conflicts with an existing local in function "${fn.name}".`, statement, 'PAXI2083');
          const loopScope = new Map(scope);
          loopScope.set(statement.name, getArrayElementType(sourceType));
          checkFunctionStatements(fn, statement.body, loopScope, new Set(mutableLocals), loopDepth + 1);
        }
      } else if (statement.type === 'ReturnStatement') {
        checkReferences(statement.value, statement, false, `${functionContext} return expression`, locals, scope);
        const actual = inferTypeDescriptor(statement.value, scope);
        if (fn.returnType && !actual) {
          add(`The return expression in typed function "${fn.name}" has no statically verifiable type.`, statement, 'VDKC0008');
        } else if (fn.returnType && actual && isValidDeclaredType(fn.returnType) && !isTypeAssignable(fn.returnType, actual)) {
          add(`Return value in function "${fn.name}" expects ${describeDeclaredType(fn.returnType)}, received ${describeDeclaredType(actual)}.`, statement, 'VDKC0008');
        }
      } else if (statement.type === 'IfStatement') {
        const isTypeGuard = statement.condition?.type === 'TypeGuardExpression';
        if (isTypeGuard) {
          checkReferences(statement.condition.value, statement, false, `${functionContext} type guard`, locals, scope);
          if (!isValidDeclaredType(statement.condition.targetType)) {
            add('Type guards require a supported declared type', statement, 'VDKC0008');
          } else if (!inferTypeDescriptor(statement.condition.value, scope)) {
            add('The guarded value must have a statically known type', statement, 'VDKC0008');
          }
        } else {
          checkReferences(statement.condition, statement, false, `${functionContext} condition`, locals, scope);
        }
        const narrowed = narrowBranchesForCondition(statement.condition, scope);
        const conditionType = isTypeGuard ? 'boolean' : inferTypeDescriptor(statement.condition, scope);
        if (conditionType && conditionType !== 'boolean') {
          add(`An if condition must be boolean; received ${describeDeclaredType(conditionType)}.`, statement, 'VDKC0008');
        } else if (!conditionType && fn.returnType) {
          add('A typed function if condition must have a statically known boolean type.', statement, 'VDKC0008');
        }
        checkFunctionStatements(fn, statement.consequent, narrowed?.consequent || new Map(scope), new Set(mutableLocals), loopDepth);
        checkFunctionStatements(fn, statement.alternate, narrowed?.alternate || new Map(scope), new Set(mutableLocals), loopDepth);
      } else if (statement.type === 'WhileStatement') {
        checkReferences(statement.condition, statement, false, `${functionContext} while condition`, locals, scope);
        const conditionType = inferTypeDescriptor(statement.condition, scope);
        if (conditionType && conditionType !== 'boolean') add(`A while condition must be boolean; received ${describeDeclaredType(conditionType)}.`, statement, 'VDKC0008');
        else if (!conditionType && fn.returnType) add('A typed function while condition must have a statically known boolean type.', statement, 'VDKC0008');
        checkFunctionStatements(fn, statement.body, new Map(scope), new Set(mutableLocals), loopDepth + 1);
      } else if (statement.type === 'BreakStatement' || statement.type === 'ContinueStatement') {
        if (loopDepth === 0) add(`${statement.type === 'BreakStatement' ? 'break' : 'continue'} is only valid inside a loop.`, statement, 'PAXI2092');
      } else if (statement.type === 'ExpressionStatement') {
        checkReferences(statement.value, statement, false, `${functionContext} expression`, locals, scope);
      }
    }
  };
  for (const fn of program.functions || []) {
    checkFunctionStatements(fn, fn.body || [{ type: 'ReturnStatement', value: fn.value }], new Map(fn.params.map(name => [name, fn.paramTypes?.[name] || null])));
  }

  // Structured control-flow analysis tracks exits from the current loop.
  // Foreach and unknown/false while conditions may skip their bodies. A literal
  // true while loop cannot fall through unless a reachable break exits it.
  const analyzeControlFlow = (statements, inLoop = false) => {
    let canFallThrough = true;
    let breaksLoop = false;
    let continuesLoop = false;
    const unreachable = [];
    for (const statement of statements || []) {
      if (!canFallThrough) {
        unreachable.push(statement);
        continue;
      }
      if (statement.type === 'ReturnStatement') {
        canFallThrough = false;
      } else if (statement.type === 'BreakStatement' && inLoop) {
        canFallThrough = false;
        breaksLoop = true;
      } else if (statement.type === 'ContinueStatement' && inLoop) {
        canFallThrough = false;
        continuesLoop = true;
      } else if (statement.type === 'IfStatement') {
        const staticCondition = evaluateStaticBoolean(statement.condition);
        if (staticCondition === true) {
          const consequent = analyzeControlFlow(statement.consequent, inLoop);
          unreachable.push(...(statement.alternate || []), ...consequent.unreachable);
          canFallThrough = consequent.canFallThrough;
          breaksLoop = consequent.breaksLoop;
          continuesLoop = consequent.continuesLoop;
        } else if (staticCondition === false) {
          const alternate = analyzeControlFlow(statement.alternate, inLoop);
          unreachable.push(...(statement.consequent || []), ...alternate.unreachable);
          canFallThrough = alternate.canFallThrough;
          breaksLoop = alternate.breaksLoop;
          continuesLoop = alternate.continuesLoop;
        } else {
          const consequent = analyzeControlFlow(statement.consequent, inLoop);
          const alternate = statement.alternate?.length
            ? analyzeControlFlow(statement.alternate, inLoop)
            : { canFallThrough: true, breaksLoop: false, continuesLoop: false, unreachable: [] };
          unreachable.push(...consequent.unreachable, ...alternate.unreachable);
          canFallThrough = consequent.canFallThrough || alternate.canFallThrough;
          breaksLoop = consequent.breaksLoop || alternate.breaksLoop;
          continuesLoop = consequent.continuesLoop || alternate.continuesLoop;
        }
      } else if (statement.type === 'WhileStatement') {
        const body = analyzeControlFlow(statement.body, true);
        unreachable.push(...body.unreachable);
        const condition = evaluateStaticBoolean(statement.condition);
        if (condition === false) {
          unreachable.push(...statement.body);
          canFallThrough = true;
        } else if (condition === true) {
          canFallThrough = body.breaksLoop;
        } else {
          // The condition is not proven true, so this loop may execute zero times.
          canFallThrough = true;
        }
        // Break/continue inside this loop are consumed here, not propagated to
        // an enclosing loop.
      } else if (statement.type === 'ForEachStatement') {
        const body = analyzeControlFlow(statement.body, true);
        unreachable.push(...body.unreachable);
        // The collection may be empty, and break/continue belong to this loop.
        canFallThrough = true;
      }
    }
    return { canFallThrough, breaksLoop, continuesLoop, unreachable };
  };

  for (const fn of program.functions || []) {
    const flow = analyzeControlFlow(fn.body || []);
    for (const statement of flow.unreachable) {
      addWarning('Unreachable statement in a statically unreachable branch or after a guaranteed control-flow transfer.', statement, 'PAXI2094');
    }
    if (fn.returnType && flow.canFallThrough) {
      add(`Function "${fn.name}" does not return a value on every control-flow path.`, fn, 'PAXI2093');
    }
  }

  const validateRequest = (handler, node) => {
    const [reference, method, path, body, errorReference] = handler.args;
    if (httpImports.length !== 1) add('request requires import HTTP from "vundeka/http"', node, 'PAXI2039');
    if (handler.args.length < 3 || handler.args.length > 5 || !isReference(reference) || !states.has(reference.name) || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || !validPath(path)) {
      add('request expects request(resultState, "GET|POST|PUT|PATCH|DELETE", "/path", optionalBody, optionalErrorState)', node, 'PAXI2040');
      return;
    }
    const resultInitial = states.get(reference.name).initial;
    if (!(typeof resultInitial === 'string' || Array.isArray(resultInitial) || isObjectLiteral(resultInitial))) add('request result state must be initialized with a string, array or object record', node, 'PAXI2041');
    if (handler.args.length >= 4) checkReferences(body, node, true, 'request body');
    if (method === 'GET' && handler.args.length >= 4 && body !== null) add('GET requests cannot include a request body', node, 'PAXI2046');
    if (handler.args.length === 5 && (!isReference(errorReference) || !states.has(errorReference.name) || typeof states.get(errorReference.name).initial !== 'string')) add('The optional request error target must be a declared string state', node, 'PAXI2047');
  };

  const validateInvoke = (handler, node, eventName) => {
    const [resultReference, expression, errorReference] = handler.args;
    if (handler.args.length < 2 || handler.args.length > 3 || !isReference(resultReference) || !states.has(resultReference.name) || !isCall(expression)) {
      add('invoke expects invoke(resultState, importedAsyncCall, optionalErrorState)', node, 'PAXI2057');
      return;
    }
    const eventType = { kind: 'object', properties: {
      key: 'string', code: 'string', ctrlKey: 'boolean', metaKey: 'boolean', shiftKey: 'boolean', altKey: 'boolean', repeat: 'boolean',
      currentTarget: { kind: 'object', properties: { value: 'string', selectionStart: 'number', selectionEnd: 'number' }, optionalProperties: [] }
    }, optionalProperties: [] };
    const containsRawEvent = value => {
      if (!value || typeof value !== 'object') return false;
      if (isReference(value)) return value.name === 'event';
      if (isMember(value)) {
        const path = [];
        let current = value;
        while (isMember(current)) {
          path.unshift(current.property);
          current = current.object;
        }
        if (isReference(current) && current.name === 'event') {
          const key = path.join('.');
          return ![
            'key', 'code', 'ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'repeat',
            'currentTarget.value', 'currentTarget.selectionStart', 'currentTarget.selectionEnd'
          ].includes(key);
        }
        return containsRawEvent(value.object);
      }
      if (isObjectLiteral(value)) return Object.values(value.value || {}).some(containsRawEvent);
      if (isCall(value)) return containsRawEvent(value.callee) || (value.args || []).some(containsRawEvent);
      if (isBinary(value)) return containsRawEvent(value.left) || containsRawEvent(value.right);
      if (isUnary(value)) return containsRawEvent(value.argument);
      if (isAwait(value)) return containsRawEvent(value.argument);
      return false;
    };
    checkReferences(expression, node, true, 'invoke expression', new Set(['event']), new Map([['event', eventType]]));
    if (containsRawEvent(expression)) add('Use explicit keyboard fields or currentTarget.value/selection bounds; raw DOM event and target objects cannot be passed to imported host functions.', node, 'PAXI2095');
    if (handler.args.length === 3 && (!isReference(errorReference) || !states.has(errorReference.name) || typeof states.get(errorReference.name).initial !== 'string')) {
      add('The optional invoke error target must be a declared string state', node, 'PAXI2058');
    }
  };

  const validateHandler = (eventName, handler, node) => {
    if (!ACTIONS.has(handler.action)) add(`Unsupported ${eventName} action "${handler.action}". Available actions: ${[...ACTIONS].join(', ')}`, node, 'PAXI2015');
    if (['log', 'alert', 'navigate'].includes(handler.action) && (handler.args.length !== 1 || typeof handler.args[0] !== 'string')) add(`${handler.action} requires one string argument`, node, 'PAXI2016');
    if (handler.action === 'request') validateRequest(handler, node);
    if (handler.action === 'invoke') validateInvoke(handler, node, eventName);
    if (handler.action === 'captureKey') {
      const reference = handler.args[0];
      if (!['keydown', 'keyup'].includes(eventName) || handler.args.length !== 1 || !isReference(reference) || !states.has(reference.name) || typeof states.get(reference.name).initial !== 'string') {
        add('captureKey requires a keydown/keyup event and one declared string state.', node, 'PAXI2096');
      }
    }
    if (['preventDefault', 'stopPropagation'].includes(handler.action)) {
      if (handler.args.length !== 0 || !['keydown', 'keyup', 'copy', 'paste', 'select'].includes(eventName)) {
        add(`${handler.action} requires a keyboard, copy, paste or selection event and no arguments.`, node, 'PAXI2097');
      }
    }
    if (handler.action === 'update') {
      const reference = handler.args[0];
      if (!['input', 'change'].includes(eventName) || handler.args.length !== 1 || !isReference(reference) || !states.has(reference.name) || typeof states.get(reference.name).initial !== 'string') add('update requires an input/change event and one declared string state', node, 'PAXI2048');
    }
    if (['increment', 'decrement'].includes(handler.action)) {
      const state = handler.args[0];
      if (handler.args.length !== 1 || !isReference(state) || !states.has(state.name)) add(`${handler.action} requires the name of a declared state variable`, node, 'PAXI2030');
      else if (typeof states.get(state.name).initial !== 'number') add(`${handler.action} can only be used with numeric state`, node, 'PAXI2031');
    }
    if (handler.action === 'set') {
      const [reference, value] = handler.args;
      if (handler.args.length !== 2 || !isReference(reference) || !states.has(reference.name) || !isLiteral(value) || Array.isArray(value) || isObjectLiteral(value)) add('set requires a declared state variable and a scalar literal value', node, 'PAXI2032');
      else if (typeof value !== typeof states.get(reference.name).initial) add('set value must have the same type as the state variable initial value', node, 'PAXI2033');
    }
  };

  const visit = (node, locals = new Set(), localTypes = new Map()) => {
    if (node.type === 'If') {
      if (node.condition?.type === 'TypeGuardExpression') {
        const guardedValue = node.condition.value;
        checkReferences(guardedValue, node, true, 'type guard', locals, localTypes);
        const targetType = node.condition.targetType;
        if (!isValidDeclaredType(targetType)) {
          add('Type guards require a supported declared type', node, 'VDKC0008');
        } else if (isReference(guardedValue)) {
          const sourceType = inferTypeDescriptor(guardedValue, localTypes);
          if (!sourceType) {
            add('The guarded value must have a statically known type', node, 'VDKC0008');
          } else {
            const name = guardedValue.name;
            const consequentTypes = new Map(localTypes);
            const alternateTypes = new Map(localTypes);
            consequentTypes.set(name, narrowType(sourceType, targetType, true));
            alternateTypes.set(name, narrowType(sourceType, targetType, false));
            node.consequent.forEach(child => visit(child, locals, consequentTypes));
            node.alternate.forEach(child => visit(child, locals, alternateTypes));
            return;
          }
        }
      } else {
        checkReferences(node.condition, node, true, 'if condition', locals, localTypes);
        const stateCondition = isReference(node.condition) ? states.get(node.condition.name) : null;
        const stateConditionType = stateCondition
          ? (stateCondition.annotation || inferLiteralType(stateCondition.initial))
          : null;
        const conditionType = inferTypeDescriptor(node.condition, localTypes) || stateConditionType;
        if (conditionType && conditionType !== 'boolean' &&
            isReference(node.condition) && states.has(node.condition.name)) {
          add('if conditions referencing application state must use a boolean state variable', node, 'PAXI2063');
        } else if (conditionType && conditionType !== 'boolean') {
          add(`if condition must be boolean; received ${describeDeclaredType(conditionType)}`, node, 'PAXI2064');
        } else if (!conditionType && typeof node.condition !== 'boolean') {
          add('if condition must have a statically verifiable boolean type', node, 'PAXI2064');
        }
        const narrowed = narrowBranchesForCondition(node.condition, localTypes);
        if (narrowed) {
          node.consequent.forEach(child => visit(child, locals, narrowed.consequent));
          node.alternate.forEach(child => visit(child, locals, narrowed.alternate));
          return;
        }
      }
      node.consequent.forEach(child => visit(child, locals, localTypes));
      node.alternate.forEach(child => visit(child, locals, localTypes));
      return;
    }
    if (node.type === 'Each') {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(node.itemName) || JS_RESERVED.has(node.itemName) || node.itemName.startsWith('__')) add('Collection item names must be valid non-reserved identifiers', node, 'PAXI2054');
      const sourceName = isReference(node.source) ? node.source.name : null;
      const sourceType = inferTypeDescriptor(node.source, localTypes);
      const stateArraySource = sourceName && states.has(sourceName) && Array.isArray(states.get(sourceName).initial);
      const typedLocalArraySource = sourceName && locals.has(sourceName) && isArrayType(sourceType);
      if (!stateArraySource && !typedLocalArraySource) add('each requires a declared array state or a typed array component prop, for example: each item in items { ... }', node, 'PAXI2055');
      checkReferences(node.source, node, true, 'each collection', locals, localTypes);
      const nextLocals = new Set(locals);
      if (nextLocals.has(node.itemName) || states.has(node.itemName)) add(`Collection item name "${node.itemName}" conflicts with an existing name`, node, 'PAXI2056');
      nextLocals.add(node.itemName);
      const nextLocalTypes = new Map(localTypes);
      const collectionElementType = getArrayElementType(sourceType);
      if (collectionElementType) nextLocalTypes.set(node.itemName, collectionElementType);
      if (node.key !== null && node.key !== undefined) {
        checkReferences(node.key, node, true, 'each key selector', nextLocals, nextLocalTypes);
        if (!isMember(node.key) && !isReference(node.key)) add('each key must be a property or scalar reference, for example: key item.id', node, 'PAXI2069');
        if (node.children.length !== 1 || node.children[0]?.type !== 'Component') add('A keyed each block must render exactly one component root per item', node, 'PAXI2070');
      }
      node.children.forEach(child => visit(child, nextLocals, nextLocalTypes));
      return;
    }
    const customDefinition = componentDefinitions.get(node.name);
    if (!COMPONENTS.has(node.name) && !customDefinition) add(`Unknown UI component "${node.name}"`, node, 'PAXI2007');
    if (customDefinition) {
      if (Object.keys(node.named).length) add(`Custom component "${node.name}" accepts positional parameters only`, node, 'PAXI2065');
      if (node.args.length !== customDefinition.params.length) add(`${node.name} expects ${customDefinition.params.length} argument(s)`, node, 'PAXI2066');
      if (Object.keys(node.events || {}).length) add('Event handlers must be declared inside the custom component definition, not on its invocation', node, 'PAXI2067');
      node.args.forEach((arg, index) => {
        checkReferences(arg, node, true, `${node.name} arguments`, locals, localTypes);
        const expected = customDefinition.paramTypes?.[customDefinition.params[index]] || null;
        const actual = inferTypeDescriptor(arg, localTypes);
        if (expected && actual && isValidDeclaredType(expected) && !isTypeAssignable(expected, actual)) {
          add(`Prop ${index + 1} of "${node.name}" expects ${describeDeclaredType(expected)}, received ${describeDeclaredType(actual)}.`, node, 'VDKC0008');
        }
      });
      node.children.forEach(child => visit(child, locals, localTypes));
      return;
    }
    const allowed = OPTIONS[node.name] || new Set();
    for (const key of Object.keys(node.named)) if (!allowed.has(key)) add(`Unknown option "${key}" for component "${node.name}"`, node, 'PAXI2008');
    const arity = {
      column: [0, 0], row: [0, 0], grid: [0, 0], container: [0, 0], card: [0, 0], section: [0, 0], header: [0, 0], footer: [0, 0], main: [0, 0], nav: [0, 0], form: [0, 0],
      heading: [1, 2], text: [1, 1], paragraph: [1, 1], button: [1, 1], badge: [1, 2], input: [0, 0], textarea: [0, 0],
      divider: [0, 0], stat: [1, 3], avatar: [1, 1], empty: [1, 2], link: [1, 1], image: [0, 0], spacer: [0, 0]
    }[node.name];
    if (arity && (node.args.length < arity[0] || node.args.length > arity[1])) add(`${node.name} expects ${arity[0] === arity[1] ? arity[0] : `${arity[0]} to ${arity[1]}`} positional argument(s)`, node, 'PAXI2018');
    if (['heading', 'text', 'paragraph', 'button', 'badge', 'stat', 'avatar', 'empty', 'link'].includes(node.name) && node.args.length && typeof node.args[0] !== 'string') {
      if (!(['heading', 'text', 'paragraph', 'button', 'badge', 'avatar', 'empty', 'link'].includes(node.name) && (isReference(node.args[0]) || isMember(node.args[0]) || isCall(node.args[0])))) add(`${node.name} requires a string as its first argument`, node, 'PAXI2019');
    }
    node.args.forEach((arg, index) => checkReferences(arg, node, ['heading', 'text', 'paragraph'].includes(node.name) && index === 0 || (node.name === 'stat' && index > 0), `${node.name} arguments`, locals, localTypes));
    Object.entries(node.named).forEach(([key, value]) => checkReferences(value, node, ((['input', 'textarea'].includes(node.name) && key === 'value') || (node.name === 'image' && ['src', 'alt'].includes(key))), `${node.name} options`, locals, localTypes));
    if (node.name === 'heading') {
      const level = node.named.level ?? node.args[1] ?? 2;
      if (!Number.isInteger(level) || level < 1 || level > 6) add('heading level must be an integer from 1 to 6', node, 'PAXI2009');
    }
    if (node.name === 'grid') {
      const columns = node.named.columns ?? 2;
      if (!Number.isInteger(columns) || columns < 1 || columns > 12) add('grid columns must be an integer from 1 to 12', node, 'PAXI2013');
    }
    if (node.name === 'badge' && !['success', 'warning', 'neutral'].includes(node.named.tone ?? node.args[1] ?? 'neutral')) add('badge tone must be success, warning or neutral', node, 'PAXI2020');
    if (node.name === 'button') {
      if (node.named.title != null && typeof node.named.title !== 'string') add('button title option must be a string', node, 'PAXI2035');
      if (node.named.ariaLabel != null && typeof node.named.ariaLabel !== 'string') add('button ariaLabel option must be a string', node, 'PAXI2036');
      if (node.named.variant != null && !['primary', 'secondary'].includes(node.named.variant)) add('button variant must be primary or secondary', node, 'PAXI2021');
      if (node.named.disabled != null && typeof node.named.disabled !== 'boolean') add('button disabled option must be a boolean', node, 'PAXI2022');
      if (node.named.type != null && !['button', 'submit', 'reset'].includes(node.named.type)) add('button type must be button, submit or reset', node, 'PAXI2049');
    }
    if (node.name === 'spacer' && node.named.size != null && (!Number.isFinite(node.named.size) || node.named.size < 0)) add('spacer size must be a non-negative number', node, 'PAXI2037');
    if (node.name === 'link' && node.named.href != null && typeof node.named.href !== 'string') add('link href must be a string', node, 'PAXI2038');
    if (node.name === 'link' && typeof node.named.href === 'string' && /^(?:javascript|data|vbscript):/i.test(node.named.href.trim())) add('link href cannot use an executable or data URL scheme', node, 'PAXI2042');
    if (node.name === 'input') {
      for (const key of ['type', 'placeholder', 'name', 'ariaLabel', 'autocomplete', 'min', 'max']) if (node.named[key] != null && typeof node.named[key] !== 'string') add(`input ${key} option must be a string`, node, 'PAXI2034');
      if (node.named.value != null && !(typeof node.named.value === 'string' || (isReference(node.named.value) && states.has(node.named.value.name) && typeof states.get(node.named.value.name).initial === 'string'))) add('input value must be a string or a declared string state', node, 'PAXI2034');
      if (node.named.disabled != null && typeof node.named.disabled !== 'boolean') add('input disabled option must be a boolean', node, 'PAXI2023');
      if (node.named.required != null && typeof node.named.required !== 'boolean') add('input required option must be a boolean', node, 'PAXI2024');
    }
    if (node.name === 'textarea') {
      for (const key of ['id', 'placeholder', 'name', 'ariaLabel', 'wrap', 'autocomplete', 'autoCapitalize']) {
        if (node.named[key] != null && typeof node.named[key] !== 'string') add(`textarea ${key} option must be a string`, node, 'PAXI2098');
      }
      if (node.named.value != null && !(typeof node.named.value === 'string' || (isReference(node.named.value) && states.has(node.named.value.name) && typeof states.get(node.named.value.name).initial === 'string'))) {
        add('textarea value must be a string or a declared string state', node, 'PAXI2098');
      }
      for (const key of ['disabled', 'required', 'spellcheck', 'readOnly']) {
        if (node.named[key] != null && typeof node.named[key] !== 'boolean') add(`textarea ${key} option must be a boolean`, node, 'PAXI2098');
      }
      for (const key of ['rows', 'cols', 'maxLength']) {
        const value = node.named[key];
        if (value != null && (!Number.isSafeInteger(value) || value < (key === 'maxLength' ? 0 : 1) || value > 1_000_000)) {
          add(`textarea ${key} must be a valid non-negative integer (rows and cols must be positive)`, node, 'PAXI2098');
        }
      }
    }
    if (node.name === 'image') {
      for (const key of ['src', 'alt', 'loading']) if (node.named[key] != null && typeof node.named[key] !== 'string') add(`image ${key} must be a string`, node, 'PAXI2050');
      if (node.named.src && /^(?:javascript|data|vbscript):/i.test(node.named.src)) add('image src cannot use an executable or data URL scheme', node, 'PAXI2051');
    }
    for (const [eventKey, handler] of Object.entries(node.events || {})) {
      const eventName = eventKey.slice(2).toLowerCase();
      if (eventKey === 'onClick' && node.name !== 'button' && node.name !== 'link') add('onClick is supported on buttons and links', node, 'PAXI2014');
      if ((eventKey === 'onInput' || eventKey === 'onChange') && !['input', 'textarea'].includes(node.name)) add(`${eventKey} is supported on input and textarea components`, node, 'PAXI2052');
      if (['onKeyDown', 'onKeyUp', 'onFocus', 'onBlur', 'onSelect', 'onCopy', 'onPaste'].includes(eventKey) && !['input', 'textarea'].includes(node.name)) add(`${eventKey} is supported on input and textarea components`, node, 'PAXI2099');
      if (eventKey === 'onSubmit' && node.name !== 'form') add('onSubmit is supported on form components', node, 'PAXI2053');
      validateHandler(eventName, handler, node);
    }
    node.children.forEach(child => visit(child, locals, localTypes));
  };
  for (const component of program.components || []) {
    const locals = new Set(component.params);
    const localTypes = new Map(Object.entries(component.paramTypes || {}));
    component.children.forEach(node => visit(node, locals, localTypes));
  }
  for (const page of program.app.pages) page.children.forEach(node => visit(node, new Set(), new Map()));
  return diagnostics;
}
