import os, hashlib, hmac, secrets, datetime as dt
import jwt
from fastapi import FastAPI, Depends, HTTPException
from fastapi.security import HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, String, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session

engine = create_engine(os.getenv("DATABASE_URL", "sqlite:///consentvault.db"))
SECRET = os.getenv("JWT_SECRET") or secrets.token_hex(32)

class Base(DeclarativeBase):
    pass

class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(120), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    password: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(20))          # resident / organisation
    id_last4: Mapped[str] = mapped_column(String(4), default="")  # never store the full ID

def hash_pw(pw, salt=None):
    salt = salt or secrets.token_bytes(16)
    key = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1)
    return salt.hex() + ":" + key.hex()

def check_pw(pw, stored):
    return hmac.compare_digest(hash_pw(pw, bytes.fromhex(stored.split(":")[0])), stored)

Base.metadata.create_all(engine)

# Simulated government-verified organisations (demo accounts only)
with Session(engine) as db:
    for email, name in [("bank@demo.test", "Demo Bank"), ("college@demo.test", "Demo College"),
                        ("employer@demo.test", "Demo Employer"), ("scholarship@demo.test", "Demo Scholarship Office")]:
        if not db.scalar(select(User).where(User.email == email)):
            db.add(User(email=email, name=name, role="organisation",
                        password=hash_pw(os.getenv("SEED_PASSWORD", "DemoOnly123"))))
    db.commit()

app = FastAPI(title="ConsentVault (prototype)")

class Register(BaseModel):
    email: str = Field(pattern=r"^\S+@\S+\.\S+$")
    name: str = Field(min_length=2, max_length=120, pattern=r"^\p{L}[\p{L}\p{M}]*( +[\p{L}\p{M}]+)*$")
    password: str = Field(min_length=8)
    id_last4: str = Field(pattern=r"^\d{4}$")

class Login(BaseModel):
    email: str
    password: str

def get_db():
    with Session(engine) as db:
        yield db

def current_user(token=Depends(HTTPBearer()), db: Session = Depends(get_db)):
    try:
        uid = jwt.decode(token.credentials, SECRET, algorithms=["HS256"])["sub"]
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid or expired token")
    user = db.get(User, int(uid))
    if not user:
        raise HTTPException(401, "User not found")
    return user

@app.post("/register", status_code=201)
def register(body: Register, db: Session = Depends(get_db)):
    db.add(User(email=body.email.lower(), name=body.name, role="resident",
                id_last4=body.id_last4, password=hash_pw(body.password)))
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "Email already registered")
    return {"message": "Registered"}

@app.post("/login")
def login(body: Login, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not check_pw(body.password, user.password):
        raise HTTPException(401, "Wrong email or password")
    exp = dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=30)
    token = jwt.encode({"sub": str(user.id), "exp": exp}, SECRET, algorithm="HS256")
    return {"token": token, "role": user.role}

@app.get("/me")
def me(user: User = Depends(current_user)):
    masked = f"XXXX-XXXX-{user.id_last4}" if user.id_last4 else None
    return {"name": user.name, "role": user.role, "masked_id": masked}
