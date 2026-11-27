"""Isolated execution of candidate code.

Layers (Docker is not required):
1. Separate process: ``python -I -S`` (isolated mode, no site-packages), empty env,
   fresh temp working directory, wall-clock timeout.
2. OS limits: on Windows a Job Object caps memory and forbids child processes;
   on POSIX ``setrlimit`` does the same.
3. Interpreter guard: a ``sys.addaudithook`` hook (cannot be removed once set)
   blocks sockets, subprocesses, ctypes, file writes and reads outside the stdlib.
4. Answers never enter the sandbox: it receives only test *arguments* and
   returns outputs; the parent compares against expected values. Hidden
   expectations therefore cannot be read or forged by candidate code.
"""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .config import settings

MEMORY_LIMIT_BYTES = 256 * 1024 * 1024
PROTO = "\x1eCS "

HARNESS = r'''
import sys, os, json, time, io, contextlib, traceback
import re, collections, itertools, functools, math, heapq, bisect, string, typing, dataclasses, operator

def _main():
    payload = json.loads(sys.stdin.read())
    fn_name = payload["fn"]
    cases = payload["cases"]
    out_fd = 1
    def emit(obj):
        os.write(out_fd, ("\x1eCS " + json.dumps(obj) + "\n").encode())

    stdlib_roots = tuple({os.path.normcase(os.path.abspath(p)) for p in (sys.base_prefix, sys.prefix)})
    work = os.path.normcase(os.path.abspath(os.getcwd()))
    blocked_prefixes = ("socket.", "subprocess.", "os.exec", "os.spawn", "os.posix_spawn", "ctypes.",
                        "winreg.", "_winapi.", "os.fork", "os.kill", "shutil.", "msvcrt.")
    blocked_exact = {"os.system", "os.remove", "os.unlink", "os.rmdir", "os.rename", "os.chmod",
                     "os.startfile", "os.putenv", "os.unsetenv", "webbrowser.open"}
    write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC

    def guard(event, args):
        if event in blocked_exact or event.startswith(blocked_prefixes):
            raise PermissionError("blocked by sandbox: " + event)
        if event == "open":
            path, mode = args[0], args[1] if len(args) > 1 else "r"
            if isinstance(path, int):
                return
            p = os.path.normcase(os.path.abspath(str(path)))
            if isinstance(mode, int):
                writing = bool(mode & write_flags)
            else:
                writing = isinstance(mode, str) and any(c in mode for c in "wax+")
            if writing and not p.startswith(work):
                raise PermissionError("blocked by sandbox: write outside workdir")
            if not writing and not (p.startswith(work) or p.startswith(stdlib_roots)):
                raise PermissionError("blocked by sandbox: read outside sandbox")

    src = open("solution.py", encoding="utf-8").read()
    sys.addaudithook(guard)
    ns = {"__name__": "solution"}
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            exec(compile(src, "solution.py", "exec"), ns)
    except BaseException as e:
        emit({"import_error": type(e).__name__ + ": " + str(e), "trace": _trim(traceback.format_exc())})
        return
    fn = ns.get(fn_name)
    if not callable(fn):
        emit({"import_error": "Function '" + fn_name + "' is not defined"})
        return
    for case in cases:
        emit({"start": case["id"]})
        buf = io.StringIO()
        t0 = time.perf_counter()
        try:
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
                result = fn(*case["args"])
            try:
                out = json.loads(json.dumps(result))
            except (TypeError, ValueError):
                out = {"__repr__": repr(result)[:300]}
            emit({"t": case["id"], "ok": True, "out": out, "ms": round((time.perf_counter() - t0) * 1000, 2),
                  "stdout": buf.getvalue()[:500]})
        except RecursionError:
            emit({"t": case["id"], "ok": False, "err": "RecursionError: maximum recursion depth exceeded",
                  "ms": round((time.perf_counter() - t0) * 1000, 2), "stdout": buf.getvalue()[:500]})
        except BaseException as e:
            emit({"t": case["id"], "ok": False, "err": type(e).__name__ + ": " + str(e)[:300],
                  "trace": _trim(traceback.format_exc()), "ms": round((time.perf_counter() - t0) * 1000, 2),
                  "stdout": buf.getvalue()[:500]})

def _trim(tb):
    # keep only frames from the candidate's file
    lines = tb.strip().splitlines()
    keep = [l for i, l in enumerate(lines) if "solution.py" in l or (i > 0 and "solution.py" in lines[i-1])]
    return "\n".join(keep[-6:] + lines[-1:])[:800]

_main()
'''


@dataclass
class CaseOutcome:
    id: str
    status: str  # ok | error | timeout | not_run
    output: Any = None
    error: str | None = None
    trace: str | None = None
    ms: float | None = None
    stdout: str = ""


@dataclass
class ExecResult:
    import_error: str | None
    import_trace: str | None
    cases: dict[str, CaseOutcome] = field(default_factory=dict)
    wall_ms: float = 0.0
    timed_out: bool = False
    isolation: list[str] = field(default_factory=list)
    exit_code: int | None = None
    stderr_tail: str = ""


