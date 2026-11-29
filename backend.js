// What a server would do, in the page: keeps the tape, saves it and the Python
// variables in IndexedDB, and runs the Python worker (worker.js).
//
// The page sends it messages ({type: "eval" | "apply" | "stack" | "preview" | "interrupt" |
// "cancel" | "clear" | "delete" | "reset" | "vars" | "forget" | "undo" | "sample", ...}) and
// gets back the same kinds of messages a server would push ({type: "init" | "pending" |
// "entry" | "tape" | "stack" | "preview" | "names" | "vars" | "status" | "ready" | "undone" |
// "samples", ...}). Like a server's, they're copies: the page changes what it receives (adds
// entries, sets views), and that mustn't reach the tape.
//
// The stack (RPN) is entry ids, the last one level 1 (tape.stack). A value stays in Python as
// $n for as long as anything refers to it, so moving levels about is moving ids, and an undo
// puts back an earlier list. Every result is pushed, in either entry mode, so switching to
// RPN shows the results there are; deleting entries takes them off it too. An operation
// ("apply": `$4 + $5`) takes its levels when it's sent and puts its own id in their place at
// once, so keys can run ahead of Python; if it gives nothing back (an error, or a graph),
// the levels go back where its id is.

class Interrupted extends Error {}

// a result longer than this goes in as $n: picked from the tape (app.js), or as a level in
// the step that takes it
const LONG_TEXT = 80;

// An RPN step's source from its pattern: #1 #2 … are the levels it takes, deepest first. One
// in an argument's place (after ( [ or a comma, before a comma ) or ]) goes in as it is;
// anywhere else in brackets if wrap says so (3 + 4 needs none, (x + 1)^2 does)
function fillPattern(pattern, operands, wrap) {
  return pattern.replace(/#(\d+)/g, (m, k, offset) => {
    const operand = operands[k - 1];
    const before = pattern.slice(0, offset).trimEnd().at(-1) ?? "";
    const after = pattern.slice(offset + m.length).trimStart()[0] ?? "";
    const argument = before !== "" && after !== "" && "([,".includes(before) && ",)]".includes(after);
    return argument || !wrap(operand) ? operand : `(${operand})`;
  });
}

// The deploy stamps index.html's script URLs with the commit (backend.js?v=…), so a new
// deploy reaches the next reload instead of waiting out the browser's cache; pass it on
const VERSION = new URL(document.currentScript.src).search;

