"""Embedding abstraction.

* GeminiEmbedder: semantic embeddings via the Gemini API (needs GEMINI_API_KEY).
* HashEmbedder: offline, deterministic *lexical* hashing embedding (unigram+bigram
  feature hashing, L2-normalised). It is NOT a neural semantic model; it lets the whole
  RAG pipeline run without any key. Chunks remember which model embedded them, and
  retrieval never mixes vector spaces.
"""
from __future__ import annotations

import hashlib
import re
from typing import Protocol

import httpx
import numpy as np

from ..config import get_settings

STOP = set("a an the and or of to in on for with is are was were be been being it its this that these those as at by from "
           "into than then so such can could should would will may might do does did has have had not no but if else "
           "which who whom what when where why how also more most other some any each both all you your we our they "
           "their there here about over under between within without per via".split())
_WORD = re.compile(r"[a-z0-9][a-z0-9_+#.\-]*[a-z0-9]|[a-z0-9]")


def tokenize(text: str) -> list[str]:
    return [t for t in _WORD.findall(text.lower()) if t not in STOP]


def stem(tok: str) -> str:
    for suf in ("ingly", "edly", "ations", "ation", "ings", "ing", "ies", "ed", "es", "s"):
        if tok.endswith(suf) and len(tok) - len(suf) >= 3:
            return tok[: -len(suf)] + ("y" if suf == "ies" else "")
    return tok


def norm_tokens(text: str) -> list[str]:
    return [stem(t) for t in tokenize(text)]


class Embedder(Protocol):
    name: str
    dim: int

    def embed_documents(self, texts: list[str]) -> np.ndarray: ...
    def embed_query(self, text: str) -> np.ndarray: ...


def _l2(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=-1, keepdims=True)
    n[n == 0] = 1.0
    return m / n


class HashEmbedder:
    name = "local-hash-512"
    dim = 512

    def _vec(self, text: str) -> np.ndarray:
        v = np.zeros(self.dim, dtype=np.float32)
        toks = norm_tokens(text)
        feats = toks + [f"{a}_{b}" for a, b in zip(toks, toks[1:])]
        counts: dict[str, int] = {}
        for f in feats:
            counts[f] = counts.get(f, 0) + 1
        for f, c in counts.items():
            h = int.from_bytes(hashlib.md5(f.encode()).digest()[:8], "little")
            v[h % self.dim] += (1.0 + np.log(c)) * (1.0 if (h >> 63) & 1 else -1.0) * (1.4 if "_" in f else 1.0)
        return v

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return _l2(np.stack([self._vec(t) for t in texts]))

    def embed_query(self, text: str) -> np.ndarray:
        return self.embed_documents([text])[0]


class GeminiEmbedder:
    dim = 768

    def __init__(self, api_key: str, model: str):
        self.api_key, self.model = api_key, model
        self.name = f"gemini:{model}:{self.dim}"

    def _batch(self, texts: list[str], task: str) -> np.ndarray:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:batchEmbedContents"
        out: list[list[float]] = []
        for i in range(0, len(texts), 50):
            part = texts[i:i + 50]
            body = {"requests": [{"model": f"models/{self.model}", "content": {"parts": [{"text": t[:8000]}]},
                                  "taskType": task, "outputDimensionality": self.dim} for t in part]}
            r = httpx.post(url, json=body, headers={"x-goog-api-key": self.api_key}, timeout=60)
            r.raise_for_status()
            out.extend(e["values"] for e in r.json()["embeddings"])
        return _l2(np.asarray(out, dtype=np.float32))

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        return self._batch(texts, "RETRIEVAL_DOCUMENT")

    def embed_query(self, text: str) -> np.ndarray:
        return self._batch([text], "RETRIEVAL_QUERY")[0]


class ResilientEmbedder:
    """Gemini first; on any API failure fall back to the local hash embedder (recorded per chunk)."""

    def __init__(self, primary: Embedder, fallback: Embedder):
        self.primary, self.fallback = primary, fallback
        self.name, self.dim = primary.name, primary.dim

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        try:
            return self.primary.embed_documents(texts)
        except Exception:
            self.name, self.dim = self.fallback.name, self.fallback.dim
            return self.fallback.embed_documents(texts)

    def embed_query(self, text: str) -> np.ndarray:
        return self.embed_documents([text])[0]


def get_embedder() -> Embedder:
    s = get_settings()
    if s.ai_is_live:
        return ResilientEmbedder(GeminiEmbedder(s.gemini_api_key, s.gemini_embed_model), HashEmbedder())
    return HashEmbedder()


def embedder_by_name(name: str) -> Embedder | None:
    """Embedder able to embed queries in the vector space identified by `name`."""
    if name == HashEmbedder.name:
        return HashEmbedder()
    s = get_settings()
    if name.startswith("gemini:") and s.ai_is_live:
        return GeminiEmbedder(s.gemini_api_key, s.gemini_embed_model)
    return None
