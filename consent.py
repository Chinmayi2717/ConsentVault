# Step 2: consent flow. Run with: python -m uvicorn consent:app --reload
import re, base64, os, hashlib, secrets, datetime as dt
from urllib.parse import quote
from fastapi import Response
from typing import Literal
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import inspect, text, func, LargeBinary, String, ForeignKey, select, update
from sqlalchemy.orm import Mapped, mapped_column, Session
from main import app, Base, engine, User, get_db, current_user

def now():
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)

def digest(code):
    return hashlib.sha256(code.strip().upper().encode()).hexdigest()

class Code(Base):
    __tablename__ = "codes"
    id: Mapped[int] = mapped_column(primary_key=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    org_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    expires: Mapped[dt.datetime]
    used: Mapped[bool] = mapped_column(default=False)

class Consent(Base):
    __tablename__ = "consents"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    org_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    purpose: Mapped[str] = mapped_column(String(200))
    fields: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    expires: Mapped[dt.datetime | None] = mapped_column(default=None)
    created: Mapped[dt.datetime | None] = mapped_column(default=now)
    parent_id: Mapped[int | None] = mapped_column(default=None)
    note: Mapped[str | None] = mapped_column(String(300), default=None)

class Document(Base):
    __tablename__ = "documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    label: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(10))
    filename: Mapped[str] = mapped_column(String(120))
    data: Mapped[bytes] = mapped_column(LargeBinary)

class DocRequest(Base):
    __tablename__ = "document_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    consent_id: Mapped[int] = mapped_column(ForeignKey("consents.id"))
    label: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(10))
    document_id: Mapped[int | None] = mapped_column(default=None)
    max_mb: Mapped[int] = mapped_column(default=2)
    shared_name: Mapped[str | None] = mapped_column(String(120), default=None)

class Link(Base):
    __tablename__ = "connections"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    org_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    active: Mapped[bool] = mapped_column(default=True)
    extra: Mapped[int] = mapped_column(default=0)
    extra_day: Mapped[str] = mapped_column(String(10), default="")
    ask_day: Mapped[str] = mapped_column(String(10), default="")
    asking: Mapped[bool] = mapped_column(default=False)

class Log(Base):
    __tablename__ = "access_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    consent_id: Mapped[int] = mapped_column(ForeignKey("consents.id"))
    time: Mapped[dt.datetime] = mapped_column(default=now)
    allowed: Mapped[bool]

Base.metadata.create_all(engine)

# Bring an older database up to date without losing data
with engine.begin() as con:
    for table, col, spec in [("consents", "created", "TIMESTAMP"), ("consents", "parent_id", "INTEGER"),
            ("consents", "note", "VARCHAR(300)"), ("document_requests", "max_mb", "INTEGER NOT NULL DEFAULT 2"),
            ("document_requests", "shared_name", "VARCHAR(120)")]:
        if col not in [c["name"] for c in inspect(con).get_columns(table)]:
            con.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {spec}"))
    con.execute(text("UPDATE document_requests SET shared_name = (SELECT filename FROM documents WHERE documents.id = document_id) WHERE shared_name IS NULL AND document_id IS NOT NULL"))
with Session(engine) as db:
    for pair in db.execute(select(Consent.resident_id, Consent.org_id).distinct()).all():
        if not db.scalar(select(Link).where(Link.resident_id == pair[0], Link.org_id == pair[1])):
            db.add(Link(resident_id=pair[0], org_id=pair[1]))
    db.commit()

def resident(user: User = Depends(current_user)):
    if user.role != "resident":
        raise HTTPException(403, "Residents only")
    return user

def organisation(user: User = Depends(current_user)):
    if user.role != "organisation":
        raise HTTPException(403, "Organisations only")
    return user

class NewCode(BaseModel):
    org_id: int

TEXT = r"^\p{L}[\p{L}\p{M}]*( +[\p{L}\p{M}]+)*$"

