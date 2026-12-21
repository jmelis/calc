// What the menu key lists, as a tree (meant to be edited by hand; app.js shows it). An item
// is [label, what it types (| is where the caret goes, around a selection), what it is]; a
// submenu is [label, [its items]]. The first nine of a menu are numbered, and a digit picks
// one; the rest are reached with ▲ ▼. What's after `const MENU =` is JSON (tests/test_menus.py
// reads it): double quotes, no trailing commas.

const MENU = [
  ["calc", [
    ["diff", "diff(|, x)", "Derivative"],
    ["integrate", "integrate(|, x)", "Integral"],
    ["integrate a…b", "integrate(|, (x, 0, 1))", "Definite integral, from a to b"],
    ["limit", "limit(|, x, 0)", "Limit as x → a"],
    ["summation", "summation(|, (k, 1, n))", "Sum for k from a to b"],
    ["product", "product(|, (k, 1, n))", "Product for k from a to b"],
    ["series", "series(|, x, 0, 6)", "Taylor series around a, up to order n"],
    ["dsolve", "dsolve(|, f(x))", "Solve a differential equation for f(x)"],
    ["Derivative", "Derivative(|, x)", "A derivative left uncomputed (.doit() computes it)"],
    ["Integral", "Integral(|, x)", "An integral left uncomputed (.doit() computes it)"]
  ]],
  ["alg", [
    ["solve", "solve(|, x)", "Solve for x: an equation, or an expression = 0"],
    ["factor", "factor(|)", "Factor"],
    ["expand", "expand(|)", "Expand products and powers"],
    ["simplify", "simplify(|)", "Simplify"],
    ["subs", ".subs(x, |)", "Put a value in for x"],
    ["apart", "apart(|)", "Partial fractions"],
    ["together", "together(|)", "Over a common denominator"],
    ["cancel", "cancel(|)", "Cancel common factors"],
    ["nsolve", "nsolve(|, x, 1)", "A root, numerically, near a starting point"],
    ["linsolve", "linsolve([|], [x, y])", "Solve a system of linear equations"],
    ["solveset", "solveset(|, x, Reals)", "Solve, as a set, in a domain"],
    ["roots", "roots(|)", "A polynomial's roots, with their multiplicities"],
    ["collect", "collect(|, x)", "Collect the powers of x"],
    ["nsimplify", "nsimplify(|)", "An exact number for a decimal"],
    ["Eq", "Eq(|, )", "An equation"]
  ]],
  ["trig", [
    ["sinh", "sinh(|)", "Hyperbolic sine"],
    ["cosh", "cosh(|)", "Hyperbolic cosine"],
    ["tanh", "tanh(|)", "Hyperbolic tangent"],
    ["asinh", "asinh(|)", "Inverse hyperbolic sine"],
    ["acosh", "acosh(|)", "Inverse hyperbolic cosine"],
    ["atanh", "atanh(|)", "Inverse hyperbolic tangent"],
    ["°", "°", "Degrees: sin(30°)"],
    ["deg", "deg(|)", "Radians to degrees"],
    ["rad", "rad(|)", "Degrees to radians"],
    ["atan2", "atan2(|, )", "The angle of the point (x, y): atan2(y, x)"],
    ["sec", "sec(|)", "Secant"],
    ["csc", "csc(|)", "Cosecant"],
    ["cot", "cot(|)", "Cotangent"],
    ["trigsimp", "trigsimp(|)", "Simplify trigonometric expressions"],
    ["expand_trig", "expand_trig(|)", "sin(2x) as 2 sin(x) cos(x), and so on"]
  ]],
  ["num", [
    ["abs", "abs(|)", "Absolute value"],
    ["n!", "factorial(|)", "Factorial"],
    ["log₁₀", "log(|, 10)", "Logarithm in base 10"],
    ["log_b", "log(|, 2)", "Logarithm in another base: log(8, 2) is 3"],
    ["round", "round(|, 2)", "Round to some decimals"],
    ["gcd", "gcd(|, )", "Greatest common divisor"],
    ["lcm", "lcm(|, )", "Least common multiple"],
    ["binomial", "binomial(|, )", "n choose k"],
    ["Mod", "Mod(|, )", "Remainder: Mod(17, 5) is 2"],
    ["floor", "floor(|)", "Round down"],
    ["ceiling", "ceiling(|)", "Round up"],
    ["isprime", "isprime(|)", "Whether it's prime"],
    ["factorint", "factorint(|)", "Prime factors, with their powers"],
    ["divisors", "divisors(|)", "All divisors"],
    ["prime", "prime(|)", "The n-th prime"],
    ["N", "N(|, 30)", "A decimal value, with as many digits as asked"]
  ]],
  ["matrix", [
    ["M[…]", "M[|]", "A matrix: M[1, 2] a row, M[[1, 2], [3, 4]] rows"],
    ["V[…]", "V[|]", "A column vector: V[1, 2, 3]"],
    ["det", "det(|)", "Determinant"],
    ["inverse", ".inv()", "Inverse (A^-1 works too)"],
    ["transpose", ".T", "Transpose"],
    ["eye", "eye(|)", "Identity matrix, n by n"],
    ["dot", ".dot(|)", "Dot product: u.dot(v)"],
    ["cross", ".cross(|)", "Cross product: u.cross(v)"],
    ["eigenvals", ".eigenvals()", "Eigenvalues, with multiplicities"],
    ["eigenvects", ".eigenvects()", "Eigenvectors"],
    ["rref", ".rref()", "Reduced row echelon form"],
    ["rank", ".rank()", "Rank"],
    ["nullspace", ".nullspace()", "A basis of the null space"],
    ["norm", ".norm()", "A vector's length"],
    ["zeros", "zeros(|, )", "A matrix of zeros, n by m"],
    ["ones", "ones(|, )", "A matrix of ones, n by m"]
  ]],
  ["stat", [
    ["mean", "mean([|])", "Mean; of a random variable, its expectation"],
    ["median", "median([|])", "Median"],
    ["stdev", "stdev([|])", "Sample standard deviation (n − 1)"],
    ["variance", "variance([|])", "Sample variance (n − 1)"],
    ["pstdev", "pstdev([|])", "Population standard deviation (n)"],
    ["pvariance", "pvariance([|])", "Population variance (n)"],
    ["sum", "sum([|])", "Sum of a list"],
    ["min", "min([|])", "Smallest"],
    ["distributions", [
      ["Normal", "Normal(\"X\", |, 1)", "Normal: mean μ, standard deviation σ"],
      ["Binomial", "Binomial(\"X\", |, 1/2)", "Successes in n trials of probability p"],
      ["Poisson", "Poisson(\"X\", |)", "Poisson, of mean λ"],
      ["Geometric", "Geometric(\"X\", |)", "Trials up to the first success, of probability p"],
      ["Exponential", "Exponential(\"X\", |)", "Exponential, of rate λ"],
      ["Uniform", "Uniform(\"X\", |, 1)", "Uniform on [a, b]"],
      ["Bernoulli", "Bernoulli(\"X\", |)", "1 with probability p, else 0"],
      ["P", "P(|)", "Probability of a condition: P(X > 2)"],
      ["pdf", "pdf(|, )", "P(X = x), or the density at x"],
      ["cdf", "cdf(|, )", "P(X ≤ x)"]
    ]],
    ["max", "max([|])", "Largest"],
    ["sorted", "sorted([|])", "In order"]
  ]],
  ["plot", [
    ["plot", "plot(|, (x, -5, 5))", "Plot functions of x"],
    ["plot_parametric", "plot_parametric((cos(t), sin(t)), (t, 0, 2pi))", "Plot a curve (x(t), y(t))"],
    ["plot_implicit", "plot_implicit(|)", "Plot an equation in x and y: x^2 + y^2 = 4"],
    ["plot3d", "plot3d(|, (x, -2, 2), (y, -2, 2))", "Plot a surface z = f(x, y)"],
    ["plt.plot", "plt.plot([|], [])", "Plot data: xs, then ys (matplotlib)"],
    ["plt.scatter", "plt.scatter([|], [])", "Points: xs, then ys (matplotlib)"],
    ["plt.hist", "plt.hist([|])", "A histogram (matplotlib)"]
  ]],
  ["test", [
    ["<", "<", "Less than"],
    [">", ">", "Greater than"],
    ["≤", "<=", "Less than or equal"],
    ["≥", ">=", "Greater than or equal"],
    ["≠", "!=", "Not equal"],
    ["==", "==", "Equal (true or false; = makes an equation)"],
    ["Piecewise", "Piecewise((|, x > 0), (-x, True))", "A function by cases"]
  ]],
  ["complex", [
    ["i", "I", "The imaginary unit"],
    ["re", "re(|)", "Real part"],
    ["im", "im(|)", "Imaginary part"],
    ["abs", "abs(|)", "Modulus"],
    ["arg", "arg(|)", "Argument (angle)"],
    ["conjugate", "conjugate(|)", "Complex conjugate"]
  ]],
  ["typing", [
    ["$n", "$|", "The result of entry n: $3 + 1"],
    ["a = …", "a = |", "Give a value a name"],
    ["f(x) = …", "f(x) = |", "Define a function"],
    ["x y", "x y", "A space multiplies: xy is one name"],
    ["1E3", "E", "Times a power of ten: 6.02E23"],
    ["oo", "oo", "Infinity"],
    ["[…]", "[|]", "A list"],
    ["for", "[k^2 for k in range(|)]", "A list from a formula"]
  ]],
  ["tape", [
    ["clear", ":clear", "Empty the tape (the variables stay)"],
    ["reset", ":reset", "Empty the tape and forget the variables"]
  ]]
];
