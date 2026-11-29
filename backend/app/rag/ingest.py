"""Ingestion pipeline: validate -> extract -> normalise -> chunk -> metadata -> embed -> store."""
from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from ..ai.embeddings import get_embedder
from ..config import get_settings
from ..db import Chunk, Collection, Document, new_id
from .chunking import chunk_document
from .parsing import ParsedDocument, parse_bytes
from .vectorstore import get_vector_store

log = logging.getLogger("interviewmind.rag")


def index_document(db: Session, doc: Document, parsed: ParsedDocument, chunk_size: int | None = None,
                   overlap: int | None = None) -> int:
    """Chunk + embed + store an already-parsed document. Returns chunk count."""
    s = get_settings()
    specs = chunk_document(parsed, chunk_size or s.chunk_size, s.chunk_overlap if overlap is None else overlap)
    if not specs:
        raise ValueError("document produced no chunks")
    chunks: list[Chunk] = []
    for sp in specs:
        cid = new_id()
        loc = f"{doc.filename} › {sp.heading}" + (f" (p.{sp.page})" if sp.page else "")
        chunks.append(Chunk(
            id=cid, document_id=doc.id, collection_id=doc.collection_id, user_id=doc.user_id,
            chunk_index=sp.index, chunk_text=sp.text,
            metadata_json={"document_id": doc.id, "document_name": doc.filename, "page": sp.page,
                           "section": sp.heading, "chunk_id": cid, "chunk_index": sp.index,
                           "location": loc, "char_count": len(sp.text), **sp.metadata}))
    embedder = get_embedder()
    vectors = embedder.embed_documents([c.chunk_text for c in chunks])
    model = embedder.name  # ResilientEmbedder updates its name if it fell back
    db.add_all(chunks)
    get_vector_store().add(db, chunks, vectors, model)
    doc.chunk_count = len(chunks)
    doc.embedding_model = model
    doc.page_count = parsed.page_count
    return len(chunks)


def process_uploaded_document(db: Session, doc_id: str, data: bytes, ext: str,
                              chunk_size: int | None = None, overlap: int | None = None) -> None:
    """Background task: runs the full pipeline and records status/error on the document."""
    doc = db.get(Document, doc_id)
    if doc is None:
        return
    try:
        doc.processing_status = "processing"
        db.commit()
        parsed = parse_bytes(doc.filename, data, ext)
        index_document(db, doc, parsed, chunk_size, overlap)
        doc.processing_status, doc.error = "ready", None
    except Exception as e:  # record a safe message; details stay in server logs
        db.rollback()
        doc = db.get(Document, doc_id)
        if doc is not None:
            doc.processing_status = "failed"
            doc.error = getattr(e, "message", None) or "Document processing failed."
            log.warning("ingest failed for %s: %s", doc_id, type(e).__name__)
    db.commit()


def create_document_row(db: Session, collection: Collection, filename: str, file_type: str, size: int,
                        source_type: str = "file", source_url: str | None = None) -> Document:
    doc = Document(collection_id=collection.id, user_id=collection.user_id, filename=filename[:300], file_type=file_type,
                   source_type=source_type, source_url=source_url, size_bytes=size, processing_status="queued")
    db.add(doc)
    db.commit()
    return doc
