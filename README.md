<img src="icon.svg" width="96" alt="CalcPy's icon: a square root over four calculator keys, one of them a coiled snake">

# CalcPy

A calculator that gives exact answers: √8 is 2√2, not 2.828. It has the screen and keypad of a
scientific calculator, and the full power of [SymPy](https://www.sympy.org) behind them, running
entirely in your browser.

**Try it: https://jmelis.github.io/calc/**

There's nothing to install, and nothing you type leaves your device. On a phone, *Add to Home
Screen* makes it an app of its own. It needs a connection to start.

## What it does

| Type | Get |
| --- | --- |
| `1/3 + 1/4` | 7/12, and 0.58333… under it |
| `sin(30°)` | 1/2 |
| `factor(x^2 - 5x + 6)` | (x − 3)(x − 2) |
| `solve(x^2 = 2, x)` | [−√2, √2] |
| `integrate(x sin x, x)` | −x cos x + sin x |
| `integrate(e^(-x^2), (x, -oo, oo))` | √π |
| `f(x) = x^2 + 1`, then `f(3/7)` | 58/49 |
| `M[[1, 2], [3, 4]]^-1` | the inverse matrix |
| `mean(1, 2, 4)` | 7/3 |
| `plot(sin x)` | a plot |

`ans` is the last result and `$3` the third one. Anything that isn't calculator syntax runs as
Python, `def` and `for` included.

## Finding your way

- **⏎** evaluates. **▲ ▼** pick an earlier line or result, and **⏎** inserts it; tapping one does too,
  and holding it copies it.
- **shift** types what's at the top left of a key, **alpha** the letter at its top right.
- **menu** lists the functions by subject, each with a line on what it is. The themes are there too,
  under *more*. **vars** lists what you've defined.
- **esc** stops a long computation, closes a menu or clears the line.

On a computer, type as usual: the arrows, Enter and Esc do the same as the keys, and Ctrl+P is
**menu**. The rest are in menu › more › help › keybindings.

The tape and your variables are kept in the browser between visits. `:clear` empties the tape;
`:reset` also forgets the variables.

## Development

It's a static site with no build step: plain JavaScript, with Python running in a Web Worker through
[Pyodide](https://pyodide.org) and results typeset by [KaTeX](https://katex.org). You need
[uv](https://docs.astral.sh/uv/).

```bash
make serve   # http://127.0.0.1:8000
make test    # the browser test also needs node with Playwright
```

Every push to `main` is tested and deployed. [CLAUDE.md](CLAUDE.md) explains how it all fits together.

MIT licensed.
