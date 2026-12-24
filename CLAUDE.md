# CLAUDE.md

CalcPy, a SymPy calculator that runs entirely in the browser: a screen (a tape of results over the
input) above a keypad, on phones and computers alike. SymPy runs in Pyodide (CPython compiled to
WebAssembly) in a Web Worker and results are typeset with KaTeX. A static site with no build
step and no server, published at https://jmelis.github.io/calc/.

The name is only what people see (`index.html`, the manifest, the README). The repo, the URL and the
storage (the `calc` database, `calc.theme`) keep `calc`: changing them would lose people's tapes.

**Keep it simple.** It was cut down to this from something much bigger (RPN, math input, soft
menus, interactive graphs, selection modes, undo, status messages…) that failed at basics.
Before adding a feature, an indicator or a setting, make sure the basics work, and prefer
removing code to adding it.

## Commands

```bash
make serve        # builds the bundle if needed, then serves http://127.0.0.1:8000 (file:// doesn't work)
make test         # uv run pytest; test_ui.py also needs node with Playwright, test_bundle.py the bundles
make bundle       # sympy-bytecode.zip, plot-bytecode.zip: precompiled for the browser (tools/build_bundle.py)
uv sync           # dev env: sympy pinned to Pyodide's version, matplotlib, pytest, pyyaml
```

Deployment is `.github/workflows/pages.yml`: every push to `main` builds the bundles and runs the
tests, then publishes only the files the browser loads (`index.html`, `app.css`, `app.js`,
`backend.js`, `worker.js`, `menus.yaml`, `py/calc/*.py`, the bundles, `manifest.webmanifest`, `icon.svg`, `icon-*.png`).
A new top-level file the page needs must be added to that workflow's copy step
(`tests/test_site.py` fails until it is).

GitHub Pages caches for 10 minutes, so the deploy stamps `index.html`'s local `src`/`href` with
the commit (`app.js?v=<sha>`); `backend.js` passes its own `?v=` on to `worker.js`, and the worker
to `py/calc/*.py`. The bundles are stamped with `PYODIDE_VERSION` instead, so they stay cached
across deploys.

Add to Home Screen (iOS, Android) runs it as an app of its own: `manifest.webmanifest`, the
`apple-mobile-web-app-*` metas, and `icon-*.png`. The icon is drawn once, in `icon.svg` (the
favicon); `uv run tools/make_icons.py` makes the PNGs from it, `icon-maskable-512.png` being the one
Android may crop to a circle. Nothing is cached offline: Pyodide comes from the CDN.

## Architecture

```
index.html ─ app.js ──messages──▶ backend.js ──postMessage──▶ worker.js (Pyodide) ──▶ py/calc/session.py
   (UI)        ▲                  (tape, IndexedDB,               (loads Pyodide,             (evaluates in one
               └──messages─────── worker lifecycle)                SymPy, py/calc/*)            namespace)
```

