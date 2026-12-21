// What a server would do, in the page: keeps the tape, saves it and the Python
// variables in IndexedDB, and runs the Python worker (worker.js).
//
// The page sends it messages ({type: "eval" | "preview" | "interrupt" | "clear" | "reset", ...})
// and gets back the kinds of messages a server would push ({type: "init" | "ready" |
// "pending" | "entry" | "preview" | "status", ...}). Like a server's, they're copies.

class Interrupted extends Error {}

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
    this.tape = { next_id: 1, entries: [] };
    this.state = null; // pickled variables from the worker (base64), restored on restart
    this.worker = null;
    this.requests = new Map(); // id -> {resolve, reject}
    this.nextRequest = 1;
    this.ready = false; // Python is up
    this.queued = []; // messages that arrived before there was a worker to send them to
    this.running = 0; // evaluations in the worker; previews wait for them
    this.deferredPreview = null; // the latest preview asked for while busy
  }

  async start() {
    if (location.protocol === "file:") {
      // browsers don't run workers (or let them fetch py/calc/) for file:// pages
      this.status("Open this page through a web server, not as a file: run `make serve` in the repo, then go to http://127.0.0.1:8000");
      return;
    }
    try {
      const [tape, state] = await Promise.all([store.get("tape"), store.get("state")]);
      if (tape) this.tape = { next_id: tape.next_id, entries: tape.entries };
      this.state = state ?? null;
    } catch {
      // private windows can refuse IndexedDB: work without saving
    }
    // show the saved tape now; Python takes a few seconds and isn't needed to read it
    this.emit({ type: "init", entries: this.tape.entries });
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
    let started;
    try {
      started = await starting;
    } catch (e) {
      if (!(e instanceof Interrupted)) this.status(`Couldn't start Python: ${e.message}`);
      return;
    }
    this.ready = true;
    this.status(null);
    this.emit({ type: "ready", catalog: started.catalog, names: started.names });
    if (!this.running) this.flushPreview();
  }

  stopWorker() {
    this.worker?.terminate();
    for (const { reject } of this.requests.values()) reject(new Interrupted("KeyboardInterrupt"));
    this.requests.clear();
    this.running = 0;
    this.deferredPreview = null;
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
    if (!this.worker && !["interrupt", "clear"].includes(msg.type)) {
      this.queued.push(msg); // still reading the saved tape; sent once the worker exists
      return;
    }
    if (msg.type === "eval") this.evaluate(msg.src);
    else if (msg.type === "preview") this.preview(msg);
    else if (msg.type === "interrupt") this.interrupt();
    else if (msg.type === "clear") {
      this.tape.entries = [];
      this.save();
      this.emit({ type: "init", entries: [] });
    } else if (msg.type === "reset") this.reset();
  }

  async evaluate(src) {
    const tape = this.tape; // a reset while this runs starts a new tape; don't add to it
    const id = tape.next_id++;
    this.emit({ type: "pending", id, input: src });
    this.running++;
    let payload;
    try {
      payload = await this.request("run", { src, entryId: id });
    } catch (e) {
      payload = { error: e.message, outputs: [] };
    } finally {
      this.running = Math.max(0, this.running - 1);
    }
    const entry = {
      id,
      input: src,
      input_latex: payload.input_latex ?? null,
      outputs: payload.outputs ?? [],
      result: payload.result ?? null,
      error: payload.error ?? null,
    };
    if (tape !== this.tape) return;
    if (payload.state) this.state = payload.state;
    tape.entries.push(entry);
    this.save();
    this.emit({ type: "entry", entry, names: payload.names });
    if (!this.running) this.flushPreview();
  }

  // previews are answered in the worker too; while it computes, keep only the latest
  async preview(msg) {
    if (this.running || !this.ready) {
      this.deferredPreview = msg;
      return;
    }
    let latex = null;
    try {
      latex = await this.request("preview", { src: msg.src, typing: msg.typing });
    } catch {
      // interrupted or failed: no preview
    }
    this.emit({ type: "preview", seq: msg.seq, latex });
  }

  flushPreview() {
    const waiting = this.deferredPreview;
    this.deferredPreview = null;
    if (waiting) this.preview(waiting);
  }

  // Python can't be interrupted mid-computation without special server headers, so
  // stop the worker and start a fresh one with the variables saved after the last run
  interrupt() {
    if (!this.running) return;
    this.stopWorker();
    this.startWorker();
  }

  reset() {
    this.stopWorker();
    this.tape = { next_id: 1, entries: [] };
    this.state = null;
    this.save();
    this.emit({ type: "init", entries: [] });
    this.startWorker();
  }
}
