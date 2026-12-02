/**
 * A dependency-free fake DOM for the placement helpers.
 *
 * frontend/core/dom.ts and frontend/core/steam-layout.ts read only a small part
 * of the browser DOM: attributes, children, bounding boxes and computed styles.
 * This file models exactly that, so the placement tests run under the Node test
 * runner without jsdom or a real browser.
 *
 * Deliberately not modelled: HTML parsing, layout, CSS, events and MutationObserver
 * delivery. installDomGlobals() installs the two globals the helpers probe:
 * HTMLElement (steam-layout's `instanceof` check) and MutationObserver (dom.ts
 * only creates its scan cache when that global exists).
 */

/** Computed style every fake element starts with; tests override per element. */
const DEFAULT_COMPUTED = {
    display: "block",
    visibility: "visible",
    position: "static",
    borderStyle: "",
    borderTopStyle: "",
    borderRightStyle: "",
    borderBottomStyle: "",
    borderLeftStyle: "",
};

/** Default layout box; tests set width/height/left/top as needed. */
const DEFAULT_RECT = { left: 0, top: 0, width: 0, height: 0 };

const ATTRIBUTE_SELECTOR = /^\[([A-Za-z0-9_:.-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\]$/;
const TAG_SELECTOR = /^[A-Za-z][A-Za-z0-9-]*$/;

/**
 * Match the simple selectors the placement code uses: `div`, `.class`, `#id`,
 * `[attr]` and `[attr="value"]`. Anything else throws, so a test that grows a
 * selector it does not support fails loudly instead of silently matching nothing.
 */
function matchesSimple(node, selector) {
    const value = String(selector).trim();
    if (value.length === 0) {
        throw new Error("fake-dom: empty selector");
    }
    if (value.startsWith("#")) {
        return node.id === value.slice(1);
    }
    if (value.startsWith(".")) {
        const wanted = value.slice(1);
        return node.className.split(/\s+/).filter(Boolean).includes(wanted);
    }
    if (value.startsWith("[")) {
        const match = ATTRIBUTE_SELECTOR.exec(value);
        if (!match) {
            throw new Error("fake-dom: unsupported attribute selector " + value);
        }
        const name = match[1];
        const expected = match[2] ?? match[3] ?? match[4];
        if (!node.hasAttribute(name)) {
            return false;
        }
        return expected === undefined || node.getAttribute(name) === expected;
    }
    if (TAG_SELECTOR.test(value)) {
        return node.tagName === value.toUpperCase();
    }
    throw new Error("fake-dom: unsupported selector " + value);
}

/** One element node; enough of Element for the two placement modules. */
export class FakeElement {
    constructor(tagName, ownerDocument = null) {
        this.tagName = String(tagName).toUpperCase();
        this.ownerDocument = ownerDocument;
        this.parentElement = null;
        this.children = [];
        this.attributes = new Map();
        this.id = "";
        this.className = "";
        this.style = {};
        this.computed = { ...DEFAULT_COMPUTED };
        this.rect = { ...DEFAULT_RECT };
        this.scrollHeight = 0;
        this.clientHeight = 0;
        /** Own text; textContent appends the children's text after it. */
        this.text = "";
    }

    get textContent() {
        let text = this.text;
        for (const child of this.children) {
            text += child.textContent;
        }
        return text;
    }

    set textContent(value) {
        for (const child of this.children) {
            child.parentElement = null;
        }
        this.children = [];
        this.text = value === null || value === undefined ? "" : String(value);
    }

    get firstElementChild() {
        return this.children[0] ?? null;
    }

    get isConnected() {
        let node = this;
        while (node.parentElement) {
            node = node.parentElement;
        }
        return Boolean(this.ownerDocument) && node === this.ownerDocument.documentElement;
    }

    setAttribute(name, value) {
        const key = String(name);
        const text = String(value);
        this.attributes.set(key, text);
        if (key === "id") {
            this.id = text;
        } else if (key === "class") {
            this.className = text;
        }
    }

    getAttribute(name) {
        const key = String(name);
        return this.attributes.has(key) ? this.attributes.get(key) : null;
    }

    hasAttribute(name) {
        return this.attributes.has(String(name));
    }

    removeAttribute(name) {
        const key = String(name);
        this.attributes.delete(key);
        if (key === "id") {
            this.id = "";
        } else if (key === "class") {
            this.className = "";
        }
    }

    appendChild(child) {
        if (!(child instanceof FakeElement)) {
            throw new TypeError("fake-dom: appendChild expects a FakeElement");
        }
        child.remove();
        child.parentElement = this;
        if (this.ownerDocument) {
            child._adopt(this.ownerDocument);
        }
        this.children.push(child);
        return child;
    }

    insertBefore(child, reference) {
        if (reference === null || reference === undefined) {
            return this.appendChild(child);
        }
        if (!(child instanceof FakeElement)) {
            throw new TypeError("fake-dom: insertBefore expects a FakeElement");
        }
        child.remove();
        const index = this.children.indexOf(reference);
        if (index < 0) {
            throw new Error("fake-dom: insertBefore reference is not a child");
        }
        child.parentElement = this;
        if (this.ownerDocument) {
            child._adopt(this.ownerDocument);
        }
        this.children.splice(index, 0, child);
        return child;
    }

    remove() {
        const parent = this.parentElement;
        if (!parent) {
            return;
        }
        const index = parent.children.indexOf(this);
        if (index >= 0) {
            parent.children.splice(index, 1);
        }
        this.parentElement = null;
    }

    getBoundingClientRect() {
        const { left, top, width, height } = this.rect;
        return {
            left,
            top,
            width,
            height,
            right: left + width,
            bottom: top + height,
            x: left,
            y: top,
        };
    }

    matches(selector) {
        return matchesSimple(this, selector);
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
    }

    querySelectorAll(selector) {
        const found = [];
        for (const child of this.children) {
            child._collect(selector, found);
        }
        return found;
    }

    /** Pre-order walk: document order is parent, then children left to right. */
    _collect(selector, found) {
        if (matchesSimple(this, selector)) {
            found.push(this);
        }
        for (const child of this.children) {
            child._collect(selector, found);
        }
    }

    _adopt(ownerDocument) {
        this.ownerDocument = ownerDocument;
        for (const child of this.children) {
            child._adopt(ownerDocument);
        }
    }
}

/** One document node with documentElement > head + body. */
export class FakeDocument {
    constructor({ width = 1600, height = 900 } = {}) {
        this.URL = "https://steamcommunity.com/";
        this.defaultView = {
            innerWidth: width,
            innerHeight: height,
            getComputedStyle: (node) => node.computed ?? { ...DEFAULT_COMPUTED },
        };
        this.documentElement = new FakeElement("html", this);
        this.head = new FakeElement("head", this);
        this.body = new FakeElement("body", this);
        this.documentElement.appendChild(this.head);
        this.documentElement.appendChild(this.body);
    }

    createElement(tagName) {
        return new FakeElement(tagName, this);
    }

    getElementById(id) {
        const wanted = String(id);
        if (wanted === "") {
            return null;
        }
        const visit = (node) => {
            if (node.id === wanted) {
                return node;
            }
            for (const child of node.children) {
                const found = visit(child);
                if (found) {
                    return found;
                }
            }
            return null;
        };
        return visit(this.documentElement);
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
    }

    querySelectorAll(selector) {
        const found = [];
        this.documentElement._collect(selector, found);
        return found;
    }
}

/** Build a document with the requested viewport size. */
export function createDocument({ width = 1600, height = 900 } = {}) {
    return new FakeDocument({ width, height });
}

/**
 * Build one detached element.
 *
 * options: id, className, text (own text), textContent, attributes (object),
 * style, computed (partial), rect (partial), scrollHeight, clientHeight,
 * children (array, appended in order), ownerDocument.
 */
export function element(tagName, options = {}) {
    const node = new FakeElement(tagName, options.ownerDocument ?? null);
    if (options.id !== undefined) {
        node.id = String(options.id);
    }
    if (options.className !== undefined) {
        node.className = String(options.className);
    }
    if (options.text !== undefined) {
        node.text = String(options.text);
    }
    if (options.textContent !== undefined) {
        node.textContent = String(options.textContent);
    }
    if (options.style) {
        Object.assign(node.style, options.style);
    }
    if (options.computed) {
        Object.assign(node.computed, options.computed);
    }
    if (options.rect) {
        Object.assign(node.rect, options.rect);
    }
    if (options.scrollHeight !== undefined) {
        node.scrollHeight = options.scrollHeight;
    }
    if (options.clientHeight !== undefined) {
        node.clientHeight = options.clientHeight;
    }
    if (options.attributes) {
        for (const [name, value] of Object.entries(options.attributes)) {
            node.setAttribute(name, value);
        }
    }
    if (options.children) {
        for (const child of options.children) {
            node.appendChild(child);
        }
    }
    return node;
}

/**
 * The smallest MutationObserver stand-in that satisfies dom.ts's scan cache:
 * the constructor, observe() and disconnect(). It never delivers mutations;
 * the tests dirty the cache through unmarkPlaceholder/restorePlaceholders.
 */
export class FakeMutationObserver {
    constructor(callback) {
        this.callback = typeof callback === "function" ? callback : () => {};
        this.target = null;
        this.options = null;
    }

    observe(target, options) {
        this.target = target;
        this.options = options;
    }

    disconnect() {
        this.target = null;
        this.options = null;
    }
}

/**
 * Install the two globals the placement helpers probe. Returns a restore
 * function that puts the previous values (or the previous absence) back.
 */
export function installDomGlobals() {
    const saved = [
        ["HTMLElement", Object.getOwnPropertyDescriptor(globalThis, "HTMLElement")],
        ["MutationObserver", Object.getOwnPropertyDescriptor(globalThis, "MutationObserver")],
    ];
    const define = (name, value) => {
        Object.defineProperty(globalThis, name, {
            value,
            writable: true,
            configurable: true,
            enumerable: true,
        });
    };
    define("HTMLElement", FakeElement);
    define("MutationObserver", FakeMutationObserver);

    return function restoreDomGlobals() {
        for (const [name, descriptor] of saved) {
            if (descriptor) {
                Object.defineProperty(globalThis, name, descriptor);
            } else {
                delete globalThis[name];
            }
        }
    };
}