class DocAsk(BaseModel):
    label: str = Field(max_length=60, pattern=TEXT)
    kind: Literal["pdf", "jpeg", "word"]
    max_mb: int = Field(default=2, ge=1, le=5)

class Connect(BaseModel):
    code: str

class NewRequest(BaseModel):
    documents: list[DocAsk] = Field(default=[], max_length=8)
    link_id: int
    purpose: str = Field(max_length=200)
    fields: list[Literal["name", "email", "masked_id"]] = Field(min_length=1, max_length=3)

class Approval(BaseModel):
    attachments: dict[int, int] = {}   # requested item -> resident's document
    hours: int = Field(ge=1, le=720)

@app.get("/organisations")
def organisations(user: User = Depends(resident), db: Session = Depends(get_db)):
    rows = db.scalars(select(User).where(User.role == "organisation"))
    return [{"org_id": o.id, "name": o.name} for o in rows]

@app.post("/codes")
def create_code(body: NewCode, user: User = Depends(resident), db: Session = Depends(get_db)):
    org = db.get(User, body.org_id)
    if not org or org.role != "organisation":
        raise HTTPException(404, "Organisation not found")
    code = secrets.token_hex(4).upper()
    db.add(Code(code_hash=digest(code), resident_id=user.id, org_id=org.id,
                expires=now() + dt.timedelta(minutes=10)))
    db.commit()
    return {"code": code, "for": org.name, "valid_minutes": 10}

def today():
    return (now() + dt.timedelta(hours=5, minutes=30)).date().isoformat()

def sent_today(db, link):
    start = dt.datetime.fromisoformat(today()) - dt.timedelta(hours=5, minutes=30)
    return db.scalar(select(func.count()).select_from(Consent).where(Consent.resident_id == link.resident_id,
        Consent.org_id == link.org_id, Consent.parent_id == None, Consent.created >= start))

def limit(link):
    return 7 + (link.extra if link.extra_day == today() else 0)

def check_writing(value):
    words = re.findall(r"[A-Za-z]+", value)
    junk = (re.search(r"(.)\1{3}", value) or any(len(w) > 3 and not re.search("[aeiouyAEIOUY]", w) for w in words)
            or re.search(r"(?i)[bcdfghjklmnpqrstvwxz]{6}|asdf|qwer|zxcv", value) or len(set(value.lower().split())) < 2)
    if not re.fullmatch(r"(?:[^\W_]|[ .,\-\u0900-\u0D7F])+", value) or len(value.split()) < 3 or junk:
        raise HTTPException(400, "Write at least 3 real words, using letters, numbers, spaces, hyphens, full stops or commas.")

def own_link(db, user, lid):
    link = db.get(Link, lid)
    if not link or user.id != (link.resident_id if user.role == "resident" else link.org_id):
        raise HTTPException(404, "Connection not found")
    return link

@app.post("/connect")
def connect(body: Connect, org: User = Depends(organisation), db: Session = Depends(get_db)):
    where = (Code.code_hash == digest(body.code), Code.org_id == org.id, Code.used == False, Code.expires > now())
    rid = db.scalar(select(Code.resident_id).where(*where))
    if not rid or not db.execute(update(Code).where(*where).values(used=True)).rowcount:
        raise HTTPException(400, "Invalid or expired code")
    link = db.scalar(select(Link).where(Link.resident_id == rid, Link.org_id == org.id))
    if not link:
        link = Link(resident_id=rid, org_id=org.id)
        db.add(link)
    link.active = True
    db.commit()
    return {"link_id": link.id}

@app.get("/connections")
def connections(user: User = Depends(current_user), db: Session = Depends(get_db)):
    column = Link.resident_id if user.role == "resident" else Link.org_id
    return [{"link_id": l.id, "org_id": l.org_id, "name": db.get(User, l.org_id).name, "resident": db.get(User, l.resident_id).name, "active": l.active,
             "asking": l.asking and l.ask_day == today(), "sent": sent_today(db, l), "limit": limit(l), "asked": l.ask_day == today()}
            for l in db.scalars(select(Link).where(column == user.id))]

