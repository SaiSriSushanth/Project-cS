"""Token counting with tiktoken (o200k_base = gpt-4o family). Falls back to a
chars/4 estimate if the encoding cannot be loaded (e.g. offline first run)."""
from __future__ import annotations

from functools import lru_cache

_enc = None
_fallback = False


def _encoding():
    global _enc, _fallback
    if _enc is None and not _fallback:
        try:
            import tiktoken

            _enc = tiktoken.get_encoding("o200k_base")
        except Exception:
            _fallback = True
    return _enc


@lru_cache(maxsize=4096)
def count(text: str) -> int:
    if not text:
        return 0
    enc = _encoding()
    if enc is None:
        return max(1, len(text) // 4)
    return len(enc.encode(text, disallowed_special=()))


def count_messages(messages: list[dict]) -> int:
    # OpenAI chat format overhead: ~3 tokens per message + 3 for the reply primer
    return sum(count(m["content"]) + 3 for m in messages) + 3


def is_estimate() -> bool:
    _encoding()
    return _fallback
