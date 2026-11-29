"""Vector store abstraction.

`VectorStore` is the seam for swapping vector databases:

* SqlVectorStore: default. Embeddings live in `document_chunks.embedding` (float32 bytes)
  and similarity is computed with numpy. Works on SQLite and PostgreSQL; fine up to tens of
  thousands of chunks, which is the intended local/demo scale.
* PgVectorStore: PostgreSQL + pgvector (`VECTOR_STORE=pgvector`). Keeps native `vector`
  rows in `chunk_vectors` and does cosine search in SQL (`<=>`).
"""
from __future__ import annotations

from typing import Protocol, Sequence

import numpy as np
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import Chunk


class VectorStore(Protocol):
    def add(self, db: Session, chunks: Sequence[Chunk], vectors: np.ndarray, model: str) -> None: ...

    def search(self, db: Session, query: np.ndarray, model: str, user_id: str, collection_ids: list[str],
               document_ids: list[str] | None, top_k: int) -> list[tuple[str, float]]: ...

    def delete_documents(self, db: Session, document_ids: list[str]) -> None: ...


class SqlVectorStore:
    def add(self, db: Session, chunks: Sequence[Chunk], vectors: np.ndarray, model: str) -> None:
        for c, v in zip(chunks, vectors):
            c.embedding = np.asarray(v, dtype=np.float32).tobytes()
            c.embedding_model = model
            c.embedding_dim = int(v.shape[0])

    def search(self, db, query, model, user_id, collection_ids, document_ids, top_k):
        q = select(Chunk.id, Chunk.embedding).where(
            Chunk.user_id == user_id, Chunk.collection_id.in_(collection_ids),
            Chunk.embedding_model == model, Chunk.embedding.is_not(None))
        if document_ids:
            q = q.where(Chunk.document_id.in_(document_ids))
        rows = db.execute(q).all()
        if not rows:
            return []
        mat = np.stack([np.frombuffer(r[1], dtype=np.float32) for r in rows])
        if mat.shape[1] != query.shape[0]:
            return []
        sims = mat @ query.astype(np.float32)
        order = np.argsort(-sims)[:top_k]
        return [(rows[i][0], float(sims[i])) for i in order]

    def delete_documents(self, db, document_ids):  # embeddings are deleted with the chunk rows
        return None


class PgVectorStore:
    """PostgreSQL + pgvector. Requires the `vector` extension (CREATE EXTENSION is attempted)."""

    def __init__(self) -> None:
        self._ready = False

    def _ensure(self, db: Session) -> None:
        if self._ready:
            return
        db.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        db.execute(text("""CREATE TABLE IF NOT EXISTS chunk_vectors (
            chunk_id varchar(32) PRIMARY KEY, user_id varchar(32) NOT NULL, collection_id varchar(32) NOT NULL,
            document_id varchar(32) NOT NULL, model varchar(80) NOT NULL, embedding vector NOT NULL)"""))
        db.execute(text("CREATE INDEX IF NOT EXISTS ix_chunk_vectors_scope ON chunk_vectors (user_id, collection_id, model)"))
        db.commit()
        self._ready = True

    @staticmethod
    def _lit(v: np.ndarray) -> str:
        return "[" + ",".join(f"{float(x):.7f}" for x in v) + "]"

    def add(self, db, chunks, vectors, model):
        self._ensure(db)
        for c, v in zip(chunks, vectors):
            c.embedding_model, c.embedding_dim = model, int(v.shape[0])
            db.execute(text("""INSERT INTO chunk_vectors (chunk_id,user_id,collection_id,document_id,model,embedding)
                VALUES (:c,:u,:col,:d,:m,CAST(:e AS vector)) ON CONFLICT (chunk_id) DO UPDATE SET embedding=EXCLUDED.embedding"""),
                       {"c": c.id, "u": c.user_id, "col": c.collection_id, "d": c.document_id, "m": model, "e": self._lit(v)})

    def search(self, db, query, model, user_id, collection_ids, document_ids, top_k):
        self._ensure(db)
        sql = ("SELECT chunk_id, 1 - (embedding <=> CAST(:q AS vector)) AS sim FROM chunk_vectors "
               "WHERE user_id=:u AND model=:m AND collection_id = ANY(:cols)")
        params: dict = {"q": self._lit(query), "u": user_id, "m": model, "cols": list(collection_ids), "k": top_k}
        if document_ids:
            sql += " AND document_id = ANY(:docs)"
            params["docs"] = list(document_ids)
        sql += " ORDER BY embedding <=> CAST(:q AS vector) LIMIT :k"
        return [(r[0], float(r[1])) for r in db.execute(text(sql), params).all()]

    def delete_documents(self, db, document_ids):
        if document_ids:
            self._ensure(db)
            db.execute(text("DELETE FROM chunk_vectors WHERE document_id = ANY(:d)"), {"d": list(document_ids)})


_store: VectorStore | None = None


def get_vector_store() -> VectorStore:
    global _store
    if _store is None:
        s = get_settings()
        _store = PgVectorStore() if (s.vector_store == "pgvector" and s.database_url.startswith("postgres")) else SqlVectorStore()
    return _store


def reset_vector_store() -> None:
    global _store
    _store = None