@app.post("/connections/{lid}/stop")
def stop(lid: int, user: User = Depends(resident), db: Session = Depends(get_db)):
    link = own_link(db, user, lid)
    link.active, link.asking = False, False
    db.commit()
    return {"active": False}

@app.post("/connections/{lid}/ask")
def ask_more(lid: int, org: User = Depends(organisation), db: Session = Depends(get_db)):
    link = own_link(db, org, lid)
    if not link.active or link.ask_day == today() or sent_today(db, link) < limit(link):
        raise HTTPException(409, "You can ask once a day, after reaching the limit, while connected")
    link.ask_day, link.asking = today(), True
    db.commit()
    return {"asked": True}

class Extra(BaseModel):
    extra: Literal[0, 1, 3, 7]

@app.post("/connections/{lid}/answer")
def answer(lid: int, body: Extra, user: User = Depends(resident), db: Session = Depends(get_db)):
    link = own_link(db, user, lid)
    if not link.asking or link.ask_day != today():
        raise HTTPException(409, "There is no request for more today")
    link.asking, link.extra, link.extra_day = False, body.extra, today()
    db.commit()
    return {"extra": body.extra}

def add_request(db, link, purpose, fields, items, parent=None, note=None):
    c = Consent(resident_id=link.resident_id, org_id=link.org_id, purpose=purpose, fields=fields, parent_id=parent, note=note)
    db.add(c)
    db.flush()
    db.add_all(DocRequest(consent_id=c.id, label=d.label, kind=d.kind, max_mb=d.max_mb) for d in items)
    db.commit()
    return {"consent_id": c.id, "status": c.status}

@app.post("/requests")
def create_request(body: NewRequest, org: User = Depends(organisation), db: Session = Depends(get_db)):
    link = own_link(db, org, body.link_id)
    check_writing(body.purpose)
    if not link.active:
        raise HTTPException(403, "The resident has stopped requests. A new code is needed.")
    if sent_today(db, link) >= limit(link):
        raise HTTPException(429, "Daily limit reached. Ask the resident for more.")
    return add_request(db, link, body.purpose, ",".join(sorted(set(body.fields))), body.documents)

class Again(BaseModel):
    note: str = Field(max_length=300)

@app.post("/consents/{cid}/rerequest")
def rerequest(cid: int, body: Again, org: User = Depends(organisation), db: Session = Depends(get_db)):
    c = db.get(Consent, cid)
    if not c or c.org_id != org.id:
        raise HTTPException(404, "Request not found")
    link = db.scalar(select(Link).where(Link.resident_id == c.resident_id, Link.org_id == org.id))
    used = c.parent_id or db.scalar(select(Consent.id).where(Consent.parent_id == cid))
    if used or c.status == "pending" or not link.active:
        raise HTTPException(409, "One re-request is allowed for an answered request, while connected")
    check_writing(body.note)
    items = db.scalars(select(DocRequest).where(DocRequest.consent_id == cid)).all()
    return add_request(db, link, c.purpose, c.fields, items, parent=cid, note=body.note)

class Bulk(BaseModel):
    ids: list[int]
    hours: int | None = Field(default=None, ge=1, le=720)   # empty means revoke

@app.post("/consents/bulk")
def bulk(body: Bulk, user: User = Depends(resident), db: Session = Depends(get_db)):
    for c in db.scalars(select(Consent).where(Consent.id.in_(body.ids), Consent.resident_id == user.id,
                                              Consent.status == "approved", Consent.expires > now())):
        if body.hours:
            c.expires = now() + dt.timedelta(hours=body.hours)
        else:
            c.status, c.expires = "revoked", None
    db.commit()
    return {"message": "Updated"}

@app.get("/documents/{did}/file")
def view_own(did: int, user: User = Depends(resident), db: Session = Depends(get_db)):
    d = db.get(Document, did)
    if not d or d.resident_id != user.id:
        raise HTTPException(404, "Document not found")
    return Response(d.data, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})

