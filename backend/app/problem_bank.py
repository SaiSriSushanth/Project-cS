"""Default problem bank: one problem per difficulty level, 1 (warm-up) to 10 (hardest).

Each reference solution passes every test (checked by tests/test_problem_bank.py). Offline, the mock
assistant answers with the reference; the bug injector mutates the candidate's own code, with
`known_bug` as the fallback.
"""
from __future__ import annotations

from .seed import DEFAULT_RUBRIC


def _t(prefix: str, rows: list[tuple]) -> list[dict]:
    out = []
    for i, (name, args, expected) in enumerate(rows, 1):
        out.append({"id": f"{prefix}{i}", "name": name, "args": args, "expected": expected,
                    "visibility": "public" if prefix == "p" else "hidden"})
    return out


def _problem(pid, title, summary, statement, fn, signature, difficulty, minutes, budget, reference, public, hidden,
             bug):
    args = signature.split("(", 1)[1].split(")", 1)[0]
    names = ", ".join(a.split(":")[0].strip() for a in args.split(",") if a.strip())
    return {
        "id": pid, "title": title, "summary": summary, "statement": statement,
        "function_name": fn, "signature": signature, "language": "python", "supported_languages": ["python"],
        "starter_code": f"def {fn}({names}):\n    # Ask the assistant to write this for you\n    pass\n",
        "difficulty": difficulty, "time_limit_min": minutes, "token_budget": budget,
        "rubric": dict(DEFAULT_RUBRIC), "tests": _t("p", public) + _t("h", hidden),
        "reference_solution": reference,
        "known_bug": {"find": bug[0], "replace": bug[1], "description": bug[2]},
        "mock": {"groups": {}},
    }


SUM_EVENS = '''def sum_evens(nums):
    return sum(n for n in nums if n % 2 == 0)
'''

REVERSE_WORDS = '''def reverse_words(s):
    return " ".join(reversed(s.split()))
'''

RLE = '''def rle(s):
    if not s:
        return ""
    out = []
    prev, count = s[0], 1
    for ch in s[1:]:
        if ch == prev:
            count += 1
        else:
            out.append(f"{prev}{count}")
            prev, count = ch, 1
    out.append(f"{prev}{count}")
    return "".join(out)
'''

ROMAN = '''def roman_to_int(s):
    values = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total = 0
    for i, ch in enumerate(s):
        v = values[ch]
        if i + 1 < len(s) and values[s[i + 1]] > v:
            total -= v
        else:
            total += v
    return total
'''

SPIRAL = '''def spiral_order(matrix):
    out = []
    if not matrix or not matrix[0]:
        return out
    top, bottom, left, right = 0, len(matrix) - 1, 0, len(matrix[0]) - 1
    while top <= bottom and left <= right:
        for c in range(left, right + 1):
            out.append(matrix[top][c])
        top += 1
        for r in range(top, bottom + 1):
            out.append(matrix[r][right])
        right -= 1
        if top <= bottom:
            for c in range(right, left - 1, -1):
                out.append(matrix[bottom][c])
            bottom -= 1
        if left <= right:
            for r in range(bottom, top - 1, -1):
                out.append(matrix[r][left])
            left += 1
    return out
'''

LONGEST_UNIQUE = '''def longest_unique(s):
    last = {}
    start = best = 0
    for i, ch in enumerate(s):
        if ch in last and last[ch] >= start:
            start = last[ch] + 1
        last[ch] = i
        best = max(best, i - start + 1)
    return best
'''

MIN_COINS = '''def min_coins(coins, amount):
    impossible = amount + 1
    best = [0] + [impossible] * amount
    for a in range(1, amount + 1):
        for c in coins:
            if c <= a and best[a - c] + 1 < best[a]:
                best[a] = best[a - c] + 1
    return best[amount] if best[amount] != impossible else -1
'''

EDIT_DISTANCE = '''def edit_distance(a, b):
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            if a[i - 1] == b[j - 1]:
                cur[j] = prev[j - 1]
            else:
                cur[j] = 1 + min(prev[j], cur[j - 1], prev[j - 1])
        prev = cur
    return prev[len(b)]
'''

