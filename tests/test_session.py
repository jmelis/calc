import base64
import io

import pytest

from calc.session import Session, configure_matplotlib, warm_up_plotting


def run(session, src, entry_id=1):
    payload = session.run(src, entry_id)
    assert "error" not in payload, payload["error"]
    return payload


def test_exact_and_decimal_values():
    result = run(Session(), "atan(1)")["result"]
    assert result["text"] == "pi/4"
    assert result["float"]["text"] == "0.785398163397448"


@pytest.mark.parametrize(
    "src, exact",
    [
        ("1/2", True),
        ("3/8", True),
        ("1/3", False),
        ("sqrt(2)", False),
        ("pi/2", False),
        ("x/2", True),
        ("x/3", False),
        ("[1/2, 1/4]", True),
        ("[1/2, 1/3]", False),
        ("1/10^20", True),
        ("10^20/3", False),
        ("M[1/2, 3/4]", True),
        ("M[1/2, 1/3]", False),
    ],
)
def test_float_view_is_exact_only_when_the_digits_are_the_value(src, exact):
    result = run(Session(), src)["result"]
    assert bool(result["float"].get("exact")) is exact


def test_numbers_are_never_run_together():
    # a space between "0.5" and "{2.0}^{x}" typesets as 0.52.0^x
    result = run(Session(), "1/2*2^x")["result"]
    assert result["float"]["latex"] == r"0.5 \cdot {2.0}^{x}"
    assert run(Session(), "3*2^x")["result"]["latex"] == r"3 \cdot 2^{x}"


def test_no_float_view_when_it_adds_nothing():
    result = run(Session(), "x^2 + 1")["result"]
    assert "float" not in result


def test_assign_define_and_ans():
    s = Session()
    assert run(s, "a = 22/35")["result"]["label"] == "a"
    run(s, "f(x) = x^2 + 1")
    assert run(s, "f(a)")["result"]["text"] == "1709/1225"
    assert run(s, "ans * 1225")["result"]["text"] == "1709"


def test_references_and_text_round_trip():
    s = Session()
    run(s, "Matrix([[1, 2], [3, 4]]).inv()", 1)
    text = s.run("$1", 2)["result"]["text"]
    assert "\n" not in text  # single line, so it can be pasted back
    assert run(s, text, 3)["result"]["text"] == text


def test_python_fallback_and_output():
    payload = run(Session(), 'for i in range(2): print(i)')
    assert payload["outputs"] == [{"kind": "text", "text": "0\n1\n"}]
    assert "result" not in payload


def test_errors_are_reported():
    payload = Session().run("x +", 1)
    assert payload["error"].startswith("SyntaxError")


def test_names_print_upright_and_read_back():
    s = Session()
    result = run(s, "velocity^2 + x2")["result"]
    assert result["latex"] == r"\mathrm{velocity}^{2} + \mathrm{x2}"


def test_i_is_the_imaginary_unit():
    """Typed i is the imaginary unit, as e is Euler's number: a symbol i would print the same."""
    s = Session()
    assert run(s, "i^2")["result"]["text"] == "-1"
    result = run(s, "expand((1 + 2i)(3 - i))")["result"]
    assert result["latex"] == "5 + 5 i" and result["text"] == "5 + 5*i"
    assert run(s, "sqrt(-4)")["result"]["text"] == "2*i"
    assert run(s, "solve(x^2 + 1, x)")["result"]["text"] == "[-i, i]"


def test_class_results():
    assert run(Session(), "type(100)")["result"]["plain"] == "<class 'sympy.core.numbers.Integer'>"


def test_statistics():
    s = Session()
    assert run(s, "mean([2, 4, 4, 5])")["result"]["text"] == "15/4"
    assert run(s, "stdev([2, 4, 4, 5])")["result"]["text"] == "sqrt(57)/6"
    assert run(s, "median(3, 1, 4, 1)")["result"]["text"] == "2"


@pytest.mark.parametrize(
    "src, text",
    [
        ("pdf(X, 1)", "4*exp(-4)"),  # P(X = 1)
        ("cdf(X, 2)", "13*exp(-4)"),  # P(X <= 2)
        ("P(X <= 2)", "13*exp(-4)"),
        ("[N(cdf(X, n), 4) for n in range(4)]", "[0.01832, 0.09158, 0.2381, 0.4335]"),
        ("mean(X)", "4"),  # E(X): E is Euler's number here
        ("variance(X)", "4"),
        ("stdev(2X + 1)", "4"),
        ("pdf(Binomial(\"B\", 10, 1/2), 3)", "15/128"),  # a finite one's density is a dict
        ("cdf(Binomial(\"B\", 10, 1/2), 2.5)", "7/128"),
        ("cdf(Uniform(\"U\", 0, 4), 1)", "1/4"),
        ("mean([2, 4, 4, 5])", "15/4"),  # values still have their mean
    ],
)
def test_random_variables(src, text):
    s = Session()
    run(s, 'X = Poisson("X", 4)', 1)
    assert run(s, src, 2)["result"]["text"] == text


def test_random_variables_are_saved():
    s = Session()
    run(s, 'X = Poisson("X", 4)')
    assert run(Session(s.state()), "pdf(X, 0)")["result"]["text"] == "exp(-4)"


def test_state_restores_variables():
    s = Session()
    run(s, "a = 22/35", 1)
    run(s, "f(x) = x^2", 2)
    restored = Session(s.state())
    assert run(restored, "a + f(2) + $1")["result"]["text"] == "184/35"
    assert restored.names()["defined"] == ["a", "f"]


def test_unreadable_state_is_ignored():
    assert run(Session(b"not a pickle"), "1 + 1")["result"]["text"] == "2"


def test_plot_is_an_image_without_axis_labels():
    configure_matplotlib()
    payload = run(Session(), "plot(sin(x), (x, -5, 5))")
    assert "result" not in payload  # not the plot object's repr
    [image] = payload["outputs"]
    assert image["kind"] == "image" and image["width"] == 700 and image["png"]


@pytest.mark.parametrize("src", ["plot(x^2)", "plot3d(x*y)", "plt.plot([1, 2, 3])"])
def test_plots_have_a_transparent_background(src):
    import matplotlib.image

    configure_matplotlib()
    [image] = run(Session(), src)["outputs"]
    pixels = matplotlib.image.imread(io.BytesIO(base64.b64decode(image["png"])))
    assert pixels[0, 0, 3] == 0  # the margin
    assert (pixels[..., 3] == 0).mean() > 0.3  # and inside the axes


def test_warming_up_plotting_leaves_no_figure_behind():
    configure_matplotlib()
    warm_up_plotting()
    session = Session()
    assert run(session, "1 + 1")["outputs"] == []
    assert len(run(session, "plot(x^2)")["outputs"]) == 1


def test_python_statements_run_as_python():
    s = Session()
    run(s, "def double(x): y = 2*x; return y")
    assert run(s, "double(21)")["result"]["text"] == "42"
    assert run(s, "for i in range(2): print(i)")["outputs"][0]["text"] == "0\n1\n"


def test_python_lines_are_plain_python():
    s = Session()
    run(s, "def xor3(n): return n^3")  # ^ is XOR in Python, as documented in Help
    assert run(s, "xor3(5)")["result"]["text"] == "6"
    assert run(s, "[k^2 for k in range(3)]")["result"]["text"] == "[0, 1, 4]"  # calculator syntax: a power