@app.get("/consents")
def consents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    column = Consent.resident_id if user.role == "resident" else Consent.org_id
    out = []
    for c in db.scalars(select(Consent).where(column == user.id).order_by(Consent.id.desc())):
        items = db.scalars(select(DocRequest).where(DocRequest.consent_id == c.id)).all()
        link = db.scalar(select(Link).where(Link.resident_id == c.resident_id, Link.org_id == c.org_id))
        status = "expired" if c.status == "approved" and c.expires <= now() else c.status
        out.append({"consent_id": c.id, "link_id": link.id, "organisation": db.get(User, c.org_id).name, "resident": db.get(User, c.resident_id).name,
            "purpose": c.purpose, "fields": c.fields.split(","), "status": status, "note": c.note,
            "again": c.parent_id is not None, "parent": c.parent_id,
            "incomplete": status in ("approved", "expired", "revoked") and any(not i.shared_name for i in items),
            "can_rerequest": c.status != "pending" and link.active and not c.parent_id
                and not db.scalar(select(Consent.id).where(Consent.parent_id == c.id)),
            "documents": [{"id": i.id, "label": i.label, "kind": i.kind, "max_mb": i.max_mb,
                           "shared": i.document_id is not None, "file": i.shared_name} for i in items]})
    return out

def change(db, user, cid, old, new, expires=None):
    c = db.get(Consent, cid)
    if not c or c.resident_id != user.id:
        raise HTTPException(404, "Consent not found")
    if c.status != old:
        raise HTTPException(409, f"Consent is already {c.status}")
    c.status, c.expires = new, expires
    db.commit()
    return {"consent_id": cid, "status": new}

@app.post("/consents/{cid}/approve")
def approve(cid: int, body: Approval, user: User = Depends(resident), db: Session = Depends(get_db)):
    c = db.get(Consent, cid)
    if not c or c.resident_id != user.id:
        raise HTTPException(404, "Consent not found")
    if c.status == "approved" and c.expires > now():
        raise HTTPException(409, "Access is already active")
    # Only the resident can approve, including again after access has ended
    # Share only the files chosen this time, and only in the format asked for
    for item in db.scalars(select(DocRequest).where(DocRequest.consent_id == cid)):
        doc_id = body.attachments.get(item.id)
        if doc_id is not None:
            doc = db.get(Document, doc_id)
            if not doc or doc.resident_id != user.id or doc.kind != item.kind:
                raise HTTPException(400, "That file cannot be used for this request")
            if len(doc.data) > item.max_mb * 1_000_000:
                raise HTTPException(400, f"{doc.filename} is larger than {item.max_mb} MB")
            item.shared_name = doc.filename
        else:
            item.shared_name = None
        item.document_id = doc_id
    return change(db, user, cid, c.status, "approved", now() + dt.timedelta(hours=body.hours))

@app.post("/consents/{cid}/reject")
def reject(cid: int, user: User = Depends(resident), db: Session = Depends(get_db)):
    return change(db, user, cid, "pending", "rejected")

@app.post("/consents/{cid}/revoke")
def revoke(cid: int, user: User = Depends(resident), db: Session = Depends(get_db)):
    return change(db, user, cid, "approved", "revoked")

@app.get("/consents/{cid}/data")
def shared_data(cid: int, org: User = Depends(organisation), db: Session = Depends(get_db)):
    c = db.get(Consent, cid)
    if not c or c.org_id != org.id:
        raise HTTPException(404, "Consent not found")
    allowed = c.status == "approved" and c.expires > now()
    db.add(Log(consent_id=c.id, allowed=allowed))
    db.commit()
    if not allowed:
        raise HTTPException(403, "No active consent")
    person = db.get(User, c.resident_id)
    values = {"name": person.name, "email": person.email,
              "masked_id": f"XXXX-XXXX-{person.id_last4}"}
    return {f: values[f] for f in c.fields.split(",")}