| File | Role |
| --- | --- |
| `app.js` | The whole UI: the tape and its selection, the input (a `<textarea>` that wraps and grows), the preview, the menus, the keypad (`KEYS`, `LETTERS`), keyboard handling (`navigate`: what ▲ ▼ ◀ ▶ ⏎ esc do) |
| `menus.yaml` | What the menu key lists, in order, edited by hand: an item a line (`label: { type: "…", about: "…" }`), a nested map a submenu. app.js fetches it (stamped like the scripts) and reads it with js-yaml, showing what's wrong with a broken edit in the menu; `tests/test_menus.py` checks it (every function it types exists) |
| `app.css` | Its look: keys and an LCD in the theme's colours, a 480px column on a big screen |
| `backend.js` | Plays the part a server would: keeps the tape, saves it and the pickled variables in IndexedDB, runs and restarts the worker, defers previews while computing |
| `worker.js` | Module worker: loads Pyodide and SymPy (with a byte-counted download for the progress bar), writes `py/calc/*.py` into Pyodide's filesystem, loads matplotlib on the first `plot` (or as soon as one is typed) |
| `tools/build_bundle.py` | Builds `sympy-bytecode.zip` (SymPy and mpmath from the exact wheels Pyodide ships, compiled to sourceless bytecode, `-OO`; the worker puts it on `sys.path`, falling back to Pyodide's source packages without it) and `plot-bytecode.zip` (the same for matplotlib and its dependencies, as `__pycache__/*.pyc` unpacked over the installed packages) |
| `py/calc/parser.py` | Calculator syntax → SymPy: `2x`, `sin x`, `^`, `5!`, `=` handling (assign / define / equation, also inside calls), `°`, `$n` |
| `py/calc/preview.py` | Input → LaTeX by walking the AST of the transformed source. Never evaluates, so it's cheap and safe on every keystroke |
| `py/calc/session.py` | The namespace and the API the worker calls: `run`, `preview`, `names`, `state`. Results (exact, and the decimal value when it says something new), Python fallback, stdout capture, plots as PNGs |
| `py/calc/matrices.py`, `stats.py` | `M[…]`/`V[…]` matrices and vectors; `mean`/`median`/`stdev`/…, distributions, `P`, `pdf`, `cdf` |

### Messages

Page → backend: `eval`, `preview` (`typing`: start loading matplotlib if it plots), `interrupt`,
`clear`, `reset`. Backend → page: `init` (the tape, before Python is up; again after `clear` and
`reset`), `ready` (names), `pending`, `entry`, `preview`, `status` (text, and a
`fraction` while starting up). The backend `structuredClone`s what it emits.

Worker requests are `{id, op, ...}` (`init`, `run`, `preview`), answered in arrival order, so
requests sent before `init` finishes simply wait. Python returns JSON strings (see `GLUE` in
`worker.js`), which keeps Pyodide proxies out of the page.

### Behaviour worth knowing

- **The screen**: the tape (each entry what was typed, typeset, then its result, big, with the
  decimal value under it when it says something new), the preview of the line being typed
  (skipped for plain arithmetic, which typesets as typed), the input. Each of those is a cell
  (`data-insert`): ▲ ▼ select one (▲ from the line takes the last, ▼ past the last is the line
  again) and ⏎ inserts it, in brackets after other text, which is also how an earlier line is
  recalled. Printed output is a cell too. A tap inserts one directly; holding one (half a
  second) copies it.
- **The keypad**: 40 equal keys, five by eight, as on a scientific calculator: `shift alpha ▲
  menu esc`, `vars ◀ ▼ ▶ ⌫`, `sin cos tan ln √`, `^ ( ) , ÷`, `x 7 8 9 ×`, `π 4 5 6 −`,
  `= 1 2 3 +`, `E 0 . ans ⏎`. Each prints its shift function at the top left (asin acos atan eˣ
  x², ! [ ] :, y, e, ∞, ⇤ ⇥, ↵ a new line) and its alpha letter at the top right (`LETTERS`: a–z from sin on,
  then a space, `_` and `"`). Shift and alpha apply to the next key; alpha twice locks letters
  (esc unlocks), shift before a letter makes it a capital. A function key types with the caret
  inside the brackets, around a selection. Keys act as they're pressed (⌫ and the arrows repeat
  while held) and never take the focus from the input, which is `inputmode="none"`: the
  phone's own keyboard never comes up.
