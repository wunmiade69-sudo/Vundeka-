import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, compile, parse } from '../packages/compiler/index.js';

const validSource = `
// PAXI language vertical slice
import UI from "paxi/ui"
app Demo {
  page Home {
    column {
      heading("Hello PAXI", level: 1)
      text("A real source file")
      grid(columns: 2) {
        card { text("One") }
        card { text("Two") }
      }
      button("Run") {
        onClick { log("clicked") }
      }
    }
  }
}
`;

test('lexer tokenizes identifiers, strings, numbers and comments', () => {
  const tokens = tokenize('// comment\nletName "paxi\\n" 12.5');
  assert.deepEqual(tokens.slice(0, 3).map(token => token.type), ['identifier', 'string', 'number']);
  assert.equal(tokens[1].value, 'paxi\n');
  assert.equal(tokens[2].value, 12.5);
});

test('parser produces an app/page/component AST', () => {
  const ast = parse(validSource);
  assert.equal(ast.app.name, 'Demo');
  assert.equal(ast.app.pages[0].name, 'Home');
  assert.equal(ast.app.pages[0].children[0].name, 'column');
});

test('compiler generates executable UI runtime JavaScript', () => {
  const result = compile(validSource);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /import \{ UI, h, render \}/);
  assert.match(result.code, /UI\.grid/);
  assert.match(result.code, /console\.log\("clicked"\)/);
  assert.match(result.code, /render\(__paxiApp/);
});