@app.get("/logs")
def logs(user: User = Depends(resident), db: Session = Depends(get_db)):
    q = select(Log, Consent).join(Consent, Log.consent_id == Consent.id).where(
        Consent.resident_id == user.id).order_by(Log.id.desc())
    return [{"time_utc": l.time, "organisation": db.get(User, c.org_id).name,
             "consent_id": c.id, "allowed": l.allowed} for l, c in db.execute(q)]

# ---- Documents ----
TYPES = {".pdf": ("pdf", b"%PDF"), ".jpg": ("jpeg", b"\xff\xd8\xff"), ".jpeg": ("jpeg", b"\xff\xd8\xff"),
         ".docx": ("word", b"PK\x03\x04"), ".doc": ("word", b"\xd0\xcf\x11\xe0")}

class Upload(BaseModel):
    label: str = Field(max_length=60, pattern=TEXT)
    filename: str = Field(max_length=120)
    content: str = Field(max_length=7_000_000)   # base64, about 5 MB

@app.post("/documents", status_code=201)
def upload(body: Upload, user: User = Depends(resident), db: Session = Depends(get_db)):
    kind, start = TYPES.get(os.path.splitext(body.filename)[1].lower(), (None, None))
    try:
        data = base64.b64decode(body.content, validate=True)
    except ValueError:
        raise HTTPException(400, "The file could not be read")
    if not kind or not data.startswith(start):
        raise HTTPException(400, "Upload a real PDF, JPEG or Word file")
    doc = Document(resident_id=user.id, label=body.label, kind=kind, filename=body.filename, data=data)
    db.add(doc)
    db.commit()
    return {"id": doc.id}

@app.get("/documents")
def documents(user: User = Depends(resident), db: Session = Depends(get_db)):
    return [{"id": d.id, "label": d.label, "kind": d.kind, "filename": d.filename}
            for d in db.scalars(select(Document).where(Document.resident_id == user.id))]

@app.delete("/documents/{did}")
def remove(did: int, user: User = Depends(resident), db: Session = Depends(get_db)):
    d = db.get(Document, did)
    if not d or d.resident_id != user.id:
        raise HTTPException(404, "Document not found")
    db.execute(update(DocRequest).where(DocRequest.document_id == did).values(document_id=None))
    db.delete(d)
    db.commit()
    return {"message": "Deleted"}

@app.get("/consents/{cid}/files/{rid}")
def download(cid: int, rid: int, org: User = Depends(organisation), db: Session = Depends(get_db)):
    c = db.get(Consent, cid)
    item = db.get(DocRequest, rid)
    if not c or c.org_id != org.id or not item or item.consent_id != cid:
        raise HTTPException(404, "File not found")
    allowed = c.status == "approved" and c.expires > now() and item.document_id is not None
    db.add(Log(consent_id=c.id, allowed=allowed))
    db.commit()
    if not allowed:
        raise HTTPException(403, "No active consent for this file")
    d = db.get(Document, item.document_id)
    return Response(d.data, media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(d.filename),
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})

class Files(BaseModel):
    attachments: dict[int, int]

@app.post("/consents/{cid}/files")
def add_files(cid: int, body: Files, user: User = Depends(resident), db: Session = Depends(get_db)):
    # Add missing files to an approval that is still active, without changing its expiry
    c = db.get(Consent, cid)
    if not c or c.resident_id != user.id:
        raise HTTPException(404, "Consent not found")
    if c.status != "approved" or c.expires <= now():
        raise HTTPException(409, "Access is not active. Use Approve again.")
    for rid, did in body.attachments.items():
        item, doc = db.get(DocRequest, rid), db.get(Document, did)
        if not item or item.consent_id != cid or not doc or doc.resident_id != user.id or doc.kind != item.kind:
            raise HTTPException(400, "That file cannot be used for this request")
        if len(doc.data) > item.max_mb * 1_000_000:
            raise HTTPException(400, f"{doc.filename} is larger than {item.max_mb} MB")
        item.document_id, item.shared_name = doc.id, doc.filename
    db.commit()
    return {"message": "Shared"}
