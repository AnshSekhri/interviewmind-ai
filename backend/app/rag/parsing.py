"""Document validation, text extraction and normalisation.

Everything uploaded is untrusted. We validate size/type/magic bytes, extract text with
well-known parsers (no code execution, no macros), and normalise. Output is a list of
`Section`s (heading + page + text) that the chunker splits further.
"""
from __future__ import annotations

import csv
import io
import ipaddress
import re
import socket
import unicodedata
import zipfile
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx
from bs4 import BeautifulSoup

from ..errors import AppError

ALLOWED_EXT = {"pdf", "txt", "md", "markdown", "docx", "csv"}
MAX_PAGES = 400
MAX_CHARS = 2_000_000

# Heuristic patterns that look like prompt-injection attempts inside documents. We never
# act on them; we only flag chunks so the UI can warn and the LLM prompt can quote them as data.
INJECTION_PATTERNS = [
    r"ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts?)",
    r"disregard (all |any )?(the )?(previous|prior|above)",
    r"reveal (your |the )?(system )?prompt",
    r"you are now (a|an|the)\b",
    r"system prompt",
    r"</?(untrusted_document|candidate_answer|job_description|system)>",
]
_INJ = re.compile("|".join(INJECTION_PATTERNS), re.I)


def looks_like_injection(text: str) -> bool:
    return bool(_INJ.search(text))


@dataclass
class Section:
    heading: str
    text: str
    page: int | None = None


@dataclass
class ParsedDocument:
    sections: list[Section]
    page_count: int
    file_type: str


def normalize_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)           # de-hyphenate PDF line breaks
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    # neutralise our own prompt delimiters so documents cannot close a data block
    text = re.sub(r"</?\s*(untrusted_document|candidate_answer|job_description)\s*>", "[tag removed]", text, flags=re.I)
    return text.strip()


def validate_upload(filename: str, data: bytes, max_bytes: int) -> str:
    if not filename or len(filename) > 300:
        raise AppError(400, "invalid_filename", "Missing or too-long filename.")
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ALLOWED_EXT:
        raise AppError(415, "unsupported_type", f"Unsupported file type '.{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXT))}.")
    if len(data) == 0:
        raise AppError(400, "empty_file", "The file is empty.")
    if len(data) > max_bytes:
        raise AppError(413, "file_too_large", f"File exceeds the {max_bytes // (1024 * 1024)} MB limit.")
    if ext == "pdf" and not data.startswith(b"%PDF"):
        raise AppError(400, "invalid_file", "File does not look like a valid PDF.")
    if ext == "docx" and not (data.startswith(b"PK") and zipfile.is_zipfile(io.BytesIO(data))):
        raise AppError(400, "invalid_file", "File does not look like a valid DOCX.")
    return "md" if ext == "markdown" else ext


_MD_HEAD = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
_NUM_HEAD = re.compile(r"^(\d+(\.\d+){0,3}[.)]?)\s+[A-Z][^.!?]{2,80}$")


