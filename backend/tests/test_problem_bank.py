"""Every built-in problem is valid: its reference passes all of its tests, its fallback bug breaks a
public test, and the bank covers every difficulty from 1 to 10. (No database needed.)"""
from app import testrunner
from app.problem_bank import bank
from app.seed import seed_challenges


def test_every_reference_passes_its_tests():
    for ch in seed_challenges():
        run = testrunner.run(ch["reference_solution"], ch, "all")
        failed = [r["name"] for r in run["results"] if not r["passed"]]
        assert not failed, f"{ch['id']}: {failed}"
        assert any(t["visibility"] == "public" for t in ch["tests"]) and any(t["visibility"] == "hidden" for t in ch["tests"])
        assert 1 <= ch["difficulty"] <= 10


def test_bank_covers_one_to_ten():
    assert sorted(ch["difficulty"] for ch in bank()) == list(range(1, 11))
    assert len({ch["id"] for ch in seed_challenges()}) == 13


def test_fallback_bugs_break_a_public_test():
    for ch in bank():
        kb = ch["known_bug"]
        assert kb["find"] in ch["reference_solution"], ch["id"]
        mutant = ch["reference_solution"].replace(kb["find"], kb["replace"], 1)
        run = testrunner.run(mutant, ch, "public")
        assert run["public_passed"] < run["public_total"], ch["id"]
