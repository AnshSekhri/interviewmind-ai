from __future__ import annotations

import os

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import current_user
from ..config import get_settings
from ..db import Chunk, Collection, Document, User, get_db, session_factory
from ..errors import AppError
from ..rag.ingest import create_document_row, index_document, process_uploaded_document
from ..rag.parsing import fetch_url, parse_text_note, validate_upload
from ..rag.retrieval import owned_collection_ids, retrieve
from ..rag.vectorstore import get_vector_store
from ..schemas import CollectionIn, NoteIn, RetrieveRequest, UrlIn

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


def _collection(db: Session, user: User, cid: str) -> Collection:
    c = db.get(Collection, cid)
    if c is None or c.user_id != user.id:
        raise AppError(404, "collection_not_found", "Collection not found.")
    return c


def _doc(db: Session, user: User, did: str) -> Document:
    d = db.get(Document, did)
    if d is None or d.user_id != user.id:
        raise AppError(404, "document_not_found", "Document not found.")
    return d


def collection_dict(db: Session, c: Collection) -> dict:
    docs = db.scalars(select(Document).where(Document.collection_id == c.id)).all()
    return {"id": c.id, "name": c.name, "description": c.description, "topic": c.topic, "is_sample": c.is_sample,
            "created_at": c.created_at.isoformat(), "document_count": len(docs),
            "chunk_count": sum(d.chunk_count for d in docs),
            "ready_documents": len([d for d in docs if d.processing_status == "ready"])}


def doc_dict(d: Document) -> dict:
    return {"id": d.id, "collection_id": d.collection_id, "filename": d.filename, "file_type": d.file_type, "source_type": d.source_type,
            "source_url": d.source_url, "status": d.processing_status, "error": d.error, "size_bytes": d.size_bytes,
            "page_count": d.page_count, "chunk_count": d.chunk_count, "embedding_model": d.embedding_model,
            "created_at": d.created_at.isoformat()}


@router.post("/collections", status_code=201)
def create_collection(body: CollectionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = Collection(user_id=user.id, name=body.name.strip(), description=body.description, topic=body.topic)
    db.add(c)
    db.commit()
    return collection_dict(db, c)


@router.get("/collections")
def list_collections(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Collection).where(Collection.user_id == user.id).order_by(Collection.created_at.desc())).all()
    return {"collections": [collection_dict(db, c) for c in rows]}


@router.delete("/collections/{cid}", status_code=204)
def delete_collection(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _collection(db, user, cid)
    get_vector_store().delete_documents(db, [d.id for d in c.documents])
    db.delete(c)
    db.commit()
    return Response(status_code=204)


async def _read_limited(file: UploadFile, max_bytes: int) -> bytes:
    buf = bytearray()
    while chunk := await file.read(1024 * 1024):
        buf.extend(chunk)
        if len(buf) > max_bytes:
            raise AppError(413, "file_too_large", f"File exceeds the {max_bytes // (1024 * 1024)} MB limit.")
    return bytes(buf)


def _process_task(doc_id: str, data: bytes, ext: str, chunk_size: int | None, overlap: int | None) -> None:
    db = session_factory()()
    try:
        process_uploaded_document(db, doc_id, data, ext, chunk_size, overlap)
    finally:
        db.close()


@router.post("/upload", status_code=202)
async def upload(background: BackgroundTasks, collection_id: str = Form(...), file: UploadFile = File(...),
                 chunk_size: int | None = Form(None), chunk_overlap: int | None = Form(None),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _collection(db, user, collection_id)
    if chunk_size is not None and not 200 <= chunk_size <= 4000:
        raise AppError(422, "bad_chunk_size", "chunk_size must be between 200 and 4000 characters.")
    if chunk_overlap is not None and not 0 <= chunk_overlap <= 1000:
        raise AppError(422, "bad_chunk_overlap", "chunk_overlap must be between 0 and 1000 characters.")
    max_bytes = get_settings().max_upload_mb * 1024 * 1024
    data = await _read_limited(file, max_bytes)
    ext = validate_upload(file.filename or "", data, max_bytes)
    safe_name = (file.filename or "upload").replace("\\", "/").rsplit("/", 1)[-1]
    doc = create_document_row(db, c, safe_name, ext, len(data))
    s = get_settings()
    if s.sync_ingest or os.environ.get("VERCEL"):  # serverless: finish before the function is frozen
        _process_task(doc.id, data, ext, chunk_size, chunk_overlap)
        db.refresh(doc)
    else:
        background.add_task(_process_task, doc.id, data, ext, chunk_size, chunk_overlap)
    return doc_dict(doc)


@router.post("/note", status_code=201)
def add_note(body: NoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _collection(db, user, body.collection_id)
    parsed = parse_text_note(body.title, body.text)
    doc = create_document_row(db, c, f"{body.title.strip()}.note", "note", len(body.text.encode()), source_type="note")
    try:
        index_document(db, doc, parsed)
        doc.processing_status = "ready"
    except Exception:
        db.rollback()
        doc = db.get(Document, doc.id)
        doc.processing_status, doc.error = "failed", "Could not index the note."
    db.commit()
    return doc_dict(doc)


@router.post("/url", status_code=201)
def add_url(body: UrlIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _collection(db, user, body.collection_id)
    title, parsed = fetch_url(body.url, get_settings().max_upload_mb * 1024 * 1024)
    doc = create_document_row(db, c, title[:290], "url", sum(len(s.text) for s in parsed.sections), source_type="url", source_url=body.url)
    try:
        index_document(db, doc, parsed)
        doc.processing_status = "ready"
    except Exception:
        db.rollback()
        doc = db.get(Document, doc.id)
        doc.processing_status, doc.error = "failed", "Could not index the page."
    db.commit()
    return doc_dict(doc)


@router.get("/documents")
def list_documents(collection_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = select(Document).where(Document.user_id == user.id).order_by(Document.created_at.desc())
    if collection_id:
        q = q.where(Document.collection_id == collection_id)
    return {"documents": [doc_dict(d) for d in db.scalars(q).all()]}


@router.get("/documents/{did}")
def get_document(did: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return doc_dict(_doc(db, user, did))


@router.delete("/documents/{did}", status_code=204)
def delete_document(did: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _doc(db, user, did)
    get_vector_store().delete_documents(db, [d.id])
    db.delete(d)
    db.commit()
    return Response(status_code=204)


@router.get("/documents/{did}/chunks")
def document_chunks(did: str, limit: int = 100, offset: int = 0, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _doc(db, user, did)
    total = db.scalar(select(func.count()).select_from(Chunk).where(Chunk.document_id == d.id)) or 0
    rows = db.scalars(select(Chunk).where(Chunk.document_id == d.id).order_by(Chunk.chunk_index)
                      .offset(max(0, offset)).limit(max(1, min(limit, 200)))).all()
    return {"total": total, "chunks": [{"id": c.id, "index": c.chunk_index, "text": c.chunk_text, "metadata": c.metadata_json,
                                        "embedding_model": c.embedding_model} for c in rows]}


@router.post("/retrieve")
def retrieve_endpoint(body: RetrieveRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    owned_collection_ids(db, user.id, body.collection_ids)
    hits = retrieve(db, user.id, body.query, body.collection_ids, body.top_k, body.threshold, body.mode, body.document_ids or None)
    return {"query": body.query, "mode": body.mode, "count": len(hits),
            "results": [{**h.to_ref(snippet_len=100000).model_dump(), "text": h.text, "semantic": h.semantic, "keyword": h.keyword,
                         "suspicious": h.suspicious} for h in hits]}