# ------------------------------------------------------------------ OS limits
def _windows_job(proc: subprocess.Popen) -> object | None:
    from ctypes import wintypes

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [(n, ctypes.c_ulonglong) for n in (
            "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
            "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class BASIC(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]

    class EXTENDED(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", BASIC), ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.restype = wintypes.HANDLE
    job = k32.CreateJobObjectW(None, None)
    if not job:
        return None
    info = EXTENDED()
    info.BasicLimitInformation.LimitFlags = 0x100 | 0x8 | 0x2000  # PROCESS_MEMORY | ACTIVE_PROCESS | KILL_ON_CLOSE
    info.BasicLimitInformation.ActiveProcessLimit = 1
    info.ProcessMemoryLimit = MEMORY_LIMIT_BYTES
    if not k32.SetInformationJobObject(wintypes.HANDLE(job), 9, ctypes.byref(info), ctypes.sizeof(info)):
        k32.CloseHandle(wintypes.HANDLE(job))
        return None
    if not k32.AssignProcessToJobObject(wintypes.HANDLE(job), wintypes.HANDLE(int(proc._handle))):  # type: ignore[attr-defined]
        k32.CloseHandle(wintypes.HANDLE(job))
        return None
    return (k32, job)


def _posix_limits() -> None:  # runs in the child before exec
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))
    resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (10, 10))


# ------------------------------------------------------------------ public API
def execute(code: str, fn_name: str, cases: list[dict], timeout_s: float | None = None) -> ExecResult:
    """Run ``fn_name`` from ``code`` against each case's ``args``. Cases must not contain expectations."""
    timeout_s = timeout_s or settings.sandbox_timeout_s
    isolation = ["subprocess", "python -I -S", "empty env", "temp workdir", f"timeout {timeout_s}s", "audit-hook guard"]
    safe_cases = [{"id": c["id"], "args": c["args"]} for c in cases]
    with tempfile.TemporaryDirectory(prefix="cs_sbx_") as work:
        Path(work, "solution.py").write_text(code, encoding="utf-8")
        Path(work, "harness.py").write_text(HARNESS, encoding="utf-8")
        env = {"PYTHONIOENCODING": "utf-8"}
        if os.name == "nt":
            env["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
        kwargs: dict[str, Any] = dict(cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if os.name == "nt":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        else:
            kwargs["preexec_fn"] = _posix_limits
            isolation.append("rlimits (256MB, no fork)")
        t0 = time.perf_counter()
        # On Windows a venv's python.exe is a launcher that spawns the base interpreter as a
        # child, which would escape the job object; run the base interpreter directly.
        interpreter = getattr(sys, "_base_executable", None) or sys.executable
        proc = subprocess.Popen([interpreter, "-I", "-S", "-B", "harness.py"], **kwargs)
        job = None
        if os.name == "nt":
            try:
                job = _windows_job(proc)
            except Exception:
                job = None
            isolation.append("job object (256MB, no child processes)" if job else "job object unavailable")
        timed_out = False
        try:
            stdout, _stderr = proc.communicate(json.dumps({"fn": fn_name, "cases": safe_cases}).encode(), timeout=timeout_s)
        except subprocess.TimeoutExpired:
            proc.kill()
            stdout, _stderr = proc.communicate()
            timed_out = True
        finally:
            if job:
                k32, h = job
                from ctypes import wintypes
                k32.CloseHandle(wintypes.HANDLE(h))
        wall = (time.perf_counter() - t0) * 1000

    res = ExecResult(import_error=None, import_trace=None, wall_ms=round(wall, 1), timed_out=timed_out, isolation=isolation)
    res.exit_code = proc.returncode
    res.stderr_tail = _stderr.decode("utf-8", "replace")[-600:]
    started: str | None = None
    # split on "\n" only: str.splitlines() treats the \x1e marker itself as a line break
    for line in stdout.decode("utf-8", "replace").split("\n"):
        line = line.rstrip("\r")
        if not line.startswith(PROTO):
            continue
        try:
            msg = json.loads(line[len(PROTO):])
        except json.JSONDecodeError:
            continue
        if "import_error" in msg:
            res.import_error, res.import_trace = msg["import_error"], msg.get("trace")
        elif "start" in msg:
            started = msg["start"]
        elif "t" in msg:
            started = None
            res.cases[msg["t"]] = CaseOutcome(
                id=msg["t"], status="ok" if msg["ok"] else "error", output=msg.get("out"),
                error=msg.get("err"), trace=msg.get("trace"), ms=msg.get("ms"), stdout=msg.get("stdout", ""))
    for c in cases:
        if c["id"] not in res.cases:
            if res.import_error:
                res.cases[c["id"]] = CaseOutcome(id=c["id"], status="error", error=res.import_error)
            elif c["id"] == started or (timed_out and started is None):
                res.cases[c["id"]] = CaseOutcome(id=c["id"], status="timeout", error=f"Timed out after {timeout_s}s")
                started = "__done__"
            elif timed_out:
                res.cases[c["id"]] = CaseOutcome(id=c["id"], status="not_run", error="Not run: an earlier test timed out")
            else:
                res.cases[c["id"]] = CaseOutcome(id=c["id"], status="error", error="Process crashed (memory limit or fatal error)")
    return res
