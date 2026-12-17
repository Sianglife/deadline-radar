const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/import.html'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '../public/javascripts/import.js'), 'utf8');

class Element {
    constructor(attributes = '') {
        this.children = [];
        this.listeners = new Map();
        this.hidden = /\bhidden\b/.test(attributes);
        this.disabled = /\bdisabled\b/.test(attributes);
        this.value = '';
        this.text = '';
        const classes = new Set();
        this.classList = { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) };
    }
    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this.text = ''; }
    addEventListener(type, handler) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
    }
    async dispatch(type) {
        await Promise.all((this.listeners.get(type) ?? []).map(handler => handler({ target: this })));
    }
}

function preview(fetchResponse, initialPayload = '', { allowClose = true } = {}) {
    const elements = Object.fromEntries([...html.matchAll(/<\w+\b([^>]*\bid="([^"]+)"[^>]*)>/g)]
        .map(([, attributes, id]) => [id, new Element(attributes)]));
    const navigations = [], openedTabs = [], calls = [];
    const window = {
        closed: false,
        close() { this.closed = allowClose; },
        location: { assign: path => navigations.push(path) },
        open: (url, target, features) => openedTabs.push({ url, target, features }),
        setTimeout: callback => callback(),
    };
    elements.payload.value = initialPayload;
    vm.runInNewContext(script, {
        document: { getElementById: id => elements[id], createElement: () => new Element() },
        window,
        fetch: (url, options) => { calls.push({ url, options }); return fetchResponse(url, options); },
        TextEncoder, AbortSignal,
    }, { filename: 'public/javascripts/import.js' });
    return {
        elements, navigations, openedTabs, calls, window,
        async receive(items) {
            elements.payload.value = typeof items === 'string' ? items : JSON.stringify(items);
            await elements.payload.dispatch('input');
        },
        click: id => elements[id].dispatch('click'),
    };
}

const response = (status, body) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: async () => body });
const settle = () => new Promise(setImmediate);

module.exports = { preview, response, settle };
