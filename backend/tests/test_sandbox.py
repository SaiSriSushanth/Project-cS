from app import seed, testrunner, sandbox

def test_references_pass_all():
    for ch in seed.seed_challenges():
        r = testrunner.run(ch["reference_solution"], ch, "all")
        assert r["passed"] == r["total"], (ch["id"], [x for x in r["results"] if not x["passed"]])

def _with_generator():
    # only the original three have keyword-driven mock generators; the bank problems use the reference offline
    chs = [ch for ch in seed.seed_challenges() if ch["id"] in seed.MOCK_GENERATORS]
    assert len(chs) == 3
    return chs

def test_mock_full_flags_pass_all():
    for ch in _with_generator():
        code = seed.MOCK_GENERATORS[ch["id"]](set(ch["mock"]["groups"]))
        r = testrunner.run(code, ch, "all")
        assert r["passed"] == r["total"], (ch["id"], [x for x in r["results"] if not x["passed"]])

def test_mock_no_flags_fails_some_public():
    for ch in _with_generator():
        r = testrunner.run(seed.MOCK_GENERATORS[ch["id"]](set()), ch, "public")
        assert r["public_passed"] < r["public_total"], ch["id"]

def _ch():
    return seed.seed_challenges()[0]

def _escape(body):
    code = "def merge_intervals(intervals):\n" + "\n".join("    " + l for l in body.splitlines()) + "\n"
    return sandbox.execute(code, "merge_intervals", [{"id": "x", "args": [[]]}]).cases["x"]

def test_blocks_network():
    o = _escape("import socket\ns = socket.socket()\ns.connect(('example.com', 80))\nreturn []")
    assert o.status == "error" and "blocked" in o.error

def test_blocks_subprocess():
    o = _escape("import subprocess\nsubprocess.run(['cmd', '/c', 'echo hi'])\nreturn []")
    assert o.status == "error" and "blocked" in o.error

def test_blocks_os_system():
    o = _escape("import os\nos.system('echo hi')\nreturn []")
    assert o.status == "error" and "blocked" in o.error

def test_blocks_reading_outside():
    o = _escape("return open(r'C:\\Windows\\win.ini').read()")
    assert o.status == "error" and "blocked" in o.error

def test_blocks_writing_outside():
    o = _escape("open(r'C:\\CodeSavant\\pwned.txt', 'w').write('x')\nreturn []")
    assert o.status == "error" and "blocked" in o.error

def test_timeout():
    ch = _ch()
    code = "def merge_intervals(intervals):\n    while True:\n        pass\n"
    r = testrunner.run(code, ch, "public")
    statuses = [x["status"] for x in r["results"]]
    assert statuses[0] == "timeout" and set(statuses[1:]) == {"not_run"}

def test_memory_limit():
    code = "def merge_intervals(intervals):\n    x = bytearray(1024 * 1024 * 1024)\n    return []\n"
    o = sandbox.execute(code, "merge_intervals", [{"id": "x", "args": [[]]}]).cases["x"]
    assert o.status == "error"

def test_syntax_error_reported():
    r = testrunner.run("def merge_intervals(:\n", _ch(), "public")
    assert r["results"][0]["status"] == "syntax" and "line 1" in r["results"][0]["message"]

def test_hidden_details_not_exposed():
    r = testrunner.for_candidate(testrunner.run(seed.MERGE_REFERENCE, _ch(), "all"))
    hidden = [x for x in r["results"] if x["visibility"] == "hidden"]
    assert hidden and all(x["expected"] is None and x["actual"] is None and x["name"] == "Hidden test" for x in hidden)
