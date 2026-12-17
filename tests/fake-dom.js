export class FakeNode {
  constructor(type, ownerDocument, value = '') {
    this.nodeType = type;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this.nodeValue = type === 3 ? String(value) : null;
    this.tagName = type === 1 ? String(value).toUpperCase() : undefined;
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.required = false;
    this.listeners = new Map();
    this.selectionStart = null;
    this.selectionEnd = null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const list = this.parentNode.childNodes;
    return list[list.indexOf(this) + 1] || null;
  }
  get textContent() {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(child => child.textContent).join('');
  }
  set textContent(value) {
    if (this.nodeType === 3) this.nodeValue = String(value);
    else { this.replaceChildren(this.ownerDocument.createTextNode(String(value))); }
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.append(child); continue; }
      this.insertBefore(node, null);
    }
  }
  insertBefore(node, reference) {
    if (node.nodeType === 11) { for (const child of [...node.childNodes]) this.insertBefore(child, reference); return node; }
    if (node === reference) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = reference == null ? this.childNodes.length : this.childNodes.indexOf(reference);
    if (index < 0) throw new Error('Reference node is not a child');
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  replaceChild(next, previous) {
    const index = this.childNodes.indexOf(previous);
    if (index < 0) throw new Error('Node to replace was not found');
    if (next.parentNode) next.parentNode.removeChild(next);
    this.childNodes[index] = next;
    next.parentNode = this;
    previous.parentNode = null;
    return previous;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index < 0) throw new Error('Node to remove was not found');
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    this.append(...nodes);
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, listener) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(listener);
  }
  removeEventListener(name, listener) { this.listeners.get(name)?.delete(listener); }
  dispatchEvent(event) {
    event.currentTarget = this;
    for (const listener of this.listeners.get(event.type) || []) listener(event);
    return true;
  }
  focus() { this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  contains(node) {
    if (node === this) return true;
    return this.childNodes.some(child => child.contains(node));
  }
  querySelectorAll(selector) {
    const output = [];
    const attr = selector.match(/^\[([^\]]+)\]$/)?.[1];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1 && attr && child.getAttribute(attr) !== null) output.push(child);
        walk(child);
      }
    };
    walk(this);
    return output;
  }
}

export class FakeDocument {
  constructor() { this.activeElement = null; }
  createElement(name) { return new FakeNode(1, this, name); }
  createTextNode(value) { return new FakeNode(3, this, value); }
  createDocumentFragment() { return new FakeNode(11, this); }
  createRoot() { const root = this.createElement('root'); root.ownerDocument = this; return root; }
}