test('semantic analysis reports unknown components and invalid grid options', () => {
  const result = compile(`import UI from "paxi/ui"\napp Bad { page Home { mystery() grid(columns: 20) } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2007'));
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2013'));
});

test('compiler rejects unsafe or unsupported event actions', () => {
  const result = compile(`import UI from "paxi/ui"\napp Bad { page Home { button("Run") { onClick { execute("x") } } } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2015'));
});

test('compiler requires the PAXI UI library import', () => {
  const result = compile('app MissingImport { page Home { text("x") } }');
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2005'));
});

test('parser reports a useful source location for malformed syntax', () => {
  const result = compile('import UI from "paxi/ui"\napp Broken { page Home { heading("oops")');
  assert.equal(result.success, false);
  assert.ok(result.diagnostics[0].line >= 1);
  assert.ok(result.diagnostics[0].column >= 1);
});

test('compiler rejects incorrect component arity and unsupported button variants', () => {
  const badArity = compile('import UI from "paxi/ui"\napp Bad { page Home { text("one", "two") } }');
  assert.ok(badArity.diagnostics.some(item => item.code === 'PAXI2018'));
  const badVariant = compile('import UI from "paxi/ui"\napp Bad { page Home { button("Save", variant: "danger") } }');
  assert.ok(badVariant.diagnostics.some(item => item.code === 'PAXI2021'));
});

test('compiler supports reactive scalar state and safe state actions', () => {
  const source = `import UI from "paxi/ui"\napp Counter {\n state count = 0\n page Home {\n  column { text(count) button("Add") { onClick { increment(count) } } button("Reset") { onClick { set(count, 0) } } }\n }\n}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /createStore\(\{ "count": 0 \}\)/);
  assert.doesNotMatch(result.code, /__VUNDEKA_HMR_STATES__/);
  assert.match(result.code, /__vdkState\.update\("count", value => value \+ 1\)/);
  assert.match(result.code, /__vdkState\.setState\(\{ "count": 0 \}\)/);
  assert.match(result.code, /UI\.text\(__vdkState\.getState\(\)\["count"\]\)/);
});

test('compiler rejects unknown state references and numeric actions on string state', () => {
  const unknown = compile('import UI from "paxi/ui"\napp Counter { page Home { text(missing) } }');
  assert.ok(unknown.diagnostics.some(item => item.code === 'PAXI2028'));
  const wrongType = compile('import UI from "paxi/ui"\napp Counter { state name = "PAXI" page Home { button("Add") { onClick { increment(name) } } } }');
  assert.ok(wrongType.diagnostics.some(item => item.code === 'PAXI2031'));
});

test('compiler rejects reserved state names and invalid UI option types', () => {
  const reserved = compile('import UI from "paxi/ui"\napp Bad { state class = 1 page Home { text("x") } }');
  assert.ok(reserved.diagnostics.some(item => item.code === 'PAXI2025'));
  const invalidInput = compile('import UI from "paxi/ui"\napp Bad { page Home { input(placeholder: 5) } }');
  assert.ok(invalidInput.diagnostics.some(item => item.code === 'PAXI2034'));
});

test('compiler supports optional HTTP import and constrained GET request action', () => {
  const source = `import UI from "paxi/ui"\nimport HTTP from "paxi/http"\napp ApiDemo { state result = "idle" page Home { button("Load") { onClick { request(result, "GET", "/api/health") } } text(result) } }`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /createHttpClient/);
  assert.match(result.code, /__paxiHttp\.get\("\/api\/health"\)/);
  assert.match(result.code, /__vdkState\.setState\(\{ "result": JSON\.stringify\(__data\) \}\)/);
});

test('compiler requires HTTP import and string state for GET requests', () => {
  const missingImport = compile('import UI from "paxi/ui"\napp Demo { state result = "" page Home { button("Load") { onClick { request(result, "GET", "/api/health") } } } }');
  assert.ok(missingImport.diagnostics.some(item => item.code === 'PAXI2039'));
  const wrongState = compile('import UI from "paxi/ui"\nimport HTTP from "paxi/http"\napp Demo { state result = 1 page Home { button("Load") { onClick { request(result, "GET", "/api/health") } } } }');
  assert.ok(wrongState.diagnostics.some(item => item.code === 'PAXI2041'));
});

test('compiler blocks protocol-relative HTTP paths and executable link URLs', () => {
  const path = compile('import UI from "paxi/ui"\nimport HTTP from "paxi/http"\napp Bad { state result = "" page Home { button("Load") { onClick { request(result, "GET", "//attacker.example/x") } } } }');
  assert.ok(path.diagnostics.some(item => item.code === 'PAXI2040'));
  const href = compile('import UI from "paxi/ui"\napp Bad { page Home { link("run", href: "javascript:alert(1)") } }');
  assert.ok(href.diagnostics.some(item => item.code === 'PAXI2042'));
});

test('Vundeka supports object records, nested property access and arrays', () => {
  const source = `import UI from "vundeka/ui"
app RecordsDemo {
  state profile = { name: "Amina", account: { plan: "Growth" }, active: true }
  state scores = [12, 18, 25]
  page Home {
    column {
      text(profile.name)
      text(profile.account.plan)
      text(scores)
    }
  }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /"profile": \{ "name": "Amina", "account": \{ "plan": "Growth" \}, "active": true \}/);
  assert.match(result.code, /UI\.text\(__vdkState\.getState\(\)\["profile"\]\?\.name\)/);
  assert.match(result.code, /UI\.text\(__vdkState\.getState\(\)\["profile"\]\?\.account\?\.plan\)/);
  assert.match(result.code, /"scores": \[12, 18, 25\]/);
});

test('Vundeka rejects unsafe object property access', () => {
  const result = compile(`import UI from "vundeka/ui"\napp Unsafe { state profile = { name: "Amina" } page Home { text(profile.__proto__) } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2043'));
});

test('HTTP requests can hydrate object or array state with parsed JSON', () => {
  const source = `import UI from "vundeka/ui"
import HTTP from "vundeka/http"
app RemoteData {
  state profile = { name: "Loading" }
  page Home {
    column {
      text(profile.name)
      button("Load profile") { onClick { request(profile, "GET", "/api/profile") } }
    }
  }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /__vdkState\.setState\(\{ "profile": __data \}\)/);
  assert.doesNotMatch(result.code, /"profile": JSON\.stringify\(__data\)/);
});

test('Vundeka compiles multipage website routes and internal navigation links', () => {
  const source = `import UI from "vundeka/ui"
app Site {
  page Home("/") { nav { link("Home", href: "/") link("About", href: "/about") } heading("Welcome", level: 1) }
  page About("/about") { heading("About this site", level: 1) }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /"\/": \(\) =>/);
  assert.match(result.code, /"\/about": \(\) =>/);
  assert.match(result.code, /UI\.nav/);
  assert.match(result.code, /Page not found/);
});

test('Vundeka supports collection rendering with scoped item properties', () => {
  const source = `import UI from "vundeka/ui"
app Catalogue {
  state products = [{ name: "Starter", price: 49 }]
  page Home("/") { each product in products { card { heading(product.name, level: 3) stat("Price", product.price) } } }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /UI\.each\(__vdkState\.getState\(\)\["products"\], \(product, __vdkIndex\)/);
  assert.match(result.code, /product\?\.name/);
  assert.match(result.code, /product\?\.price/);
});

test('Vundeka binds input state and compiles POST form submissions', () => {
  const source = `import UI from "vundeka/ui"
import HTTP from "vundeka/http"
app Contact {
  state email = ""
  state result = { accepted: false, message: "" }
  state requestError = ""
  page Home("/") {
    form {
      onSubmit { request(result, "POST", "/api/contact", { email: email }, requestError) }
      input(type: "email", value: email, placeholder: "Email") { onInput { update(email) } }
      button("Send", type: "submit")
    }
    text(result.message)
    text(requestError)
  }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /onInput/);
  assert.ok(result.code.includes(`__vdkState.setState({ "email": event?.currentTarget?.value ?? '' })`));
  assert.match(result.code, /__paxiHttp\.post\("\/api\/contact", \{ "email": __vdkState\.getState\(\)\["email"\] \}\)/);
  assert.match(result.code, /event\?\.preventDefault\?\.\(\)/);
});

test('Vundeka supports GET, POST, PUT, PATCH and DELETE API requests', () => {
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    const source = `import UI from "vundeka/ui"\nimport HTTP from "vundeka/http"\napp Api { state result = {} page Home("/") { button("Call") { onClick { request(result, "${method}", "/api/items") } } } }`;
    const result = compile(source);
    assert.equal(result.success, true, `${method}: ${JSON.stringify(result.diagnostics)}`);
    assert.match(result.code, new RegExp(`__paxiHttp\\.${method.toLowerCase()}\\(`));
  }
});

test('Vundeka rejects duplicate or unsafe page routes and GET bodies', () => {
  const duplicate = compile(`import UI from "vundeka/ui"\napp Site { page Home("/") { text("A") } page Other("/") { text("B") } }`);
  assert.ok(duplicate.diagnostics.some(item => item.code === 'PAXI2045'));
  const unsafe = compile(`import UI from "vundeka/ui"\napp Site { page Home("//evil.example") { text("A") } }`);
  assert.ok(unsafe.diagnostics.some(item => item.code === 'PAXI2044'));
  const getBody = compile(`import UI from "vundeka/ui"\nimport HTTP from "vundeka/http"\napp Api { state result = {} page Home("/") { button("Call") { onClick { request(result, "GET", "/api/items", { q: "test" }) } } } }`);
  assert.ok(getBody.diagnostics.some(item => item.code === 'PAXI2046'));
});

test('production compiler output ignores untrusted API query overrides by default', () => {
  const source = `import UI from "vundeka/ui"\nimport HTTP from "vundeka/http"\napp SecureConfig { state result = [] page Home("/") { button("Load") { onClick { request(result, "GET", "/api/items") } } } }`;
  const production = compile(source);
  assert.equal(production.success, true, JSON.stringify(production.diagnostics));
  assert.match(production.code, /const __vdkApiOverride = ''/);
  assert.doesNotMatch(production.code, /__vdkQuery\.get\('api'\)/);

  const development = compile(source, { allowApiQueryOverride: true });
  assert.equal(development.success, true, JSON.stringify(development.diagnostics));
  assert.match(development.code, /__vdkQuery\.get\('api'\)/);
  assert.match(development.code, /headers: __vdkUsingApiOverride \? \{\} :/);
  assert.match(development.code, /credentials: __vdkUsingApiOverride \? 'omit' :/);
  assert.match(development.code, /getToken: __vdkUsingApiOverride \? undefined :/);
});


test('compiled HTTP runtime forwards an explicit allowed-origin configuration', () => {
  const source = `import UI from "vundeka/ui"
import HTTP from "vundeka/http"
app Secure { state items = [] page Home("/") { button("Load") { onClick { request(items, "GET", "/api/items") } } } }`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /allowedOrigins: __vdkConfig\.allowedOrigins \|\| \[\]/);
});

test('Vundeka compiles reusable custom components with typed positional parameters', () => {
  const source = `import UI from "vundeka/ui"
component ProductCard(title, detail) {
  card {
    heading(title, level: 3)
    text(detail)
  }
}
app Store {
  state productName = "Vundeka Kit"
  page Home("/") { ProductCard(productName, "A reusable UI component") }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /function ProductCard\(\{ title, detail, children = \[\] \} = \{\}\)/);
  assert.match(result.code, /h\(ProductCard, \{ "title": __vdkState\.getState\(\)\["productName"\], "detail": "A reusable UI component" \}\)/);
  assert.match(result.code, /UI\.heading\(title, 3\)/);
});

test('Vundeka compiles conditional rendering with else-if and reactive state', () => {
  const source = `import UI from "vundeka/ui"
app Access {
  state signedIn = false
  state isAdmin = false
  page Home("/") {
    if signedIn {
      if isAdmin { text("Admin panel") } else { text("Member area") }
    } else { text("Please sign in") }
  }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /UI\.when\(__vdkState\.getState\(\)\["signedIn"\]/);
  assert.match(result.code, /UI\.when\(__vdkState\.getState\(\)\["isAdmin"\]/);
  assert.match(result.code, /Please sign in/);
});

test('Vundeka rejects unknown, invalid and recursive custom components', () => {
  const unknown = compile(`import UI from "vundeka/ui"\napp A { page Home { MissingCard() } }`);
  assert.ok(unknown.diagnostics.some(item => item.code === 'PAXI2007'));
  const wrongArity = compile(`import UI from "vundeka/ui"\ncomponent Card(title) { text(title) }\napp A { page Home { Card() } }`);
  assert.ok(wrongArity.diagnostics.some(item => item.code === 'PAXI2066'));
  const recursive = compile(`import UI from "vundeka/ui"\ncomponent Loop() { Loop() }\napp A { page Home { Loop() } }`);
  assert.ok(recursive.diagnostics.some(item => item.code === 'PAXI2068'));
  const reserved = compile(`import UI from "vundeka/ui"\ncomponent card(title) { text(title) }\napp A { page Home { text("x") } }`);
  assert.ok(reserved.diagnostics.some(item => item.code === 'PAXI2060'));
});

test('Vundeka if conditions require boolean state when using application state', () => {
  const invalid = compile(`import UI from "vundeka/ui"\napp A { state count = 1 page Home { if count { text("visible") } } }`);
  assert.ok(invalid.diagnostics.some(item => item.code === 'PAXI2063'));
});

test('Vundeka compiles keyed collection rendering using a local item key', () => {
  const source = `import UI from "vundeka/ui"
app Catalogue {
  state products = [{ id: "one", name: "Starter" }]
  page Home("/") { each product in products key product.id { card { heading(product.name, level: 3) } } }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /UI\.each\(__vdkState\.getState\(\)\["products"\], \(product, __vdkIndex\) => \[UI\.card/);
  assert.match(result.code, /\], \(product\) => product\?\.id\)/);
});

test('Vundeka validates keyed iteration roots and key selector expressions', () => {
  const invalidSelector = compile(`import UI from "vundeka/ui"\napp A { state items = [{ id: 1 }] page Home { each item in items key 1 { text(item.id) } } }`);
  assert.ok(invalidSelector.diagnostics.some(item => item.code === 'PAXI2069'));
  const invalidRoot = compile(`import UI from "vundeka/ui"\napp A { state items = [{ id: 1 }] page Home { each item in items key item.id { text(item.id) text("extra") } } }`);
  assert.ok(invalidRoot.diagnostics.some(item => item.code === 'PAXI2070'));
  const unknownProperty = compile(`import UI from "vundeka/ui"\napp A { state items = [{ id: 1 }] page Home { each item in items key item.__proto__ { text(item.id) } } }`);
  assert.ok(unknownProperty.diagnostics.some(item => item.code === 'PAXI2043'));
});


test('Vundeka parses explicit primitive state annotations and retains inferred types', () => {
  const source = `import UI from "vundeka/ui"
app TypedState {
  state count: number = 0
  state title: string = "Vundeka"
  state enabled: boolean = true
  state items = [1, 2, 3]
  page Home {
    text(count)
    text(title)
    text(enabled)
    text(items)
  }
}`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal(result.ast.app.states.find(state => state.name === 'count').inferredType, 'number');
  assert.equal(result.ast.app.states.find(state => state.name === 'title').inferredType, 'string');
  assert.equal(result.ast.app.states.find(state => state.name === 'enabled').inferredType, 'boolean');
  assert.deepEqual(result.ast.app.states.find(state => state.name === 'items').inferredType, { kind: 'array', elementType: 'number' });
  assert.match(result.code, /"count": 0/);
});

test('Vundeka reports explicit state annotation mismatches with VDKC0008', () => {
  const result = compile(`import UI from "vundeka/ui"
app InvalidTypedState {
  state count: string = 42
  page Home { text(count) }
}`);
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.ok(result.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));
  assert.match(result.diagnostics.find(item => item.diagnosticCode === 'VDKC0008').message, /annotated as string.*initial value has type number/);
});

test('Vundeka rejects unsupported explicit state types and preserves untyped syntax', () => {
  const unsupported = compile(`import UI from "vundeka/ui"
app UnsupportedType {
  state payload: Record = "value"
  page Home { text(payload) }
}`);
  assert.ok(unsupported.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));
  const legacy = compile(`import UI from "vundeka/ui"
app LegacyState {
  state count = 1
  page Home { text(count) }
}`);
  assert.equal(legacy.success, true, JSON.stringify(legacy.diagnostics));
  assert.equal(legacy.ast.app.states[0].inferredType, 'number');
});


test('Vundeka compiles typed function parameters and return annotations', () => {
  const result = compile(`import UI from "vundeka/ui"
function echo(value: string): string { return value }
function identity(value: number): number { return value }
const greeting = echo("hello")
const answer = identity(42)
app TypedFunctions {
  page Home { text(greeting) text(answer) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /function echo\(value\) \{ return value;? \}/);
  assert.match(result.code, /function identity\(value\) \{ return value;? \}/);
  assert.equal(result.ast.functions.find(fn => fn.name === 'echo').inferredReturnType, 'string');
  assert.equal(result.ast.functions.find(fn => fn.name === 'identity').inferredReturnType, 'number');
});

test('Vundeka rejects typed function argument and return mismatches', () => {
  const argument = compile(`import UI from "vundeka/ui"
function echo(value: string): string { return value }
const invalid = echo(42)
app BadArgument { page Home { text("x") } }`);
  assert.equal(argument.success, false);
  assert.equal(argument.code, null);
  assert.ok(argument.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Argument 1 expects string, received number/.test(item.message)));

  const returned = compile(`import UI from "vundeka/ui"
function broken(value: string): number { return value }
app BadReturn { page Home { text("x") } }`);
  assert.equal(returned.success, false);
  assert.ok(returned.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /declares return type number.*type string/.test(item.message)));
});

test('Vundeka rejects unsupported function signature types and keeps untyped functions compatible', () => {
  const unsupported = compile(`import UI from "vundeka/ui"
function parse(value: Date): Result { return value }
app UnsupportedSignature { page Home { text("x") } }`);
  assert.ok(unsupported.diagnostics.filter(item => item.diagnosticCode === 'VDKC0008').length >= 2);

  const legacy = compile(`import UI from "vundeka/ui"
function legacy(value) { return value }
const result = legacy("ok")
app LegacyFunction { page Home { text(result) } }`);
  assert.equal(legacy.success, true, JSON.stringify(legacy.diagnostics));
});


test('Vundeka checks typed calls using local parameter types and resolves forward returns', () => {
  const invalid = compile(`import UI from "vundeka/ui"
function acceptText(value: string): string { return value }
function forward(value: number): number { return acceptText(value) }
app NestedMismatch { page Home { text("x") } }`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Argument 1 expects string, received number/.test(item.message)));

  const valid = compile(`import UI from "vundeka/ui"
function first(value: number): number { return second(value) }
function second(value: number): number { return value }
const result = first(12)
app ForwardReturn { page Home { text(result) } }`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
  assert.equal(valid.ast.functions.find(fn => fn.name === 'first').inferredReturnType, 'number');
});


test('Vundeka compiles typed component props and propagates their types through nested components', () => {
  const result = compile(`import UI from "vundeka/ui"
component Label(value: string) { text(value) }
component Panel(title: string) { Label(title) }
app TypedProps {
  state heading: string = "Vundeka"
  page Home { Panel(heading) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal(result.ast.components.find(component => component.name === 'Panel').paramTypes.title, 'string');
  assert.equal(result.ast.components.find(component => component.name === 'Label').paramTypes.value, 'string');
  assert.match(result.code, /function Panel\(\{ title, children = \[\] \} = \{\}\)/);
});

test('Vundeka rejects component prop type mismatches at invocation sites', () => {
  const result = compile(`import UI from "vundeka/ui"
component Counter(value: number) { text(value) }
app InvalidProp {
  page Home { Counter("not a number") }
}`);
  assert.equal(result.success, false);
  assert.equal(result.code, null);
  assert.ok(result.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Prop 1 of "Counter" expects number, received string/.test(item.message)));
});

test('Vundeka rejects unsupported component prop types and preserves untyped components', () => {
  const unsupported = compile(`import UI from "vundeka/ui"
component Card(data: Record) { text("card") }
app UnsupportedProp { page Home { Card("x") } }`);
  assert.ok(unsupported.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));

  const legacy = compile(`import UI from "vundeka/ui"
component Legacy(value) { text(value) }
app LegacyApp { page Home { Legacy("works") } }`);
  assert.equal(legacy.success, true, JSON.stringify(legacy.diagnostics));
});


test('Vundeka validates structural object state annotations, including nested records', () => {
  const valid = compile(`import UI from "vundeka/ui"
app TypedRecords {
  state profile: { name: string, active: boolean, account: { plan: string, seats: number } } = {
    name: "Amina",
    active: true,
    account: { plan: "Growth", seats: 5 }
  }
  page Home("/") { text(profile.account.plan) }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
  assert.match(valid.code, /"profile": \{ "name": "Amina"/);

  const missing = compile(`import UI from "vundeka/ui"
app MissingField {
  state profile: { name: string, active: boolean } = { name: "Amina" }
  page Home("/") { text(profile.name) }
}`);
  assert.equal(missing.success, false);
  assert.ok(missing.diagnostics.some(item => item.code === 'VDKC0008'));

  const wrongNestedType = compile(`import UI from "vundeka/ui"
app WrongNestedType {
  state profile: { account: { seats: number } } = { account: { seats: "five" } }
  page Home("/") { text(profile.account.seats) }
}`);
  assert.equal(wrongNestedType.success, false);
  assert.ok(wrongNestedType.diagnostics.some(item => item.code === 'VDKC0008'));
});

test('Vundeka structural object state annotations allow additional properties', () => {
  const result = compile(`import UI from "vundeka/ui"
app ExtraFields {
  state profile: { name: string } = { name: "Amina", active: true }
  page Home("/") { text(profile.name) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});


test('Vundeka validates structural custom-component props and nested prop forwarding', () => {
  const valid = compile(`import UI from "vundeka/ui"
component AccountCard(profile: { name: string, account: { plan: string, seats: number } }) {
  text(profile.name)
}
component Dashboard(profile: { name: string, account: { plan: string, seats: number } }) {
  AccountCard(profile)
}
app StructuralProps {
  state accountProfile: { name: string, account: { plan: string, seats: number } } = {
    name: "Amina",
    account: { plan: "Growth", seats: 5 }
  }
  page Home { Dashboard(accountProfile) }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const invalid = compile(`import UI from "vundeka/ui"
component AccountCard(profile: { name: string, account: { plan: string, seats: number } }) {
  text(profile.name)
}
app InvalidStructuralProp {
  page Home {
    AccountCard({ name: "Amina", account: { plan: "Growth", seats: "five" } })
  }
}`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0008' && /Prop 1 of "AccountCard" expects/.test(item.message)
  ));
});

test('Vundeka validates structural function arguments and return values', () => {
  const valid = compile(`import UI from "vundeka/ui"
function echoProfile(value: { name: string, account: { plan: string } }): { name: string, account: { plan: string } } {
  return value
}
const profile = echoProfile({ name: "Amina", account: { plan: "Growth" }, active: true })
app StructuralFunctions {
  page Home { text(profile.name) }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
  assert.equal(valid.ast.functions[0].inferredReturnType.kind, 'object');

  const invalidArgument = compile(`import UI from "vundeka/ui"
function echoProfile(value: { name: string, account: { seats: number } }): { name: string, account: { seats: number } } {
  return value
}
const profile = echoProfile({ name: "Amina", account: { seats: "five" } })
app InvalidStructuralArgument { page Home { text("x") } }`);
  assert.equal(invalidArgument.success, false);
  assert.ok(invalidArgument.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0008' && /Argument 1 expects/.test(item.message)
  ));

  const invalidReturn = compile(`import UI from "vundeka/ui"
function broken(value: { name: string }): { name: string, active: boolean } {
  return value
}
app InvalidStructuralReturn { page Home { text("x") } }`);
  assert.equal(invalidReturn.success, false);
  assert.ok(invalidReturn.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0008' && /declares return type/.test(item.message)
  ));
});

test('Vundeka bounds nested type annotations before parser stack exhaustion', () => {
  const nested = '{ value: '.repeat(40) + 'string' + ' }'.repeat(40);
  const result = compile(`import UI from "vundeka/ui"
component TooDeep(value: ${nested}) { text("safe") }
app BoundedTypes { page Home { text("x") } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item =>
    item.message.includes('Type annotation nesting exceeds the maximum supported depth')
  ));
});


test('Vundeka accepts the documented maximum structural type depth', () => {
  const nested = '{ value: '.repeat(32) + 'string' + ' }'.repeat(32);
  const result = compile(`import UI from "vundeka/ui"
component DeepRecord(value: ${nested}) { text("bounded") }
app MaximumDepth { page Home { text("ok") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});


test('Vundeka validates typed arrays, union members and optional record properties', () => {
  const valid = compile(`import UI from "vundeka/ui"
function echoValues(values: (string | number)[]): (string | number)[] {
  return values
}
component ProfileCard(profile: { name: string, nickname?: string, tags: string[], id: string | number }) {
  text(profile.name)
}
app CollectionAndUnionTypes {
  state labels: string[] = ["alpha", "beta"]
  state status: string | number = "active"
  state profile: { name: string, nickname?: string, tags: string[], id: string | number } = {
    name: "Amina",
    tags: ["builder", "designer"],
    id: 42
  }
  state mixed: (string | number)[] = ["one", 2, "three"]
  page Home {
    ProfileCard(profile)
    text(echoValues(mixed))
  }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
  assert.equal(valid.ast.app.states.find(item => item.name === 'labels').inferredType.kind, 'array');
  assert.equal(valid.ast.app.states.find(item => item.name === 'status').inferredType.kind, 'union');
});

test('Vundeka rejects invalid array elements and union values', () => {
  const invalidArray = compile(`import UI from "vundeka/ui"
app InvalidArray {
  state scores: number[] = [1, "two", 3]
  page Home { text("invalid") }
}`);
  assert.equal(invalidArray.success, false);
  assert.ok(invalidArray.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));

  const invalidUnion = compile(`import UI from "vundeka/ui"
app InvalidUnion {
  state status: string | number = true
  page Home { text("invalid") }
}`);
  assert.equal(invalidUnion.success, false);
  assert.ok(invalidUnion.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));

  const invalidFunctionArgument = compile(`import UI from "vundeka/ui"
function echoNames(values: string[]): string[] {
  return values
}
const names = echoNames([1, 2, 3])
app InvalidArrayArgument { page Home { text("invalid") } }`);
  assert.equal(invalidFunctionArgument.success, false);
  assert.ok(invalidFunctionArgument.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0008' && /Argument 1 expects/.test(item.message)
  ));
});

test('Vundeka distinguishes optional and required structural properties', () => {
  const optional = compile(`import UI from "vundeka/ui"
component ProfileCard(profile: { name: string, nickname?: string }) {
  text(profile.name)
}
app OptionalProperty {
  page Home { ProfileCard({ name: "Amina" }) }
}`);
  assert.equal(optional.success, true, JSON.stringify(optional.diagnostics));

  const required = compile(`import UI from "vundeka/ui"
component ProfileCard(profile: { name: string, nickname: string }) {
  text(profile.name)
}
app RequiredProperty {
  page Home { ProfileCard({ name: "Amina" }) }
}`);
  assert.equal(required.success, false);
  assert.ok(required.diagnostics.some(item =>
    item.diagnosticCode === 'VDKC0008' && /Prop 1 of "ProfileCard" expects/.test(item.message)
  ));

  const wrongOptional = compile(`import UI from "vundeka/ui"
component ProfileCard(profile: { name: string, nickname?: string }) {
  text(profile.name)
}
app WrongOptionalProperty {
  page Home { ProfileCard({ name: "Amina", nickname: 42 }) }
}`);
  assert.equal(wrongOptional.success, false);
  assert.ok(wrongOptional.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));
});

test('Vundeka supports empty arrays for typed collections and nullable unions', () => {
  const result = compile(`import UI from "vundeka/ui"
app EmptyAndNullable {
  state names: string[] = []
  state selected: string | null = null
  page Home { text("ready") }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});


test('Vundeka bounds union annotations to 32 members', () => {
  const allowed = Array.from({ length: 32 }, () => 'string').join(' | ');
  const accepted = compile(`import UI from "vundeka/ui"
app MaximumUnion {
  state value: ${allowed} = "ok"
  page Home { text("valid") }
}`);
  assert.equal(accepted.success, true, JSON.stringify(accepted.diagnostics));

  const rejected = Array.from({ length: 33 }, () => 'string').join(' | ');
  const result = compile(`import UI from "vundeka/ui"
app ExcessiveUnion {
  state value: ${rejected} = "ok"
  page Home { text("invalid") }
}`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item =>
    item.message.includes('Type unions exceed the maximum supported member count')
  ));
});


test('Vundeka infers collection item types for each blocks', () => {
  const valid = compile(`import UI from "vundeka/ui"
component ProductCard(product: { id: number, name: string }) { text(product.name) }
app TypedEach {
  state products = [{ id: 1, name: "Starter" }, { id: 2, name: "Growth" }]
  page Home { each product in products key product.id { ProductCard(product) } }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const invalid = compile(`import UI from "vundeka/ui"
component ProductCard(product: { id: number, name: string }) { text(product.name) }
app InvalidEach {
  state products = [{ id: 1, name: "Starter" }, { id: 2, name: 3 }]
  page Home { each product in products key product.id { ProductCard(product) } }
}`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Prop 1 of "ProductCard" expects/.test(item.message)));
});

test('Vundeka rejects unsafe inferred collection item properties', () => {
  const missing = compile(`import UI from "vundeka/ui"
component NeedsTitle(record: { title: string }) { text(record.title) }
app MissingCommonProperty {
  state records = [{ id: 1 }, { name: "no title" }]
  page Home { each record in records { NeedsTitle(record) } }
}`);
  assert.equal(missing.success, false);
  assert.ok(missing.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));

  const mixed = compile(`import UI from "vundeka/ui"
component NeedsTitle(record: { title: string }) { text(record.title) }
app UnknownCollectionItems {
  state records = [{ title: "valid" }, "not a record"]
  page Home { each record in records { NeedsTitle(record) } }
}`);
  assert.equal(mixed.success, false);
  assert.ok(mixed.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));
});

test('Vundeka infers collection items from typed array component props', () => {
  const result = compile(`import UI from "vundeka/ui"
component ProductCard(product: { id: number, name: string }) { text(product.name) }
component ProductList(products: { id: number, name: string }[]) {
  each product in products key product.id { ProductCard(product) }
}
app TypedComponentCollection {
  state products: { id: number, name: string }[] = [{ id: 1, name: "Starter" }]
  page Home { ProductList(products) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});

test('Vundeka rejects typed component props with incompatible array element types', () => {
  const invalid = compile(`import UI from "vundeka/ui"
component ProductList(products: number[]) { text("products") }
app InvalidTypedArrayProp {
  state labels: string[] = ["Starter"]
  page Home { ProductList(labels) }
}`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Prop 1 of "ProductList" expects number\[\], received string\[\]/.test(item.message)));
});


test('Vundeka narrows nullable union values in type-guard branches', () => {
  const valid = compile(`import UI from "vundeka/ui"
component TextCard(value: string) { text(value) }
component EmptyCard(value: null) { text("empty") }
app NarrowNullable {
  state selected: string | null = null
  page Home {
    if selected is string { TextCard(selected) }
    else { EmptyCard(selected) }
  }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
});

test('Vundeka narrows union members and rejects incompatible guarded-branch props', () => {
  const valid = compile(`import UI from "vundeka/ui"
component NumericCard(value: number) { text(value) }
component TextCard(value: string) { text(value) }
app NarrowUnion {
  state selected: string | number = "ready"
  page Home {
    if selected is number { NumericCard(selected) }
    else { TextCard(selected) }
  }
}`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const invalid = compile(`import UI from "vundeka/ui"
component NumericCard(value: number) { text(value) }
app InvalidNarrowing {
  state selected: string | null = null
  page Home {
    if selected is string { NumericCard(selected) }
  }
}`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Prop 1 of "NumericCard" expects number/.test(item.message)));
});

test('Vundeka rejects unsupported type guards and non-reference guard targets', () => {
  const unsupported = compile(`import UI from "vundeka/ui"
app UnsupportedGuard {
  state selected: string | null = null
  page Home { if selected is Date { text("invalid") } }
}`);
  assert.equal(unsupported.success, false);
  assert.ok(unsupported.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));

  const expression = compile(`import UI from "vundeka/ui"
app InvalidGuardTarget {
  state selected: string | null = null
  page Home { if selected.name is string { text("invalid") } }
}`);
  assert.equal(expression.success, false);
});

test('generated structural type guards reject accessor properties', () => {
  const result = compile(`import UI from "vundeka/ui"
component ValidCard(value: { name: string }) { text(value.name) }
app GuardRuntime {
  state selected: { name: string } | null = null
  page Home {
    if selected is { name: string } { ValidCard(selected) }
  }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /Object\.getOwnPropertyDescriptor/);
  assert.match(result.code, /catch \{ return false; \}/);
});


test('Vundeka parses and validates agent declarations and typed tool contracts', () => {
  const source = `import UI from "vundeka/ui"
tool findHelpArticles(query: string): { articles: string[] } {
  capability "help.articles.read"
  effect read
  approval none
  host "support.searchArticles"
}
tool updateSupportCase(caseId: string, note: string): { updated: boolean } {
  capability "support.case.update"
  effect write
  approval required
  host "support.updateCase"
}
agent SupportAssistant(input: { caseId: string, question: string }): { answer: string, sources: string[] } {
  model "supportReasoning"
  tools [findHelpArticles, updateSupportCase]
  capabilities ["help.articles.read", "support.case.update"]
  memory session
  limits { maxSteps: 8, timeoutMs: 15000, maxOutputBytes: 32768 }
}
app AgentContracts { page Home { text("contracts only") } }`;
  const result = compile(source);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal(result.ast.tools.length, 2);
  assert.equal(result.ast.agents.length, 1);
  assert.equal(result.ast.agents[0].memory, 'session');
  assert.equal(result.ast.agents[0].limits.maxSteps, 8);
  assert.doesNotMatch(result.code, /SupportAssistant|findHelpArticles/);
});

test('Vundeka rejects agent references to unknown tools and missing capabilities', () => {
  const unknownTool = compile(`import UI from "vundeka/ui"
agent ResearchAgent(input: { query: string }): { summary: string } {
  model "research"
  tools [missingSearch]
  capabilities ["search.read"]
  memory turn
  limits { maxSteps: 4, timeoutMs: 5000, maxOutputBytes: 4096 }
}
app AgentUnknownTool { page Home { text("x") } }`);
  assert.equal(unknownTool.success, false);
  assert.ok(unknownTool.diagnostics.some(item => /unknown tool "missingSearch"/.test(item.message)));

  const missingCapability = compile(`import UI from "vundeka/ui"
tool searchDocs(query: string): string {
  capability "docs.search"
  effect read
  approval none
  host "docs.search"
}
agent ResearchAgent(input: { query: string }): { summary: string } {
  model "research"
  tools [searchDocs]
  capabilities []
  memory turn
  limits { maxSteps: 4, timeoutMs: 5000, maxOutputBytes: 4096 }
}
app AgentMissingCapability { page Home { text("x") } }`);
  assert.equal(missingCapability.success, false);
  assert.ok(missingCapability.diagnostics.some(item => /must declare capability "docs.search"/.test(item.message)));
});

test('Vundeka requires approval for write tools and bounds agent execution limits', () => {
  const unsafeWrite = compile(`import UI from "vundeka/ui"
tool deleteRecord(id: string): boolean {
  capability "records.delete"
  effect write
  approval none
  host "records.delete"
}
app UnsafeTool { page Home { text("x") } }`);
  assert.equal(unsafeWrite.success, false);
  assert.ok(unsafeWrite.diagnostics.some(item => /Write tools must require explicit approval/.test(item.message)));

  const invalidLimits = compile(`import UI from "vundeka/ui"
agent LimitedAgent(input: string): string {
  model "default"
  tools []
  capabilities []
  memory turn
  limits { maxSteps: 0, timeoutMs: 999999, maxOutputBytes: 100 }
}
app InvalidAgentLimits { page Home { text("x") } }`);
  assert.equal(invalidLimits.success, false);
  assert.ok(invalidLimits.diagnostics.some(item => /Agent limit "maxSteps"/.test(item.message)));
  assert.ok(invalidLimits.diagnostics.some(item => /Agent limit "timeoutMs"/.test(item.message)));
});

test('Vundeka rejects invalid agent and tool contracts', () => {
  const invalidType = compile(`import UI from "vundeka/ui"
tool lookup(id: Date): string {
  capability "records.read"
  effect read
  approval none
  host "records.lookup"
}
app InvalidToolType { page Home { text("x") } }`);
  assert.equal(invalidType.success, false);
  assert.ok(invalidType.diagnostics.some(item => /Tool parameter "id" requires a supported type/.test(item.message)));

  const invalidModel = compile(`import UI from "vundeka/ui"
agent UnsafeModel(input: string): string {
  model "sk-secret-value"
  tools []
  capabilities []
  memory user
  limits { maxSteps: 2, timeoutMs: 3000, maxOutputBytes: 1000 }
}
app InvalidModelProfile { page Home { text("x") } }`);
  assert.equal(invalidModel.success, false);
});


test('Vundeka rejects credential-shaped model profile values', () => {
  const result = compile(`import UI from "vundeka/ui"
agent UnsafeProfile(input: string): string {
  model "sk-secret-value"
  tools []
  capabilities []
  memory turn
  limits { maxSteps: 2, timeoutMs: 3000, maxOutputBytes: 1000 }
}
app UnsafeProfileApp { page Home { text("x") } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => /logical host-configured model profile/.test(item.message)));
});


test('Vundeka functions support local variables, multiple statements and if/else returns', () => {
  const result = compile(`import UI from "vundeka/ui"
function choose(value: number, enabled: boolean): number {
  let selected: number = value;
  if enabled {
    return selected
  } else {
    const fallback: number = 0;
    return fallback
  }
}
const answer = choose(7, true)
app FunctionBlocks {
  page Home { text(answer) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /function choose\(value, enabled\) \{/);
  assert.match(result.code, /let selected = value;/);
  assert.match(result.code, /if \(enabled\)/);
  assert.match(result.code, /const fallback = 0;/);
  assert.match(result.code, /return selected;/);
  assert.match(result.code, /return fallback;/);
});

test('Vundeka function blocks validate local references and declared local types', () => {
  const unknown = compile(`import UI from "vundeka/ui"
function broken(value: number): number {
  let result = missingValue;
  return result
}
app UnknownLocal { page Home { text("x") } }`);
  assert.equal(unknown.success, false);
  assert.ok(unknown.diagnostics.some(item =>
    item.code === 'PAXI2028' && /missingValue/.test(item.message)
  ));

  const wrongType = compile(`import UI from "vundeka/ui"
function broken(): number {
  let result: number = "not a number";
  return 1
}
app WrongLocalType { page Home { text("x") } }`);
  assert.equal(wrongType.success, false);
  assert.ok(wrongType.diagnostics.some(item => item.diagnosticCode === 'VDKC0008'));
});


test('Vundeka parses operator precedence and emits arithmetic, comparison and logical expressions', () => {
  const result = compile(`import UI from "vundeka/ui"
function calculate(a: number, b: number): number {
  let total: number = a + b * 2;
  if total >= 10 && a > 0 {
    return total - b
  } else {
    return -total
  }
}
const answer = calculate(3, 4)
app FunctionExpressions {
  page Home { text(answer) }
}`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /a \+ \(b \* 2\)/);
  assert.match(result.code, />= 10/);
  assert.match(result.code, /&&/);
  assert.match(result.code, /return \(total - b\)/);
  assert.match(result.code, /return \(-total\)/);
});

test('Vundeka infers expression result types and rejects incompatible operators', () => {
  const valid = compile(`import UI from "vundeka/ui"
function isReady(name: string, count: number): boolean {
  return name == "ready" && count >= 1
}
const ready = isReady("ready", 2)
app ValidOperators { page Home { text(ready) } }`);
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const invalid = compile(`import UI from "vundeka/ui"
function broken(name: string, count: number): number {
  let result = name + count;
  return result
}
app InvalidOperators { page Home { text("x") } }`);
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /cannot be applied/.test(item.message)));

  const invalidUnary = compile(`import UI from "vundeka/ui"
function broken(value: number): boolean {
  return !value
}
app InvalidUnary { page Home { text("x") } }`);
  assert.equal(invalidUnary.success, false);
  assert.ok(invalidUnary.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Unary operator/.test(item.message)));
});


test('Vundeka supports typed reassignment of mutable function-local variables', () => {
  const result = compile(`import UI from "vundeka/ui"
function calculate(value: number): number {
  let total: number = 0;
  total = total + value;
  if value > 0 {
    total = total * 2;
  }
  return total
}
const answer = calculate(5)
app MutableLocals { page Home { text(answer) } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /total = \(total \+ value\);/);
  assert.match(result.code, /total = \(total \* 2\);/);
});

test('Vundeka rejects reassignment of constants, parameters, unknown locals and incompatible values', () => {
  const immutable = compile(`import UI from "vundeka/ui"
function broken(value: number): number {
  const total = value;
  total = 3;
  return total
}
app ImmutableLocal { page Home { text("x") } }`);
  assert.equal(immutable.success, false);
  assert.ok(immutable.diagnostics.some(item => item.code === 'PAXI2091'));

  const parameter = compile(`import UI from "vundeka/ui"
function broken(value: number): number {
  value = 3;
  return value
}
app ImmutableParameter { page Home { text("x") } }`);
  assert.equal(parameter.success, false);
  assert.ok(parameter.diagnostics.some(item => item.code === 'PAXI2091'));

  const incompatible = compile(`import UI from "vundeka/ui"
function broken(): number {
  let total: number = 1;
  total = "one";
  return total
}
app IncompatibleAssignment { page Home { text("x") } }`);
  assert.equal(incompatible.success, false);
  assert.ok(incompatible.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /Assignment to/.test(item.message)));

  const unknown = compile(`import UI from "vundeka/ui"
function broken(): number {
  missing = 1;
  return 0
}
app UnknownAssignment { page Home { text("x") } }`);
  assert.equal(unknown.success, false);
  assert.ok(unknown.diagnostics.some(item => item.code === 'PAXI2028'));
});


test('Vundeka supports typed for-each loops with bounded iteration', () => {
  const result = compile(`import UI from "vundeka/ui"
function sum(values: number[]): number {
  let total: number = 0;
  for value in values {
    total = total + value;
  }
  return total
}
const answer = sum([1, 2, 3])
app FunctionLoops { page Home { text(answer) } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /for \(const value of values\)/);
  assert.match(result.code, /Vundeka loop iteration limit exceeded/);
  assert.match(result.code, /total = \(total \+ value\);/);
});

test('Vundeka rejects non-array for-each sources and conflicting loop variables', () => {
  const nonArray = compile(`import UI from "vundeka/ui"
function broken(value: number): number {
  for item in value {
    return item
  }
  return 0
}
app NonArrayLoop { page Home { text("x") } }`);
  assert.equal(nonArray.success, false);
  assert.ok(nonArray.diagnostics.some(item => item.diagnosticCode === 'VDKC0008' && /known array type/.test(item.message)));

  const conflict = compile(`import UI from "vundeka/ui"
function broken(values: number[], item: number): number {
  for item in values {
    return item
  }
  return item
}
app ConflictingLoopLocal { page Home { text("x") } }`);
  assert.equal(conflict.success, false);
  assert.ok(conflict.diagnostics.some(item => item.code === 'PAXI2083'));
});


test('Vundeka shares one loop execution budget across nested array loops', () => {
  const result = compile(`import UI from "vundeka/ui"
function sumGrid(values: number[][]): number {
  let total = 0;
  for row in values {
    for item in row {
      total = total + item;
    }
  }
  return total
}
app NestedFunctionLoops { page Home { text("ready") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal((result.code.match(/__vdk_total_loop_iterations > 100000/g) || []).length, 2);
  assert.equal((result.code.match(/let __vdk_total_loop_iterations = 0/g) || []).length, 1);
});

test('Vundeka rejects reserved compiler identifiers as loop variables', () => {
  const result = compile(`import UI from "vundeka/ui"
function broken(values: number[]): number {
  for __vdk_total_loop_iterations in values {
    return __vdk_total_loop_iterations
  }
  return 0
}
app ReservedLoopVariable { page Home { text("x") } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2083' && /reserved compiler prefixes/.test(item.message)));
});


test('Vundeka compiles async functions and awaits typed asynchronous results', () => {
  const result = compile(`import UI from "vundeka/ui"
async function fetchCount(): number {
  return 7
}
async function calculate(): number {
  const count: number = await fetchCount();
  return count + 1
}
const pending = calculate()
app AsyncFunctions { page Home { text("async ready") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /async function fetchCount\(\)/);
  assert.match(result.code, /async function calculate\(\)/);
  assert.match(result.code, /await fetchCount\(\)/);
  assert.match(result.code, /const pending = calculate\(\)/);
});

test('Vundeka rejects await outside async functions and awaiting non-promises', () => {
  const outside = compile(`import UI from "vundeka/ui"
function invalid(): number {
  return await loadValue()
}
function loadValue(): number { return 1 }
app AwaitOutside { page Home { text("x") } }`);
  assert.equal(outside.success, false);
  assert.ok(outside.diagnostics.some(item => /await is only valid inside an async function/.test(item.message)));

  const nonPromise = compile(`import UI from "vundeka/ui"
async function invalid(): number {
  return await 3
}
app AwaitNonPromise { page Home { text("x") } }`);
  assert.equal(nonPromise.success, false);
  assert.ok(nonPromise.diagnostics.some(item => /await requires a promise-returning expression/.test(item.message)));
});


test('Vundeka supports bounded while loops with break and continue', () => {
  const result = compile(`import UI from "vundeka/ui"
function count(limit: number): number {
  let total: number = 0;
  while total < limit {
    total = total + 1;
    if total == 2 {
      continue;
    }
    if total >= 3 {
      break;
    }
  }
  return total
}
const answer = count(5)
app WhileLoops { page Home { text(answer) } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /while \(\(total < limit\)\)/);
  assert.match(result.code, /continue;/);
  assert.match(result.code, /break;/);
  assert.match(result.code, /Vundeka loop iteration limit exceeded/);
  assert.match(result.code, /let __vdk_total_loop_iterations = 0/);
});

test('Vundeka shares one execution budget across while and array loops', () => {
  const result = compile(`import UI from "vundeka/ui"
function run(values: number[]): number {
  let index: number = 0;
  let total: number = 0;
  while index < 2 {
    index = index + 1;
  }
  for value in values {
    total = total + value;
  }
  return total
}
app MixedLoops { page Home { text("ready") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.equal((result.code.match(/let __vdk_total_loop_iterations = 0/g) || []).length, 1);
  assert.equal((result.code.match(/__vdk_total_loop_iterations > 100000/g) || []).length, 2);
});

test('Vundeka rejects non-boolean while conditions and loop control outside loops', () => {
  const invalidCondition = compile(`import UI from "vundeka/ui"
function invalid(value: number): number {
  while value {
    return value
  }
  return 0
}
app InvalidWhileCondition { page Home { text("x") } }`);
  assert.equal(invalidCondition.success, false);
  assert.ok(invalidCondition.diagnostics.some(item => /while condition must be boolean/.test(item.message)));

  const invalidControl = compile(`import UI from "vundeka/ui"
function invalid(): number {
  break;
  continue;
  return 0
}
app InvalidLoopControl { page Home { text("x") } }`);
  assert.equal(invalidControl.success, false);
  assert.equal(invalidControl.diagnostics.filter(item => /only valid inside a loop/.test(item.message)).length, 2);
});


test('Vundeka requires every control-flow path to return from typed functions', () => {
  const complete = compile(`import UI from "vundeka/ui"
function choose(flag: boolean): number {
  if flag {
    return 1
  } else {
    return 2
  }
}
app CompleteReturns { page Home { text("ok") } }`);
  assert.equal(complete.success, true, JSON.stringify(complete.diagnostics));

  const incomplete = compile(`import UI from "vundeka/ui"
function choose(flag: boolean): number {
  if flag {
    return 1
  }
}
app IncompleteReturns { page Home { text("x") } }`);
  assert.equal(incomplete.success, false);
  assert.ok(incomplete.diagnostics.some(item =>
    item.code === 'PAXI2093' && /does not return a value on every control-flow path/.test(item.message)
  ));
});

test('Vundeka does not treat a possibly skipped loop as a guaranteed return', () => {
  const result = compile(`import UI from "vundeka/ui"
function findValue(values: number[]): number {
  for value in values {
    return value
  }
}
app LoopReturnPath { page Home { text("x") } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2093'));
});


test('control-flow analysis handles nested return branches and reports unreachable statements', () => {
  const complete = compile(`import UI from "vundeka/ui"
function choose(flag: boolean, nested: boolean): number {
  if flag {
    if nested {
      return 1
    } else {
      return 2
    }
  } else {
    return 3
  }
}
app NestedReturns { page Home { text("ok") } }`);
  assert.equal(complete.success, true, JSON.stringify(complete.diagnostics));

  const unreachable = compile(`import UI from "vundeka/ui"
function choose(flag: boolean): number {
  if flag {
    return 1
  } else {
    return 2
  }
  return 3
}
app UnreachableReturn { page Home { text("ok") } }`);
  assert.equal(unreachable.success, true, JSON.stringify(unreachable.diagnostics));
  assert.ok(unreachable.diagnostics.some(item => item.code === 'PAXI2094' && item.severity === 'warning'));
});

test('control-flow analysis rejects a nested branch that can fall through', () => {
  const result = compile(`import UI from "vundeka/ui"
function choose(flag: boolean, nested: boolean): number {
  if flag {
    if nested {
      return 1
    }
  } else {
    return 2
  }
}
app IncompleteNestedReturns { page Home { text("x") } }`);
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => item.code === 'PAXI2093'));
});


test('control-flow analysis resolves statically constant boolean branches', () => {
  const literalTrue = compile(`import UI from "vundeka/ui"
function choose(): number {
  if true {
    return 1
  }
}
app ConstantTrueReturn { page Home { text("ok") } }`);
  assert.equal(literalTrue.success, true, JSON.stringify(literalTrue.diagnostics));

  const constantExpression = compile(`import UI from "vundeka/ui"
function choose(): number {
  if 1 < 2 {
    return 1
  } else {
    return 2
  }
}
app ConstantExpressionReturn { page Home { text("ok") } }`);
  assert.equal(constantExpression.success, true, JSON.stringify(constantExpression.diagnostics));
  assert.ok(constantExpression.diagnostics.some(item => item.code === 'PAXI2094' && item.severity === 'warning'));

  const falseBranch = compile(`import UI from "vundeka/ui"
function choose(): number {
  if false {
    return 1
  } else {
    return 2
  }
}
app ConstantFalseBranch { page Home { text("ok") } }`);
  assert.equal(falseBranch.success, true, JSON.stringify(falseBranch.diagnostics));
});

test('while true loops prove non-fallthrough unless a reachable break exits the loop', () => {
  const returns = compile(`import UI from "vundeka/ui"
function choose(): number {
  while true {
    return 1
  }
}
app ConstantTrueLoopReturn { page Home { text("ok") } }`);
  assert.equal(returns.success, true, JSON.stringify(returns.diagnostics));

  const nestedLoopBreak = compile(`import UI from "vundeka/ui"
function choose(items: number[]): number {
  while true {
    for item in items {
      break
    }
    return 1
  }
}
app NestedLoopBreak { page Home { text("ok") } }`);
  assert.equal(nestedLoopBreak.success, true, JSON.stringify(nestedLoopBreak.diagnostics));

  const mayBreak = compile(`import UI from "vundeka/ui"
function choose(flag: boolean): number {
  while true {
    if flag {
      break
    } else {
      return 1
    }
  }
}
app ReachableWhileBreak { page Home { text("x") } }`);
  assert.equal(mayBreak.success, false);
  assert.ok(mayBreak.diagnostics.some(item => item.code === 'PAXI2093'));
});

test('nested loop breaks are consumed by the nearest loop and do not escape', () => {
  const result = compile(`import UI from "vundeka/ui"
function choose(): number {
  while true {
    while true {
      break
    }
    return 1
  }
}
app NestedWhileBreak { page Home { text("ok") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});

test('function return inference ignores statically unreachable return expressions', () => {
  const constantBranch = compile(`import UI from "vundeka/ui"
function choose() {
  if false {
    return "unreachable"
  } else {
    return 1
  }
}
function use(): number {
  return choose()
}
app ConstantBranchInference { page Home { text("ok") } }`);
  assert.equal(constantBranch.success, true, JSON.stringify(constantBranch.diagnostics));

  const infiniteLoop = compile(`import UI from "vundeka/ui"
function choose() {
  while true {
    return 1
  }
  return "unreachable"
}
function use(): number {
  return choose()
}
app InfiniteLoopInference { page Home { text("ok") } }`);
  assert.equal(infiniteLoop.success, true, JSON.stringify(infiniteLoop.diagnostics));
});

test('statically false while bodies are unreachable and do not affect return-path analysis', () => {
  const result = compile(`import UI from "vundeka/ui"
function choose(): number {
  while false {
    return 1
  }
  return 2
}
app ConstantFalseLoop { page Home { text("ok") } }`);
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some(item =>
    item.code === 'PAXI2094' && item.severity === 'warning' &&
    /statically unreachable/.test(item.message)
  ));
});

test('typed functions require typed parameters and statically verifiable return expressions', () => {
  const untyped = compile([
    'import UI from "vundeka/ui"',
    'function unsafe(value): number {',
    '  return value',
    '}',
    'app UnsafeTypedFunction { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(untyped.success, false);
  assert.ok(untyped.diagnostics.some(item => /requires an explicit supported type annotation/.test(item.message)));
  assert.ok(untyped.diagnostics.some(item => /no statically verifiable type/.test(item.message)));
});

test('typed function if and while conditions must have a known boolean type', () => {
  const numericIf = compile([
    'import UI from "vundeka/ui"',
    'function invalid(value: number): number {',
    '  if value {',
    '    return 1',
    '  } else {',
    '    return 0',
    '  }',
    '}',
    'app NumericIf { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(numericIf.success, false);
  assert.ok(numericIf.diagnostics.some(item => /if condition must be boolean/.test(item.message)));

  const unknownWhile = compile([
    'import UI from "vundeka/ui"',
    'function invalid(flag): number {',
    '  while flag {',
    '    return 1',
    '  }',
    '  return 0',
    '}',
    'app UnknownWhile { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(unknownWhile.success, false);
  assert.ok(unknownWhile.diagnostics.some(item => /statically known boolean type/.test(item.message)));
});

test('typed boolean conditions accept comparisons and logical expressions', () => {
  const result = compile([
    'import UI from "vundeka/ui"',
    'function classify(value: number, enabled: boolean): number {',
    '  if value > 0 && enabled {',
    '    return 1',
    '  } else {',
    '    return 0',
    '  }',
    '}',
    'app BooleanConditions { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});



test('static typing rejects boolean operators and comparisons with invalid operands', () => {
  const logical = compile([
    'import UI from "vundeka/ui"',
    'function invalid(): number {',
    '  if 1 && true { return 1 } else { return 0 }',
    '}',
    'app InvalidLogicalOperands { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(logical.success, false);
  assert.ok(logical.diagnostics.some(item => /statically known boolean type/.test(item.message)));

  const comparison = compile([
    'import UI from "vundeka/ui"',
    'function invalid(): number {',
    '  if 1 < "one" { return 1 } else { return 0 }',
    '}',
    'app InvalidComparisonOperands { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(comparison.success, false);
  assert.ok(comparison.diagnostics.some(item => /statically known boolean type/.test(item.message)));
});

test('compound && conditions narrow all facts on the true path and join false paths conservatively', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null, other: string | null): string {',
    '  if value != null && other != null {',
    '    return acceptText(value)',
    '  } else {',
    '    return "empty"',
    '  }',
    '}',
    'app CompoundAndNarrowing { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const unsafeJoin = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null, other: string | null): string {',
    '  if value == null && other != null {',
    '    return "empty"',
    '  } else {',
    '    return acceptText(value)',
    '  }',
    '}',
    'app CompoundAndUnsafeJoin { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(unsafeJoin.success, false);
  assert.ok(unsafeJoin.diagnostics.some(item => /expects string, received/.test(item.message)));
});

test('compound || conditions narrow the false path by combining both negated predicates', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null, other: string | null): string {',
    '  if value == null || other == null {',
    '    return "empty"',
    '  } else {',
    '    return acceptText(value)',
    '  }',
    '}',
    'app CompoundOrNarrowing { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
});

test('negated nullable predicates swap the narrowed branches without leaking facts', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null): string {',
    '  if !(value == null) {',
    '    return acceptText(value)',
    '  } else {',
    '    return "empty"',
    '  }',
    '}',
    'app NegatedNarrowing { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));
});

test('application UI branches support compound nullable narrowing', () => {
  const result = compile([
    'import UI from "vundeka/ui"',
    'component TextValue(value: string) { text(value) }',
    'app CompoundUiNarrowing {',
    '  state selected: string | null = null',
    '  state backup: string | null = null',
    '  page Home {',
    '    if selected == null || backup == null {',
    '      text("empty")',
    '    } else {',
    '      TextValue(selected)',
    '      TextValue(backup)',
    '    }',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});

test('compound condition joins do not narrow a value that is only refined on one alternative path', () => {
  const result = compile([
    'import UI from "vundeka/ui"',
    'component TextValue(value: string) { text(value) }',
    'app CompoundOrUnsafeJoin {',
    '  state selected: string | null = null',
    '  state backup: string | null = null',
    '  page Home {',
    '    if selected == null || backup == null {',
    '      TextValue(selected)',
    '    } else {',
    '      text("both present")',
    '    }',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => /expects string, received/.test(item.message)));
});

test('object return inference fails closed when any property has an unknown type', () => {
  const result = compile([
    'import UI from "vundeka/ui"',
    'function invalid(value): { name: string } {',
    '  return { name: value }',
    '}',
    'app UnknownObjectProperty { page Home { text("x") } }'
  ].join('\n'));
  assert.equal(result.success, false);
  assert.ok(result.diagnostics.some(item => /no statically verifiable type/.test(item.message)));
});


test('application if statements accept statically typed boolean expressions and reject invalid operands', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'app TypedApplicationIf {',
    '  state count = 2',
    '  page Home {',
    '    if count > 0 { text("positive") } else { text("zero") }',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const invalid = compile([
    'import UI from "vundeka/ui"',
    'app InvalidApplicationIf {',
    '  page Home {',
    '    if 1 && true { text("bad") } else { text("also bad") }',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(invalid.success, false);
  assert.ok(invalid.diagnostics.some(item => /Operator "&&" cannot be applied/.test(item.message)));
});


test('function blocks narrow union parameters with explicit type guards', () => {
  const result = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function acceptNumber(value: number): string { return "number" }',
    'function describe(value: string | number): string {',
    '  if value is string {',
    '    return acceptText(value)',
    '  } else {',
    '    return acceptNumber(value)',
    '  }',
    '}',
    'app FunctionTypeGuard { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
});

test('function blocks narrow nullable values on equality and inequality branches', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null): string {',
    '  if value != null {',
    '    return acceptText(value)',
    '  } else {',
    '    return "empty"',
    '  }',
    '}',
    'app FunctionNullNarrowing { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const reversed = compile([
    'import UI from "vundeka/ui"',
    'function acceptText(value: string): string { return value }',
    'function describe(value: string | null): string {',
    '  if null == value {',
    '    return "empty"',
    '  } else {',
    '    return acceptText(value)',
    '  }',
    '}',
    'app FunctionNullNarrowingReversed { page Home { text("ok") } }'
  ].join('\n'));
  assert.equal(reversed.success, true, JSON.stringify(reversed.diagnostics));
});

test('application UI branches narrow nullable state without leaking facts after the branch', () => {
  const valid = compile([
    'import UI from "vundeka/ui"',
    'component TextValue(value: string) { text(value) }',
    'component EmptyValue(value: null) { text("empty") }',
    'app NullableStateNarrowing {',
    '  state selected: string | null = null',
    '  page Home {',
    '    if selected != null {',
    '      TextValue(selected)',
    '    } else {',
    '      EmptyValue(selected)',
    '    }',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(valid.success, true, JSON.stringify(valid.diagnostics));

  const outside = compile([
    'import UI from "vundeka/ui"',
    'component TextValue(value: string) { text(value) }',
    'app NullableStateNotNarrowedAfterJoin {',
    '  state selected: string | null = null',
    '  page Home {',
    '    if selected != null { text("present") }',
    '    TextValue(selected)',
    '  }',
    '}'
  ].join('\n'));
  assert.equal(outside.success, false);
  assert.ok(outside.diagnostics.some(item => /expects string, received/.test(item.message)));
});