const store = {
  // a minimal key-value store on IndexedDB: the tape (with plot images) outgrows localStorage
  db: null,

  open() {
    this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("calc", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("kv");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  },

  async get(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction("kv").objectStore("kv").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },

  async set(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

class Backend {
  constructor(emit) {
    this.emit = (message) => emit(structuredClone(message));
    this.tape = { next_id: 1, entries: [], stack: [] };
    this.state = null; // pickled variables from the worker (base64), restored on restart
    this.names = { variables: [], functions: [], defined: [] };
    this.catalog = [];
    this.worker = null;
    this.requests = new Map(); // id -> {resolve, reject}
    this.nextRequest = 1;
    this.ready = false; // Python is up (requests sent before that wait in the worker's queue)
    this.queued = []; // messages that arrived before there was a worker to send them to
    this.running = 0; // evaluations in the worker; previews wait for them
    this.deferredPreviews = new Map(); // target -> latest preview request while busy
    // what Ctrl+Z can take back: {kind: "delete" | "clear", entries, removed} |
    // {kind: "forget", name, saved} | {kind: "stack", stack, id}. In memory only; :reset empties it
    this.undoStack = [];
    this.inFlight = new Map(); // ids being computed (on the stack already, not on the tape yet) -> how a step shows them
    this.took = new Map(); // id -> the levels it took, while it's computed or if it failed
  }

  async start() {
    if (location.protocol === "file:") {
      // browsers don't run workers (or let them fetch py/calc/) for file:// pages
      this.status("Open this page through a web server, not as a file: run `make serve` in the repo, then go to http://127.0.0.1:8000");
      return;
    }
    try {
      const [tape, state] = await Promise.all([store.get("tape"), store.get("state")]);
      if (tape) this.tape = tape;
      this.tape.stack ??= this.tape.entries.filter((e) => e.result).map((e) => e.id); // saved before there was one
      this.state = state ?? null;
    } catch {
      // private windows can refuse IndexedDB: work without saving
    }
    // show the saved tape now; Python takes a few seconds and isn't needed to read it
    this.emit({ type: "init", entries: this.tape.entries, stack: this.tape.stack });
    await this.startWorker();
  }

  async startWorker() {
    this.ready = false;
    try {
      this.worker = new Worker(`worker.js${VERSION}`, { type: "module" });
    } catch (e) {
      this.status(`Couldn't start Python: ${e.message}`);
      return;
    }
    this.worker.onmessage = (event) => this.onWorkerMessage(event.data);
    this.worker.onerror = (event) => this.status(`Python worker failed: ${event.message}`);
    // the worker answers in order, so anything sent from here on runs once init is done
    const starting = this.request("init", { state: this.state });
    this.queued.splice(0).forEach((msg) => this.handle(msg));
    try {
      const { catalog, names } = await starting;
      this.catalog = catalog;
      this.names = names;
    } catch (e) {
      if (!(e instanceof Interrupted)) this.status(`Couldn't start Python: ${e.message}`);
      return;
    }
    this.ready = true;
    this.status(null);
    this.emit({ type: "ready", catalog: this.catalog, names: this.names });
    if (!this.running) this.flushPreviews();
  }

  stopWorker() {
    this.worker?.terminate();
    for (const { reject } of this.requests.values()) reject(new Interrupted("KeyboardInterrupt"));
    this.requests.clear();
    this.running = 0;
    this.deferredPreviews.clear();
  }

  status(text, fraction = null) {
    this.emit({ type: "status", text, fraction });
  }

  request(op, args = {}) {
    const id = this.nextRequest++;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ id, op, ...args });
    });
  }

  onWorkerMessage(msg) {
    if ("progress" in msg) {
      this.status(msg.progress, msg.fraction);
      return;
    }
    const pending = this.requests.get(msg.id);
    if (!pending) return;
    this.requests.delete(msg.id);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(new Error(msg.error));
  }

  save() {
    store.set("tape", this.tape).catch(() => {});
    store.set("state", this.state).catch(() => {});
  }

  // --- messages from the page ---------------------------------------------------

  handle(msg) {
    if (!this.worker && !["interrupt", "clear", "delete", "undo"].includes(msg.type)) {
      this.queued.push(msg); // still reading the saved tape; sent once the worker exists
      return true;
    }
    switch (msg.type) {
      case "eval":
        this.evaluate(msg.src, { undo: msg.undo });
        break;
      case "apply":
        this.apply(msg);
        break;
      case "stack":
        this.stackOp(msg);
        break;
      case "preview":
        this.preview(msg);
        break;
      case "interrupt":
        this.interrupt();
        break;
      case "cancel": { // msg.src: a line abandoned with Ctrl+C, never run
        const entry = { id: this.tape.next_id++, input: msg.src, input_latex: null, outputs: [], result: null, error: "KeyboardInterrupt" };
        this.tape.entries.push(entry);
        this.save();
        this.emit({ type: "entry", entry, names: this.names });
        break;
      }
      case "clear":
        if (this.tape.entries.length) this.undoStack.push({ kind: "clear", entries: this.tape.entries, removed: this.unstack(() => true) });
        this.tape.entries = [];
        this.save();
        this.emit({ type: "tape", entries: [], stack: this.tape.stack });
        break;
      case "delete": { // msg.ids; the page has already removed them from view
        const ids = new Set(msg.ids);
        const entries = this.tape.entries.filter((e) => ids.has(e.id));
        if (entries.length) this.undoStack.push({ kind: "delete", entries, removed: this.unstack((id) => ids.has(id)) });
        this.tape.entries = this.tape.entries.filter((e) => !ids.has(e.id));
        this.save();
        this.emitStack();
        break;
      }
      case "undo":
        this.undo();
        break;
      case "sample":
        this.sample(msg);
        break;
      case "reset":
        this.reset();
        break;
      case "vars":
        this.variables("vars");
        break;
      case "forget":
        this.variables("forget", { name: msg.name });
        break;
      default:
        return false;
    }
    return true;
  }

  // A line, or an RPN step (shown: what the tape shows for it; take: the levels it takes, which
  // its id replaces unless push is false, as for a store). undo: ⌃Z takes it back (RPN)
  async evaluate(src, { shown = null, take = 0, push = true, undo = false } = {}) {
    const tape = this.tape; // a :reset while this runs starts a new tape; don't add to it
    const id = tape.next_id++;
    if (undo) this.undoStack.push({ kind: "stack", stack: [...tape.stack], id });
    this.took.set(id, take ? tape.stack.splice(-take) : []);
    if (push) tape.stack.push(id);
    this.inFlight.set(id, shown ?? (/^[\w.]+$/.test(src) ? src : null)); // 3 + 4, before 4 is back
    this.emit({ type: "pending", id, input: shown ?? src, input_latex: null });
    this.emitStack();
    this.running++;
    let payload;
    try {
      payload = await this.request("run", { src, entryId: id, shown });
    } catch (e) {
      payload = { error: e.message, outputs: [] };
    } finally {
      this.running = Math.max(0, this.running - 1);
      this.inFlight.delete(id);
    }
    const entry = {
      id,
      input: shown ?? src,
      input_latex: payload.input_latex ?? null,
      outputs: payload.outputs ?? [],
      result: payload.result ?? null,
      error: payload.error ?? null,
    };
    if (tape !== this.tape) return;
    if (payload.names) this.names = payload.names;
    if (payload.state) this.state = payload.state;
    // a step on a level that failed fails too: with that one's error, not its missing $n
    const failed = entry.error && this.took.get(id).find((level) => this.took.has(level) && !this.inFlight.has(level));
    if (failed) entry.error = tape.entries.find((e) => e.id === failed)?.error ?? entry.error;
    tape.entries.push(entry);
    if (entry.result) this.took.delete(id);
    else this.giveBack(id, push);
    this.save();
    this.emit({ type: "entry", entry, names: this.names });
    this.emitStack();
    if (!this.running) this.flushPreviews();
  }

  // --- the stack -----------------------------------------------------------------

  emitStack() {
    this.emit({ type: "stack", stack: this.tape.stack });
  }

  // A level as the tape shows it in the step that takes it: its text (or, still being
  // computed, what computes it), or $n
  levelText(id) {
    const r = this.tape.entries.find((e) => e.id === id)?.result;
    const text = this.inFlight.has(id) ? this.inFlight.get(id) : !r?.label && r?.text;
    return text && text.length <= LONG_TEXT ? text : `$${id}`;
  }

  // An RPN step: pattern's #1 #2 … (app.js's stackPattern) are the top `take` levels, deepest
  // first. Python computes it with their values ($n); the tape shows it with them as text
  apply({ pattern, take, push = true }) {
    const ids = this.tape.stack.slice(-take);
    if (!take || ids.length < take) return; // the page says so
    const src = fillPattern(pattern, ids.map((id) => `$${id}`), () => true); // ($3)!, as $3! wouldn't read
    const shown = fillPattern(pattern, ids.map((id) => this.levelText(id)), (text) => !/^[\w.$]+$/.test(text));
    this.evaluate(src, { shown, take, push, undo: true });
  }

  // dup swap drop over rot unrot dup2 drop2 clear, and on chosen levels (1 is the last):
  // pick (a copy to level 1), roll (moved there), drop (levels: several at once)
  stackOp({ op, levels = [] }) {
    const s = this.tape.stack;
    const need = { dup: 1, swap: 2, drop: 1, over: 2, rot: 3, unrot: 3, dup2: 2, drop2: 2 }[op] ?? 0;
    const index = (level) => s.length - level;
    if (s.length < need || levels.some((level) => level < 1 || level > s.length)) return; // the page says so
    const before = [...s];
    if (op === "dup") s.push(s.at(-1));
    else if (op === "swap") s.push(...s.splice(-2).reverse());
    else if (op === "drop" && levels.length) this.tape.stack = s.filter((_, i) => !levels.map(index).includes(i));
    else if (op === "drop") s.pop();
    else if (op === "over") s.push(s.at(-2));
    else if (op === "rot") s.push(...s.splice(-3, 1)); // level 3 to level 1
    else if (op === "unrot") s.splice(-2, 0, s.pop()); // level 1 to level 3
    else if (op === "dup2") s.push(...s.slice(-2));
    else if (op === "drop2") s.splice(-2);
    else if (op === "clear") s.splice(0);
    else if (op === "pick") s.push(s[index(levels[0])]);
    else if (op === "roll") s.push(...s.splice(index(levels[0]), 1));
    else return;
    this.undoStack.push({ kind: "stack", stack: before });
    this.save();
    this.emitStack();
  }

  // An entry gave nothing back: the levels it took go back where its id is on the stack (on
  // top, if it was never put there); a failed step's own levels come back in its place
  giveBack(id, pushed) {
    const levels = this.expand(this.took.get(id) ?? []);
    if (pushed) this.tape.stack = this.tape.stack.flatMap((level) => (level === id ? levels : [level]));
    else this.tape.stack.push(...levels);
    this.undoStack = this.undoStack.filter((u) => u.id !== id); // nothing to undo
  }

  // ids, with each failed step's replaced by the levels it took
  expand(ids) {
    return ids.flatMap((id) => (this.took.has(id) && !this.inFlight.has(id) ? this.expand(this.took.get(id)) : [id]));
  }

  // what can still be a level: a result on the tape, or one being computed
  alive(id) {
    return this.inFlight.has(id) || this.tape.entries.some((e) => e.id === id && e.result);
  }

  // Takes the ids that match off the stack, each with where it was, for an undo to put back
  unstack(matches) {
    const removed = [];
    this.tape.stack = this.tape.stack.filter((id, at) => !(matches(id) && removed.push({ id, at })));
    return removed;
  }

  // previews are answered in the worker too; while it computes, keep only the latest
  async preview(msg) {
    if (this.running || !this.ready) {
      this.deferredPreviews.set(msg.target, msg);
      return;
    }
    let latex = null;
    try {
      latex = await this.request("preview", { src: msg.src, target: msg.target });
    } catch {
      // interrupted or failed: no preview
    }
    this.emit({ type: "preview", target: msg.target, seq: msg.seq, latex });
  }

  flushPreviews() {
    const waiting = [...this.deferredPreviews.values()];
    this.deferredPreviews.clear();
    waiting.forEach((msg) => this.preview(msg));
  }

  async variables(op, args = {}) {
    try {
      const { items, names, state, saved } = await this.request(op, args);
      if (op === "forget" && saved) this.undoStack.push({ kind: "forget", name: args.name, saved });
      this.names = names;
      if (state) {
        this.state = state;
        this.save();
      }
      this.emit({ type: "names", names });
      this.emit({ type: "vars", items });
    } catch (e) {
      this.emit({ type: "vars", items: [], error: e.message });
    }
  }

  // Python can't be interrupted mid-computation without special server headers, so
  // stop the worker and start a fresh one with the variables saved after the last run
  interrupt() {
    if (!this.running) return;
    this.stopWorker();
    this.startWorker();
  }

  // an iplot graph was zoomed or panned: Python samples the new range
  async sample({ key, seq, exprs, variable, xmin, xmax }) {
    try {
      const data = await this.request("sample", { exprs, variable, xmin, xmax });
      this.emit({ type: "samples", key, seq, data });
    } catch (e) {
      this.emit({ type: "samples", key, seq, error: e.message });
    }
  }

  // Ctrl+Z: takes back the last delete, :clear or forget (not evaluations, not :reset)
  undo() {
    const last = this.undoStack.pop();
    if (!last) {
      this.emit({ type: "undone", text: "Nothing to undo" });
      return;
    }
    if (last.kind === "forget") {
      this.variables("unforget", { name: last.name, saved: last.saved });
      this.emit({ type: "undone", text: `Restored ${last.name}` });
      return;
    }
    if (last.kind === "stack") {
      this.tape.stack = this.expand(last.stack).filter((id) => this.alive(id));
      this.save();
      this.emitStack();
      this.emit({ type: "undone", text: "Undone" });
      return;
    }
    // back in their places, among whatever was evaluated since
    this.tape.entries = [...last.entries, ...this.tape.entries].sort((a, b) => a.id - b.id);
    for (const { id, at } of last.removed ?? []) this.tape.stack.splice(at, 0, id);
    this.save();
    this.emit({ type: "tape", entries: this.tape.entries, stack: this.tape.stack });
    const [first] = last.entries;
    const text =
      last.kind === "clear" ? "Restored the tape"
      : last.entries.length > 1 ? `Restored ${last.entries.length} entries`
      : `Restored entry ${first.id}`;
    this.emit({ type: "undone", text });
  }

  reset() {
    this.undoStack = [];
    this.stopWorker();
    this.tape = { next_id: 1, entries: [], stack: [] };
    this.took.clear();
    this.state = null;
    this.save();
    this.emit({ type: "init", entries: [], stack: [] });
    this.startWorker();
  }
}
