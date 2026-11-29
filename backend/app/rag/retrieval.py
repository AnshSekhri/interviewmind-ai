"""Semantic, keyword (BM25) and hybrid retrieval with metadata filtering and thresholds."""
from __future__ import annotations

import math
from collections import Counter
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai.embeddings import embedder_by_name, get_embedder, norm_tokens
from ..config import get_settings
from ..db import Chunk, Collection
from ..errors import AppError
from ..schemas import SourceRef
from .vectorstore import get_vector_store

SEM_WEIGHT = 0.65


@dataclass
class Retrieved:
    chunk_id: str
    document_id: str
    document_name: str
    text: str
    page: int | None
    section: str
    location: str
    score: float
    semantic: float
    keyword: float
    suspicious: bool

    def to_ref(self, snippet_len: int = 320) -> SourceRef:
        return SourceRef(document_id=self.document_id, document_name=self.document_name, page=self.page,
                         section=self.section, chunk_id=self.chunk_id, location=self.location,
                         snippet=self.text[:snippet_len], score=round(self.score, 4))


def owned_collection_ids(db: Session, user_id: str, ids: list[str]) -> list[str]:
    """Return ids that exist and belong to the user; raise 404 if any is not owned."""
    if not ids:
        return []
    found = set(db.scalars(select(Collection.id).where(Collection.user_id == user_id, Collection.id.in_(ids))).all())
    missing = [i for i in ids if i not in found]
    if missing:
        raise AppError(404, "collection_not_found", "One or more knowledge collections were not found.")
    return list(ids)


def _bm25(query_tokens: list[str], docs: list[list[str]], k1: float = 1.4, b: float = 0.75) -> list[float]:
    n = len(docs)
    if n == 0 or not query_tokens:
        return [0.0] * n
    avg = sum(len(d) for d in docs) / n or 1.0
    df: Counter = Counter()
    for d in docs:
        df.update(set(d))
    scores = []
    for d in docs:
        tf, s = Counter(d), 0.0
        for t in set(query_tokens):
            if t not in tf:
                continue
            idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * tf[t] * (k1 + 1) / (tf[t] + k1 * (1 - b + b * len(d) / avg))
        scores.append(s)
    return scores


def retrieve(db: Session, user_id: str, query: str, collection_ids: list[str], top_k: int = 5,
             threshold: float | None = None, mode: str = "hybrid", document_ids: list[str] | None = None) -> list[Retrieved]:
    """Retrieve the most relevant chunks. All scores are in [0, 1]."""
    collection_ids = owned_collection_ids(db, user_id, collection_ids)
    threshold = get_settings().similarity_threshold if threshold is None else threshold

    q = select(Chunk.id, Chunk.document_id, Chunk.chunk_text, Chunk.metadata_json, Chunk.embedding_model).where(
        Chunk.user_id == user_id, Chunk.collection_id.in_(collection_ids))
    if document_ids:
        q = q.where(Chunk.document_id.in_(document_ids))
    rows = db.execute(q).all()
    if not rows:
        return []

    # keyword scores (BM25 over all candidate chunks), normalised to [0,1]
    kw: dict[str, float] = {}
    if mode in ("keyword", "hybrid"):
        qt = norm_tokens(query)
        raw = _bm25(qt, [norm_tokens(r[2]) for r in rows])
        mx = max(raw) or 1.0
        kw = {r[0]: s / mx for r, s in zip(rows, raw)}

    # semantic scores, one pass per embedding model present in the candidate set
    sem: dict[str, float] = {}
    if mode in ("semantic", "hybrid"):
        store = get_vector_store()
        models = {r[4] for r in rows if r[4]}
        for model in models:
            emb = embedder_by_name(model) or (get_embedder() if get_embedder().name == model else None)
            if emb is None:
                continue  # cannot embed a query into this space (e.g. key removed): keyword covers it
            qv = emb.embed_query(query)
            for cid, s in store.search(db, qv, model, user_id, collection_ids, document_ids, top_k=max(top_k * 4, 20)):
                sem[cid] = max(0.0, min(1.0, s))

    results: list[Retrieved] = []
    for cid, did, text, meta, _model in rows:
        s, k = sem.get(cid, 0.0), kw.get(cid, 0.0)
        if mode == "semantic":
            score = s
        elif mode == "keyword":
            score = k
        else:
            score = SEM_WEIGHT * s + (1 - SEM_WEIGHT) * k
        if score <= 0 or score < threshold:
            continue
        meta = meta or {}
        results.append(Retrieved(cid, did, meta.get("document_name", ""), text, meta.get("page"), meta.get("section", ""),
                                 meta.get("location", ""), round(score, 4), round(s, 4), round(k, 4),
                                 bool(meta.get("suspicious"))))
    results.sort(key=lambda r: r.score, reverse=True)
    return results[:top_k]
