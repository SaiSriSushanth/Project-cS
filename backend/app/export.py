"""Excel scorecard export with token analytics (openpyxl, native Excel charts)."""
from __future__ import annotations

import io
from datetime import datetime
from typing import TYPE_CHECKING

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference, ScatterChart, Series
from openpyxl.formatting.rule import ColorScaleRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

if TYPE_CHECKING:
    from .service import Service

INK = "14213D"
HEAD_FILL = PatternFill("solid", fgColor="FF7A3D")
HEAD_FONT = Font(bold=True, color=INK)
THIN = Side(style="thin", color="C9D1E0")
COMPONENTS = [("prompt_quality", "Prompt Quality", 40), ("prompt_improvement", "Prompt Improvement", 10),
              ("test_cases", "Test Cases", 30), ("debug", "Debug Test Cases", 20)]


def _header(ws, row: int, values: list[str]) -> None:
    for i, v in enumerate(values, 1):
        c = ws.cell(row=row, column=i, value=v)
        c.fill, c.font = HEAD_FILL, HEAD_FONT
        c.alignment = Alignment(vertical="center", wrap_text=True)
        c.border = Border(bottom=THIN)
    ws.row_dimensions[row].height = 30
    ws.freeze_panes = ws.cell(row=row + 1, column=1)


def _widths(ws, widths: list[int]) -> None:
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w


def _dt(ts: float | None) -> str:
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M") if ts else ""