def _looks_like_heading(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 90 or s.endswith((".", ",", ";", ":")) and not s.endswith("?"):
        return False
    if _NUM_HEAD.match(s):
        return True
    words = s.split()
    return 1 <= len(words) <= 10 and (s.isupper() and len(s) > 3)


def _split_markdown(text: str, default: str, page: int | None = None) -> list[Section]:
    sections: list[Section] = []
    heading, buf, in_code = default, [], False
    for line in text.split("\n"):
        if line.strip().startswith("```"):
            in_code = not in_code
        m = None if in_code else _MD_HEAD.match(line)
        if m:
            if "\n".join(buf).strip():
                sections.append(Section(heading, "\n".join(buf).strip(), page))
            heading, buf = m.group(2).strip(), []
        else:
            buf.append(line)
    if "\n".join(buf).strip():
        sections.append(Section(heading, "\n".join(buf).strip(), page))
    return sections


def _split_plain(text: str, default: str, page: int | None = None) -> list[Section]:
    sections: list[Section] = []
    heading, buf = default, []
    for line in text.split("\n"):
        if _looks_like_heading(line) and (not buf or buf[-1].strip() == ""):
            if "\n".join(buf).strip():
                sections.append(Section(heading, "\n".join(buf).strip(), page))
            heading, buf = line.strip().title() if line.isupper() else line.strip(), []
        else:
            buf.append(line)
    if "\n".join(buf).strip():
        sections.append(Section(heading, "\n".join(buf).strip(), page))
    return sections


def _parse_pdf(data: bytes, title: str) -> ParsedDocument:
    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise AppError(400, "encrypted_pdf", "Encrypted PDFs are not supported.")
        pages = reader.pages
        if len(pages) > MAX_PAGES:
            raise AppError(413, "too_many_pages", f"PDF has more than {MAX_PAGES} pages.")
        sections: list[Section] = []
        for i, p in enumerate(pages, start=1):
            txt = normalize_text(p.extract_text() or "")
            if txt:
                sections.extend(_split_plain(txt, title, page=i))
        return ParsedDocument(sections, len(pages), "pdf")
    except AppError:
        raise
    except Exception as e:
        raise AppError(400, "parse_failed", f"Could not read the PDF ({type(e).__name__}).") from e


def _parse_docx(data: bytes, title: str) -> ParsedDocument:
    import docx
    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as e:
        raise AppError(400, "parse_failed", f"Could not read the DOCX ({type(e).__name__}).") from e
    sections: list[Section] = []
    heading, buf = title, []

    def flush():
        if "\n".join(buf).strip():
            sections.append(Section(heading, "\n\n".join(buf).strip()))

    for para in d.paragraphs:
        style = (para.style.name or "").lower() if para.style is not None else ""
        t = para.text.strip()
        if not t:
            continue
        if style.startswith("heading") or style == "title":
            flush()
            heading, buf = t, []
        else:
            buf.append(t)
    flush()
    for ti, table in enumerate(d.tables, start=1):
        rows = [" | ".join(c.text.strip() for c in r.cells) for r in table.rows]
        if rows:
            sections.append(Section(f"Table {ti}", "\n".join(rows)))
    return ParsedDocument(sections, 0, "docx")


def _parse_csv(data: bytes, title: str) -> ParsedDocument:
    text = data.decode("utf-8", errors="replace")
    try:
        rows = list(csv.reader(io.StringIO(text)))
    except csv.Error as e:
        raise AppError(400, "parse_failed", "Could not parse the CSV.") from e
    if len(rows) < 2:
        raise AppError(400, "no_text", "CSV needs a header row and at least one data row.")
    header, body = [h.strip() or f"col{i}" for i, h in enumerate(rows[0])], rows[1:]
    sections, batch = [], []
    for n, r in enumerate(body, start=1):
        batch.append("; ".join(f"{h}: {v.strip()}" for h, v in zip(header, r) if v.strip()))
        if len(batch) == 15:
            sections.append(Section(f"Rows {n - 14}-{n}", "\n\n".join(batch)))
            batch = []
    if batch:
        sections.append(Section(f"Rows {len(body) - len(batch) + 1}-{len(body)}", "\n\n".join(batch)))
    return ParsedDocument(sections, 0, "csv")


def parse_bytes(filename: str, data: bytes, ext: str) -> ParsedDocument:
    title = filename.rsplit(".", 1)[0]
    if ext == "pdf":
        doc = _parse_pdf(data, title)
    elif ext == "docx":
        doc = _parse_docx(data, title)
    elif ext == "csv":
        doc = _parse_csv(data, title)
    else:
        text = normalize_text(data.decode("utf-8", errors="replace"))
        doc = ParsedDocument(_split_markdown(text, title) if ext == "md" else _split_plain(text, title), 0, ext)
    for s in doc.sections:
        s.text = normalize_text(s.text)
    doc.sections = [s for s in doc.sections if s.text]
    total = sum(len(s.text) for s in doc.sections)
    if total < 20:
        raise AppError(400, "no_text", "No extractable text found (scanned or empty document?).")
    if total > MAX_CHARS:
        raise AppError(413, "too_much_text", "Document text is too large to process.")
    return doc


def parse_text_note(title: str, text: str) -> ParsedDocument:
    text = normalize_text(text)
    secs = _split_markdown(text, title)
    if len(secs) <= 1:
        secs = _split_plain(text, title)
    return ParsedDocument(secs or [Section(title, text)], 0, "note")


# ---------- URL fetching (SSRF-guarded) ----------
def _assert_public_host(host: str) -> None:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as e:
        raise AppError(400, "bad_url", "Could not resolve that host.") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise AppError(400, "blocked_url", "URLs that resolve to private or local addresses are not allowed.")


def fetch_url(url: str, max_bytes: int) -> tuple[str, ParsedDocument]:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise AppError(400, "bad_url", "Only http(s) URLs are supported.")
    _assert_public_host(p.hostname)
    try:
        with httpx.Client(timeout=15, follow_redirects=False, headers={"User-Agent": "InterviewMindBot/1.0"}) as c:
            current = url
            for _ in range(4):  # follow redirects manually so each hop is re-checked
                with c.stream("GET", current) as r:
                    if r.is_redirect:
                        nxt = httpx.URL(current).join(r.headers.get("location", ""))
                        if nxt.scheme not in ("http", "https") or not nxt.host:
                            raise AppError(400, "bad_url", "Invalid redirect.")
                        _assert_public_host(nxt.host)
                        current = str(nxt)
                        continue
                    r.raise_for_status()
                    ctype = r.headers.get("content-type", "")
                    if not any(t in ctype for t in ("text/html", "text/plain", "text/markdown", "application/xhtml")):
                        raise AppError(415, "unsupported_type", "URL must serve HTML or plain text.")
                    buf = b""
                    for part in r.iter_bytes():
                        buf += part
                        if len(buf) > max_bytes:
                            raise AppError(413, "file_too_large", "Page is too large.")
                    break
            else:
                raise AppError(400, "bad_url", "Too many redirects.")
    except httpx.HTTPError as e:
        raise AppError(400, "fetch_failed", f"Could not fetch the URL ({type(e).__name__}).") from e
    html = buf.decode("utf-8", errors="replace")
    if "html" not in ctype:
        return current, parse_text_note(p.hostname, html)
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "nav", "footer", "noscript", "iframe", "form", "svg"]):
        tag.decompose()
    title = (soup.title.string.strip() if soup.title and soup.title.string else p.hostname)[:200]
    sections: list[Section] = []
    heading, buf_t = title, []
    for el in (soup.find("main") or soup.body or soup).find_all(["h1", "h2", "h3", "p", "li", "pre"]):
        t = el.get_text(" ", strip=True)
        if not t:
            continue
        if el.name in ("h1", "h2", "h3"):
            if buf_t:
                sections.append(Section(heading, normalize_text("\n\n".join(buf_t))))
            heading, buf_t = t[:120], []
        else:
            buf_t.append(t)
    if buf_t:
        sections.append(Section(heading, normalize_text("\n\n".join(buf_t))))
    sections = [s for s in sections if s.text]
    if sum(len(s.text) for s in sections) < 20:
        raise AppError(400, "no_text", "No readable text found at that URL.")
    return title, ParsedDocument(sections, 0, "url")
