"""Heading-aware, paragraph-aware chunking with configurable size/overlap.

Rules:
* Chunks never cross a section (heading) boundary, so a chunk's `section` metadata is exact.
* Paragraphs are kept whole; fenced code blocks are atomic unless they exceed the size.
* Oversized paragraphs are split on sentence boundaries, then on words as a last resort.
* Overlap is built from whole trailing sentences/paragraphs of the previous chunk
  (never cutting mid-sentence) and only within the same section.
* Tiny trailing chunks are merged into the previous chunk.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .parsing import ParsedDocument, looks_like_injection

_SENT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")


@dataclass
class ChunkSpec:
    text: str
    heading: str
    page: int | None
    index: int
    metadata: dict = field(default_factory=dict)


def _paragraphs(text: str) -> list[str]:
    """Split into paragraphs, keeping ``` fenced code blocks intact."""
    out, buf, in_code = [], [], False
    for line in text.split("\n"):
        if line.strip().startswith("```"):
            in_code = not in_code
            buf.append(line)
            continue
        if not in_code and line.strip() == "":
            if buf:
                out.append("\n".join(buf).strip())
                buf = []
        else:
            buf.append(line)
    if buf:
        out.append("\n".join(buf).strip())
    return [p for p in out if p]


def _split_long(par: str, size: int) -> list[str]:
    """Oversized paragraph -> sentence units (each <= size); small paragraphs stay whole."""
    if len(par) <= size:
        return [par]
    units: list[str] = []
    for sent in _SENT.split(par):
        if len(sent) <= size:
            units.append(sent)
            continue
        cur = ""  # one monstrous sentence: fall back to word windows
        for w in sent.split():
            if len(cur) + len(w) + 1 > size and cur:
                units.append(cur)
                cur = w
            else:
                cur = f"{cur} {w}".strip()
        if cur:
            units.append(cur)
    return units


def _overlap_tail(units: list[tuple[str, bool]], overlap: int) -> list[tuple[str, bool]]:
    """Trailing whole units whose combined length <= overlap."""
    tail, total = [], 0
    for u in reversed(units):
        if total + len(u[0]) > overlap:
            break
        tail.insert(0, u)
        total += len(u[0])
    return tail


def _join(units: list[tuple[str, bool]]) -> str:
    out = ""
    for i, (t, new_par) in enumerate(units):
        out += t if i == 0 else (("\n\n" if new_par else " ") + t)
    return out.strip()


def chunk_document(doc: ParsedDocument, size: int = 900, overlap: int = 120) -> list[ChunkSpec]:
    if size < 200:
        raise ValueError("chunk size must be >= 200 characters")
    overlap = max(0, min(overlap, size // 2))
    specs: list[ChunkSpec] = []
    for sec in doc.sections:
        units: list[tuple[str, bool]] = []  # (text, starts a new paragraph)
        for par in _paragraphs(sec.text):
            for i, part in enumerate(_split_long(par, size)):
                units.append((part, i == 0))
        sec_chunks: list[list[tuple[str, bool]]] = []
        cur: list[tuple[str, bool]] = []
        for u in units:
            if cur and len(_join(cur + [u])) > size:
                sec_chunks.append(cur)
                cur = _overlap_tail(cur, overlap)
                while cur and len(_join(cur + [u])) > size:  # overlap must never push a chunk past `size`
                    cur = cur[1:]
            cur.append(u)
        if cur:
            sec_chunks.append(cur)
        # merge a tiny trailing chunk (mostly overlap remainder) into its predecessor
        if len(sec_chunks) > 1 and len(_join(sec_chunks[-1])) < size * 0.15:
            last = sec_chunks.pop()
            for u in last:
                if u not in sec_chunks[-1]:
                    sec_chunks[-1].append(u)
        for parts in sec_chunks:
            text = _join(parts)
            if len(text) < 20:
                continue
            specs.append(ChunkSpec(text=text, heading=sec.heading, page=sec.page, index=len(specs),
                                   metadata={"suspicious": looks_like_injection(text)}))
    return specs