EVALUATE = '''def evaluate(expr):
    tokens = []
    i = 0
    while i < len(expr):
        ch = expr[i]
        if ch.isspace():
            i += 1
        elif ch.isdigit():
            j = i
            while j < len(expr) and expr[j].isdigit():
                j += 1
            tokens.append(int(expr[i:j]))
            i = j
        else:
            tokens.append(ch)
            i += 1
    pos = 0

    def peek():
        return tokens[pos] if pos < len(tokens) else None

    def take():
        nonlocal pos
        tok = tokens[pos]
        pos += 1
        return tok

    def expression():
        value = term()
        while peek() in ("+", "-"):
            op = take()
            rhs = term()
            value = value + rhs if op == "+" else value - rhs
        return value

    def term():
        value = factor()
        while peek() in ("*", "/"):
            op = take()
            rhs = factor()
            if op == "*":
                value = value * rhs
            else:
                q = abs(value) // abs(rhs)
                value = q if (value >= 0) == (rhs >= 0) else -q
        return value

    def factor():
        tok = take()
        if tok == "-":
            return -factor()
        if tok == "+":
            return factor()
        if tok == "(":
            value = expression()
            take()
            return value
        return tok

    return expression()
'''

IS_MATCH = '''def is_match(s, p):
    memo = {}

    def match(i, j):
        if (i, j) in memo:
            return memo[(i, j)]
        if j == len(p):
            result = i == len(s)
        else:
            first = i < len(s) and p[j] in (s[i], ".")
            if j + 1 < len(p) and p[j + 1] == "*":
                result = match(i, j + 2) or (first and match(i + 1, j))
            else:
                result = first and match(i + 1, j + 1)
        memo[(i, j)] = result
        return result

    return match(0, 0)
'''


