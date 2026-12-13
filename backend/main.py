import json
import math
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Optional
from urllib.parse import urlsplit

import httpx2
import firebase_admin
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials as firebase_credentials
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.exceptions import DefaultCredentialsError
from jose import JWTError, jwt
from passlib.context import CryptContext
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import Column, Float, ForeignKey, Integer, String, Text, Boolean, DateTime, create_engine, inspect, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import declarative_base, relationship, sessionmaker, Session

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./clarivo.db")
ENVIRONMENT = os.getenv("ENVIRONMENT", "development")
DEFAULT_JWT_SECRET = "change-this-secret-in-development"
JWT_SECRET = os.getenv("JWT_SECRET", DEFAULT_JWT_SECRET)
if ENVIRONMENT.lower() == "production" and (
    not JWT_SECRET.strip()
    or JWT_SECRET in {
        DEFAULT_JWT_SECRET,
        "change-this-secret-in-production",
    }
):
    raise RuntimeError("Set a strong JWT_SECRET before running in production.")
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
DEMO_ACCOUNTS_ENABLED = os.getenv(
    "DEMO_ACCOUNTS_ENABLED",
    "false" if ENVIRONMENT.lower() == "production" else "true",
).lower() in ("1", "true", "yes", "on")
FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "").strip()
FIREBASE_ADMIN_CREDENTIALS_JSON = os.getenv("FIREBASE_ADMIN_CREDENTIALS_JSON", "")
FIREBASE_SERVICE_ACCOUNT_PATH = os.getenv("FIREBASE_SERVICE_ACCOUNT_PATH", "")
AI_RATE_LIMIT_MAX_RETRIES = 2
AI_RATE_LIMIT_BASE_DELAY_SECONDS = 1
AI_RATE_LIMIT_MAX_DELAY_SECONDS = 8
AI_RETRY_AFTER_MAX_SECONDS = 30

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=False)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False, default="user")
    firebase_uid = Column(String, unique=True, index=True, nullable=True)
    active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    projects = relationship("Project", back_populates="owner", foreign_keys="Project.owner_id")


class Project(Base):
    __tablename__ = "projects"
    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    owner_uid = Column(String, index=True, nullable=True)
    assignee_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    title = Column(String, nullable=False)
    category = Column(String, nullable=False)
    description = Column(Text, nullable=False)
    idea = Column(Text, default="")
    client_name = Column(String, default="")
    project_name = Column(String, default="")
    goals = Column(Text, default="")
    key_deliverables = Column(Text, default="")
    timeline = Column(Text, default="")
    budget_range = Column(String, default="")
    constraints = Column(Text, default="")
    status = Column(String, default="Draft")
    review_status = Column(String, default="Pending")
    brief = Column(Text, default="{}")
    questions = Column(Text, default="[]")
    answers = Column(Text, default="[]")
    requirements = Column(Text, default="{}")
    clarifications = Column(Text, default="[]")
    deliverables = Column(Text, default="[]")
    comments = Column(Text, default="[]")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    owner = relationship("User", back_populates="projects", foreign_keys=[owner_id])


Base.metadata.create_all(bind=engine)

def migrate_project_details():
    existing_user_columns = {column["name"] for column in inspect(engine).get_columns("users")}
    existing_columns = {column["name"] for column in inspect(engine).get_columns("projects")}
    column_types = {
        "client_name": "VARCHAR",
        "project_name": "VARCHAR",
        "goals": "TEXT",
        "key_deliverables": "TEXT",
        "timeline": "TEXT",
        "budget_range": "VARCHAR",
        "constraints": "TEXT",
    }
    with engine.begin() as connection:
        if "firebase_uid" not in existing_user_columns:
            connection.execute(text("ALTER TABLE users ADD COLUMN firebase_uid VARCHAR"))
        if "owner_uid" not in existing_columns:
            connection.execute(text("ALTER TABLE projects ADD COLUMN owner_uid VARCHAR"))
        for column, sql_type in column_types.items():
            if column not in existing_columns:
                connection.execute(text(f"ALTER TABLE projects ADD COLUMN {column} {sql_type}"))
        connection.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_firebase_uid ON users (firebase_uid)"
        ))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_projects_owner_uid ON projects (owner_uid)"
        ))


migrate_project_details()


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    role: str


class RegistrationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    terms_accepted: bool


class ProjectCreate(BaseModel):
    title: str
    category: str
    description: str
    idea: str = ""
    client_name: str = ""
    project_name: str = ""
    goals: str = ""
    key_deliverables: str = ""
    timeline: str = ""
    budget_range: str = ""
    constraints: str = ""


class AnswerRequest(BaseModel):
    answers: list[dict]


class BriefUpdate(BaseModel):
    brief: dict
    status: Optional[str] = None