def build(service: "Service", session_ids: list[str] | None = None) -> bytes:
    cards = [c for c in service.scorecards() if c["total"] is not None and (not session_ids or c["id"] in session_ids)]
    cards.sort(key=lambda c: -c["total"])
    wb = Workbook()

    # ---------------------------------------------------------------- Summary
    ws = wb.active
    ws.title = "Summary"
    ws["A1"] = "CodeSavant scorecards"
    ws["A1"].font = Font(bold=True, size=16, color=INK)
    ws["A2"] = f"Exported {datetime.now():%Y-%m-%d %H:%M}. Scores out of 100; token figures are prompt + output tokens."
    cols = ["Rank", "Candidate", "Profile", "Challenge", "Status", "Total /100"] + [f"{l} /{m}" for _, l, m in COMPONENTS] + \
           ["Tokens used", "Budget", "Budget used %", "Naive tokens", "Tokens saved", "Saved %", "AI requests", "Cost (USD)",
            "Points per 1k tokens", "Duration (min)", "Integrity flags", "High-severity flags", "Session id"]
    _header(ws, 4, cols)
    for i, c in enumerate(cards, 1):
        t = c["tokens"]
        row = [i, c["candidate_name"], c["persona"] or "", c["challenge_id"], c["status"], c["total"]] + \
              [c["components"].get(k, 0) for k, _, _ in COMPONENTS] + \
              [t["used"], t["budget"], t["used"] / t["budget"] if t["budget"] else 0, t["naive"], t["saved"],
               t["saved"] / t["naive"] if t["naive"] else 0, t["requests"], t["cost_usd"],
               (c["efficiency"] or {}).get("points_per_1k"), c["duration_min"], c["integrity"]["count"], c["integrity"]["high"], c["id"]]
        ws.append(row)
        r = ws.max_row
        ws.cell(r, 13).number_format = "0%"
        ws.cell(r, 16).number_format = "0%"
        ws.cell(r, 18).number_format = "$0.0000"
    last = ws.max_row
    _widths(ws, [6, 18, 18, 17, 11, 10, 12, 12, 10, 11, 11, 9, 10, 11, 11, 9, 9, 10, 11, 10, 9, 10, 14])
    if cards:
        ws.conditional_formatting.add(f"F5:F{last}", ColorScaleRule(start_type="num", start_value=0, start_color="FFD6DD",
                                                                     mid_type="num", mid_value=60, mid_color="FFF1B8",
                                                                     end_type="num", end_value=100, end_color="BFF3DC"))
        bar = BarChart()
        bar.type, bar.grouping, bar.overlap = "bar", "stacked", 100
        bar.title, bar.y_axis.title = "Score breakdown", "Points"
        bar.add_data(Reference(ws, min_col=7, max_col=10, min_row=4, max_row=last), titles_from_data=True)
        bar.set_categories(Reference(ws, min_col=2, min_row=5, max_row=last))
        bar.height, bar.width = 8, 16
        ws.add_chart(bar, f"B{last + 3}")

        sc = ScatterChart()
        sc.title, sc.style = "Correctness vs AI usage", 13
        sc.x_axis.title, sc.y_axis.title = "Tokens used", "Total score"
        for r in range(5, last + 1):
            s = Series(Reference(ws, min_col=6, min_row=r), Reference(ws, min_col=11, min_row=r), title=ws.cell(r, 2).value)
            s.marker.symbol, s.marker.size, s.graphicalProperties.line.noFill = "circle", 9, True
            sc.series.append(s)
        sc.height, sc.width = 8, 16
        ws.add_chart(sc, f"L{last + 3}")

    # ---------------------------------------------------------------- Score explanations
    ws2 = wb.create_sheet("Score explanations")
    _header(ws2, 1, ["Candidate", "Component", "Points", "Max", "Reason", "Detail", "Detail points", "Detail max", "Note", "Evidence", "Reviewer override"])
    for c in cards:
        sc_ = service.score(c["id"])
        for comp in sc_["components"]:
            ov = comp.get("override")
            ov_txt = f"{ov['points']} by {ov['reviewer']}: {ov['reason']}" if ov else ""
            if not comp["details"]:
                ws2.append([c["candidate_name"], comp["label"], comp["points"], comp["max"], comp["reason"], "", "", "", "", "", ov_txt])
            for d in comp["details"]:
                ws2.append([c["candidate_name"], comp["label"], comp["points"], comp["max"], comp["reason"], d["label"],
                            d["points"], d["max"], d["note"], ", ".join(d["evidence"]), ov_txt])
    _widths(ws2, [18, 20, 8, 6, 60, 26, 9, 9, 50, 34, 40])
    for row in ws2.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")

    # ---------------------------------------------------------------- Prompt history
    ws3 = wb.create_sheet("Prompt history")
    _header(ws3, 1, ["Candidate", "#", "Phase", "Kind", "Quality", "Spec", "Constraints", "Grounding", "Economy", "Verification",
                     "Points lost", "Marking notes", "Prompt"])
    for c in cards:
        for m in service.score(c["id"])["prompt_marks"]:
            d = m["dims"]
            ws3.append([c["candidate_name"], m["n"], m["phase"], m["kind"], m["quality"], d["specification"], d["constraints"],
                        d["grounding"], d["economy"], d["verification"], m["lost"], "; ".join(m["notes"]), m["text"][:2000]])
            for col in range(5, 11):
                ws3.cell(ws3.max_row, col).number_format = "0%"
    _widths(ws3, [18, 4, 8, 8, 9, 8, 11, 10, 9, 11, 10, 50, 80])
    for row in ws3.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(wrap_text=True, vertical="top")

    # ---------------------------------------------------------------- Token ledger
    ws4 = wb.create_sheet("Token ledger")
    _header(ws4, 1, ["Candidate", "Time", "Purpose", "Model", "Naive prompt tokens", "Sent prompt tokens", "Cached", "Output",
                     "Saved", "Cost (USD)", "System", "Challenge", "History", "Code", "Feedback", "Request", "Techniques"])
    for c in cards:
        for r in service.review(c["id"])["ledger"]:
            L = r["layers"]
            ws4.append([c["candidate_name"], _dt(r["ts"]), r["purpose"], r["model"], r["naive_tokens"], r["sent_tokens"],
                        r["cached_tokens"], r["output_tokens"], r["naive_tokens"] - r["sent_tokens"], r["cost_usd"],
                        L.get("system"), L.get("challenge"), L.get("history"), L.get("code"), L.get("feedback"), L.get("request"),
                        "; ".join(L.get("techniques", []))])
            ws4.cell(ws4.max_row, 10).number_format = "$0.000000"
    _widths(ws4, [18, 17, 8, 14, 11, 11, 8, 8, 8, 11, 8, 10, 8, 8, 9, 8, 70])

    # ---------------------------------------------------------------- Final tests
    ws5 = wb.create_sheet("Final tests")
    _header(ws5, 1, ["Candidate", "Test", "Name", "Visibility", "Result", "Message"])
    for c in cards:
        runs = [r for r in service.review(c["id"])["runs"] if r["scope"] == "all"]
        if runs:
            for t in runs[-1]["results"]["results"]:
                ws5.append([c["candidate_name"], t["id"], t["name"], t["visibility"], "pass" if t["passed"] else t["status"],
                            t["message"].splitlines()[0][:200]])
                ws5.cell(ws5.max_row, 5).font = Font(color="15803D" if t["passed"] else "C81D3A", bold=True)
    _widths(ws5, [18, 6, 30, 10, 9, 70])

    # ---------------------------------------------------------------- Integrity
    ws6 = wb.create_sheet("Integrity")
    _header(ws6, 1, ["Candidate", "Time", "Type", "Severity", "Detail"])
    for c in cards:
        for f in service.review(c["id"])["integrity"]:
            ws6.append([c["candidate_name"], _dt(f["ts"]), f["type"], f["severity"], f["detail"]])
    _widths(ws6, [18, 17, 18, 9, 80])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