def bank() -> list[dict]:
    return [
        _problem("sum-of-evens", "Sum of even numbers", "Add up only the even numbers in a list.",
                 "Write `sum_evens(nums)` that returns the sum of the even integers in `nums`. Zero and negative "
                 "even numbers count. An empty list (or one with no even numbers) gives 0.",
                 "sum_evens", "def sum_evens(nums: list[int]) -> int", 1, 20, 5000, SUM_EVENS,
                 [("mixed numbers", [[1, 2, 3, 4]], 6), ("empty list", [[]], 0), ("only odd numbers", [[1, 3, 5]], 0)],
                 [("negative evens count", [[-2, -3, 4]], 2), ("zero is even", [[0]], 0),
                  ("large values", [[1_000_000, 1]], 1_000_000)],
                 ("% 2 == 0", "% 2 == 1", "Odd numbers are summed instead of even ones.")),
        _problem("reverse-words", "Reverse the words", "Flip the order of words, tidying up the spaces.",
                 "Write `reverse_words(s)` that returns the words of `s` in reverse order, separated by single "
                 "spaces. Words are separated by any whitespace; leading, trailing and repeated whitespace is "
                 "dropped. A string with no words gives an empty string.",
                 "reverse_words", "def reverse_words(s: str) -> str", 2, 20, 5000, REVERSE_WORDS,
                 [("two words", ["hello world"], "world hello"),
                  ("extra spaces", ["  the sky  is blue "], "blue is sky the"), ("empty string", [""], "")],
                 [("single word", ["single"], "single"), ("tabs and newlines", ["a\tb\nc"], "c b a"),
                  ("only spaces", ["   "], "")],
                 ("reversed(s.split())", "s.split()", "Words come back in their original order.")),
        _problem("run-length-encoding", "Run-length encoding", "Compress runs of repeated characters.",
                 "Write `rle(s)` that encodes `s` by replacing each run of the same character with the character "
                 "followed by the run length, e.g. `\"aaabcc\"` becomes `\"a3b1c2\"`. Every run gets a count, "
                 "even a run of one. Case matters. The empty string encodes to the empty string.",
                 "rle", "def rle(s: str) -> str", 3, 25, 6000, RLE,
                 [("mixed runs", ["aaabcc"], "a3b1c2"), ("no repeats", ["abc"], "a1b1c1"), ("empty string", [""], "")],
                 [("long run", ["aaaaaaaaaaaa"], "a12"), ("case sensitive", ["aAa"], "a1A1a1"), ("one pair", ["zz"], "z2")],
                 ("count += 1", "count += 2", "Runs longer than one character are over-counted.")),
        _problem("roman-to-integer", "Roman numerals", "Convert a Roman numeral into a number.",
                 "Write `roman_to_int(s)` that converts a valid Roman numeral (I, V, X, L, C, D, M; values 1 to "
                 "3999) into an integer. A smaller numeral before a larger one is subtracted, as in IV (4), "
                 "IX (9), XL (40), XC (90), CD (400) and CM (900).",
                 "roman_to_int", "def roman_to_int(s: str) -> int", 4, 30, 7000, ROMAN,
                 [("simple sum", ["III"], 3), ("subtractive four", ["IV"], 4), ("mixed", ["LVIII"], 58),
                  ("year", ["MCMXCIV"], 1994)],
                 [("forty", ["XL"], 40), ("largest value", ["MMMCMXCIX"], 3999), ("several subtractions", ["CDXLIV"], 444),
                  ("single numeral", ["I"], 1)],
                 ("values[s[i + 1]] > v", "values[s[i + 1]] < v", "Subtractive pairs like IV are read the wrong way round.")),
        _problem("spiral-matrix", "Spiral order", "Walk a matrix clockwise from the outside in.",
                 "Write `spiral_order(matrix)` that returns every element of a rectangular matrix (a list of "
                 "equal-length rows) in clockwise spiral order, starting at the top-left corner. An empty matrix, "
                 "or one with empty rows, gives an empty list.",
                 "spiral_order", "def spiral_order(matrix: list[list[int]]) -> list[int]", 5, 35, 9000, SPIRAL,
                 [("square", [[[1, 2, 3], [4, 5, 6], [7, 8, 9]]], [1, 2, 3, 6, 9, 8, 7, 4, 5]),
                  ("wide", [[[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]], [1, 2, 3, 4, 8, 12, 11, 10, 9, 5, 6, 7]),
                  ("empty matrix", [[]], [])],
                 [("single cell", [[[1]]], [1]), ("single column", [[[1], [2], [3]]], [1, 2, 3]),
                  ("single row", [[[1, 2, 3]]], [1, 2, 3]), ("two by two", [[[1, 2], [3, 4]]], [1, 2, 4, 3]),
                  ("empty row", [[[]]], [])],
                 ("right -= 1", "right -= 2", "The right edge shrinks too fast, so columns are skipped.")),
        _problem("longest-unique-substring", "Longest unique run", "Find the longest stretch with no repeated character.",
                 "Write `longest_unique(s)` that returns the length of the longest substring of `s` (a contiguous "
                 "run) in which no character appears twice. Spaces and symbols are characters too. The empty "
                 "string gives 0.",
                 "longest_unique", "def longest_unique(s: str) -> int", 6, 40, 10000, LONGEST_UNIQUE,
                 [("repeating pattern", ["abcabcbb"], 3), ("one letter", ["bbbbb"], 1), ("repeat in the middle", ["pwwkew"], 3)],
                 [("empty string", [""], 0), ("a space", [" "], 1), ("window jump", ["dvdf"], 3),
                  ("old repeat outside window", ["abba"], 2), ("long tail", ["tmmzuxt"], 5)],
                 ("last[ch] + 1", "last[ch]", "The window restarts on the repeated character instead of after it.")),
        _problem("coin-change", "Fewest coins", "Make an amount with as few coins as possible.",
                 "Write `min_coins(coins, amount)` that returns the smallest number of coins that add up to "
                 "`amount`, using any number of each denomination in `coins` (positive integers). Return -1 if "
                 "the amount can't be made, and 0 for an amount of 0. Note that always taking the biggest coin "
                 "doesn't always give the fewest coins.",
                 "min_coins", "def min_coins(coins: list[int], amount: int) -> int", 7, 45, 12000, MIN_COINS,
                 [("classic", [[1, 2, 5], 11], 3), ("impossible", [[2], 3], -1), ("zero amount", [[1], 0], 0)],
                 [("greedy fails", [[1, 3, 4], 6], 2), ("unsorted coins", [[2, 5, 10, 1], 27], 4),
                  ("large amount", [[186, 419, 83, 408], 6249], 20), ("too small to make", [[5, 10], 3], -1),
                  ("only one combination", [[3, 7], 12], 4)],
                 ("c <= a", "c < a", "A coin equal to the remaining amount is never used.")),
        _problem("edit-distance", "Edit distance", "Count the fewest edits that turn one word into another.",
                 "Write `edit_distance(a, b)` that returns the minimum number of single-character edits "
                 "(insert a character, delete a character, or replace one) needed to turn string `a` into "
                 "string `b`. Inputs can be up to a few hundred characters, so it must be efficient.",
                 "edit_distance", "def edit_distance(a: str, b: str) -> int", 8, 50, 14000, EDIT_DISTANCE,
                 [("classic", ["horse", "ros"], 3), ("longer words", ["intention", "execution"], 5),
                  ("from empty", ["", "abc"], 3)],
                 [("both empty", ["", ""], 0), ("identical", ["abc", "abc"], 0), ("kitten", ["kitten", "sitting"], 3),
                  ("shifted letters", ["flaw", "lawn"], 2), ("long strings", ["a" * 200, "b" * 200], 200)],
                 ("cur[j] = prev[j - 1]", "cur[j] = prev[j]", "Matching characters are compared against the wrong cell.")),
        _problem("evaluate-expression", "Expression calculator", "Evaluate arithmetic with precedence and parentheses.",
                 "Write `evaluate(expr)` that evaluates an arithmetic expression of non-negative integers with "
                 "`+`, `-`, `*`, `/`, parentheses, unary minus and any spacing. `*` and `/` bind tighter than "
                 "`+` and `-`; operators of equal precedence go left to right. Division is integer division "
                 "that rounds toward zero (so 7 / -2 is -3). Don't use eval().",
                 "evaluate", "def evaluate(expr: str) -> int", 9, 60, 16000, EVALUATE,
                 [("precedence", ["1 + 2 * 3"], 7), ("parentheses", ["(1 + 2) * 3"], 9), ("integer division", ["10 / 3"], 3),
                  ("leading minus", ["-4 + 10"], 6)],
                 [("division toward zero", ["7 / -2"], -3), ("nested parentheses", ["2 * (3 + (4 - 1)) / 2"], 6),
                  ("negated group", ["-(2 + 3) * 2"], -10), ("just a number", ["42"], 42),
                  ("left to right", ["1 - 2 - 3"], -4), ("minus after operator", ["2 * -3"], -6),
                  ("no spaces", ["  8/2/2 "], 2)],
                 ('value = value + rhs if op == "+" else value - rhs', 'value = value - rhs if op == "+" else value + rhs',
                  "Addition and subtraction are swapped.")),
        _problem("regex-matching", "Pattern matching", "Implement a tiny regular-expression matcher.",
                 "Write `is_match(s, p)` that returns True if pattern `p` matches the whole string `s`. Patterns "
                 "use letters, `.` (matches any single character) and `*` (matches zero or more of the element "
                 "before it). The match must cover the entire string, not part of it. Don't use the re module. "
                 "It must stay fast on patterns with many stars.",
                 "is_match", "def is_match(s: str, p: str) -> bool", 10, 60, 18000, IS_MATCH,
                 [("too short", ["aa", "a"], False), ("star repeats", ["aa", "a*"], True), ("dot star", ["ab", ".*"], True),
                  ("zero repeats", ["aab", "c*a*b"], True)],
                 [("long pattern", ["mississippi", "mis*is*p*."], False), ("both empty", ["", ""], True),
                  ("stars match nothing", ["", "a*b*"], True), ("trailing literal", ["ab", ".*c"], False),
                  ("star then literal", ["aaa", "a*a"], True), ("mixed stars", ["aaa", "ab*a*c*a"], True),
                  ("empty pattern", ["a", ""], False),
                  ("many stars stay fast", ["aaaaaaaaaaaaaaaaaaaaaaaaab", "a*a*a*a*a*a*a*a*a*a*c"], False)],
                 ('p[j] in (s[i], ".")', "p[j] == s[i]", "The '.' wildcard no longer matches any character.")),
    ]