- **Menus** (`menu`: `menus.yaml`; `vars`: `ans` and what's defined) are lists over the screen,
  the current line in inverse video: ▲ ▼ move (round from the ends), ⏎ or ▶ picks, and the
  first nine also by their digit (menu 2 2 is factor); the rest are reached only by ▲ ▼. A
  submenu opens in its place (the title shows the path), esc or ◀ goes back up. `menu` opens
  where it was left (`lastMenu`); pressed again it goes to the top, and at the top closes it.
  Any other key closes it and does what it does. A function worth finding
  goes in `menus.yaml`, with a line saying what it is.
- **Themes** (menu › more › themes) are blocks of colours in `app.css` (`[data-theme="…"]` over
  `:root`'s, which are graphite's), listed in `menus.yaml` as `{ theme: "…" }`; a new one needs
  just those two. Picking one leaves the menu open. The choice is in localStorage (`calc.theme`),
  not IndexedDB, so that `index.html` can set it before the page first shows.
- **Keyboard**: the same as the keys (`navigate`): ↑ ↓ the tape or a menu, ⏎ inserts the selected
  cell or evaluates (on an empty line: repeats the last entry), Esc stops a computation,
  closes a menu, lets go of the selection or clears the line, digits pick in a menu. The
  system's copy key (Cmd+C on a Mac) copies the selected tape cell; `CTRL`: Ctrl+P is the `menu` key, Ctrl+L
  clears the tape, Ctrl+U deletes to the start of the line. `:m`, `:v`, `:h` (`:menu`, `:vars`,
  `:help`) and ⏎ open the menu, vars, help (`COMMANDS`). The keys' list is in `menus.yaml` (more › help › keybindings): keep it current. An
  operator first continues from `ans` (`--5` types `-5`).
- **Interrupt** (esc, the entry's *stop*) terminates the worker and starts a new one from the
  state saved after the last result; the entry shows `KeyboardInterrupt`. Interrupting Python in
  place needs SharedArrayBuffer, i.e. cross-origin isolation headers that GitHub Pages can't send.
- **Startup**: the saved tape shows immediately; input submitted before Python is ready waits.
  The precompiled bundle imports SymPy ~5x faster than Pyodide's source packages.
- **Plotting** (`plot`, matplotlib PNGs): matplotlib (~13 MB) is fetched once something plots,
  or as soon as `plot` appears in the input, so it's usually ready by ⏎; `warm_up_plotting` makes
  the first real plot as fast as any other.
- **Names** are whole words (sympy's `split_symbols` is deliberately not used): `xy` is one name,
  `x y` a product. Results print multi-letter names upright (`session._LatexPrinter`, same rule
  as the preview's `_symbol`).
- **Wrapping**: the input is a textarea that wraps and grows; results are typeset inline with
  `\displaystyle` (inline math can break at `+` and `=`), collections arrive as separate `items`
  that wrap at their commas, long digit runs get `\allowbreak`. What still can't wrap (a wide
  matrix) scrolls.
- **Matrices**: `M` and `V` are plain objects in the namespace whose indexing builds a SymPy
  `Matrix`; results print back as `M[…]`/`V[…]` (`matrix_text`). They live in the session's
  namespace, not only `_GLOBALS`: sympy's `auto_symbol` turns a global that isn't callable or
  `Basic` into a `Symbol`. `A[0, 1] = 5` changes a deep copy, so earlier `$n` keep their values.
- **Python lines**: a line starting with a statement keyword (`def`, `for`, `import`, …) runs as
  Python; any other line that isn't calculator syntax falls back to Python. Plain Python: `^` is
  XOR there. A block (`BLOCK`: starting with `def`, `for`, `if`, `while`, `class`, `with`, `try`)
  takes several lines, as in IPython: ⏎ adds a line (indented 4 more after a `:`), ⏎ on an empty
  line runs it, ⌫ in the indentation goes back a level, ▲ ▼ move through its lines before the
  tape. Shift ⏎ (Shift+Enter) adds a line anywhere; anything but a block runs as one line.
  Python-defined functions aren't saved across reloads (only calculator syntax is).
- **Results** carry `latex`, `text` (single-line source, so a tap can paste it back), an optional
  `float`, and a `label` for assignments. Objects that can't round-trip as text insert as `$n`.
- **Persistence** is IndexedDB (`calc` db, `kv` store: `tape`, `state`). The tape holds plot
  PNGs, which is why it isn't localStorage. Only names defined with calculator syntax
  (`a = …`, `f(x) = …`) are saved; `:clear` empties the tape, `:reset` also forgets them.

## Conventions

- **Git: no pull requests.** Commit and push straight to `main` (which deploys), whatever branch a
  session was told to develop on; don't open PRs for this project.
- No build step, no framework, no npm dependencies: plain scripts loaded by `index.html`.
  Third-party code comes from jsDelivr with exact versions: Pyodide in `worker.js`, KaTeX and
  js-yaml in `index.html`, the screen's font (Share Tech Mono) in `app.css`, which
  KaTeX's math uses too, falling back to KaTeX's own for what it lacks (π, ≈, √).
- `py/calc/` stays plain Python with no browser dependencies; test it natively. Anything Pyodide-
  specific belongs in `worker.js`.
- A function worth finding goes in `menus.yaml`; one used all the time may earn a key's shift.

## Versions

- SymPy in the browser is whatever Pyodide ships. `PYODIDE_VERSION` in `worker.js` and the
  `sympy==` pin in `pyproject.toml` move together. When bumping Pyodide, also update the
  `RUNTIME` / `SOURCE_PACKAGES` sizes in `worker.js` (`curl -s --compressed URL | wc -c`; a stale
  size only makes the progress bar less accurate) and the wheel file names there.
- The bundle's bytecode is specific to Python's minor version: `tools/build_bundle.py` must run on
  the same one as Pyodide (it checks `pyodide-lock.json`), so `.python-version` follows Pyodide's
  Python too.
- `parser.py` carries a fixed copy of SymPy's private `_implicit_application` (upstream breaks
  `sin x^2` once `x` is defined) and imports other SymPy internals. A SymPy bump can break it; the
  tests will tell.

## Gotchas (learned the hard way)

- Pyodide must be loaded in a **module** worker (`import(…/pyodide.mjs)`): `importScripts` of the
  classic `pyodide.js` fails in Chrome. Import it inside the `init` request, not with a top-level
  `await`, or messages sent before the import finishes are lost.
- SymPy's tokenizer calls `bool()` on namespace values (fails for `Eq`), so `parser.to_python`
  tokenizes against a shadow namespace that only says whether each name is callable.
- `°` binds to the value just before it (`atan(1)/1°` is 45), and `º` means the same.
- No `black-translucent` status bar: with it iOS 26 and 27 start the home screen app a status bar
  short (812 of 874 points) until something makes it grow, moving the keypad, and blur its top
  (WebKit 301994, 317153). iOS reads that tag when the icon is added, so icons from before keep it:
  `html`'s height in `app.css` is what makes those grow. `body` and `main` stay `position: fixed`,
  or the page can slide.
- The tape stays at its end by layout (`#scroller`, `column-reverse`), not by script; it needs
  `overflow-anchor: none` in Safari.
- Results are shown with `=`, never `:=`: whatever the tape shows may be copied back as input.

## Testing in a browser

`tests/ui.mjs` (run by `test_ui.py`) drives the page on an emulated iPhone with Playwright: taps
on keys (`key(label)`: by what the key says), shift and alpha, the tape's selection, the menus
and submenus, a reload. How it feels under a finger can only be checked on a phone. The tape and variables live in that origin's
IndexedDB, so testing on the same host and port as the user's own session changes *their* tape:
use a different port. To start clean, call `backend.stopWorker()` and delete the `calc`
database, then reload.

## Syntax reference

| Input | Meaning |
| --- | --- |
| `2x`, `sin x`, `x^2`, `5!` | Implicit multiplication/application, `^` is power |
| `xy`, `x2`, `velocity` | Names are whole words; `x y` or `x*y` multiplies |
| `a = 3/7`, `f(x) = x^2 + 1` | Assign, define a function (a `Lambda`) |
| `x^2 = 4`, `solve(x^2 = 2, x)` | Other `=` is an equation, also inside calls (keyword arguments excepted) |
| `ans`, `$3` | Last result; result of entry 3. A leading `+ * / ^ -` continues from `ans` |
| `sin(30°)` | Degrees |
| `1E3`, `6.02E23` | A power of ten: exact without a decimal point (`1E3` is 1000) |
| `e`, `i`, `pi`, `oo` | Constants (`e` is `E`, `i` is `I`, and results print it as `i`; a loop or a sum over `i` needs another name) |
| `M[1, 2]`, `M[[1, 2], [3, 4]]`, `V[1, 2]` | A matrix row, a matrix from rows, a column vector |
| `A[0, 1] = 5`, `v[0] = 9` | Change part of a defined value |
| `:clear`, `:reset` | Empty the tape; also forget all variables |
| `:m`, `:v`, `:h` | Open the menu, vars, help (`:menu`, `:vars`, `:help`) |
| `def …`, `for …`, `import …`, anything else | Run as plain Python; a block (`def f(n):` ⏎ …) takes several lines, ⏎ on an empty one runs it |