class ReviewUpdate(BaseModel):
    review_status: str
    comment: Optional[str] = None


class AssignmentUpdate(BaseModel):
    assignee_id: int


class UserUpdate(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    active: Optional[bool] = None


def get_firebase_app():
    try:
        app_instance = firebase_admin.get_app()
    except ValueError:
        try:
            if not FIREBASE_PROJECT_ID:
                raise HTTPException(status_code=503, detail="Firebase authentication is not configured.")
            if FIREBASE_ADMIN_CREDENTIALS_JSON:
                credential_data = json.loads(FIREBASE_ADMIN_CREDENTIALS_JSON)
                credential = firebase_credentials.Certificate(credential_data)
            elif FIREBASE_SERVICE_ACCOUNT_PATH:
                credential = firebase_credentials.Certificate(FIREBASE_SERVICE_ACCOUNT_PATH)
            else:
                credential = firebase_credentials.ApplicationDefault()
            app_instance = firebase_admin.initialize_app(
                credential,
                {"projectId": FIREBASE_PROJECT_ID},
            )
        except HTTPException:
            raise
        except (DefaultCredentialsError, ValueError, OSError, TypeError, firebase_admin.exceptions.FirebaseError) as error:
            raise HTTPException(
                status_code=503,
                detail="Firebase Admin authentication is not configured correctly.",
            ) from error
    if FIREBASE_PROJECT_ID and app_instance.project_id != FIREBASE_PROJECT_ID:
        raise HTTPException(status_code=503, detail="Firebase Admin project configuration does not match.")
    return app_instance


def verify_firebase_id_token(token: str) -> dict:
    try:
        return firebase_auth.verify_id_token(
            token,
            app=get_firebase_app(),
            check_revoked=True,
        )
    except (
        firebase_auth.InvalidIdTokenError,
        firebase_auth.ExpiredIdTokenError,
        firebase_auth.RevokedIdTokenError,
        ValueError,
    ) as error:
        raise HTTPException(status_code=401, detail="Invalid or expired Firebase token") from error
    except firebase_admin.exceptions.FirebaseError as error:
        raise HTTPException(status_code=503, detail="Could not verify Firebase credentials.") from error


def firebase_user_from_claims(claims: dict, db: Session) -> User:
    firebase_uid = claims.get("uid")
    email = claims.get("email")
    if not isinstance(firebase_uid, str) or not firebase_uid or not isinstance(email, str) or not email:
        raise HTTPException(status_code=401, detail="Firebase token is missing required account information")

    email = email.strip().lower()
    user = db.query(User).filter(User.firebase_uid == firebase_uid).first()
    changed = False
    if user:
        email_owner = db.query(User).filter(User.email == email, User.id != user.id).first()
        if email_owner:
            raise HTTPException(status_code=409, detail="This Firebase account email is already in use")
        if user.email != email:
            user.email = email
            changed = True
    else:
        user = db.query(User).filter(User.email == email).first()
        if user:
            if email.endswith("@clarivo.demo") or not claims.get("email_verified", False):
                raise HTTPException(
                    status_code=409,
                    detail="This email already belongs to an account. Verify the email address before linking it.",
                )
            user.firebase_uid = firebase_uid
            changed = True
        else:
            name = claims.get("name") or email.split("@", 1)[0]
            user = User(
                email=email,
                name=str(name)[:120],
                password_hash=hash_password(secrets.token_urlsafe(48)),
                role="user",
                active=True,
                firebase_uid=firebase_uid,
            )
            db.add(user)
            changed = True

    if not user.active:
        raise HTTPException(status_code=401, detail="Account is inactive")

    if changed:
        try:
            db.flush()
            db.query(Project).filter(
                Project.owner_id == user.id,
                Project.owner_uid.is_(None),
            ).update({"owner_uid": firebase_uid}, synchronize_session=False)
            db.commit()
            db.refresh(user)
        except IntegrityError as error:
            db.rollback()
            raise HTTPException(status_code=409, detail="This Firebase account is already linked") from error
        except SQLAlchemyError:
            db.rollback()
            raise
    return user


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def hash_password(value: str) -> str:
    return pwd_context.hash(value)


def verify_password(value: str, hashed: str) -> bool:
    return pwd_context.verify(value, hashed)


def create_token(user: User) -> str:
    payload = {"sub": str(user.id), "role": user.role, "exp": datetime.utcnow() + timedelta(hours=12)}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def seed_demo_users(db: Session):
    demos = [
        ("user@clarivo.demo", "User@123", "Alex Morgan", "user"),
        ("employee@clarivo.demo", "Employee@123", "Sarah Chen", "employee"),
        ("admin@clarivo.demo", "Admin@123", "Jordan Blake", "admin"),
    ]
    for email, password, name, role in demos:
        if not db.query(User).filter(User.email == email).first():
            db.add(User(email=email, name=name, password_hash=hash_password(password), role=role))
    db.commit()


def current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    try:
        unverified_claims = jwt.get_unverified_claims(credentials.credentials)
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    if str(unverified_claims.get("iss", "")).startswith("https://securetoken.google.com/"):
        claims = verify_firebase_id_token(credentials.credentials)
        return firebase_user_from_claims(claims, db)
    try:
        payload = jwt.decode(credentials.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is inactive")
    return user


def require_roles(*roles: str):
    def guard(user: User = Depends(current_user)):
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="You do not have permission for this action")
        return user
    return guard


def user_json(user: User):
    return {"id": user.id, "email": user.email, "name": user.name, "role": user.role, "active": user.active}


def project_json(project: Project):
    def load(value, fallback):
        try:
            return json.loads(value) if value else fallback
        except Exception:
            return fallback
    return {
        "id": project.id,
        "owner_id": project.owner_id,
        "assignee_id": project.assignee_id,
        "title": project.title,
        "category": project.category,
        "description": project.description,
        "idea": project.idea,
        "client_name": project.client_name or "",
        "project_name": project.project_name or "",
        "goals": project.goals or "",
        "key_deliverables": project.key_deliverables or "",
        "timeline": project.timeline or "",
        "budget_range": project.budget_range or "",
        "constraints": project.constraints or "",
        "status": project.status,
        "review_status": project.review_status,
        "brief": load(project.brief, {}),
        "questions": load(project.questions, []),
        "answers": load(project.answers, []),
        "requirements": load(project.requirements, {}),
        "clarifications": load(project.clarifications, []),
        "deliverables": load(project.deliverables, []),
        "comments": load(project.comments, []),
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "updated_at": project.updated_at.isoformat() if project.updated_at else None,
    }


app = FastAPI(title="Clarivo AI API")
cors_origins_setting = os.getenv("CORS_ORIGINS")


def parse_cors_origins(setting: Optional[str], environment: str) -> list[str]:
    if environment.lower() == "production" and not setting:
        raise RuntimeError("Set CORS_ORIGINS to the deployed frontend origin in production.")

    origins = [
        origin.strip()
        for origin in (setting or "http://localhost:5173,http://127.0.0.1:5173").split(",")
        if origin.strip()
    ]
    if any("*" in origin for origin in origins):
        raise RuntimeError("CORS_ORIGINS must list exact origins; wildcard origins are not allowed with credentials.")
    if environment.lower() == "production" and not origins:
        raise RuntimeError("CORS_ORIGINS must contain at least one frontend origin.")
    if environment.lower() == "production":
        for origin in origins:
            parsed_origin = urlsplit(origin)
            if (
                parsed_origin.scheme != "https"
                or not parsed_origin.netloc
                or parsed_origin.path not in ("", "/")
                or parsed_origin.query
                or parsed_origin.fragment
                or parsed_origin.hostname in ("localhost", "127.0.0.1", "::1")
            ):
                raise RuntimeError("Production CORS_ORIGINS must contain exact, non-local HTTPS origins.")
    return origins


cors_origins = parse_cors_origins(cors_origins_setting, ENVIRONMENT)
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.on_event("startup")
def startup():
    if DEMO_ACCOUNTS_ENABLED:
        db = SessionLocal()
        try:
            seed_demo_users(db)
        finally:
            db.close()


@app.get("/api/health")
def health():
    return {"status": "ok", "demo_mode": not bool(LLM_API_KEY), "environment": ENVIRONMENT}


@app.post("/api/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if user.role != payload.role:
        raise HTTPException(status_code=403, detail=f"This account is not registered as {payload.role}")
    return {"access_token": create_token(user), "token_type": "bearer", "user": user_json(user)}


@app.post("/api/auth/demo/{role}")
def demo_login(role: str, db: Session = Depends(get_db)):
    if not DEMO_ACCOUNTS_ENABLED:
        raise HTTPException(status_code=404, detail="Demo sign-in is disabled")
    demo_emails = {
        "user": "user@clarivo.demo",
        "employee": "employee@clarivo.demo",
        "admin": "admin@clarivo.demo",
    }
    email = demo_emails.get(role)
    if not email:
        raise HTTPException(status_code=404, detail="Demo role not found")
    user = db.query(User).filter(User.email == email, User.role == role, User.active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=503, detail="Demo account is not initialized. Restart the backend to seed demo accounts.")
    return {"access_token": create_token(user), "token_type": "bearer", "user": user_json(user)}


@app.post("/api/auth/register", status_code=201)
def register(payload: RegistrationRequest, db: Session = Depends(get_db)):
    if not payload.terms_accepted:
        raise HTTPException(status_code=422, detail="Please accept the terms to create an account")
    email = str(payload.email).lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(
        email=email,
        name=payload.name.strip(),
        password_hash=hash_password(payload.password),
        role="user",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"access_token": create_token(user), "token_type": "bearer", "user": user_json(user)}


@app.get("/api/auth/me")
def me(user: User = Depends(current_user)):
    return user_json(user)


@app.get("/api/dashboard")
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role == "admin":
        projects = db.query(Project).all()
        users = db.query(User).all()
        return {
            "total_projects": len(projects),
            "completed_briefs": len([p for p in projects if p.status in ("Complete", "Completed")]),
            "pending_reviews": len([p for p in projects if p.review_status in ("Pending", "In Review")]),
            "total_users": len([u for u in users if u.role == "user"]),
            "total_employees": len([u for u in users if u.role == "employee"]),
            "recent_projects": [project_json(p) for p in sorted(projects, key=lambda x: x.updated_at or x.created_at, reverse=True)[:5]],
        }
    if user.role == "employee":
        projects = db.query(Project).filter(Project.assignee_id == user.id).all()
        return {
            "total_projects": len(projects),
            "completed_briefs": len([p for p in projects if p.status in ("Complete", "Completed")]),
            "pending_reviews": len([p for p in projects if p.review_status in ("Pending", "In Review")]),
            "recent_projects": [project_json(p) for p in sorted(projects, key=lambda x: x.updated_at or x.created_at, reverse=True)[:5]],
        }
    projects = db.query(Project).filter(Project.owner_id == user.id).all()
    return {
        "total_projects": len(projects),
        "completed_briefs": len([p for p in projects if p.status in ("Complete", "Completed")]),
        "pending_reviews": len([p for p in projects if p.review_status in ("Pending", "In Review")]),
        "recent_projects": [project_json(p) for p in sorted(projects, key=lambda x: x.updated_at or x.created_at, reverse=True)[:5]],
    }


@app.get("/api/projects")
def list_projects(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role == "admin":
        projects = db.query(Project).all()
    elif user.role == "employee":
        projects = db.query(Project).filter(Project.assignee_id == user.id).all()
    else:
        projects = db.query(Project).filter(Project.owner_id == user.id).all()
    return [project_json(p) for p in sorted(projects, key=lambda x: x.updated_at or x.created_at, reverse=True)]


@app.post("/api/projects")
def create_project(payload: ProjectCreate, user: User = Depends(require_roles("user", "admin")), db: Session = Depends(get_db)):
    project = Project(
        owner_id=user.id,
        owner_uid=user.firebase_uid,
        title=payload.title.strip(),
        category=payload.category,
        description=payload.description.strip(),
        idea=payload.idea.strip(),
        client_name=payload.client_name.strip(),
        project_name=payload.project_name.strip(),
        goals=payload.goals.strip(),
        key_deliverables=payload.key_deliverables.strip(),
        timeline=payload.timeline.strip(),
        budget_range=payload.budget_range.strip(),
        constraints=payload.constraints.strip(),
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return project_json(project)


@app.put("/api/projects/{project_id}")
def update_project_details(
    project_id: int,
    payload: ProjectCreate,
    user: User = Depends(require_roles("user")),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")
    project.title = payload.title.strip()
    project.category = payload.category
    project.description = payload.description.strip()
    project.idea = payload.idea.strip()
    project.client_name = payload.client_name.strip()
    project.project_name = payload.project_name.strip()
    project.goals = payload.goals.strip()
    project.key_deliverables = payload.key_deliverables.strip()
    project.timeline = payload.timeline.strip()
    project.budget_range = payload.budget_range.strip()
    project.constraints = payload.constraints.strip()
    db.commit()
    db.refresh(project)
    return project_json(project)


@app.get("/api/projects/{project_id}")
def get_project(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id and project.assignee_id != user.id:
        raise HTTPException(403, "You do not have access to this project")
    return project_json(project)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot delete this project")
    db.delete(project)
    db.commit()
    return {"deleted": True}


@app.post("/api/projects/{project_id}/questions")
def generate_questions(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")

    if LLM_API_KEY:
        prompt = f"""Generate 6 relevant clarification questions as JSON array of objects with "id","question","why","priority".
Category: {project.category}
Original request: {project.description}
Idea: {project.idea}
Do not use generic fixed questions. If information is already stated, do not ask it again."""
        questions = request_ai_json(
            prompt,
            "Return only a JSON array of question objects. Do not include markdown.",
        )
        if not isinstance(questions, list) or not questions or not all(
            isinstance(question, dict)
            and type(question.get("id")) is int
            and isinstance(question.get("question"), str)
            and isinstance(question.get("why"), str)
            and question.get("priority") in ("High", "Medium", "Low")
            for question in questions
        ):
            raise HTTPException(
                status_code=502,
                detail="Gemini returned questions in an unexpected format. Please try again.",
            )
    else:
        category = project.category
        questions = [
            {"id": 1, "question": f"What are the primary goals for this {category.lower()} project?", "why": "Clarifies the intended outcome.", "priority": "High"},
            {"id": 2, "question": "Who are the primary users or target audience?", "why": "Helps define scope and priorities.", "priority": "High"},
            {"id": 3, "question": "What key functionality must be available at launch?", "why": "Separates essential features from optional ones.", "priority": "High"},
            {"id": 4, "question": "Are there existing systems, designs, or technologies to integrate with?", "why": "Identifies technical constraints.", "priority": "Medium"},
            {"id": 5, "question": "What deadline or milestone dates must be met?", "why": "Captures timeline expectations.", "priority": "Medium"},
            {"id": 6, "question": "Are there budget, platform, security, or accessibility constraints?", "why": "Prevents unconfirmed commitments.", "priority": "Low"},
        ]
    project.questions = json.dumps(questions)
    db.commit()
    return {"questions": questions, "demo_mode": not bool(LLM_API_KEY)}


@app.post("/api/projects/{project_id}/answers")
def save_answers(project_id: int, payload: AnswerRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")
    project.answers = json.dumps(payload.answers)
    db.commit()
    return {"saved": True}


def _retry_after_seconds(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    try:
        seconds = float(value)
        return max(0, seconds) if math.isfinite(seconds) else None
    except ValueError:
        try:
            retry_at = parsedate_to_datetime(value)
            if retry_at.tzinfo is None:
                retry_at = retry_at.replace(tzinfo=timezone.utc)
            return max(0, (retry_at - datetime.now(timezone.utc)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            return None


def request_ai_json(prompt: str, system_prompt: str):
    if LLM_PROVIDER != "gemini":
        raise HTTPException(
            status_code=503,
            detail="AI generation is configured for an unsupported provider. Set LLM_PROVIDER=gemini.",
        )
    if not LLM_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="AI generation is not configured. Set LLM_API_KEY on the Clarivo backend and try again.",
        )
    if LLM_API_KEY.startswith("sk-") or LLM_API_KEY == "your_gemini_api_key":
        raise HTTPException(
            status_code=503,
            detail="LLM_API_KEY does not appear to be a Gemini API key. Set your Google Gemini key in the backend environment.",
        )
    client = None
    try:
        client = genai.Client(
            api_key=LLM_API_KEY,
            http_options=genai_types.HttpOptions(
                timeout=60_000,
                retry_options=genai_types.HttpRetryOptions(attempts=1),
            ),
        )
        try:
            for attempt in range(AI_RATE_LIMIT_MAX_RETRIES + 1):
                try:
                    response = client.models.generate_content(
                        model=GEMINI_MODEL,
                        contents=prompt,
                        config=genai_types.GenerateContentConfig(
                            system_instruction=system_prompt,
                            response_mime_type="application/json",
                        ),
                    )
                except genai_errors.APIError as exc:
                    details = exc.details if isinstance(exc.details, dict) else {}
                    error = details.get("error", details)
                    error = error if isinstance(error, dict) else {}
                    provider_code = str(error.get("code", "")).lower()
                    provider_status = str(error.get("status", exc.status or "")).upper()
                    provider_message = str(error.get("message", exc.message or ""))
                    error_text = (
                        f"{provider_code} {provider_status} {provider_message} "
                        f"{json.dumps(details, default=str)}"
                    ).lower()
                    is_rate_limit = exc.code == 429 and (
                        provider_code in ("rate_limit_exceeded", "too_many_requests")
                        or any(term in error_text for term in ("rate limit", "rate_limit", "too many requests"))
                    )

                    if (
                        exc.code == 402
                        or provider_code in ("quota_exceeded", "payment_required")
                        or provider_status == "PAYMENT_REQUIRED"
                        or (
                            not is_rate_limit
                            and any(term in error_text for term in ("quota", "billing", "prepay", "credit balance"))
                        )
                    ):
                        raise HTTPException(
                            status_code=503,
                            detail="Gemini API quota or billing is exhausted. Check the Google AI account's usage and billing before trying again.",
                        ) from exc

                    if (
                        exc.code in (401, 403)
                        or provider_status in ("UNAUTHENTICATED", "PERMISSION_DENIED")
                        or provider_code == "authentication"
                        or ("api key" in error_text and ("invalid" in error_text or "not valid" in error_text))
                    ):
                        raise HTTPException(
                            status_code=503,
                            detail="Gemini rejected the API key or its permissions. Check the backend LLM_API_KEY and Google AI project access.",
                        ) from exc

                    if (
                        exc.code == 404
                        or provider_status == "NOT_FOUND"
                        or provider_code == "model_not_found"
                    ):
                        raise HTTPException(
                            status_code=503,
                            detail="The configured Gemini model is unavailable. Check the GEMINI_MODEL setting and API access.",
                        ) from exc

                    if is_rate_limit or exc.code == 429:
                        if attempt >= AI_RATE_LIMIT_MAX_RETRIES:
                            raise HTTPException(
                                status_code=429,
                                detail="Gemini is temporarily rate limited. Please wait a moment and try again.",
                            ) from exc
                        response_headers = getattr(exc.response, "headers", {}) or {}
                        retry_after = _retry_after_seconds(response_headers.get("Retry-After"))
                        backoff = min(
                            AI_RATE_LIMIT_BASE_DELAY_SECONDS * (2**attempt),
                            AI_RATE_LIMIT_MAX_DELAY_SECONDS,
                        )
                        delay = max(backoff, retry_after or 0)
                        if delay > AI_RETRY_AFTER_MAX_SECONDS:
                            raise HTTPException(
                                status_code=429,
                                detail=f"Gemini is temporarily rate limited. Please try again in about {math.ceil(delay)} seconds.",
                            ) from exc
                        time.sleep(delay)
                        continue

                    raise HTTPException(
                        status_code=502,
                        detail=f"Gemini could not complete generation (HTTP {exc.code}). Check the model and backend configuration.",
                    ) from exc

                content = response.text
                if not isinstance(content, str) or not content.strip():
                    raise HTTPException(
                        status_code=502,
                        detail="Gemini returned an empty response. Please try again.",
                    )
                try:
                    return json.loads(content)
                except json.JSONDecodeError as exc:
                    raise HTTPException(
                        status_code=502,
                        detail="Gemini returned invalid JSON. Please try generating the brief again.",
                    ) from exc
        finally:
            if client is not None:
                client.close()
    except HTTPException:
        raise
    except httpx2.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not reach Gemini. Check the backend network connection and try again.",
        ) from exc
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=502,
            detail="Gemini could not process the request. Verify the API key and model configuration.",
        ) from exc


@app.post("/api/projects/{project_id}/generate-brief")
def generate_project_brief(
    project_id: int,
    user: User = Depends(require_roles("user")),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")

    project_details = {
        "client_name": project.client_name,
        "project_name": project.project_name or project.title,
        "project_type": project.category,
        "project_description": project.description,
        "goals_and_success_metrics": project.goals,
        "key_deliverables": project.key_deliverables,
        "timeline": project.timeline,
        "budget_range": project.budget_range,
        "requirements_and_constraints": project.constraints,
    }
    prompt = f"""Create a professional, accurate project brief using only the supplied information.

Evidence and scope rules:
- Confirmed requirements are explicitly stated by the client in the supplied project information. Preserve their meaning and evidence; never infer a requirement from the project type.
- Unclear requirements were mentioned but lack details needed to define their behavior or acceptance.
- Missing information is important to scope or delivery but was not provided. Do not label every unknown as missing; include only consequential gaps.
- Keep each requirement in exactly one category. Do not invent technical choices, budgets, dates, success metrics, integrations, policies, or commitments. Mark unknown values as "Not specified" or ask a focused question.
- Never introduce payment gateways, subscriptions, checkout, payment processing, invoicing, or other payment functionality unless the client explicitly requested that functionality.
- Do not add generic risks, assumptions, features, or deliverables that are not grounded in the supplied information.

Quality and acceptance rules:
- Make clarification questions specific to actual unclear or missing information, one decision per question. Do not ask for details already supplied or introduce unrelated features.
- "key_deliverables" must be an array of strings. For each important deliverable, include an observable, testable acceptance criterion grounded in an explicit client need, formatted as "Deliverable — Acceptance criteria: ...". If the client did not specify enough to define acceptance, say "Acceptance criteria to be agreed with the client" rather than inventing thresholds.
- Prefix "project_scope" items with "In scope:" or "Out of scope:". Only state exclusions that the client explicitly supplied.
- The separate "deliverables" entries must use the same deliverable titles, without the acceptance-criteria suffix, so the existing checklist stays usable. Include "description" and "format" strings and an "acceptance_criteria" string-array on each entry; use empty strings or an empty array when the source provides no such detail.
- Describe each milestone with a concrete completion goal in the form "Phase: ...; Milestone: ...; Duration: ...; Target date: ...". Use only phases, durations, and dates supplied by the client; otherwise write "Not specified". If timing is unknown, make schedule confirmation itself a milestone instead of proposing dates.
- Include "revision_policy" only when a revision policy was explicitly supplied by the client; otherwise omit it.
- Avoid repeating details between sections. Keep "project_overview" concise, put acceptance criteria only in "key_deliverables", put completion goals in "timeline_and_milestones", and use "final_deliverables_checklist" for final review or handoff tasks rather than copying all acceptance criteria. "client_clarification_questions" should summarize unresolved topics; the "clarifications" array contains the detailed prioritized questions.

Return one JSON object with exactly these top-level keys:
- "brief": object with string or string-array values for these keys: project_overview, confirmed_requirements, unclear_requirements, missing_information, project_scope, key_deliverables, timeline_and_milestones, goals_and_success_metrics, assumptions, constraints, potential_risks, client_clarification_questions, final_deliverables_checklist. "key_deliverables" and "timeline_and_milestones" must be arrays of strings. It may include "revision_policy" as a string or string-array only when the client explicitly provided one.
- "requirements": object with arrays named confirmed, unclear, missing; each array item is an object with "item" and "evidence" strings.
- "deliverables": array of objects with "id" (integer), "title" (string), and "completed" (boolean), plus "description" (string), "format" (string), and "acceptance_criteria" (string-array).
- "clarifications": array of objects with "id" (integer), "question" (string), "priority" ("High", "Medium", or "Low"), and "answered" (boolean).

The three requirement arrays are the source of truth for evidence and classification. Keep the brief readable, specific, and non-repetitive. If no deliverable or milestone can be responsibly identified, use an empty array for that section; do not make one up.

Project information:
{json.dumps(project_details, ensure_ascii=False)}"""
    generated = request_ai_json(
        prompt,
        "You are Clarivo AI, a project scoping assistant. Return valid JSON only and follow the requested schema exactly.",
    )
    required_brief_sections = {
        "project_overview",
        "confirmed_requirements",
        "unclear_requirements",
        "missing_information",
        "project_scope",
        "key_deliverables",
        "timeline_and_milestones",
        "goals_and_success_metrics",
        "assumptions",
        "constraints",
        "potential_risks",
        "client_clarification_questions",
        "final_deliverables_checklist",
    }
    brief = generated.get("brief") if isinstance(generated, dict) else None
    requirements = generated.get("requirements") if isinstance(generated, dict) else None
    deliverables = generated.get("deliverables") if isinstance(generated, dict) else None
    clarifications = generated.get("clarifications") if isinstance(generated, dict) else None
    if (
        not isinstance(brief, dict)
        or not required_brief_sections.issubset(brief)
        or not all(
            isinstance(brief.get(section), str)
            or (
                isinstance(brief.get(section), list)
                and all(isinstance(item, str) for item in brief[section])
            )
            for section in required_brief_sections
        )
        or (
            "revision_policy" in brief
            and not (
                isinstance(brief["revision_policy"], str)
                or (
                    isinstance(brief["revision_policy"], list)
                    and all(isinstance(item, str) for item in brief["revision_policy"])
                )
            )
        )
        or not isinstance(requirements, dict)
        or not all(isinstance(requirements.get(key), list) for key in ("confirmed", "unclear", "missing"))
        or not all(
            all(
                isinstance(item, dict)
                and isinstance(item.get("item"), str)
                and isinstance(item.get("evidence"), str)
                for item in requirements.get(key, [])
            )
            for key in ("confirmed", "unclear", "missing")
        )
        or not isinstance(deliverables, list)
        or not all(
            isinstance(item, dict)
            and type(item.get("id")) is int
            and isinstance(item.get("title"), str)
            and isinstance(item.get("completed"), bool)
            and ("description" not in item or isinstance(item["description"], str))
            and ("format" not in item or isinstance(item["format"], str))
            and (
                "acceptance_criteria" not in item
                or (
                    isinstance(item["acceptance_criteria"], list)
                    and all(isinstance(criterion, str) for criterion in item["acceptance_criteria"])
                )
            )
            for item in deliverables
        )
        or not isinstance(clarifications, list)
        or not all(
            isinstance(item, dict)
            and type(item.get("id")) is int
            and isinstance(item.get("question"), str)
            and item.get("priority") in ("High", "Medium", "Low")
            and isinstance(item.get("answered"), bool)
            for item in clarifications
        )
    ):
        raise HTTPException(status_code=502, detail="AI response did not match the required project brief format.")

    project.brief = json.dumps(brief)
    project.requirements = json.dumps(requirements)
    project.deliverables = json.dumps(deliverables)
    project.clarifications = json.dumps(clarifications)
    project.status = "Complete"
    project.review_status = "Pending"
    db.commit()
    db.refresh(project)
    return {
        "project": project_json(project),
        "brief": brief,
        "requirements": requirements,
        "deliverables": deliverables,
        "clarifications": clarifications,
        "demo_mode": False,
    }


@app.post("/api/projects/{project_id}/generate")
def generate_brief(project_id: int, payload: AnswerRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")

    answers = payload.answers
    answer_text = "; ".join([f"{a.get('question')}: {a.get('answer') or 'Skipped'}" for a in answers])
    confirmed = [{"item": a["answer"].strip(), "evidence": a["answer"].strip()} for a in answers if a.get("answer") and str(a["answer"]).strip().lower() not in ("skipped", "n/a")]
    unclear = [{"item": a["question"], "evidence": a["answer"]} for a in answers if a.get("answer") and str(a["answer"]).strip().lower() in ("i don't know", "unsure", "unclear")]
    missing = [{"item": a["question"], "evidence": "No answer provided"} for a in answers if not a.get("answer") or str(a["answer"]).strip().lower() in ("", "skipped", "n/a")]

    brief = {
        "project_overview": project.description,
        "project_objectives": "To be confirmed",
        "target_audience": "To be confirmed",
        "project_scope": project.idea or "To be confirmed",
        "functional_requirements": [x["item"] for x in confirmed],
        "non_functional_requirements": ["To be confirmed"],
        "required_features": [x["item"] for x in confirmed[:6]],
        "technical_requirements": "To be confirmed",
        "timeline": "To be confirmed",
        "deliverables": [x["item"] for x in confirmed[:4]],
        "constraints": "To be confirmed",
        "pending_decisions": [x["item"] for x in missing + unclear],
    }
    project.brief = json.dumps(brief)
    project.answers = json.dumps(answers)
    project.requirements = json.dumps({"confirmed": confirmed, "unclear": unclear, "missing": missing})
    project.deliverables = json.dumps([{"id": i + 1, "title": d, "completed": False} for i, d in enumerate(brief["deliverables"])])
    project.clarifications = json.dumps([{"id": i + 1, "question": m["item"], "priority": "High" if i < 2 else "Medium", "answered": False} for i, m in enumerate(missing + unclear)])
    project.status = "Complete"
    project.review_status = "Pending"
    db.commit()
    return {"brief": brief, "requirements": {"confirmed": confirmed, "unclear": unclear, "missing": missing}, "deliverables": json.loads(project.deliverables), "clarifications": json.loads(project.clarifications), "demo_mode": not bool(LLM_API_KEY)}


@app.put("/api/projects/{project_id}/brief")
def update_brief(project_id: int, payload: BriefUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")
    project.brief = json.dumps(payload.brief)
    if payload.status:
        project.status = payload.status
    db.commit()
    return project_json(project)


@app.put("/api/projects/{project_id}/deliverables")
def update_deliverables(project_id: int, payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")
    project.deliverables = json.dumps(payload.get("deliverables", []))
    db.commit()
    return {"deliverables": json.loads(project.deliverables)}


@app.put("/api/projects/{project_id}/clarifications")
def update_clarifications(project_id: int, payload: dict, user: User = Depends(current_user), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role != "admin" and project.owner_id != user.id:
        raise HTTPException(403, "You cannot modify this project")
    project.clarifications = json.dumps(payload.get("clarifications", []))
    db.commit()
    return {"clarifications": json.loads(project.clarifications)}


@app.put("/api/projects/{project_id}/review")
def update_review(project_id: int, payload: ReviewUpdate, user: User = Depends(require_roles("employee", "admin")), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(404, "Project not found")
    if user.role == "employee" and project.assignee_id != user.id:
        raise HTTPException(403, "Project is not assigned to you")
    project.review_status = payload.review_status
    if payload.comment:
        comments = json.loads(project.comments) if project.comments else []
        comments.append({"author": user.name, "text": payload.comment, "created_at": datetime.utcnow().isoformat()})
        project.comments = json.dumps(comments)
    db.commit()
    return project_json(project)


@app.get("/api/admin/users")
def admin_users(user: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    return [user_json(u) for u in db.query(User).all()]


@app.put("/api/admin/users/{target_id}")
def update_user(target_id: int, payload: UserUpdate, user: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    target = db.query(User).filter(User.id == target_id).first()
    if not target:
        raise HTTPException(404, "User not found")
    if payload.name is not None:
        target.name = payload.name
    if payload.role is not None:
        target.role = payload.role
    if payload.active is not None:
        target.active = payload.active
    db.commit()
    return user_json(target)


@app.put("/api/admin/projects/{project_id}/assign")
def assign_project(project_id: int, payload: AssignmentUpdate, user: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    employee = db.query(User).filter(User.id == payload.assignee_id, User.role == "employee").first()
    if not project:
        raise HTTPException(404, "Project not found")
    if not employee:
        raise HTTPException(404, "Employee not found")
    project.assignee_id = employee.id
    project.review_status = "In Review"
    db.commit()
    return project_json(project)
